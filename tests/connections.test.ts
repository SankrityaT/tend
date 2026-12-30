import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestScope } from "../server/context.js";
import { decode } from "../server/calculation.js";
import { getState, migrate, mutate, pool } from "../server/store.js";
import {
  addConnection,
  getConnection,
  listConnections,
  migrateConnections,
  removeConnection,
} from "../server/connections.js";
import { syncConnection } from "../server/sync-run.js";
import type { Wire } from "../server/feeds.js";
import { aboutItself } from "./provider-fixture.js";

/**
 * The parts that only exist once there is a database under them: that a
 * key really is unreadable in the table, that a cursor survives a run and
 * is not moved by a failed one, and that what a feed brought is in the
 * workbook afterwards rather than in memory somewhere.
 */

const ids: string[] = [];
after(async () => {
  for (const id of ids)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

/** A workspace of its own, with a workbook for lines to land in. */
async function workspace() {
  await migrate();
  await migrateConnections();
  const id = "test-" + randomUUID();
  ids.push(id);
  const state = await getState(id);
  await mutate(
    state.revision,
    (s) => {
      // The lines land in the owner's own workbook, so there has to be one.
      s.importedWorkbook = s.workbook;
    },
    id,
  );
  return id;
}

const payment = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  created_at: "2026-04-15T10:30:00.000Z",
  total_money: { amount: 1400, currency: "GBP" },
  processing_fee: [{ amount_money: { amount: 41, currency: "GBP" } }],
  status: "COMPLETED",
  source_type: "CARD",
  location_id: "L1",
  ...over,
});
const serving = (pages: unknown[]): Wire => {
  let n = 0;
  return async (url) => {
    // Asked about itself, a provider answers without costing a page.
    const itself = aboutItself(url);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(itself ?? pages[Math.min(n++, pages.length - 1)]),
    };
  };
};
const failing: Wire = async () => ({
  ok: false,
  status: 402,
  headers: { get: () => null },
  text: async () => JSON.stringify({ errors: [{ detail: "Card off" }] }),
});

const sheetNamed = (bytes: string, name: string) => {
  const m = decode(bytes);
  const sheet = m.getWorksheetsProperties().findIndex((p) => p.name === name);
  const rows: string[][] = [];
  if (sheet >= 0)
    for (let r = 1; r <= 20; r++) {
      const row: string[] = [];
      for (let c = 1; c <= 20; c++)
        row.push(m.getFormattedCellValue(sheet, r, c));
      if (row.some(Boolean)) rows.push(row);
    }
  m.free();
  return rows;
};

test("a stored key cannot be read back out of the table or the API", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Alder Court till",
      credential: { token: "EAAAsecretvalue7788", environment: "production" },
      sheet: "Square",
      every: 60,
    });
    // Not in what is handed back.
    assert.equal(made.fingerprint, "ends 7788");
    assert.ok(!JSON.stringify(made).includes("EAAAsecretvalue"));
    assert.deepEqual(made.open, { environment: "production" });

    // Not in the table either, in any column.
    const { rows } = await pool.query(
      "SELECT * FROM tend_connections WHERE id=$1",
      [made.id],
    );
    assert.ok(
      !JSON.stringify(rows[0]).includes("EAAAsecretvalue"),
      "the key must not be stored in a form anyone reading the table could use",
    );

    const listed = await listConnections();
    assert.equal(listed.length, 1);
    assert.ok(!JSON.stringify(listed).includes("EAAAsecretvalue"));
  });
});

test("the same feed cannot be connected twice into the same workspace", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const one = {
      feed: "stripe",
      label: "Stripe",
      credential: { key: "rk_live_aaaa1111" },
      sheet: "Stripe",
      every: 60,
    };
    await addConnection(one);
    await assert.rejects(
      () => addConnection(one),
      // Connecting twice would double every line it brought.
      /duplicate key|already/i,
    );
  });
});

