import test from "node:test";
import assert from "node:assert/strict";
import { Model, encode } from "../server/calculation.js";
import { mergeLines, noLock, type Lock } from "../server/sync.js";
import { lockOf, signOff } from "../server/closing.js";
import { newState } from "../server/domain.js";
import type { Feedline } from "../server/feeds.js";

/**
 * A month somebody has signed for cannot be changed by something running
 * at three in the morning with nobody to tell. That is the whole rule.
 *
 * The hard part is not refusing. It is refusing only what would actually
 * change something: these feeds re-read their whole window on every run,
 * so a gate that refused every line aimed at a closed month would invent
 * thousands of refusals describing changes that are not changes, and
 * break the promise that asking twice is free.
 */

const line = (over: Partial<Feedline> & { lineId: string }): Feedline => ({
  occurredAt: "",
  businessDate: "",
  reference: "",
  description: "",
  party: "",
  gross: null,
  fee: null,
  net: null,
  tax: null,
  currency: "GBP",
  settlementId: "",
  tender: "",
  status: "",
  rest: {},
  ...over,
});
const entry = (id: string, amount: number, date: string, over = {}) =>
  line({
    lineId: id,
    businessDate: date,
    description: "SQUARE INC",
    gross: amount,
    net: amount,
    ...over,
  });

/** A workbook with April on it, and April signed off. */
function signedApril() {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    entry("b1", 500, "2026-04-10"),
    entry("b2", 700, "2026-04-20"),
  ]);
  mergeLines(m, "Square", [
    entry("po_1", 500, "2026-04-09", {
      description: "Square deposit",
      settlementId: "po_1",
    }),
  ]);
  mergeLines(m, "May", [entry("m1", 90, "2026-05-04")]);
  const s = newState();
  s.importedWorkbook = encode(m);
  s.rules.owner = "Morgan Reyes";
  signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-05-02T09:00:00.000Z",
  );
  return { m, lock: lockOf(s), state: s };
}
const cellOn = (m: Model, sheet: string, row: number, heading: string) => {
  const at = m.getWorksheetsProperties().findIndex((p) => p.name === sheet);
  for (let c = 1; c <= 24; c++)
    if (m.getFormattedCellValue(at, 1, c).trim() === heading)
      return m.getFormattedCellValue(at, row, c);
  return "";
};

test("with nothing closed, a lock costs nothing and refuses nothing", () => {
  const m = new Model("w", "en", "UTC", "en");
  const out = mergeLines(
    m,
    "Bank",
    [entry("b1", 500, "2026-04-10")],
    [],
    lockOf(newState()),
  );
  assert.equal(out.added, 1);
  assert.deepEqual(out.held, []);
  m.free();
});

test("asking again for a signed month is free, and is not a refusal", () => {
  const { m, lock } = signedApril();
  // Exactly what the feed sends every hour: the same window, unchanged.
  const out = mergeLines(m, "Bank", [entry("b1", 500, "2026-04-10")], [], lock);
  assert.deepEqual(
    { held: out.held.length, again: out.again, changed: out.changed },
    { held: 0, again: 1, changed: 0 },
    "a line that would change nothing is not held back",
  );
  m.free();
});

test("a signed line restated at a different amount is held, and the row does not move", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(m, "Bank", [entry("b1", 480, "2026-04-10")], [], lock);
  assert.equal(out.held.length, 1);
  assert.equal(out.changed, 0);
  assert.equal(out.held[0].kind, "restated");
  assert.equal(out.held[0].period, "2026-04");
  assert.match(out.held[0].says, /signed off by Morgan Reyes/);
  assert.equal(
    cellOn(m, "Bank", 2, "Net"),
    "500.00",
    "the signed figure stands",
  );
  assert.ok(out.held[0].line, "and the line is kept whole, to apply later");
  m.free();
});

test("a line backdated into a signed month is held rather than appended", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(
    m,
    "Bank",
    [entry("late", 63.4, "2026-04-28")],
    [],
    lock,
  );
  assert.equal(out.added, 0);
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0].kind, "new");
  assert.match(out.held[0].says, /dated 2026-04-28/);
  assert.equal(cellOn(m, "Bank", 4, "Feed id"), "", "nothing was appended");
  m.free();
});

