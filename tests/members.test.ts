import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

/**
 * Letting people in, over HTTP with real accounts. The rights themselves are
 * in rights.test.ts; this is that the server goes by them, that one
 * workspace never answers for another, and that the record says who.
 */
const PORT = "4329",
  origin = `http://127.0.0.1:${PORT}`;
let server: ChildProcess, db: pg.Client;
const made: string[] = [];

type Someone = { id: string; name: string; email: string; cookie: string };
const call = async (
  who: Someone | null,
  path: string,
  body?: unknown,
  workspace?: string,
) => {
  const answer = await fetch(`${origin}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Cookie: who?.cookie ?? "",
      Origin: origin,
      "X-Tend-Client": "local-ui",
      "Content-Type": "application/json",
      ...(workspace ? { "X-Tend-Workspace": workspace } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: answer.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await answer.json().catch(() => null)) as any,
  };
};
async function someone(name: string, sample = false): Promise<Someone> {
  const email = `qa-${randomUUID()}@example.invalid`;
  const answer = await fetch(
    `${origin}/api/auth/sign-${sample ? "in/anonymous" : "up/email"}`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(
        sample ? {} : { name, email, password: `${randomUUID()}-test` },
      ),
    },
  );
  // Only so many can sign up at once, and another test may be doing it too.
  if (answer.status === 429) {
    await delay(2500);
    return someone(name, sample);
  }
  assert.equal(answer.status, 200, await answer.clone().text());
  const { user } = (await answer.json()) as { user: { id: string } };
  made.push(user.id);
  const cookie = answer.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  const one = { id: user.id, name, email, cookie };
  assert.equal((await call(one, "/state")).status, 200);
  return one;
}
const tokenOf = (link: string) => link.split("#join=")[1];
async function letIn(
  owner: Someone,
  guest: Someone,
  role: string,
  money = false,
) {
  const link = await call(owner, "/invites", { role, money });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const joined = await call(guest, "/invites/join", {
    token: tokenOf(link.body.link),
  });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(joined.body.workspace, `ws-${owner.id}`);
  return joined.body.workspace as string;
}
const newBook = async (who: Someone, name: string, workspace?: string) => {
  const { revision } = (await call(who, "/state", undefined, workspace)).body;
  const answer = await call(
    who,
    "/workbook/create",
    { revision, name },
    workspace,
  );
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body;
};

let ana: Someone, ben: Someone, cal: Someone;
before(async () => {
  db = new pg.Client({
    connectionString:
      process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
  });
  await db.connect();
  let said = "";
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: {
      ...process.env,
      PORT,
      APP_ORIGIN: origin,
      TEND_WORKSPACE_ID: "",
      TEND_PUBLIC: "false",
      OPENAI_API_KEY: "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  server.stderr!.on("data", (b) => (said += String(b).slice(0, 2000)));
  for (let n = 0; n < 300; n++) {
    if (server.exitCode !== null) throw new Error("It did not start: " + said);
    if (
      await fetch(`${origin}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    ) {
      ana = await someone("Ana Fictional");
      ben = await someone("Ben Fictional");
      cal = await someone("Cal Fictional");
      return;
    }
    await delay(100);
  }
  throw new Error("It never answered: " + said);
});
after(async () => {
  if (server && server.exitCode === null) {
    const stopped = new Promise((r) => server.once("exit", r));
    server.kill("SIGKILL");
    await stopped;
  }
  for (const id of made) {
    await db.query("DELETE FROM tend_run_budget WHERE workspace_id=$1", [
      `ws-${id}`,
    ]);
    await db.query("DELETE FROM tend_workspaces WHERE id=$1", [`ws-${id}`]);
    await db.query("DELETE FROM tend_access WHERE user_id=$1", [id]);
    await db.query("DELETE FROM tend_user_memory WHERE user_id=$1", [id]);
    await db.query('DELETE FROM "user" WHERE id=$1', [id]);
  }
  await db.end();
});

test("a link lets one person in, as what it says, and says whose it is first", async () => {
  await newBook(ana, "Corner Cafe 2026");
  const link = await call(ana, "/invites", { role: "editor" });
  assert.equal(link.status, 200);
  assert.match(link.body.link, /\/#join=[\w-]{32}$/);
  const token = tokenOf(link.body.link);
  assert.equal(link.body.invites.length, 1);
  // Only its fingerprint is kept, and no list says it again.
  const kept = await db.query("SELECT * FROM tend_invites WHERE id=$1", [
    link.body.id,
  ]);
  assert.ok(!JSON.stringify(kept.rows).includes(token));
  assert.ok(!JSON.stringify((await call(ana, "/people")).body).includes(token));

  const look = await call(null, "/invites/look", { token });
  assert.equal(look.body.owner, "Ana Fictional");
  assert.equal(look.body.role, "editor");
  assert.equal(look.body.book, "Corner Cafe 2026");

  assert.equal((await call(null, "/invites/join", { token })).status, 401);
  assert.equal((await call(ana, "/invites/join", { token })).status, 400);
  const sample = await someone("", true);
  assert.equal((await call(sample, "/invites/join", { token })).status, 400);

  // Two people open it at the same moment. One of them is in.
  const both = await Promise.all([
    call(ben, "/invites/join", { token }),
    call(cal, "/invites/join", { token }),
  ]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 400]);
  const { people } = (await call(ana, "/people")).body;
  assert.equal(people.length, 2);
  assert.equal(people[0].role, "owner");
  assert.equal(people[0].you, true);
  assert.equal((await call(null, "/invites/look", { token })).status, 400);
  // Whichever it was, they are taken out again for what follows.
  await call(ana, `/people/${people[1].id}/remove`, {});
});

