import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createWorkbook } from "../server/create-workbook.js";
import { decode, encode } from "../server/calculation.js";
import { event, type State } from "../server/domain.js";
import { requestScope } from "../server/context.js";
import {
  archiveWorkspace,
  getState,
  inside,
  migrate,
  mutate,
  pool,
  updateMemoryState,
} from "../server/store.js";
import {
  BY_HAND,
  doerFor,
  goBackTo,
  KEEP,
  listVersions,
  openVersion,
  saying,
  together,
  versionBytes,
  type Doer,
} from "../server/versions.js";
import {
  addConnection,
  getConnection,
  migrateConnections,
  release,
} from "../server/connections.js";
import { letGoOfWorkbook } from "../server/let-go.js";

const used: string[] = [];
before(async () => {
  await migrate();
  await migrateConnections();
});
after(async () => {
  for (const id of used)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

async function inWorkspace(run: (id: string) => Promise<void>) {
  const id = `ws-versions-test-${randomUUID()}`;
  used.push(id);
  await requestScope.run(
    { id, userId: "fictional-versions-owner", sample: false },
    async () => {
      await getState();
      await run(id);
    },
  );
}
const start = async () =>
  mutate((await getState()).revision, (s, db) =>
    createWorkbook(s, db, "Till book"),
  );
/** Type something into A1, the way saving the sheet does. */
async function type(
  value: string,
  how: { action?: string; doer?: Doer; at?: [number, number] } = {},
) {
  const [row, col] = how.at ?? [1, 1];
  return mutate((await getState()).revision, (s) => {
    const m = decode(s.importedWorkbook!);
    try {
      m.setUserInput(0, row, col, value);
      m.evaluate();
      s.importedWorkbook = encode(m);
    } finally {
      m.free();
    }
    event(s, how.action ?? BY_HAND);
    return how.doer;
  });
}
/** What is in A1 of a workbook. */
function a1(bytes: string) {
  const m = decode(bytes);
  try {
    return m.getFormattedCellValue(0, 1, 1);
  } finally {
    m.free();
  }
}
/** Make every version so far look as if it were saved a while ago. */
const later = (id: string) =>
  pool.query(
    "UPDATE tend_versions SET began_at=began_at-interval '1 hour' WHERE workspace_id=$1",
    [id],
  );
const versions = async (id: string) => listVersions(pool, id, await getState());

test("a change keeps how the workbook was, and going back brings back exactly that", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("Monday");
    const monday = (await getState()).importedWorkbook!;
    await later(id);
    await type("Tuesday");

    const list = await versions(id);
    assert.deepEqual(
      list.map((one) => [one.says, one.current, one.first]),
      [
        ["Edited by hand", true, false],
        ["Edited by hand", false, false],
        ["Started empty", false, true],
      ],
    );

    const found = await versionBytes(pool, id, await getState(), list[1].id);
    assert.equal(a1(found.workbook), "Monday");
    assert.equal(found.workbook, monday, "the very same bytes, not a likeness");

    // Going back is a change like any other, so it can be gone back on.
    await mutate((await getState()).revision, (s) => {
      s.importedWorkbook = found.workbook;
      event(s, `Went back to an earlier version: ${found.version.says}`);
    });
    const after = await versions(id);
    assert.equal(after.length, 4);
    assert.equal(a1((await getState()).importedWorkbook!), "Monday");
    assert.equal(
      after[0].says,
      "Went back to an earlier version: Edited by hand",
    );
    // Two versions now hold the same thing. Only the newest is "now".
    assert.deepEqual(
      after.map((one) => one.current),
      [true, false, false, false],
    );
    const tuesday = await versionBytes(pool, id, await getState(), after[1].id);
    assert.equal(a1(tuesday.workbook), "Tuesday");
  });
});

test("saves by hand in one sitting are one version, and an agent's work is never folded into them", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("1");
    await type("2");
    await type("3");
    assert.equal((await versions(id)).length, 2, "the start, and one sitting");
    assert.equal(a1((await getState()).importedWorkbook!), "3");

    await type("4", {
      action: "Approved Fin's work: Fixed the overtime column",
      doer: { agent: "fin", name: "Fin" },
    });
    await type("5");
    await type("6");
    const list = await versions(id);
    assert.deepEqual(
      list.map((one) => [one.says, one.doer]),
      [
        ["Edited by hand", null],
        ["Fixed the overtime column", { agent: "fin", name: "Fin" }],
        ["Edited by hand", null],
        ["Started empty", null],
      ],
    );
    assert.equal(
      a1((await versionBytes(pool, id, await getState(), list[1].id)).workbook),
      "4",
      "what the agent left is still there on its own",
    );

    await later(id);
    await type("7");
    assert.equal((await versions(id)).length, 5, "a new sitting is a new one");
  });
});

