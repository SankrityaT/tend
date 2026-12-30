import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const ORIGIN = "https://tend.example";
const online = {
  TEND_PUBLIC: "true",
  APP_ORIGIN: ORIGIN,
  BETTER_AUTH_SECRET: "made-up-for-this-test-".repeat(3),
  TEND_VISITOR_HEADER: "Fly-Client-IP",
  TEND_CONTACT: "hello@tend.example",
  TEND_WORKSPACE_ID: "",
  OPENAI_API_KEY: "",
  PORT: "4387",
};

test("Tend won't go online without saying how to tell visitors apart, or who to write to", () => {
  const start = (without: object) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "-e", 'await import("./server/config.ts")'],
      { env: { ...process.env, ...online, ...without }, encoding: "utf8" },
    );
  assert.equal(start({}).status, 0);
  for (const without of [{ TEND_VISITOR_HEADER: "" }, { TEND_CONTACT: "" }]) {
    const refused = start(without);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Public mode requires TEND_VISITOR_HEADER/);
  }
});

test("online, one visitor's wrong passwords don't shut out another", async (t) => {
  const server = spawn(
    process.execPath,
    ["--import", "tsx", "server/index.ts"],
    { stdio: "ignore", env: { ...process.env, ...online } },
  );
  t.after(() => void server.kill());
  const api = "http://127.0.0.1:4387";
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    if (server.exitCode !== null) assert.fail("API exited");
    up = !!(await fetch(api + "/api/health").catch(() => null));
    if (!up) await delay(100);
  }
  assert.ok(up);
  // Two homes nobody has tried from before, in addresses kept for examples.
  const home = () =>
    `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::`;
  const signIn = (from: string, said = "") =>
    fetch(api + "/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "fly-client-ip": from,
        ...(said ? { "x-forwarded-for": said } : {}),
      },
      body: JSON.stringify({
        email: "nobody@tend.example",
        password: "not the password",
      }),
    }).then((r) => r.status);
  const one = home(),
    other = home();
  const tries = [];
  for (let i = 0; i < 5; i++) tries.push(await signIn(one + "1"));
  assert.equal(tries[0], 401);
  assert.equal(tries.at(-1), 429);
  // Saying to be somebody else, or another machine in the same home, is no
  // way round it.
  assert.equal(await signIn(one + "1", other + "1"), 429);
  assert.equal(await signIn(one + "2"), 429);
  assert.equal(await signIn(other + "1"), 401);

  // The API is behind the web server, even online.
  const outward = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal)?.address;
  if (outward)
    await assert.rejects(
      fetch(`http://${outward}:4387/api/health`, {
        signal: AbortSignal.timeout(3000),
      }),
    );
});
