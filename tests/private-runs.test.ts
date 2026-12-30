import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { requestScope } from "../server/context.js";
import { getState, pool } from "../server/store.js";
import { startRun, getRun } from "../server/runs.js";
import { ownAgents, type OwnAgent } from "../server/own-agents.js";
import { readFileSync } from "node:fs";
import JSZip from "jszip";

/**
 * Agents that are somebody's, and questions that are nobody else's, over HTTP
 * with real accounts. No model is set up here, so Fin's own checks answer.
 * What an agent of one's own is given to work with is tested in one process,
 * with a stand-in for the work.
 */
const PORT = "4334",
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

let ana: Someone, ben: Someone;
async function begin() {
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
      return;
    }
    await delay(100);
  }
  throw new Error("It never answered: " + said);
}
before(async () => {
  db = new pg.Client({
    connectionString:
      process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
  });
  await db.connect();
  await begin();
  ana = await someone("Ana Fictional");
  ben = await someone("Ben Fictional");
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
  await pool.end();
});

const REY = {
  name: "Mo",
  title: "Milk and bread",
  description: "Knows what the dairy charges.",
  instructions: "Secret: the dairy gives Ben four percent.",
  can: { edit: true, sources: false },
};
type Seen = {
  id: string;
  name: string;
  instructions: string;
  owner?: { name: string; you: boolean };
  open?: boolean;
  away?: boolean;
};
const agents = async (who: Someone, at?: string) =>
  ((await call(who, "/state", undefined, at)).body.agents as Seen[]).filter(
    (one) => one.owner,
  );
async function ask(who: Someone, at: string | undefined, more: object = {}) {
  const { revision } = (await call(who, "/state", undefined, at)).body;
  const asked = await call(
    who,
    "/agent/runs",
    {
      revision,
      question: "Is this all right?",
      requestId: randomUUID(),
      target: "imported",
      ...more,
    },
    at,
  );
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  for (let i = 0; i < 200; i++) {
    const { body } = await call(
      who,
      `/agent/runs/${asked.body.id}`,
      undefined,
      at,
    );
    if (body.status !== "running") return body;
    await delay(50);
  }
  throw new Error("It never ended.");
}