test("what a feed brings is in the workbook, and the cursor remembers where it got to", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234", environment: "production" },
      sheet: "Square",
      every: 0,
    });
    const wire = serving([
      { payments: [payment("p1"), payment("p2")] },
      { payments: [] },
    ]);
    const first = await syncConnection(made.id, wire);
    assert.equal(first.added, 2);
    assert.equal(first.sheet, "Square");

    const state = await getState(id);
    const rows = sheetNamed(state.importedWorkbook!, "Square");
    assert.equal(rows.length, 3, "a heading row and the two payments");
    assert.ok(rows[1].includes("p1"), "the provider's own id is on the row");
    assert.ok(
      rows.some((row) => row.includes("13.59")),
      "the net was worked out",
    );

    // The cursor moved to the last line taken, and the run is recorded.
    const after = await getConnection(made.id);
    assert.equal(after?.cursor.at, "2026-04-15T10:30:00.000Z");
    assert.equal(after?.status, "ready");
    assert.equal(after?.lastAdded, 2);
    assert.ok(after?.lastAt);
    assert.equal(after?.error, null);

    // The workbook moved on, and the activity says who did it.
    assert.ok(state.revision > 1);
    assert.match(
      state.activity[0].action,
      /Square sales: 2 new on Square/,
      "the owner can see what arrived and where it went",
    );
  });
});

test("running again brings the same lines back without adding them again", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await syncConnection(made.id, serving([{ payments: [payment("p1")] }]));
    const revision = (await getState(id)).revision;
    // The same window again, as an overlapping cursor would fetch.
    const second = await syncConnection(
      made.id,
      serving([{ payments: [payment("p1")] }]),
    );
    assert.deepEqual(
      { added: second.added, again: second.again },
      { added: 0, again: 1 },
    );
    const state = await getState(id);
    assert.equal(
      sheetNamed(state.importedWorkbook!, "Square").length,
      2,
      "still one payment",
    );
    assert.equal(
      state.revision,
      revision,
      "nothing changed, so the workbook was not rewritten",
    );
  });
});

test("a run that fails leaves the cursor where it was and says why", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await syncConnection(made.id, serving([{ payments: [payment("p1")] }]));
    const moved = (await getConnection(made.id))!.cursor;

    await assert.rejects(() => syncConnection(made.id, failing), /Card off/);
    const after = await getConnection(made.id);
    assert.equal(after?.status, "failed");
    assert.match(after!.error!, /Card off/);
    assert.deepEqual(
      after?.cursor,
      moved,
      "a failed run must not step over what it did not read",
    );
    // And it can be run again afterwards: failing does not lock it shut.
    const again = await syncConnection(
      made.id,
      serving([{ payments: [payment("p2")] }]),
    );
    assert.equal(again.added, 1);
    assert.equal((await getConnection(made.id))?.status, "ready");
  });
});

test("an error never carries the key into the record of what went wrong", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const token = "EAAAveryseCRET9999";
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token },
      sheet: "Square",
      every: 0,
    });
    const leaky: Wire = async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ errors: [{ detail: `Bad token ${token}` }] }),
    });
    await assert.rejects(() => syncConnection(made.id, leaky));
    const after = await getConnection(made.id);
    assert.ok(
      !after!.error!.includes(token),
      "a key must not end up stored in an error message",
    );
    assert.match(after!.error!, /\(the key\)/);
  });
});

test("removing a connection takes the key with it and leaves the lines", async () => {
  const id = await workspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await syncConnection(made.id, serving([{ payments: [payment("p1")] }]));
    await removeConnection(made.id);
    assert.deepEqual(await listConnections(), []);
    const { rows } = await pool.query(
      "SELECT count(*) n FROM tend_connections WHERE id=$1",
      [made.id],
    );
    assert.equal(rows[0].n, "0");
    // What it already brought in is the owner's, and stays.
    const state = await getState(id);
    assert.equal(sheetNamed(state.importedWorkbook!, "Square").length, 2);
  });
});
