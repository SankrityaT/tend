import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { decode } from "../server/calculation.js";
import type { Taken } from "../server/edit-marks.js";
import { openLiveBook } from "../src/live-book.js";
import { encode } from "../server/calculation.js";
import { requestScope } from "../server/context.js";
import { noteLanding } from "../server/landed.js";
import { mutate, pool } from "../server/store.js";

/**
 * Typing together, over HTTP with real accounts and the real spreadsheet
 * engine at both ends. That any order of things ends the same for everybody
 * is in live-together.test.ts; this is what the server keeps and lets in.
 */
const PORT = "4332",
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
  cal = await someone("Cal Fictional");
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

/** Somebody's page: their copy, and the line that keeps it up to date. */
async function open(who: Someone, workspace?: string) {
  const { body: state } = await call(who, "/state", undefined, workspace);
  const model = decode(state.importedWorkbook),
    { doc, seq } = state.edits as { doc: string; seq: number },
    stop = new AbortController(),
    said: string[] = [];
  let newer = 0;
  const live = openLiveBook({
    doc,
    seq,
    model,
    page: randomUUID(),
    busy: () => false,
    ask: async (of, after) =>
      (
        await call(
          who,
          `/live/edits?doc=${of}&after=${after}`,
          undefined,
          workspace,
        )
      ).body,
    send: async (asked) => {
      const answer = await call(who, "/live/edits", asked, workspace);
      if (answer.status !== 200)
        throw Object.assign(new Error(answer.body?.error), {
          status: answer.status,
        });
      return answer.body;
    },
    onChanged: () => {},
    onNewer: () => newer++,
    onLate: () => {},
    onStuck: (why) => said.push(why),
  });
  const line = await fetch(
    `${origin}/api/live?tab=${randomUUID()}${workspace ? `&workspace=${workspace}` : ""}`,
    { headers: { Cookie: who.cookie }, signal: stop.signal },
  );
  assert.equal(line.status, 200);
  void (async () => {
    let left = "";
    const text = new TextDecoder(),
      reader = line.body!.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        left += text.decode(value, { stream: true });
        const whole = left.split("\n\n");
        left = whole.pop()!;
        for (const one of whole) {
          const found = /^event: edit\ndata: (.*)$/.exec(one);
          if (!found) continue;
          const { doc, edit } = JSON.parse(found[1]) as {
            doc: string;
            edit: Taken;
          };
          live.hear(doc, edit);
        }
      }
    } catch {
      /* Closed from this side, or the server went. */
    }
  })();
  return {
    model,
    live,
    said,
    doc,
    newer: () => newer,
    close: () => {
      live.close();
      stop.abort();
    },
  };
}
async function until(what: string, is: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!is()) {
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await delay(20);
  }
}
/** What the workspace says is in a cell. */
async function kept(who: Someone, row: number, column: number, at?: string) {
  const { body } = await call(who, "/state", undefined, at);
  const m = decode(body.importedWorkbook);
  try {
    return m.getCellContent(0, row, column);
  } finally {
    m.free();
  }
}

test("two people type at once, both have all of it, and so has the workspace", async () => {
  const place = await letIn(ana, ben, "editor");
  await newBook(ana, "Milk");
  const hers = await open(ana),
    his = await open(ben, place);
  assert.equal(hers.doc, his.doc);
  const { revision } = (await call(ana, "/state")).body;
  for (let row = 1; row <= 10; row++) {
    hers.model.setUserInput(0, row, 1, String(row));
    his.model.setUserInput(0, row, 2, `=A${row}*2`);
    await delay(5);
  }
  await until(
    "all of it is with both",
    () => hers.live.at() === 20 && his.live.at() === 20,
  );
  for (const { model } of [hers, his])
    assert.equal(model.getFormattedCellValue(0, 10, 2), "20");
  // Read before it was written down, and it is there.
  const now = (await call(ben, "/state", undefined, place)).body;
  assert.equal(now.edits.seq, 20);
  assert.equal(await kept(ana, 10, 2), "=A10*2");
  assert.equal(now.revision, revision, "nobody's page is out of date for it");
  hers.close();
  his.close();
});

