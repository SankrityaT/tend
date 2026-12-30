import assert from "node:assert/strict";
import test from "node:test";
import { CAME_ALONG, leftBehind, stayed } from "../server/came-along.js";

test("what was left behind is told apart from what is always kept", () => {
  const notes = [
    stayed("Charts"),
    "The sheet Rates was hidden in Excel, and can be seen here.",
    CAME_ALONG,
  ];
  assert.deepEqual(leftBehind(notes), notes.slice(0, 2));
  assert.equal(notes[0], "Charts stayed in the file you brought.");
  // How a bank file was read is not something it lost.
  assert.deepEqual(
    leftBehind(["Read as a Square deposits report: 12 rows."]),
    [],
  );
  // Workbooks brought in before this was worded so still say the old thing.
  assert.deepEqual(
    leftBehind([
      "Values, formulas, number formats, fonts and typefaces, fills, borders, alignment, conditional formatting, entry rules, merged cells and sizes carry over; workbook metadata may be omitted.",
    ]),
    [],
  );
});
