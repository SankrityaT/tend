import { test } from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import { pullIn, removeLines } from "../server/sheet-lines.js";

test("a range that loses its first or last line is pulled in, one that is cut in the middle is left to the engine", () => {
  const ours = (formula: string, at: number, count = 1) =>
    pullIn(formula, "Bill", "Bill", "row", at, count);
  // The engine shifts what it can; these are the two edges it cannot.
  assert.equal(ours("=SUM(C3:C6)", 3), "=SUM(C4:C6)");
  assert.equal(ours("=SUM(C3:C6)", 6), "=SUM(C3:C5)");
  assert.equal(ours("=SUM(C3:C6)", 4), "=SUM(C3:C6)");
  assert.equal(ours("=SUM(C3:C6)", 2), "=SUM(C3:C6)");
  assert.equal(ours("=SUM(C3:C6)", 3, 2), "=SUM(C5:C6)");
  assert.equal(ours("=SUM(C3:C6)", 5, 2), "=SUM(C3:C4)");
  // A range the deletion swallows whole really is gone.
  assert.equal(ours("=SUM(C3:C6)", 3, 4), "=SUM(C3:C6)");
  // Absolute references keep their dollars; other sheets keep their names.
  assert.equal(ours("=SUM($C$3:$C$6)", 6), "=SUM($C$3:$C$5)");
  assert.equal(
    pullIn("=SUM(Bill!C3:C6)", "Summary", "Bill", "row", 6, 1),
    "=SUM(Bill!C3:C5)",
  );
  assert.equal(
    pullIn("=SUM('Q1 bill'!C3:C6)", "Summary", "Q1 bill", "row", 3, 1),
    "=SUM('Q1 bill'!C4:C6)",
  );
  // Another sheet's range is not ours to touch.
  assert.equal(
    pullIn("=SUM(Other!C3:C6)", "Summary", "Bill", "row", 6, 1),
    "=SUM(Other!C3:C6)",
  );
  assert.equal(
    pullIn("=SUM(C3:C6)", "Other", "Bill", "row", 6, 1),
    "=SUM(C3:C6)",
  );
  // Columns work the same way.
  assert.equal(
    pullIn("=SUM(C3:F3)", "Bill", "Bill", "column", 6, 1),
    "=SUM(C3:E3)",
  );
  assert.equal(
    pullIn("=SUM(C3:F3)", "Bill", "Bill", "column", 3, 1),
    "=SUM(D3:F3)",
  );
  // What looks like a range inside a "string" is text, not a reference.
  assert.equal(
    ours('=IF(A1="C3:C6","C3:C6",SUM(C3:C6))', 6),
    '=IF(A1="C3:C6","C3:C6",SUM(C3:C5))',
  );
});

test("removing a row keeps the totals above and below it adding the right cells", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  try {
    m.renameSheet(0, "Bill");
    m.newSheet();
    m.renameSheet(1, "Summary");
    [10, 20, 30, 40].forEach((v, i) => m.setUserInput(0, i + 3, 3, String(v)));
    m.setUserInput(0, 7, 3, "=SUM(C3:C6)");
    m.setUserInput(0, 8, 3, "=AVERAGE(C3:C6)");
    m.setUserInput(1, 1, 1, "=SUM(Bill!C3:C6)");
    m.evaluate();
    // The last line of the block goes: every total follows it down.
    removeLines(m, 0, "row", 6, 1);
    m.evaluate();
    assert.equal(m.getCellContent(0, 6, 3), "=SUM(C3:C5)");
    assert.equal(m.getFormattedCellValue(0, 6, 3), "60");
    assert.equal(m.getFormattedCellValue(0, 7, 3), "20");
    assert.equal(m.getCellContent(1, 1, 1), "=SUM(Bill!C3:C5)");
    assert.equal(m.getFormattedCellValue(1, 1, 1), "60");
    // And the first line: the total is still the total.
    removeLines(m, 0, "row", 3, 1);
    m.evaluate();
    assert.equal(m.getCellContent(0, 5, 3), "=SUM(C3:C4)");
    assert.equal(m.getFormattedCellValue(0, 5, 3), "50");
  } finally {
    m.free();
  }
});
