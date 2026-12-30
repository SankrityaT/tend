import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Wire } from "../server/feeds.js";
import { stripeFeed } from "../server/feed-stripe.js";
import {
  canSignIn,
  endSignIn,
  openedBy,
  ownerOf,
  signInState,
  startSignIn,
  wireFor,
} from "../server/sign-in.js";

/** Composio, as its own API description says it answers, and Stripe behind
 *  it. Nothing here goes out: the key and every id are made up. */
type Asked = {
  url: string;
  method: string;
  key?: string;
  body: Record<string, unknown> | null;
};
const asked: Asked[] = [];
let status = "INITIATED";
let passes = 200;
const composio: Wire = async (url, init) => {
  const body = init?.body
    ? (JSON.parse(init.body) as Record<string, unknown>)
    : null;
  asked.push({
    url,
    method: init?.method ?? "GET",
    key: init?.headers?.["x-api-key"],
    body,
  });
  const say = (value: unknown, code = 200) => ({
    ok: code < 300,
    status: code,
    headers: { get: () => null },
    text: async () => JSON.stringify(value),
  });
  if (url.includes("/auth_configs?"))
    return say({ items: [{ id: "ac_wide", name: "stripe default" }] });
  if (url.endsWith("/auth_configs"))
    return say({ auth_config: { id: "ac_look" } });
  if (url.endsWith("/connected_accounts/link"))
    return say({
      redirect_url: "https://connect.composio.dev/link/lk_1",
      connected_account_id: "ca_1",
    });
  if (url.endsWith("/tools/execute/proxy")) {
    if (passes !== 200) return say({ error: { message: "raw words" } }, passes);
    return say({
      status: 200,
      headers: { "X-Thing": "yes" },
      data: String(body?.endpoint).endsWith("/balance_transactions")
        ? {
            has_more: false,
            data: [
              {
                id: "txn_1",
                amount: 2500,
                fee: 100,
                net: 2400,
                currency: "usd",
                created: 1766570400,
                type: "charge",
                status: "available",
              },
            ],
          }
        : { id: "acct_1", settings: { dashboard: { timezone: "Etc/UTC" } } },
    });
  }
  return say({ status });
};
const had = process.env.COMPOSIO_API_KEY;
before(() => {
  process.env.COMPOSIO_API_KEY = "ak_madeup";
});
after(() => {
  if (had === undefined) delete process.env.COMPOSIO_API_KEY;
  else process.env.COMPOSIO_API_KEY = had;
});

test("signing in is offered only where there is a way to, and never offline", () => {
  assert.equal(canSignIn("stripe"), true);
  assert.equal(canSignIn("plaid"), false);
  assert.deepEqual(openedBy("square-payouts"), ["square", "square-payouts"]);
  assert.deepEqual(openedBy("stripe"), ["stripe"]);
  process.env.TEND_OFFLINE = "1";
  assert.equal(canSignIn("stripe"), false);
  delete process.env.TEND_OFFLINE;
});

test("a sign-in asks only to read, under an arrangement of our own, and names nobody", async () => {
  asked.length = 0;
  const started = await startSignIn("stripe", "ws-private", composio);
  assert.deepEqual(started, {
    page: "https://connect.composio.dev/link/lk_1",
    signIn: "ca_1",
  });
  // The one that was there asks for more than reading, so it is not used.
  const made = asked.find((one) => one.url.endsWith("/auth_configs"))!;
  assert.deepEqual(
    (made.body!.auth_config as { credentials: unknown }).credentials,
    { scopes: "read_only" },
  );
  const link = asked.find((one) => one.url.endsWith("/link"))!;
  assert.equal(link.body!.auth_config_id, "ac_look");
  assert.equal(link.body!.user_id, ownerOf("ws-private"));
  assert.ok(!JSON.stringify(asked).includes("ws-private"));
  for (const [says, means] of [
    ["INITIATED", "waiting"],
    ["INACTIVE", "waiting"],
    ["ACTIVE", "done"],
    ["REVOKED", "stopped"],
  ]) {
    status = says;
    assert.equal(await signInState("ca_1", composio), means);
  }
});

test("Stripe is read through a sign-in the way it is with a key", async () => {
  asked.length = 0;
  const wire = wireFor({ signIn: "ca_1" }, "ws-private", composio);
  const pull = await stripeFeed.pull({ signIn: "ca_1" }, {}, wire, {});
  assert.deepEqual(
    pull.lines.map((one) => [one.lineId, one.gross, one.fee, one.net]),
    [["txn_1", 25, 1, 24]],
  );
  const sent = asked[0].body as {
    endpoint: string;
    method: string;
    connected_account_id: string;
    parameters: { name: string; value: string; type: string }[];
  };
  assert.equal(sent.method, "GET");
  assert.equal(sent.connected_account_id, "ca_1");
  assert.equal(sent.endpoint, "https://api.stripe.com/v1/balance_transactions");
  assert.ok(sent.parameters.some((p) => p.name === "limit"));
  assert.ok(sent.parameters.some((p) => p.name === "Stripe-Version"));
  assert.ok(
    !sent.parameters.some((p) => /authorization/i.test(p.name)),
    "there is no key, so none is sent",
  );
});

test("nothing but a question is ever passed on", async () => {
  asked.length = 0;
  const wire = wireFor({ signIn: "ca_1" }, "w", composio);
  await assert.rejects(
    wire("https://api.stripe.com/v1/refunds", { method: "POST", body: "x=1" }),
    /only ever reads/,
  );
  assert.equal(asked.length, 0);
  // With a key of its own nothing goes that way at all.
  assert.equal(wireFor({ key: "rk_madeup" }, "w", composio), composio);
});

test("an ended sign-in is a refusal to mend, a busy one is not", async () => {
  const wire = wireFor({ signIn: "ca_1" }, "w", composio);
  const answer = async (code: number) => {
    passes = code;
    const got = await wire("https://api.stripe.com/v1/account");
    return [got.status, JSON.parse(await got.text()).message] as const;
  };
  status = "EXPIRED";
  const [ended, says] = await answer(400);
  assert.equal(ended, 401);
  assert.match(says, /Sign in again/);
  status = "ACTIVE";
  assert.equal((await answer(422))[0], 424, "it has not ended");
  assert.equal((await answer(429))[0], 429);
  assert.equal((await answer(503))[0], 503);
  // Our own key being wrong is not something the owner can mend.
  const [ours, why] = await answer(401);
  assert.equal(ours, 424);
  assert.ok(!why.includes("raw words"));
  // Without one there is nothing to ask with, so nobody is asked.
  delete process.env.COMPOSIO_API_KEY;
  asked.length = 0;
  assert.equal((await wire("https://api.stripe.com/v1/account")).status, 424);
  assert.equal(asked.length, 0);
  process.env.COMPOSIO_API_KEY = "ak_madeup";
  passes = 200;
  asked.length = 0;
  await endSignIn("ca_1", composio);
  assert.equal(asked[0].method, "DELETE");
  assert.match(asked[0].url, /ca_1\?revoke_on_delete=true$/);
});