test("only a changed workbook makes a version", async () => {
  await inWorkspace(async (id) => {
    await start();
    const before = (await versions(id)).length;
    await mutate((await getState()).revision, (s) => {
      s.paused = true;
      event(s, "Paused all workspace agents");
    });
    await updateMemoryState((s) => {
      s.importedName = "Till book 2026";
    });
    // Saved again with nothing different in it.
    await mutate((await getState()).revision, (s) => {
      event(s, BY_HAND);
    });
    assert.equal((await versions(id)).length, before);
  });
});

test("a workbook that was here before versions were keeps how it was at the first change", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("Before");
    await pool.query("DELETE FROM tend_versions WHERE workspace_id=$1", [id]);
    await later(id);
    await type("After");
    const list = await versions(id);
    assert.equal(list.length, 2);
    assert.equal(
      a1((await versionBytes(pool, id, await getState(), list[1].id)).workbook),
      "Before",
    );
    assert.equal(list[1].first, true);
  });
});

test("looking at a version says what it changed and what came after it", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("Rent");
    await later(id);
    await type("1200", { at: [1, 2] });
    await later(id);
    await type("1450", { at: [1, 2] });
    const list = await versions(id);
    const middle = await openVersion(pool, id, await getState(), list[1].id);
    assert.deepEqual(middle.did?.sheets[0].cells, [
      { at: "Sheet1!B1", was: "", now: "1200" },
    ]);
    assert.deepEqual(middle.since?.sheets[0].cells, [
      { at: "Sheet1!B1", was: "1200", now: "1450" },
    ]);
    const newest = await openVersion(pool, id, await getState(), list[0].id);
    assert.equal(newest.since, null, "nothing has happened since now");
    const oldest = await openVersion(pool, id, await getState(), list[3].id);
    assert.equal(oldest.did, null, "nothing came before the first");
    assert.equal(oldest.first, true);
  });
});

test("another workspace, or another workbook, cannot open a version by its id", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("Private");
    const mine = await versions(id);
    await inWorkspace(async (other) => {
      await start();
      await assert.rejects(
        versionBytes(pool, other, await getState(), mine[0].id),
        /no longer kept/,
      );
    });
    // A different workbook in the same workspace starts its own history.
    await mutate((await getState()).revision, (s, db) =>
      createWorkbook(s, db, "Something else"),
    );
    assert.equal((await versions(id)).length, 1);
    await assert.rejects(
      versionBytes(pool, id, await getState(), mine[0].id),
      /no longer kept/,
    );
  });
});

test("the history follows a workbook into the archive and out again", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("Kept");
    const before = await versions(id);
    let archive = "";
    await mutate((await getState()).revision, async (s, db) => {
      archive = (await archiveWorkspace(db, s, "independent"))!;
    });
    await mutate((await getState()).revision, (s, db) =>
      createWorkbook(s, db, "In between"),
    );
    const { rows } = await pool.query(
      "SELECT state FROM tend_workbook_archives WHERE id=$1",
      [archive],
    );
    const put = rows[0].state as State;
    await mutate((await getState()).revision, (s) => {
      s.importedWorkbook = put.workbook;
      s.importedName = put.archivedName ?? null;
      s.importedAt = put.lastSourceImportAt ?? null;
      s.independentOrigin = put.independentOrigin;
      s.independentCreatedAt = put.independentCreatedAt;
      event(s, "Opened an archived workbook as an independent editable copy");
    });
    assert.deepEqual(
      (await versions(id)).map((one) => one.id),
      before.map((one) => one.id),
      "the same versions, and no new one for having been away",
    );
  });
});

test("the oldest go when there are too many, and the first one never does", async () => {
  await inWorkspace(async (id) => {
    await start();
    const first = (await versions(id))[0].id;
    // Put there directly: eighty real edits would say nothing more.
    await pool.query(
      `INSERT INTO tend_versions(id,workspace_id,book,mark,revision,action,workbook,size_bytes)
       SELECT gen_random_uuid(),workspace_id,book,'mark-'||n,n,'Edited',workbook,size_bytes
       FROM tend_versions, generate_series(1,$2) n WHERE id=$1`,
      [first, KEEP + 5],
    );
    await type("One more");
    const list = await versions(id);
    assert.equal(list.length, KEEP + 1);
    assert.equal(list.at(-1)!.id, first);
    assert.equal(list[0].says, "Edited by hand");
  });
});

