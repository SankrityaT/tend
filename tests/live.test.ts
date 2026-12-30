import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

/**
 * Seeing who else is here, over HTTP with real accounts and real streams.
 * What it looks like is checked in a browser by scripts/check-live-ui.mjs.
 */
const PORT = "4331",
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

type Peer = {
  id: string;
  person: string;
  name: string;
  role: string;
  at: { sheet: string; range: string; typing: boolean } | null;
};
type Said = { type: string; body: Record<string, unknown> };
/** A page held open: what came down its line, in order. */
async function watch(who: Someone, workspace?: string, tab = randomUUID()) {
  const stop = new AbortController();
  const answer = await fetch(
    `${origin}/api/live?tab=${tab}${workspace ? `&workspace=${workspace}` : ""}`,
    { headers: { Cookie: who.cookie }, signal: stop.signal },
  );
  assert.equal(answer.status, 200);
  const said: Said[] = [];
  const page = {
    tab,
    said,
    ended: false,
    headers: answer.headers,
    /** Who is here, as last told. */
    here: () =>
      (said.filter((one) => one.type === "here").at(-1)?.body.here ??
        []) as Peer[],
    close: () => stop.abort(),
    stand: (at: unknown) => call(who, "/live/here", { tab, at }, workspace),
  };
  void (async () => {
    let left = "";
    const text = new TextDecoder();
    try {
      const line = answer.body!.getReader();
      for (;;) {
        const { done, value } = await line.read();
        if (done) break;
        left += text.decode(value, { stream: true });
        const whole = left.split("\n\n");
        left = whole.pop()!;
        for (const one of whole) {
          const found = /^event: (\w+)\ndata: (.*)$/.exec(one);
          if (found) said.push({ type: found[1], body: JSON.parse(found[2]) });
        }
      }
    } catch {
      /* Closed from this side. */
    }
    page.ended = true;
  })();
  return page;
}
/** Two pages open at once, and both told so. */
async function together(place: string) {
  const hers = await watch(ana),
    his = await watch(ben, place);
  await delay(200);
  assert.deepEqual([hers.here().length, his.here().length], [1, 1]);
  return { hers, his };
}
async function until(what: string, is: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!is()) {
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await delay(20);
  }
}
const at = (range: string, typing = false) => ({
  book: "own:",
  sheet: "Sheet1",
  range,
  typing,
});

test("two people see each other, where they are, and never themselves", async () => {
  const place = await letIn(ana, ben, "viewer");
  const hers = await watch(ana),
    his = await watch(ben, place);
  // The web server in front would otherwise hold it back to compress it.
  assert.match(his.headers.get("cache-control")!, /no-transform/);
  await until("she sees him", () => hers.here().length === 1);
  await until("he sees her", () => his.here().length === 1);
  const [him] = hers.here();
  assert.deepEqual(
    [him.name, him.role, him.person, him.at],
    ["Ben Fictional", "viewer", ben.id, null],
  );
  assert.equal(his.here()[0].name, "Ana Fictional");

  assert.deepEqual((await his.stand(at("B2:C4", true))).body, { here: true });
  await until("his cells", () => hers.here()[0]?.at?.range === "B2:C4");
  assert.equal(hers.here()[0].at!.typing, true);
  assert.equal(hers.here()[0].id, him.id, "the same page is the same cursor");

  // A second page of her own is not somebody else to her, and is to him.
  const second = await watch(ana);
  await until("both her pages", () => his.here().length === 2);
  assert.ok(second.here().every((one) => one.person !== ana.id));
  assert.ok(hers.here().every((one) => one.person !== ana.id));

  // In a burst, the last word is what counts.
  const before = hers.said.length;
  await Promise.all(
    Array.from({ length: 30 }, (_, i) => his.stand(at(`A${i + 1}`))),
  );
  await his.stand(at("D9"));
  await until("the last word", () => hers.here()[0]?.at?.range === "D9");
  assert.ok(hers.said.length - before < 31, "said once for each moment");
  for (const page of [hers, his, second]) page.close();
});

test("a page that closes is gone, and one that comes straight back never left", async () => {
  const place = `ws-${ana.id}`;
  const { hers, his } = await together(place);
  const { id } = hers.here()[0];
  await his.stand(at("C3"));
  await until("on C3", () => hers.here()[0]?.at?.range === "C3");

  his.close();
  await delay(400);
  const again = await watch(ben, place, his.tab);
  await delay(5500);
  assert.equal(hers.here().length, 1);
  assert.equal(hers.here()[0].id, id);
  assert.equal(hers.here()[0].at!.range, "C3");

  // Loading the page again is one of him, not two.
  again.close();
  const fresh = await watch(ben, place);
  await delay(200);
  assert.equal(hers.here().length, 1);
  assert.notEqual(hers.here()[0].id, id);

  fresh.close();
  await until("he is gone", () => hers.here().length === 0, 8000);
  // And a page nobody holds open can't stand anywhere.
  assert.deepEqual((await fresh.stand(at("A1"))).body, { here: false });
  hers.close();
});