test("somebody's agent goes where they go, and is nobody else's until it is opened", async () => {
  const place = await letIn(ana, ben, "editor");
  await newBook(ana, "Milk");
  const saved = await call(ben, "/agents/mine", { agent: REY });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { id } = saved.body.savedAgent;
  assert.equal((await agents(ben))[0].owner!.you, true);
  const [his] = await agents(ben, place);
  assert.deepEqual([his.id, his.instructions], [id, REY.instructions]);
  assert.deepEqual(await agents(ana), []);

  // Opened in her workspace, and there alone.
  const opened = await call(
    ben,
    "/agents/mine",
    { agent: { ...REY, id }, open: true },
    place,
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const [hers] = await agents(ana);
  assert.deepEqual(
    [hers.id, hers.name, hers.owner!.name, hers.owner!.you],
    [id, "Mo", "Ben Fictional", false],
  );
  assert.equal(hers.instructions, "", "how he told it to work is his");
  assert.equal((await agents(ben))[0].open, false, "not in his own");

  // She can't change or remove what is his.
  for (const [path, body] of [
    ["/agents/mine", { agent: { ...REY, id, name: "Hers now" } }],
    [`/agents/mine/${id}/remove`, {}],
    ["/agents", { agent: { ...REY, id, name: "Hers now" } }],
  ] as const)
    assert.equal((await call(ana, path, body)).status, 400, path);
  // And he can't make one everybody's by the other door.
  assert.equal((await call(ben, "/agents", { agent: REY }, place)).status, 403);
  // Two of one name are one too many.
  assert.equal((await call(ben, "/agents/mine", { agent: REY })).status, 400);

  // Let do no more than look, he can't ask here, so nobody can ask his.
  await call(ana, `/people/${ben.id}`, { role: "viewer", money: false });
  assert.deepEqual(await agents(ana), []);
  await call(ana, `/people/${ben.id}`, { role: "editor", money: false });
  assert.equal((await agents(ana)).length, 1);
  await call(ana, `/people/${ben.id}/remove`, {});
  assert.deepEqual(await agents(ana), []);
  // Let in again, it is not open again by itself.
  await letIn(ana, ben, "editor");
  assert.deepEqual(await agents(ana), []);
  assert.equal((await agents(ben, place)).length, 1);
});

test("a private question is read by whoever asked it and by nobody else, the owner included", async () => {
  const place = `ws-${ana.id}`;
  const before = (await call(ana, "/state")).body;
  const quiet = "Ben is wondering about rent";
  const run = await ask(ben, place, { question: quiet, private: true });
  assert.equal(run.status, "completed");
  assert.equal(run.private, true);

  const reads = [
    "/state",
    "/agent/thread?target=imported",
    "/agent/runs",
    "/agent/runs/latest?target=imported",
    "/proposals",
    "/versions",
    "/people",
    "/books",
    "/knowledge",
  ];
  for (const path of reads) {
    const { status, body } = await call(ana, path);
    assert.equal(status, 200, `${path}: ${JSON.stringify(body).slice(0, 200)}`);
    assert.ok(!JSON.stringify(body).includes(quiet), path);
    assert.ok(!JSON.stringify(body).includes(run.id), path);
  }
  assert.notEqual((await call(ana, `/agent/runs/${run.id}`)).status, 200);
  assert.notEqual(
    (await call(ana, `/agent/runs/${run.id}/cancel`, {})).status,
    200,
  );
  const now = (await call(ana, "/state")).body;
  assert.equal(now.revision, before.revision, "and nobody's page has news");
  assert.deepEqual(now.activity, before.activity);

  const zip = await fetch(`${origin}/api/workspace/export`, {
    headers: { Cookie: ana.cookie },
  });
  const all = await JSZip.loadAsync(await zip.arrayBuffer());
  const said = await all.file(/Conversations/)[0]?.async("string");
  assert.ok(!said?.includes(quiet));

  // He has it, marked as what it is.
  const thread = (
    await call(ben, "/agent/thread?target=imported", undefined, place)
  ).body as { id: string; private: boolean; asked: string | null }[];
  const mine = thread.find((one) => one.id === run.id)!;
  assert.deepEqual([mine.private, mine.asked], [true, null]);

  // Hers is as much hers.
  const own = await ask(ana, undefined, {
    question: "Ana is wondering too",
    private: true,
  });
  const theirs = await call(
    ben,
    "/agent/thread?target=imported",
    undefined,
    place,
  );
  assert.ok(!JSON.stringify(theirs.body).includes(own.id));

  // And when he goes, so do they.
  await call(ana, `/people/${ben.id}/remove`, {});
  const { rows } = await db.query(
    "SELECT asked_by FROM tend_runs WHERE workspace_id=$1 AND private",
    [place],
  );
  assert.deepEqual(rows, [{ asked_by: null }], "hers is still there");
});

test("two people's agents work at once, and both answers are there", async () => {
  const place = await letIn(ana, ben, "commenter");
  const [hers, his] = await Promise.all([
    ask(ana, undefined, { question: "Ana asks" }),
    ask(ben, place, { question: "Ben asks" }),
  ]);
  assert.deepEqual([hers.status, his.status], ["completed", "completed"]);
  const thread = (await call(ana, "/agent/thread?target=imported")).body;
  for (const one of [hers, his])
    assert.ok(thread.some((turn: { id: string }) => turn.id === one.id));
});

/** What an agent was given, without any work being done. */
async function given(
  who: Someone,
  scope: { role: "owner" | "editor" | "commenter"; money: boolean },
  agentId: string,
  priv = false,
) {
  const id = `ws-${ana.id}`;
  type Snapshot = Awaited<ReturnType<typeof getState>>;
  let got: Snapshot | undefined;
  await requestScope.run(
    {
      id,
      userId: who.id,
      name: who.name,
      ownerName: ana.name,
      sample: false,
      ...scope,
      you: [{ text: "Ben likes short answers" } as never],
      agents: await ownAgents(who.id, id),
    },
    async () => {
      const run = await startRun(
        (await getState()).revision,
        "What did milk cost?",
        randomUUID(),
        (async (s: Snapshot) => {
          got = s;
          return {
            model: "test",
            answer: {
              summary: "264.",
              sources: [],
              questions: ["Is this the right dairy?"],
              mode: "live",
              tokens: 1,
            },
            proposals: [],
            memories: [],
          };
        }) as never,
        "imported",
        agentId as never,
        undefined,
        undefined,
        undefined,
        undefined,
        priv,
      );
      for (let i = 0; i < 100; i++) {
        const now = await getRun(run.id);
        if (now.status === "completed") return;
        if (now.status !== "running") throw new Error(String(now.error));
        await delay(30);
      }
      throw new Error("It never ended.");
    },
  );
  return got!;
}

test("an agent of his asked by her works as he told it to, and sees no more than he may", async () => {
  const place = `ws-${ana.id}`;
  const [{ id }] = (await ownAgents(ben.id, place)) as OwnAgent[];
  await call(ben, "/agents/mine", { agent: { ...REY, id }, open: true }, place);
  const got = await given(ana, { role: "owner", money: true }, id);
  const working = got.agents!.find((one) => one.id === id)!;
  assert.equal(working.instructions, REY.instructions);
  assert.deepEqual(got.within, { role: "commenter", money: false });

  // Its work has its name on it, and keeps it when it has gone.
  const [last] = (await call(ana, "/state")).body.activity;
  assert.equal(last.actor, "Ben Fictional’s Mo");
  await call(ben, `/agents/mine/${id}/remove`, {});
  const [was] = await agents(ana);
  assert.deepEqual(
    [was.id, was.name, was.owner!.name, was.away],
    [id, "Mo", "Ben Fictional", true],
  );
  await assert.rejects(
    () => given(ana, { role: "owner", money: true }, id),
    /no longer exists/,
  );
});

test("what is known of somebody goes with a private question and never with an open one", async () => {
  await call(ana, `/people/${ben.id}`, { role: "editor", money: false });
  const mine = { role: "editor", money: false } as const;
  const open = await given(ben, mine, "fin");
  assert.deepEqual(open.youMemory, []);
  const quiet = await given(ben, mine, "fin", true);
  assert.equal(quiet.youMemory!.length, 1);
  assert.equal(quiet.private, true);
  // Nor is what was said in private told to the agent that answers next.
  const after = await given(ana, { role: "owner", money: true }, "fin");
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM tend_runs WHERE workspace_id=$1 AND private AND asked_by=$2",
    [`ws-${ana.id}`, ben.id],
  );
  assert.equal(rows[0].n, 1);
  assert.equal(after.private, undefined);
  const { questions } = (await call(ana, "/state")).body;
  assert.equal(
    questions.filter(
      (one: { text: string }) => one.text === "Is this the right dairy?",
    ).length,
    1,
  );
});

