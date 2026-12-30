import test from "node:test";
import assert from "node:assert/strict";
import { Model, decode, encode } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import { compareWorkbooks } from "../server/compare.js";
import type { Feedline } from "../server/feeds.js";

/**
 * The difference that costs money is one figure in a column of similar
 * figures, which is exactly the one an eye slides over. The thing that
 * makes this useful rather than noise is comparing rows by what they
 * are where they know, so an insertion is one line added and not every
 * line below it rewritten.
 */

const L = (o: Partial<Feedline> & { lineId: string }): Feedline => ({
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
  ...o,
});
const entry = (id: string, amount: number, day: string) =>
  L({
    lineId: id,
    businessDate: day,
    description: "SQUARE INC",
    gross: amount,
    net: amount,
  });
const named = { mine: "mine", theirs: "theirs" };

/** The same workbook twice, so a change can be made to one of them. */
function pair(build: (m: Model) => void) {
  const a = new Model("w", "en", "UTC", "en");
  build(a);
  const b = decode(encode(a));
  return { a, b };
}

test("identical workbooks are said to be identical", () => {
  const { a, b } = pair((m) =>
    mergeLines(m, "Bank", [entry("b1", 500, "2026-04-10")]),
  );
  const out = compareWorkbooks(a, b, named);
  assert.deepEqual(out.sheets, []);
  assert.match(out.says[0], /holds the same figures as/);
  a.free();
  b.free();
});

test("a line put in near the top is one line added, not everything below it", () => {
  const { a, b } = pair((m) =>
    mergeLines(m, "Bank", [
      entry("b1", 500, "2026-04-10"),
      entry("b2", 600, "2026-04-11"),
      entry("b3", 700, "2026-04-12"),
    ]),
  );
  // It lands at the bottom of the sheet but is a new line either way.
  mergeLines(b, "Bank", [entry("b0", 100, "2026-04-09")]);
  const out = compareWorkbooks(a, b, named);
  assert.equal(out.sheets.length, 1);
  assert.equal(out.sheets[0].byRow, true);
  assert.equal(out.sheets[0].added, 1);
  assert.equal(out.sheets[0].changed, 0, "nothing else moved");
  assert.deepEqual(out.sheets[0].rowsAdded, ["b0"]);
  assert.match(
    out.says[0],
    /1 line added, compared by the id each line carries/,
  );
  a.free();
  b.free();
});

test("one figure changed is found, and said as was and now", () => {
  const { a, b } = pair((m) =>
    mergeLines(m, "Bank", [
      entry("b1", 500, "2026-04-10"),
      entry("b2", 600, "2026-04-11"),
    ]),
  );
  mergeLines(b, "Bank", [entry("b2", 640, "2026-04-11")]);
  const out = compareWorkbooks(a, b, named);
  assert.equal(out.sheets[0].changed, 2, "the gross and the net both moved");
  const net = out.sheets[0].cells.find((one) => one.was === "600");
  assert.ok(net, JSON.stringify(out.sheets[0].cells));
  assert.equal(net!.now, "640");
  assert.match(net!.at, /^Bank!/);
  a.free();
  b.free();
});

test("a line taken out is a line gone", () => {
  const { a, b } = pair((m) =>
    mergeLines(m, "Bank", [
      entry("b1", 500, "2026-04-10"),
      entry("b2", 600, "2026-04-11"),
    ]),
  );
  mergeLines(b, "Bank", [], ["b2"]);
  const out = compareWorkbooks(a, b, named);
  assert.equal(out.sheets[0].gone, 1);
  assert.deepEqual(out.sheets[0].rowsGone, ["b2"]);
  a.free();
  b.free();
});

test("a sheet with no identity to compare by is compared where things sit", () => {
  const { a, b } = pair((m) => {
    m.setUserInput(0, 1, 1, "Vendor");
    m.setUserInput(0, 2, 1, "Flow Services");
    m.setUserInput(0, 2, 2, "15703");
    m.evaluate();
  });
  b.setUserInput(0, 2, 2, "15903");
  b.evaluate();
  const out = compareWorkbooks(a, b, named);
  assert.equal(out.sheets[0].byRow, false);
  assert.equal(out.sheets[0].changed, 1);
  assert.deepEqual(out.sheets[0].cells, [
    { at: "Sheet1!B2", was: "15703", now: "15903" },
  ]);
  assert.match(out.says[0], /1 cell changed\.$/, "and not said as a line");
  a.free();
  b.free();
});

test("a sheet that came or went is named", () => {
  const { a, b } = pair((m) =>
    mergeLines(m, "Bank", [entry("b1", 500, "2026-04-10")]),
  );
  mergeLines(b, "Adjustments", [entry("j1", 90, "2026-04-30")]);
  const out = compareWorkbooks(a, b, named);
  assert.deepEqual(out.sheetsAdded, ["Adjustments"]);
  assert.match(out.says.join(" "), /Adjustments is new/);
  a.free();
  b.free();
});

test("a great many differences are counted, and a few of them shown", () => {
  const { a, b } = pair((m) =>
    mergeLines(
      m,
      "Bank",
      Array.from({ length: 40 }, (_, i) =>
        entry(
          `b${i}`,
          100 + i,
          `2026-04-${String((i % 28) + 1).padStart(2, "0")}`,
        ),
      ),
    ),
  );
  mergeLines(
    b,
    "Bank",
    Array.from({ length: 40 }, (_, i) =>
      entry(
        `b${i}`,
        900 + i,
        `2026-04-${String((i % 28) + 1).padStart(2, "0")}`,
      ),
    ),
  );
  const out = compareWorkbooks(a, b, named);
  assert.equal(out.sheets[0].changed, 80, "every gross and net");
  assert.equal(
    out.sheets[0].cells.length,
    12,
    "shown, rather than all of them",
  );
  a.free();
  b.free();
});

test("two statements are compared by their own entry ids", () => {
  // The same statement, with one entry inserted near the top. Compared
  // by position this reads as every row below it having changed.
  const of = (rows: string[][]) => {
    const m = new Model("w", "en", "UTC", "en");
    ["Date", "Description", "Amount", "Entry id"].forEach((h, i) =>
      m.setUserInput(0, 1, i + 1, h),
    );
    rows.forEach((row, r) =>
      row.forEach((value, c) => m.setUserInput(0, r + 2, c + 1, value)),
    );
    return m;
  };
  const mine = of([
    ["2026-08-13", "STRIPE PAYMENTS", "1311", "t1"],
    ["2026-08-14", "RENT", "-800", "t2"],
    ["2026-08-22", "TRANSFER", "240", "t3"],
  ]);
  const theirs = of([
    ["2026-08-12", "BANK CHARGE", "-5", "t0"],
    ["2026-08-13", "STRIPE PAYMENTS", "1311", "t1"],
    ["2026-08-14", "RENT", "-800", "t2"],
    ["2026-08-22", "TRANSFER", "240", "t3"],
  ]);
  const out = compareWorkbooks(mine, theirs, {
    mine: "ours",
    theirs: "theirs",
  });
  assert.equal(out.sheets.length, 1);
  assert.equal(out.sheets[0].byRow, true, "it found something to compare by");
  assert.equal(out.sheets[0].added, 1, "one line added, not four changed");
  assert.equal(out.sheets[0].changed, 0);
  assert.deepEqual(out.sheets[0].rowsAdded, ["t0"]);
  mine.free();
  theirs.free();
});