test("a link that ran out, was turned off, or was for somebody else opens nothing", async () => {
  const make = async (extra = {}) => {
    const { body } = await call(ana, "/invites", { role: "viewer", ...extra });
    return { id: body.id as string, token: tokenOf(body.link) };
  };
  const old = await make();
  await db.query(
    "UPDATE tend_invites SET expires_at=now()-interval '1 minute' WHERE id=$1",
    [old.id],
  );
  assert.equal((await call(ben, "/invites/join", old)).status, 400);
  const off = await make();
  assert.equal(
    (await call(ben, `/invites/${off.id}/cancel`, {})).status,
    200,
    "in their own workspace, where there is no such link",
  );
  assert.equal((await call(ben, "/invites/look", off)).status, 200);
  await call(ana, `/invites/${off.id}/cancel`, {});
  assert.equal((await call(ben, "/invites/join", off)).status, 400);
  const named = await make({ email: cal.email.toUpperCase() });
  const wrong = await call(ben, "/invites/join", named);
  assert.equal(wrong.status, 400);
  assert.ok(!wrong.body.error.includes(cal.email), "nor whose it is");
  assert.equal((await call(cal, "/invites/join", named)).status, 200);
  await call(ana, `/people/${cal.id}/remove`, {});
});

test("an editor works in the owner's workspace and their own stays apart", async () => {
  const at = await letIn(ana, ben, "editor");
  await newBook(ben, "Ben's own");
  const there = (await call(ben, "/state", undefined, at)).body;
  assert.equal(there.importedName, "Corner Cafe 2026");
  assert.deepEqual(there.access, {
    sample: false,
    role: "editor",
    money: false,
    owner: "Ana Fictional",
  });
  assert.equal((await call(ben, "/state")).body.importedName, "Ben's own");
  // A plain link says which in its address.
  assert.equal(
    (await call(ben, `/state?workspace=${at}`)).body.importedName,
    "Corner Cafe 2026",
  );
  const { workspaces } = (await call(ben, "/me")).body;
  assert.deepEqual(workspaces, [
    {
      id: at,
      role: "editor",
      owner: "Ana Fictional",
      book: "Corner Cafe 2026",
    },
  ]);

  const starter = await call(
    ben,
    "/workbook/create",
    { revision: there.revision, name: "Made by Ben" },
    at,
  );
  assert.equal(starter.status, 200, JSON.stringify(starter.body));
  assert.equal((await call(ana, "/state")).body.importedName, "Made by Ben");
  assert.equal((await call(ben, "/state")).body.importedName, "Ben's own");

  // What is only the owner's.
  for (const [path, body] of [
    ["/close", {}],
    ["/agents", {}],
    ["/invites", { role: "editor" }],
    [`/people/${ben.id}`, { role: "editor", money: true }],
    ["/workspace/delete", { confirmation: "DELETE WORKSPACE" }],
    ["/connections", undefined],
    ["/workspace/export", undefined],
  ] as const) {
    const answer = await call(ben, path, body, at);
    assert.equal(answer.status, 403, path);
    assert.equal(answer.body.code, "NOT_ALLOWED", path);
  }
  // The accounts, once the owner says so.
  await call(ana, `/people/${ben.id}`, { role: "editor", money: true });
  assert.equal((await call(ben, "/connections", undefined, at)).status, 200);
  // Addresses are told to the owner and nobody else.
  const seen = (await call(ben, "/people", undefined, at)).body;
  assert.ok(seen.people.every((one: { email: unknown }) => one.email === null));
  assert.deepEqual(seen.invites, []);
});

test("the record says who, whoever is reading it", async () => {
  const at = `ws-${ana.id}`;
  const did = "Created independent workbook";
  const find = (s: { activity: { action: string; actor: string }[] }) =>
    s.activity.filter((one) => one.action.startsWith(did));
  const anas = find((await call(ana, "/state")).body),
    bens = find((await call(ben, "/state", undefined, at)).body);
  assert.deepEqual(
    anas.map((one) => one.actor),
    ["Ben Fictional", "You"],
  );
  assert.deepEqual(
    bens.map((one) => one.actor),
    ["You", "Ana Fictional"],
  );
  const doer = async (who: Someone) =>
    (await call(who, "/versions", undefined, at)).body.at(-1).doer;
  assert.deepEqual(await doer(ana), { person: ben.id, name: ben.name });
  assert.equal(await doer(ben), null);
});