test("a version is named for what was done, in the owner's words", () => {
  const fin: Doer = { agent: "fin", name: "Fin" };
  assert.equal(
    saying("Approved Fin's edit to ISP!H20", fin),
    "Changed ISP!H20",
  );
  assert.equal(
    saying("Approved Fin's Totals by month", fin),
    "Totals by month",
  );
  assert.equal(
    saying("Stripe payments: 12 new on Payments", { feed: "Stripe" }),
    "12 new on Payments",
  );
  assert.equal(
    saying("Imported independent workbook: March bill.xlsx", null),
    "Brought in March bill.xlsx",
  );
  assert.equal(
    saying(
      'Wrote the "Project costs" starter structure into Costs after your approval',
      null,
    ),
    "Started from Project costs",
  );
  assert.equal(
    saying("Brought in april.ofx: Current account, beside what was here", null),
    "Brought in april.ofx: Current account, beside what was here",
  );
});

test("a file is only inside a folder if it really is, however the path is spelled", () => {
  const root = resolve(".data/originals");
  assert.equal(inside(root, join(root, "0b7f")), true);
  assert.equal(inside(".data/originals", ".data/originals/0b7f"), true);
  assert.equal(inside(root, root), false);
  assert.equal(inside(root, resolve(".data/auth-secret")), false);
  assert.equal(inside(root, join(root, "..", "auth-secret")), false);
  assert.equal(inside(root, root + "-elsewhere"), false);
  assert.equal(inside(root, join(root, "..0b7f")), true);
});

/** A connected account whose last run got as far as `to`. */
const reached = (id: string, to: string, from?: string) =>
  release(id, {
    cursor: { token: to },
    ...(from ? { from: { token: from } } : {}),
    added: 1,
    again: 0,
    took: 5,
    error: null,
  });
const cursorOf = async (id: string) => (await getConnection(id))!.cursor;
const goBack = async (id: string, version: string) =>
  mutate((await getState()).revision, async (s, db) => {
    const gone = await goBackTo(db, id, s, version);
    s.importedWorkbook = gone.workbook;
    event(s, `Went back to an earlier version: ${gone.version.says}`);
  });
const payments: Doer = { feed: "Stripe payments" };

test("a connected account asks again for what an earlier version does not have", async () => {
  await inWorkspace(async (id) => {
    await start();
    const account = await addConnection({
      feed: "stripe",
      label: "Stripe payments",
      credential: { key: "rk_test_fictional_000000000000" },
      sheet: "Payments",
      every: 0,
    });
    await reached(account.id, "monday");
    await later(id);
    await type("Monday's takings", {
      action: "Stripe payments: 3 new on Payments",
      doer: payments,
    });
    const monday = (await versions(id))[0];
    await reached(account.id, "thursday");
    await later(id);
    await type("a slip on Thursday");

    await goBack(id, monday.id);
    assert.deepEqual(
      await cursorOf(account.id),
      { token: "monday" },
      "or Tuesday to Thursday would be missing for good",
    );

    // Taken back, it goes on from where that one had got to instead.
    const [, thursday] = await versions(id);
    assert.equal(thursday.says, "Edited by hand");
    await goBack(id, thursday.id);
    assert.deepEqual(await cursorOf(account.id), { token: "thursday" });
  });
});

test("a run that was already going when somebody went back does not carry on from where it was", async () => {
  await inWorkspace(async (id) => {
    await start();
    const account = await addConnection({
      feed: "stripe",
      label: "Stripe payments",
      credential: { key: "rk_test_fictional_000000000000" },
      sheet: "Payments",
      every: 0,
    });
    await reached(account.id, "monday");
    await later(id);
    await type("Monday");
    const monday = (await versions(id))[0];
    await reached(account.id, "thursday");
    await later(id);
    await type("Thursday");
    // The run began at Thursday, and somebody went back while it was away.
    await goBack(id, monday.id);
    await reached(account.id, "friday", "thursday");
    assert.deepEqual(await cursorOf(account.id), { token: "monday" });
    // The next one begins where things stand, and may move them on.
    await reached(account.id, "friday", "monday");
    assert.deepEqual(await cursorOf(account.id), { token: "friday" });
  });
});

