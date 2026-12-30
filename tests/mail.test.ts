import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before, beforeEach } from "node:test";

/**
 * Somebody who forgets their password gets a link by email. Nothing here
 * leaves this computer: what would go to Resend is caught on its way.
 */
process.env.RESEND_API_KEY = "re_made_up";
process.env.TEND_MAIL_FROM = "";
process.env.TEND_CONTACT = "hello@tend.example";
const { auth, migrateAuth } = await import("../server/auth.js");
const { appOrigin } = await import("../server/config.js");
const { canSend, sendMail } = await import("../server/mail.js");
const { migrate, pool } = await import("../server/store.js");

type Sent = {
  key: string | null;
  once: string | null;
  body: {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html: string;
  };
};
let sent: Sent[] = [];
let answers: Array<number | "down"> = [];
const real = globalThis.fetch;
before(async () => {
  globalThis.fetch = (async (
    to: string | URL | Request,
    init?: RequestInit,
  ) => {
    assert.equal(String(to), "https://api.resend.com/emails");
    const headers = new Headers(init?.headers);
    sent.push({
      key: headers.get("authorization"),
      once: headers.get("idempotency-key"),
      body: JSON.parse(String(init?.body)) as Sent["body"],
    });
    const answer = answers.shift() ?? 200;
    if (answer === "down") throw new TypeError("fetch failed");
    return Response.json(
      answer === 200 ? { id: "1" } : { name: "refused", message: "No." },
      { status: answer },
    );
  }) as typeof fetch;
  await migrate();
  await migrateAuth();
});
after(async () => {
  globalThis.fetch = real;
  await pool.end();
});
beforeEach(() => {
  sent = [];
  answers = [];
});

const call = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${appOrigin}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: appOrigin },
      body: JSON.stringify(body),
    }),
  );
/** Straight to the library, past its count of requests a minute. */
const ask = (email: string) =>
  auth.api.requestPasswordReset({
    body: { email, redirectTo: `${appOrigin}/reset-password` },
  });
const soon = async (n: number) => {
  for (let i = 0; i < 100 && sent.length < n; i++)
    await new Promise((go) => setTimeout(go, 20));
};
async function account() {
  const email = `qa-${randomUUID()}@example.invalid`,
    password = `${randomUUID()}-test`;
  await auth.api.signUpEmail({
    body: { name: "Click http://bad.example", email, password },
  });
  return { email, password };
}

test("a forgotten password is reset with the link in the email", async () => {
  const { email, password } = await account();
  await ask(email);
  await soon(1);
  assert.equal(sent.length, 1);
  const { key, body } = sent[0];
  assert.equal(key, "Bearer re_made_up");
  assert.equal(body.from, "Tend <hello@tend.example>");
  assert.deepEqual(body.to, [email]);
  // Anybody can sign up with somebody else's address and any name they
  // like, so what they called themselves is not repeated.
  assert.doesNotMatch(body.text + body.html, /bad\.example/);

  const link = /https?:\S+/.exec(body.text)![0];
  assert.ok(link.startsWith(appOrigin + "/"));
  assert.ok(body.html.includes(`href="${link.replaceAll("&", "&amp;")}"`));
  const opened = await auth.handler(new Request(link));
  const landed = new URL(opened.headers.get("location")!);
  assert.equal(landed.pathname, "/reset-password");

  const next = `${randomUUID()}-new`,
    token = landed.searchParams.get("token");
  const saved = await auth.api.resetPassword({
    body: { newPassword: next, token: token! },
  });
  assert.equal(saved.status, true);
  await assert.rejects(auth.api.signInEmail({ body: { email, password } }));
  assert.ok(await auth.api.signInEmail({ body: { email, password: next } }));
  await assert.rejects(
    auth.api.resetPassword({ body: { newPassword: next, token: token! } }),
  );
});

test("asking says the same whether or not there is an account, and doesn't wait for the email", async () => {
  const { email } = await account();
  answers = [500, 500];
  const known = await call("/request-password-reset", { email });
  const unknown = await call("/request-password-reset", {
    email: `qa-${randomUUID()}@example.invalid`,
  });
  assert.equal(known.status, 200);
  assert.equal(unknown.status, 200);
  assert.deepEqual(await known.json(), await unknown.json());
  await soon(2);
  // Both went to the one with an account: the first try and the second.
  assert.deepEqual(
    sent.map((s) => s.body.to[0]),
    [email, email],
  );
});

test("nobody's inbox can be filled up by asking again and again", async () => {
  const { email } = await account(),
    other = await account();
  for (let i = 0; i < 9; i++) await ask(email);
  await soon(5);
  assert.equal(sent.length, 5);
  await ask(other.email);
  await soon(6);
  assert.equal(sent.at(-1)!.body.to[0], other.email);
});

test("an email is tried twice, as one email, and not again once it is refused", async () => {
  const mail = { to: "a@example.invalid", subject: "s", text: "t", html: "h" };
  answers = ["down", 200];
  await sendMail(mail);
  assert.equal(sent.length, 2);
  assert.ok(sent[0].once);
  assert.equal(sent[0].once, sent[1].once);
  sent = [];
  answers = [403];
  await assert.rejects(sendMail(mail), (e: Error) => {
    assert.match(e.message, /403/);
    assert.doesNotMatch(e.message, /example\.invalid|re_made_up/);
    return true;
  });
  assert.equal(sent.length, 1);
});

test("without a key, or an address to send from, there is no email", () => {
  assert.equal(canSend(), true);
  process.env.RESEND_API_KEY = "";
  assert.equal(canSend(), false);
  process.env.RESEND_API_KEY = "re_made_up";
  process.env.TEND_CONTACT = "";
  assert.equal(canSend(), false);
  process.env.TEND_MAIL_FROM = "hello@tend.example";
  assert.equal(canSend(), true);
});