test("what somebody else does next has the typing in it, under everybody's name", async () => {
  const place = `ws-${ana.id}`;
  const hers = await open(ana),
    his = await open(ben, place);
  hers.model.setUserInput(0, 1, 3, "from Ana");
  his.model.setUserInput(0, 2, 3, "from Ben");
  await Promise.all([hers.live.settled(), his.live.settled()]);
  // The very next moment, long before it is written down by itself.
  const { revision } = (await call(ana, "/state")).body;
  const renamed = await call(ana, "/workbook/rename", {
    revision,
    workbook: "imported",
    name: "Milk and bread",
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  const m = decode(renamed.body.importedWorkbook);
  assert.equal(m.getCellContent(0, 1, 3), "from Ana");
  assert.equal(m.getCellContent(0, 2, 3), "from Ben");
  m.free();
  // A name is not a change like the others. Stopping the agents is one.
  for (const paused of [true, false]) {
    const said = await call(ana, "/agent/pause", { revision, paused });
    assert.equal(said.status, paused ? 200 : 409);
  }
  await call(ana, "/agent/pause", { revision: revision + 1, paused: false });
  const names = async (who: Someone, at?: string) =>
    (await call(who, "/versions", undefined, at)).body[0].doer?.name;
  assert.equal(await names(ana), "You and Ben Fictional");
  assert.equal(await names(ben, place), "You and Ana Fictional");
  const lines = (await call(ana, "/state")).body.activity.filter(
    (one: { action: string }) =>
      one.action === "Saved independent workbook edits",
  );
  assert.deepEqual(lines.map((one: { actor: string }) => one.actor).sort(), [
    "Ben Fictional",
    "You",
  ]);
  hers.close();
  his.close();
});

test("how it was before the others began is a version of its own", async () => {
  const place = `ws-${ana.id}`;
  const { revision } = (await newBook(ana, "Before")) as { revision: number };
  const m = decode((await call(ana, "/state")).body.importedWorkbook);
  m.setUserInput(0, 1, 1, "hers alone");
  const saved = await call(ana, "/workbook/save", {
    revision,
    bytes: encode(m),
    independent: true,
  });
  m.free();
  assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
  const his = await open(ben, place);
  his.model.setUserInput(0, 1, 1, "written over");
  await his.live.settled();
  his.close();
  // Anything at all that is saved writes it down first.
  await call(ana, "/agent/pause", {
    revision: saved.body.revision,
    paused: false,
  });
  const [now, before] = (await call(ana, "/versions")).body;
  assert.equal(now.doer?.name, "Ben Fictional");
  assert.equal(before.doer, null);
  const { workbook } = (await call(ana, `/versions/${before.id}`)).body;
  const then = decode(workbook);
  assert.equal(then.getCellContent(0, 1, 1), "hers alone");
  then.free();
});

test("typed alone, it is kept as it was before the first of the others typed", async () => {
  const place = `ws-${ana.id}`;
  await newBook(ana, "Alone first");
  const hers = await open(ana);
  hers.model.setUserInput(0, 1, 1, "hers alone");
  await hers.live.settled();
  // At once, and not after hers has had time to be written down.
  const his = await open(ben, place);
  his.model.setUserInput(0, 1, 1, "written over");
  await his.live.settled();
  // From then on they are in it together, and a turn is not a version.
  await until(
    "his in hers",
    () => hers.model.getCellContent(0, 1, 1) === "written over",
  );
  hers.model.setUserInput(0, 2, 1, "her next");
  await hers.live.settled();
  hers.close();
  his.close();
  const { revision } = (await call(ana, "/state")).body;
  await call(ana, "/agent/pause", { revision, paused: false });
  const [now, before, ...rest] = (await call(ana, "/versions")).body;
  assert.equal(now.doer?.name, "You and Ben Fictional");
  assert.equal(before.doer, null);
  assert.equal(rest.length, 1);
  const { workbook } = (await call(ana, `/versions/${before.id}`)).body;
  const then = decode(workbook);
  assert.equal(then.getCellContent(0, 1, 1), "hers alone");
  then.free();
});

test("another workbook in its place ends the run, and nothing meant for the old one gets in", async () => {
  const place = `ws-${ana.id}`;
  const his = await open(ben, place);
  await newBook(ana, "Another");
  his.model.setUserInput(0, 1, 1, "for the old one");
  await until("he needs a newer copy", () => his.newer() === 1);
  const owed = his.live.close();
  assert.deepEqual(
    owed!.typed.map((one) => one.text),
    ["for the old one"],
  );
  assert.equal(await kept(ana, 1, 1), "");
  his.close();
});

test("who may only look gets everything and can put nothing in", async () => {
  const place = await letIn(ana, cal, "viewer");
  const hers = await open(ana),
    theirs = await open(cal, place);
  hers.model.setUserInput(0, 4, 4, "look");
  await until(
    "it is seen",
    () => theirs.model.getCellContent(0, 4, 4) === "look",
  );
  theirs.model.setUserInput(0, 5, 5, "sneaked in");
  await until("it is not taken", () => theirs.newer() === 1);
  assert.equal(hers.model.getCellContent(0, 5, 5), "");
  assert.equal(await kept(ana, 5, 5), "");
  const stranger = await someone("Dee Fictional");
  const no = await call(
    stranger,
    `/live/edits?doc=${hers.doc}&after=0`,
    undefined,
    place,
  );
  assert.deepEqual([no.status, no.body.code], [403, "NOT_SHARED"]);
  hers.close();
  theirs.close();
});

test("the same one sent twice is taken once, and nonsense not at all", async () => {
  const hers = await open(ana);
  const { seq } = (await call(ana, "/state")).body.edits;
  hers.model.setUserInput(0, 6, 1, "once");
  await hers.live.settled();
  await until("it has its place", () => hers.live.at() === seq + 1);
  const { body } = await call(ana, `/live/edits?doc=${hers.doc}&after=${seq}`);
  const [{ id, diffs, touches, shifts }] = body.edits as Taken[];
  const again = {
    doc: hers.doc,
    base: seq,
    groups: [{ id, diffs, touches, shifts }],
  };
  assert.deepEqual((await call(ana, "/live/edits", again)).body, {
    seq: seq + 1,
  });
  const junk = await call(ana, "/live/edits", {
    ...again,
    groups: [{ id: "somebodys:9", diffs: ["AQIDyA=="], touches, shifts }],
  });
  assert.equal(junk.body.refused, "BAD");
  hers.model.setUserInput(0, 6, 2, "and on it goes");
  await hers.live.settled();
  assert.equal(await kept(ana, 6, 2), "and on it goes");
  // Older than anything there is, or not there yet: the whole of it, then.
  const ahead = await call(ana, `/live/edits?doc=${hers.doc}&after=999`);
  assert.deepEqual(ahead.body, { doc: null });
  hers.close();
});

test("a whole copy from before the typing can't take its place", async () => {
  const before = (await call(ana, "/state")).body;
  const hers = await open(ana);
  hers.model.setUserInput(0, 7, 1, "typed since");
  await hers.live.settled();
  const save = (edits: unknown) =>
    call(ana, "/workbook/save", {
      revision: before.revision,
      bytes: before.importedWorkbook,
      independent: true,
      edits,
    });
  assert.equal((await save(before.edits)).status, 409);
  assert.equal(await kept(ana, 7, 1), "typed since");
  hers.close();
});

test("alone, a payment that came in is no reason to refuse a save", async () => {
  const id = `ws-${cal.id}`;
  await newBook(cal, "Alone");
  const pay = async (row: number) => {
    const { revision } = (await call(cal, "/state")).body;
    await requestScope.run({ id, userId: cal.id, sample: false }, () =>
      mutate(revision, (s) => {
        const m = decode(s.importedWorkbook!);
        m.setUserInput(0, row, 8, "paid");
        s.importedWorkbook = encode(m);
        m.free();
        noteLanding(
          s,
          { sheet: "A shop", fresh: [], restated: [], taken: [] } as never,
          ["Sheet1"],
        );
        return { feed: "A shop" };
      }),
    );
    return (await call(cal, "/state")).body;
  };
  const save = (from: {
    revision: number;
    importedWorkbook: string;
    edits: unknown;
  }) =>
    call(cal, "/workbook/save", {
      revision: from.revision,
      bytes: from.importedWorkbook,
      independent: true,
      edits: from.edits,
    });
  const first = await pay(1);
  // Opened after one came in, and another came in while they were at it.
  await pay(2);
  const late = await save(first);
  assert.equal(late.status, 200, JSON.stringify(late.body.error));
  const now = await pay(3);
  const right = await save(now);
  assert.equal(right.status, 200, JSON.stringify(right.body.error));
});

test("a suggestion made before the rows moved is not put on the wrong ones", async () => {
  const workspace = `ws-${ana.id}`;
  const suggest = async (kind: string) => {
    const { revision, edits } = (await call(ana, "/state")).body;
    const run = randomUUID(),
      id = randomUUID();
    await db.query(
      "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question) VALUES($1,$2,$3,$4,'completed','imported','fin','?')",
      [run, workspace, randomUUID(), revision],
    );
    await db.query(
      "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,agent_id,base_edits) VALUES($1,$2,$3,$4,$5,$6,'because','[]','fin',$7)",
      [
        id,
        workspace,
        run,
        revision,
        kind,
        JSON.stringify({ cell: "Sheet1!H9", before: "", after: "9" }),
        JSON.stringify(edits),
      ],
    );
    return () =>
      call(ana, `/proposals/${id}/decision`, { revision, approve: true });
  };
  const hers = await open(ana);
  const fine = await suggest("cell"),
    whole = await suggest("cleanup");
  hers.model.setUserInput(0, 1, 9, "elsewhere");
  await hers.live.settled();
  const no = await whole();
  assert.equal(no.status, 409);
  assert.match(no.body.error, /changed after this was suggested/);
  const yes = await fine();
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.equal(await kept(ana, 9, 8), "9");
  assert.equal(await kept(ana, 1, 9), "elsewhere");
  hers.close();

  const next = await open(ana);
  const late = await suggest("cell");
  next.model.insertRows(0, 1, 1);
  await next.live.settled();
  assert.equal((await late()).status, 409);
  next.close();
});

test("stopped without a word right after somebody typed, it is all there again", async () => {
  const hers = await open(ana);
  hers.model.setUserInput(0, 8, 1, "just now");
  await hers.live.settled();
  hers.close();
  const gone = new Promise((done) => server.once("exit", done));
  server.kill("SIGKILL");
  await gone;
  const { rows } = await db.query(
    "SELECT (state->'edits'->>'seq')::int AS seq FROM tend_workspaces WHERE id=$1",
    [`ws-${ana.id}`],
  );
  await begin();
  assert.equal(await kept(ana, 8, 1), "just now");
  const after = await db.query(
    "SELECT (state->'edits'->>'seq')::int AS seq FROM tend_workspaces WHERE id=$1",
    [`ws-${ana.id}`],
  );
  assert.ok(after.rows[0].seq > (rows[0].seq ?? 0), "and written down");
});
