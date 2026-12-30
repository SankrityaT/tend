import { signJWT } from "better-auth/plugins/jwt";
import { decodeJwt } from "jose";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Request } from "express";

test("outside apps need private consent, PKCE and a live grant", async (t) => {
  const origin = "http://127.0.0.1:4386",
    issuer = origin + "/api/auth",
    resource = origin + "/mcp";
  Object.assign(process.env, {
    PORT: "4386",
    APP_ORIGIN: origin,
    TEND_PUBLIC: "false",
    TEND_WORKSPACE_ID: "",
    OPENAI_API_KEY: "",
  });
  const server = spawn(
    process.execPath,
    ["--import", "tsx", "server/index.ts"],
    { stdio: "ignore" },
  );
  t.after(() => {
    server.kill();
  });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) assert.fail("API exited");
    if (await fetch(origin + "/api/me").catch(() => null)) break;
    await delay(100);
  }
  const { verifyOutside, connectedApps, disconnectApp } =
    await import("../server/outside/sign-in.js");
  const { pool } = await import("../server/store.js");

  const { auth } = await import("../server/auth.js");
  const verify = (token: string) =>
    verifyOutside({ headers: { authorization: "Bearer " + token } } as Request);
  for (const suffix of ["", "/mcp"]) {
    const doc = await (
      await fetch(origin + "/.well-known/oauth-protected-resource" + suffix)
    ).json();
    assert.equal(doc.resource, resource);
    assert.deepEqual(doc.authorization_servers, [issuer]);
  }
  const meta = await (
    await fetch(origin + "/.well-known/oauth-authorization-server/api/auth")
  ).json();
  assert.equal(meta.issuer, issuer);
  const post = async (
    url: string,
    body: object,
    cookie = "",
  ): Promise<Response> => {
    const answer = await fetch(url, {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
    });
    // Only so many in a moment, and other tests are signing up too.
    if (answer.status !== 429) return answer;
    await delay(2500);
    return post(url, body, cookie);
  };
  const redirect_uri = "http://127.0.0.1:4949/callback";
  const scope = "tend:read tend:suggest offline_access";
  const registration = await post(meta.registration_endpoint, {
    client_name: "Example",
    redirect_uris: [redirect_uri],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    scope,
  });
  const client = await registration.json();
  assert.ok(client.client_id, JSON.stringify(client));
  const client_id = client.client_id;
  const code_verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    scope,
    resource,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256")
      .update(code_verifier)
      .digest("base64url"),
  });
  const authorize = (cookie = "") =>
    fetch(meta.authorization_endpoint + "?" + params, {
      headers: { cookie, accept: "text/html" },
      redirect: "manual",
    });
  const cookieOf = (r: Response) =>
    r.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .join("; ");
  const challenge = params.get("code_challenge")!;
  params.delete("code_challenge");
  params.delete("code_challenge_method");
  const missing = new URL((await (await authorize()).json()).url, origin);
  assert.ok(missing.searchParams.has("error"));
  params.set("code_challenge", challenge);
  params.set("code_challenge_method", "S256");
  const visitor = await post(issuer + "/sign-in/anonymous", {});
  const sample = cookieOf(visitor);
  const sampleId = (await visitor.json()).user.id;
  assert.ok(sample);
  assert.equal((await authorize(sample)).status, 403);
  const login = new URL((await (await authorize()).json()).url, origin);
  assert.equal(login.pathname, "/sign-in");
  const credentials = {
    email: randomUUID() + "@example.com",
    password: randomBytes(24).toString("hex"),
  };
  const signup = await post(issuer + "/sign-up/email", {
    ...credentials,
    name: "Test",
  });
  const userId = (await signup.json()).user.id;
  t.after(async () => {
    await pool.query('DELETE FROM "oauthClient" WHERE "clientId"=$1', [
      client_id,
    ]);
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [
      "ws-" + userId,
    ]);
    await pool.query("DELETE FROM tend_access WHERE user_id=$1", [userId]);
    await pool.query('DELETE FROM "user" WHERE id IN ($1,$2)', [
      sampleId,
      userId,
    ]);
    await pool.end();
  });
  const signed = await post(issuer + "/sign-in/email", {
    ...credentials,
    oauth_query: login.search.slice(1),
  });
  const cookie = cookieOf(signed);
  const consent = new URL((await signed.json()).url, origin);
  assert.equal(consent.pathname, "/connect");
  const decide = (session: string, accept: boolean) =>
    post(
      issuer + "/oauth2/consent",
      { oauth_query: consent.search.slice(1), accept },
      session,
    );
  assert.equal((await decide(sample, true)).status, 403);
  assert.equal(
    new URL((await (await decide(cookie, false)).json()).url).searchParams.get(
      "error",
    ),
    "access_denied",
  );
  const code = new URL(
    (await (await decide(cookie, true)).json()).url,
  ).searchParams.get("code");
  assert.ok(code);
  const exchange = (fields: Record<string, string>) =>
    fetch(meta.token_endpoint, {
      method: "POST",
      body: new URLSearchParams({ client_id, resource, ...fields }),
    });
  const grant = {
    code,
    code_verifier,
    redirect_uri,
    grant_type: "authorization_code",
  };
  const tokens = await (await exchange(grant)).json();
  assert.ok(tokens.access_token, tokens.error_description);
  assert.equal((await exchange(grant)).ok, false);
  const app = {
    clientId: client_id,
    clientName: "Example",
    scopes: scope.split(" "),
  };
  // Sent back to this computer, so it isn't one that lives elsewhere.
  assert.deepEqual(await verify(tokens.access_token), {
    ...app,
    userId,
    hosted: false,
  });
  assert.deepEqual(await connectedApps(userId), [app]);
  // And that opens the door it was all for, to their books and no others.
  const knock = (token: string) =>
    fetch(resource, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });
  const turnedAway = await knock("");
  assert.equal(turnedAway.status, 401);
  assert.match(
    turnedAway.headers.get("www-authenticate") ?? "",
    /resource_metadata="http:\/\/127\.0\.0\.1:4386\/\.well-known\/oauth-protected-resource\/mcp"/,
  );
  const letIn = await knock(tokens.access_token);
  assert.equal(letIn.status, 200);
  assert.match(await letIn.text(), /look_around.*suggest_changes/s);
  const { rows: links } = await pool.query(
    "SELECT name,workspace_id FROM tend_outside WHERE user_id=$1",
    [userId],
  );
  assert.deepEqual(links, [{ name: "Example", workspace_id: "ws-" + userId }]);
  assert.equal(await verify(cookie), null);
  assert.equal(
    await verify(tokens.access_token.slice(0, -8) + "AAAAAAAA"),
    null,
  );
  assert.equal(
    (await fetch(issuer + "/token", { headers: { cookie } })).ok,
    false,
  );
  const payload = decodeJwt(tokens.access_token);
  const context = await auth.$context;
  for (const override of [
    { aud: origin },
    { exp: 1 },
    { iss: origin },
    { azp: "other" },
  ]) {
    const invalid = await signJWT(
      { context } as Parameters<typeof signJWT>[0],
      { header: { typ: "at+jwt" }, payload: { ...payload, ...override } },
    );
    assert.equal(await verify(invalid), null);
  }
  const session = await auth.api.signJWT({ body: { payload } });
  assert.equal(await verify(session.token), null);
  params.set("redirect_uri", "https://example.org/other");
  const mismatch = await authorize(cookie);
  const denied = new URL((await mismatch.json()).url, origin);
  assert.equal(denied.origin, origin);
  assert.equal(denied.searchParams.get("error"), "invalid_redirect");
  await disconnectApp(userId, client_id);
  assert.equal(await verify(tokens.access_token), null);
  assert.equal((await knock(tokens.access_token)).status, 401);
  assert.ok(tokens.refresh_token);
  assert.equal(
    (
      await exchange({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      })
    ).ok,
    false,
  );
});