test("a save and an agent at work are told to the others", async () => {
  const place = await letIn(ana, ben, "editor");
  await newBook(ana, "Milk");
  const { hers, his } = await together(place);
  const saved = await newBook(ben, "Bread", place);
  await until("she is told of the save", () =>
    hers.said.some(
      (one) => one.type === "moved" && one.body.revision === saved.revision,
    ),
  );

  const run = await call(
    ben,
    "/agent/runs",
    {
      revision: saved.revision,
      question: "Is this all right?",
      requestId: randomUUID(),
      target: "imported",
    },
    place,
  );
  assert.equal(run.status, 202, JSON.stringify(run.body));
  const about = (page: typeof hers) =>
    page.said.filter((one) => one.type === "run");
  await until("it is done", () =>
    about(hers).some((one) => one.body.running === false),
  );
  assert.deepEqual(about(hers)[0].body, {
    id: run.body.id,
    agent: "fin",
    called: "Fin",
    avatar: { shape: "cell", color: "orange" },
    name: "Ben Fictional",
    running: true,
  });
  assert.equal(about(his).length, 0, "he asked, so his page knows");
  hers.close();
  his.close();
});

test("one workspace never hears another", async () => {
  const cals = await watch(cal),
    hers = await watch(ana);
  await hers.stand(at("A1"));
  await newBook(ana, "Quiet");
  await delay(300);
  assert.deepEqual(cals.here(), []);
  assert.ok(!cals.said.some((one) => one.type === "moved"));
  const no = await call(cal, "/live?tab=12345678", undefined, `ws-${ana.id}`);
  assert.deepEqual([no.status, no.body.code], [403, "NOT_SHARED"]);
  const nor = await call(
    cal,
    "/live/here",
    { tab: hers.tab, at: at("Z9") },
    `ws-${ana.id}`,
  );
  assert.equal(nor.status, 403);
  cals.close();
  hers.close();
});

test("somebody else's page can't be moved, and nonsense is refused", async () => {
  const place = `ws-${ana.id}`;
  const { hers, his } = await together(place);
  await hers.stand(at("A1"));
  await until("she is on A1", () => his.here()[0]?.at?.range === "A1");
  const tried = await call(
    ben,
    "/live/here",
    { tab: hers.tab, at: at("Z9") },
    place,
  );
  assert.deepEqual(tried.body, { here: false });
  await delay(150);
  assert.equal(his.here()[0].at!.range, "A1");
  assert.equal((await hers.stand(at("not a cell"))).status, 400);
  assert.equal((await call(ana, "/live?tab=x")).status, 400);
  hers.close();
  his.close();
});

test("a change in what somebody may do ends their line, and so does being taken out", async () => {
  const place = `ws-${ana.id}`;
  const { hers, his } = await together(place);
  await call(ana, `/people/${ben.id}`, { role: "viewer", money: false });
  await until("his line ends", () => his.ended);
  await until("she is told", () => hers.said.some((o) => o.type === "people"));
  const back = await watch(ben, place, his.tab);
  await until("back as less", () => hers.here()[0]?.role === "viewer");

  await call(ana, `/people/${ben.id}/remove`, {});
  await until("he is out", () => back.ended && hers.here().length === 0);
  const no = await call(ben, `/live?tab=${his.tab}`, undefined, place);
  assert.deepEqual([no.status, no.body.code], [403, "NOT_SHARED"]);
  hers.close();
});

test("somebody with a great many pages open keeps the newest", async () => {
  const place = await letIn(ana, ben, "viewer");
  const hers = await watch(ana);
  const his: Awaited<ReturnType<typeof watch>>[] = [];
  for (let i = 0; i < 9; i++) his.push(await watch(ben, place));
  await until("the oldest is let go", () => his[0].ended);
  await until("eight of him", () => hers.here().length === 8);
  assert.ok(his.slice(1).every((one) => !one.ended));
  for (const page of [hers, ...his]) page.close();
});

test("a page that is gone before it is let in is never here", async () => {
  const place = `ws-${ana.id}`;
  const hers = await watch(ana);
  await Promise.all(
    Array.from({ length: 30 }, async (_, i) => {
      const stop = new AbortController();
      const gone = fetch(
        `${origin}/api/live?tab=${randomUUID()}&workspace=${place}`,
        { headers: { Cookie: ben.cookie }, signal: stop.signal },
      ).catch(() => {});
      await delay(i);
      stop.abort();
      await gone;
    }),
  );
  // Longer than somebody is waited for.
  await delay(6000);
  assert.deepEqual(hers.here(), []);
  hers.close();
});