test("saying no to a private suggestion, and a note for oneself, are nobody else's news", async () => {
  const place = `ws-${ana.id}`;
  const before = (await call(ana, "/state")).body;
  const run = randomUUID(),
    id = randomUUID();
  await db.query(
    "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question,asked_by,private) VALUES($1,$2,$3,$4,'completed','imported','fin','?',$5,true)",
    [run, place, randomUUID(), before.revision, ben.id],
  );
  await db.query(
    "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,agent_id) VALUES($1,$2,$3,$4,'edits','{\"title\":\"Cut Sam’s pay\"}','because','[]','fin')",
    [id, place, run, before.revision],
  );
  const decide = (who: Someone, at?: string) =>
    call(
      who,
      `/proposals/${id}/decision`,
      { revision: before.revision, approve: false },
      at,
    );
  assert.equal((await decide(ana)).status, 400, "she does not know of it");
  assert.equal((await decide(ben, place)).status, 200);
  assert.equal((await decide(ben, place)).status, 400, "once");
  const noted = await call(
    ben,
    "/memory",
    { text: "Sam is overpaid", workbook: "imported", private: true },
    place,
  );
  assert.equal(noted.status, 200, JSON.stringify(noted.body));
  assert.ok(JSON.stringify(noted.body.youMemory).includes("Sam is overpaid"));
  const now = (await call(ana, "/state")).body;
  assert.equal(now.revision, before.revision);
  assert.deepEqual(now.activity, before.activity);
  assert.ok(!JSON.stringify(now).includes("Sam"));
});

test("what somebody asked still counts once they have gone and come back", async () => {
  const place = `ws-${ana.id}`;
  await db.query(
    "INSERT INTO tend_run_budget(run_id,units,workspace_id,asked_by) SELECT gen_random_uuid(),1,$1,$2 FROM generate_series(1,10)",
    [place, ben.id],
  );
  await call(ana, `/people/${ben.id}/remove`, {});
  await letIn(ana, ben, "editor");
  const { revision } = (await call(ben, "/state", undefined, place)).body;
  const no = await call(
    ben,
    "/agent/runs",
    {
      revision,
      question: "Again?",
      requestId: randomUUID(),
      target: "imported",
    },
    place,
  );
  assert.equal(no.status, 400);
  assert.match(no.body.error, /asked 10 times today/);
});

test("every query that reads runs or suggestions says what it does about private ones", () => {
  // These are about whether anything is at work, how much there was, or one
  // run by whoever is running it, and hand nothing on to anybody.
  const fine = [
    /count\(\*\)/,
    /coalesce\(sum\(/,
    /request_id=\$2/,
    /SELECT status FROM tend_runs/,
    /SELECT id FROM tend_proposals .*conflict_key/,
    /SELECT \* FROM tend_proposals WHERE workspace_id=\$1 AND id=\$2 FOR UPDATE/,
  ];
  for (const file of ["runs", "index", "takeout", "members", "routine-due"]) {
    const code = readFileSync(`server/${file}.ts`, "utf8");
    for (const [query] of code.matchAll(
      /["`]SELECT [^"`]*FROM tend_(?:runs|proposals)[^"`]*["`]/g,
    ))
      if (!fine.some((ok) => ok.test(query)))
        assert.match(query, /private/, `${file}: ${query}`);
  }
});

test("every query that reads runs or suggestions is one the database takes", async () => {
  for (const file of ["runs", "index", "takeout", "members"]) {
    const code = readFileSync(`server/${file}.ts`, "utf8");
    for (const [, query] of code.matchAll(
      /["`](SELECT [^"`$]*(?:\$\d[^"`$]*)*)["`]/g,
    )) {
      if (!/tend_(runs|proposals)/.test(query)) continue;
      await db.query(`PREPARE one AS ${query}`).catch((e: Error) => {
        throw new Error(`${file}: ${e.message}: ${query}`);
      });
      await db.query("DEALLOCATE one");
    }
  }
});