test("what somebody asks says who asked, and what they say of themselves stays theirs", async () => {
  const at = `ws-${ana.id}`;
  const note = await call(
    ben,
    "/memory",
    { text: "I like short answers best", scope: "you" },
    at,
  );
  assert.equal(note.status, 200, JSON.stringify(note.body));
  assert.ok(
    !JSON.stringify((await call(ana, "/state")).body).includes("short answers"),
  );
  // Nor the owner's to anybody else.
  await call(ana, "/memory", {
    text: "I am selling the shop in June",
    scope: "you",
  });
  assert.ok(
    !JSON.stringify((await call(ben, "/state", undefined, at)).body).includes(
      "selling the shop",
    ),
  );

  const { revision } = (await call(ben, "/state", undefined, at)).body;
  const run = await call(
    ben,
    "/agent/runs",
    {
      revision,
      question: "Check this workbook",
      requestId: randomUUID(),
      target: "imported",
    },
    at,
  );
  assert.equal(run.status, 202, JSON.stringify(run.body));
  for (let n = 0; n < 100; n++) {
    const now = await call(ben, `/agent/runs/${run.body.id}`, undefined, at);
    if (now.body.status !== "running") break;
    await delay(50);
  }
  const asked = async (who: Someone) =>
    (await call(who, "/agent/thread", undefined, at)).body.at(-1).asked;
  assert.equal(await asked(ana), "Ben Fictional");
  assert.equal(await asked(ben), null);

  // He leaves with a suggestion of his still waiting.
  const id = randomUUID();
  await db.query(
    "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources) VALUES($1,$2,$3,0,'mapping','{}','Fictional','[]')",
    [id, at, run.body.id],
  );
  assert.equal(
    (
      await call(
        ben,
        `/proposals/${id}/decision`,
        {
          revision: (await call(ben, "/state", undefined, at)).body.revision,
          approve: true,
        },
        at,
      )
    ).status,
    400,
    "a rule of the workspace is its owner's to accept",
  );
  assert.equal((await call(ben, "/people/leave", {}, at)).status, 200);
  assert.deepEqual((await call(ana, "/proposals")).body, []);
  assert.equal(await asked(ana), "Ben Fictional", "his name stays");
});

test("somebody who may look, and somebody who may ask", async () => {
  const at = await letIn(ana, cal, "viewer", true);
  const state = (await call(cal, "/state", undefined, at)).body;
  assert.equal(state.access.role, "viewer");
  assert.equal(state.access.money, false, "only an editor is let see it");
  const { revision, importedWorkbook } = state;
  const save = () =>
    call(
      cal,
      "/workbook/save",
      { revision, bytes: importedWorkbook, independent: true },
      at,
    );
  const ask = () =>
    call(
      cal,
      "/agent/runs",
      { revision, question: "Check", requestId: randomUUID() },
      at,
    );
  assert.equal((await save()).status, 403);
  assert.equal((await ask()).status, 403);
  assert.equal((await call(cal, "/export", undefined, at)).status, 403);

  // A change to what they may do is true from the next thing they do.
  await call(ana, `/people/${cal.id}`, { role: "commenter" });
  assert.equal((await save()).status, 403);
  assert.notEqual((await ask()).status, 403);
  // An open page finds out by asking what it asks every little while.
  const pulse = (await call(cal, "/pulse", undefined, at)).body;
  assert.equal(pulse.role, "commenter");
  assert.equal(pulse.money, false);
  const note = await call(
    cal,
    "/memory",
    { text: "Terra Works is the contractor", scope: "workbook" },
    at,
  );
  assert.equal(note.status, 400);

  // Taken out while it is open in front of them.
  await call(ana, `/people/${cal.id}/remove`, {});
  const out = await call(cal, "/state", undefined, at);
  assert.equal(out.status, 403);
  assert.equal(out.body.code, "NOT_SHARED");
  assert.deepEqual((await call(cal, "/me")).body.workspaces, []);
  // The same as somebody who was never there, or a workspace that is not.
  for (const [who, where] of [
    [ben, at],
    [ben, "ws-nobody"],
    [cal, "local"],
  ] as const)
    assert.deepEqual(await call(who, "/state", undefined, where), out);
  assert.equal((await call(null, "/state", undefined, at)).status, 401);
});

test("emptying the workspace closes it to everybody", async () => {
  const at = await letIn(ana, ben, "viewer");
  await call(ana, "/workspace/delete", { confirmation: "DELETE WORKSPACE" });
  const out = await call(ben, "/state", undefined, at);
  assert.equal(out.status, 403);
  assert.equal((await call(ana, "/people")).body.people.length, 1);
});
