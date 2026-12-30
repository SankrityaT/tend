import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestScope } from "../server/context.js";
import { Model, decode, encode } from "../server/calculation.js";
import { getState, migrate, mutate, pool } from "../server/store.js";
import { addConnection, migrateConnections } from "../server/connections.js";
import { migrateHeld, heldLines, hold, drainable } from "../server/held.js";
import { mergeLines } from "../server/sync.js";
import { signOff, reopen } from "../server/closing.js";
import { syncConnection } from "../server/sync-run.js";
import type { Wire } from "../server/feeds.js";
import { aboutItself } from "./provider-fixture.js";

/**
 * The cursor moves past a refused line, so the line has to survive
 * somewhere else or it is gone for good. These check that it does, that
 * it is not written into the signed month meanwhile, and that opening
 * the month again is what finally lets it in.
 */

const ids: string[] = [];
after(async () => {
  for (const id of ids)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

const line = (id: string, amount: number, date: string) => ({
  lineId: id,
  occurredAt: "",
  businessDate: date,
  reference: "",
  description: "SQUARE INC",
  party: "",
  gross: amount,
  fee: null,
  net: amount,
  tax: null,
  currency: "GBP",
  settlementId: "",
  tender: "",
  status: "",
  rest: {},
});
const deposit = (id: string, amount: number, date: string) => ({
  ...line(id, amount, date),
  description: "Square deposit",
  settlementId: id,
});

/** A workspace whose April is signed off, with one connection. */
async function signedWorkspace() {
  await migrate();
  await migrateConnections();
  await migrateHeld();
  const id = "test-" + randomUUID();
  ids.push(id);
  const state = await getState(id);
  const m = new Model("Books", "en", "UTC", "en");
  mergeLines(m, "Bank", [line("b1", 500, "2026-04-10")]);
  mergeLines(m, "Square", [deposit("po_1", 500, "2026-04-09")]);
  const bytes = encode(m);
  m.free();
  await mutate(
    state.revision,
    (s) => {
      s.importedWorkbook = bytes;
      s.rules.owner = "Morgan Reyes";
      signOff(
        s,
        "2026-04",
        { bank: ["Bank"] },
        "Morgan Reyes",
        "2026-05-02T09:00:00.000Z",
      );
    },
    id,
  );
  return id;
}

/** A Square that keeps offering a backdated April line. */
const offering = (payments: unknown[]): Wire => {
  let n = 0;
  return async (url) => {
    // Asked about itself, a provider answers without costing a page.
    const itself = aboutItself(url);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(itself ?? (n++ ? { payments: [] } : { payments })),
    };
  };
};
const payment = (id: string, minor: number, at: string) => ({
  id,
  created_at: `${at}T10:00:00.000Z`,
  total_money: { amount: minor, currency: "GBP" },
  processing_fee: [{ amount_money: { amount: 0, currency: "GBP" } }],
  status: "COMPLETED",
  source_type: "CARD",
});
const sheetOf = (bytes: string, name: string) => {
  const m = decode(bytes);
  const at = m.getWorksheetsProperties().findIndex((p) => p.name === name);
  const rows: string[][] = [];
  for (let r = 1; r <= 20 && at >= 0; r++) {
    const row: string[] = [];
    for (let c = 1; c <= 20; c++) row.push(m.getFormattedCellValue(at, r, c));
    if (row.some(Boolean)) rows.push(row);
  }
  m.free();
  return rows;
};

test("a sync into a signed month changes nothing, and what it wanted to do is kept", async () => {
  const id = await signedWorkspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    const before = await getState(id);
    // A payment dated inside signed April turns up now.
    const out = await syncConnection(
      made.id,
      offering([payment("late", 6340, "2026-04-28")]),
    );
    assert.equal(out.added, 0);
    assert.equal(out.held.length, 1);
    assert.match(
      out.notes.join(" "),
      /held back because 2026-04 has been signed/,
    );

    const after = await getState(id);
    assert.equal(
      after.revision,
      before.revision,
      "a run that refused everything must not move the workbook's version",
    );
    assert.equal(after.importedWorkbook, before.importedWorkbook);

    // But the line itself is kept, whole, with what it was going to do.
    const waiting = await heldLines("2026-04");
    assert.equal(waiting.length, 1);
    assert.equal(waiting[0].kind, "new");
    assert.equal(waiting[0].lineId, "late");
    assert.equal(waiting[0].line?.gross, 63.4);
    assert.match(waiting[0].says, /signed off by Morgan Reyes/);

    // The cursor moved on regardless: holding it back would make the
    // feed re-read the same window for ever and never reach anything new.
    const connection = (await import("../server/connections.js")).getConnection;
    const now = await connection(made.id);
    assert.ok(now?.cursor.at, "the cursor advanced past what was refused");
  });
});

test("the same refusal twice is one held line, counted twice", async () => {
  const id = await signedWorkspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await syncConnection(
      made.id,
      offering([payment("late", 6340, "2026-04-28")]),
    );
    await syncConnection(
      made.id,
      offering([payment("late", 6340, "2026-04-28")]),
    );
    const waiting = await heldLines("2026-04");
    assert.equal(waiting.length, 1, "not one per attempt");
    assert.equal(waiting[0].seen, 2);
  });
});

test("opening the month again is what finally lets it in", async () => {
  const id = await signedWorkspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await syncConnection(
      made.id,
      offering([payment("late", 6340, "2026-04-28")]),
    );
    assert.equal((await heldLines()).length, 1);

    // The owner opens April again, having seen what is waiting.
    const state = await getState(id);
    await mutate(
      state.revision,
      (s) => {
        reopen(
          s,
          "2026-04",
          "A payment arrived late",
          "Morgan Reyes",
          "2026-05-06T09:00:00.000Z",
        );
      },
      id,
    );
    // It is drainable now, and the next run applies it.
    assert.equal((await drainable(made.id, () => false)).length, 1);
    const out = await syncConnection(made.id, offering([]));
    assert.equal(out.added, 1, "what was waiting went in");
    assert.match(
      out.notes.join(" "),
      /held back for a month that has since been opened/,
    );
    assert.deepEqual(await heldLines(), [], "and is no longer waiting");

    const rows = sheetOf((await getState(id)).importedWorkbook!, "Square");
    assert.ok(
      rows.some((row) => row.includes("late")),
      "the line is on the sheet",
    );
  });
});

test("what is held is forgotten only once the workbook has taken it", async () => {
  const id = await signedWorkspace();
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: "Till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 0,
    });
    await hold(made.id, [
      {
        period: "2026-04",
        kind: "new",
        lineId: "x1",
        sheet: "Square",
        row: 0,
        says: "held",
        line: line("x1", 10, "2026-04-15"),
      },
    ]);
    // Still closed, so nothing drains and nothing is forgotten.
    const closed = (period: string) => period === "2026-04";
    assert.deepEqual(await drainable(made.id, closed), []);
    assert.equal((await heldLines()).length, 1);
  });
});