test("a line in an open month still lands, in the same run", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(
    m,
    "Bank",
    [entry("late", 63.4, "2026-04-28"), entry("b9", 20, "2026-05-06")],
    [],
    lock,
  );
  assert.equal(out.added, 1, "May is not April");
  assert.equal(out.held.length, 1);
  assert.equal(cellOn(m, "Bank", 4, "Feed id"), "b9");
  m.free();
});

test("a restatement cannot drag a row out of a signed month", () => {
  const { m, lock } = signedApril();
  // Same id, now dated in May: it would leave April, changing what was
  // signed just as surely as changing its amount.
  const out = mergeLines(m, "Bank", [entry("b1", 500, "2026-05-01")], [], lock);
  assert.equal(out.held.length, 1);
  assert.equal(cellOn(m, "Bank", 2, "Date"), "2026-04-10");
  m.free();
});

test("a restatement cannot drop a row into a signed month either", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(m, "May", [entry("m1", 90, "2026-04-15")], [], lock);
  assert.equal(out.held.length, 1);
  assert.equal(cellOn(m, "May", 2, "Date"), "2026-05-04");
  m.free();
});

test("something learned late about a signed sale is held, wherever that sale lives", () => {
  const { m, lock } = signedApril();
  // The Square deposits feed annotating an April sale on the Bank sheet:
  // it carries no date of its own, so only the stored one can refuse it.
  const out = mergeLines(
    m,
    "Square deposits",
    [
      {
        ...entry("b1", 500, ""),
        onlyWhereKnown: true,
        fee: 1.2,
        businessDate: "",
      },
    ],
    [],
    lock,
  );
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0].kind, "annotation");
  assert.equal(cellOn(m, "Bank", 2, "Fee"), "", "the signed row is untouched");
  m.free();
});

test("a withdrawal from a signed month leaves the row exactly as signed", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(m, "Bank", [], ["b1"], lock);
  assert.equal(out.gone, 0);
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0].kind, "withdrawal");
  assert.match(out.held[0].says, /left exactly as it was signed/);
  // Not deleted, and not marked either: a marker would be an unattended
  // write into a signed month that nothing would notice.
  assert.equal(cellOn(m, "Bank", 2, "Feed id"), "b1");
  assert.equal(cellOn(m, "Bank", 2, "Net"), "500.00");
  assert.equal(cellOn(m, "Bank", 2, "Status"), "");
  m.free();
});

test("a refused line leaves no new column behind it", () => {
  const { m, lock } = signedApril();
  const out = mergeLines(
    m,
    "Bank",
    [entry("b1", 500, "2026-04-10", { rest: { Category: "Food" } })],
    [],
    lock,
  );
  assert.equal(out.held.length, 1);
  const at = m.getWorksheetsProperties().findIndex((p) => p.name === "Bank");
  for (let c = 1; c <= 24; c++)
    assert.notEqual(
      m.getFormattedCellValue(at, 1, c).trim(),
      "Category",
      "a fully refused run must not change the sheet at all",
    );
  m.free();
});

test("reopening the month lets the same line through", () => {
  const { m, state } = signedApril();
  state.closes![0].reopenedAt = "2026-05-06T09:00:00.000Z";
  const out = mergeLines(
    m,
    "Bank",
    [entry("b1", 480, "2026-04-10")],
    [],
    lockOf(state),
  );
  assert.equal(out.held.length, 0);
  assert.equal(out.changed, 1);
  assert.equal(cellOn(m, "Bank", 2, "Net"), "480.00");
  m.free();
});

test("formatting the Date column does not let a write past the lock", () => {
  const { m, lock } = signedApril();
  const at = m.getWorksheetsProperties().findIndex((p) => p.name === "Bank");
  let dateCol = 0;
  for (let c = 1; c <= 24; c++)
    if (m.getFormattedCellValue(at, 1, c).trim() === "Date") dateCol = c;
  m.updateRangeStyle(
    { sheet: at, row: 2, column: dateCol, width: 1, height: 10 },
    "num_fmt",
    "dd/mm/yyyy",
  );
  m.evaluate();
  const out = mergeLines(m, "Bank", [entry("b1", 480, "2026-04-10")], [], lock);
  assert.equal(
    out.held.length,
    1,
    "which month a row is in must not depend on how its date looks",
  );
  m.free();
});

test("noLock is the explicit way to say nothing is closed", () => {
  const lock: Lock = noLock;
  assert.equal(lock.any, false);
  assert.equal(lock.on("2026-04-10"), null);
});