test("an account that brings something every hour is one version a day, not twenty-four", async () => {
  await inWorkspace(async (id) => {
    await start();
    await type("by hand");
    for (const [i, action] of [
      "Stripe payments: 3 new on Payments",
      "Stripe payments: 2 new, 1 changed on Payments",
      "Stripe payments: 1 new on Payments",
    ].entries())
      await type(`run ${i}`, { action, doer: payments });
    assert.deepEqual(
      (await versions(id)).map((one) => one.says),
      ["6 new, 1 changed on Payments", "Edited by hand", "Started empty"],
    );
    // Somebody else in between ends it, and so does the next day.
    await type("by hand again");
    await type("run 4", {
      action: "Stripe payments: 1 new on Payments",
      doer: payments,
    });
    await pool.query(
      "UPDATE tend_versions SET began_at=began_at-interval '25 hours' WHERE workspace_id=$1",
      [id],
    );
    await type("run 5", {
      action: "Stripe payments: 4 new on Payments",
      doer: payments,
    });
    assert.deepEqual(
      (await versions(id)).slice(0, 4).map((one) => one.says),
      [
        "4 new on Payments",
        "1 new on Payments",
        "Edited by hand",
        "6 new, 1 changed on Payments",
      ],
    );
  });
});

test("two runs are only told as one when they are about the same thing", () => {
  const a = "Square sales: 2 new on Sales";
  assert.equal(
    together(a, "Square sales: 1 new, 2 withdrawn on Sales"),
    "Square sales: 3 new, 2 withdrawn on Sales",
  );
  const elsewhere = "Square sales: 1 new on Till";
  assert.equal(together(a, elsewhere), elsewhere);
  assert.equal(together("Something else", a), a);
});

test("how a workbook was when it was brought in outlives the workbook that takes its place", async () => {
  await inWorkspace(async (id) => {
    await start();
    for (let n = 0; n < 3; n++) {
      await later(id);
      await type(`old ${n}`);
    }
    // As many again as are kept, without making each of them the slow way.
    await pool.query(
      `INSERT INTO tend_versions(id,workspace_id,book,mark,revision,action,workbook,size_bytes)
       SELECT gen_random_uuid(),workspace_id,book,mark||n,revision,action,workbook,size_bytes
       FROM tend_versions, generate_series(1,$2::int) n
       WHERE workspace_id=$1 AND seq=(SELECT max(seq) FROM tend_versions WHERE workspace_id=$1)`,
      [id, KEEP],
    );
    const first = (await versions(id)).at(-1)!;
    assert.equal(first.first, true);
    await start();
    await later(id);
    await type("in the new one");
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM tend_versions WHERE workspace_id=$1 AND id=$2",
      [id, first.id],
    );
    assert.equal(rows[0].n, 1);
    // Only deleting that workbook for good lets go of it.
    const kept = await pool.query<{ id: string }>(
      "SELECT id FROM tend_workbook_archives WHERE workspace_id=$1",
      [id],
    );
    await letGoOfWorkbook(kept.rows[0].id);
    assert.equal(
      (await pool.query("SELECT 1 FROM tend_versions WHERE id=$1", [first.id]))
        .rowCount,
      0,
    );
  });
});

test("two people's saves are two versions, and one person's are one", async () => {
  await inWorkspace(async (id) => {
    await start();
    const as = (person: { id: string; name: string } | null, value: number) =>
      requestScope.run(
        {
          id,
          userId: person?.id ?? "fictional-versions-owner",
          sample: false,
          role: person ? "editor" : "owner",
          name: person?.name,
          ownerName: "Ana Fictional",
        },
        async () =>
          mutate((await getState()).revision, (s) => {
            const m = decode(s.importedWorkbook!);
            m.setUserInput(0, 9, 9, String(value));
            s.importedWorkbook = encode(m);
            m.free();
            event(s, BY_HAND);
          }),
      );
    const ben = { id: "ben", name: "Ben Fictional" },
      cal = { id: "cal", name: "Cal Fictional" };
    await as(null, 1);
    const before = (await listVersions(pool, id, await getState())).length;
    await as(ben, 2);
    await as(ben, 3);
    await as(cal, 4);
    await as(null, 5);
    const doers = (await listVersions(pool, id, await getState()))
      .slice(0, 3)
      .map((one) => one.doer);
    assert.deepEqual(doers, [
      null,
      { person: "cal", name: "Cal Fictional" },
      { person: "ben", name: "Ben Fictional" },
    ]);
    assert.equal(
      (await listVersions(pool, id, await getState())).length,
      before + 3,
    );
    // Read by Ben, the owner has a name and he is the one who goes without.
    const reads = { id: "ben", owner: "Ana Fictional" };
    assert.deepEqual(
      doers.map((one) => doerFor(one, reads)),
      [
        { person: "owner", name: "Ana Fictional" },
        { person: "cal", name: "Cal Fictional" },
        null,
      ],
    );
    // A name is only a name: an agent's cannot be borrowed.
    await as({ id: "eve", name: "You" }, 6);
    assert.equal((await getState()).activity[0].by, "eve");
  });
});
