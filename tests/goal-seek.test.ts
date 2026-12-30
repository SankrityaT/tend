import { test } from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import { solveFor } from "../server/goal-seek.js";

/** A commission bill: a rate on a base, rounded, plus GST. */
function bill() {
  const m = new Model("Bill", "en", "UTC", "en");
  m.renameSheet(0, "Bill");
  m.setUserInput(0, 1, 2, "0.006");
  m.setUserInput(0, 2, 2, "2500000");
  m.setUserInput(0, 3, 2, "=ROUND(B1*B2,2)");
  m.setUserInput(0, 4, 2, "=ROUND(B3*0.18,2)");
  m.setUserInput(0, 5, 2, "=B3+B4");
  m.evaluate();
  return m;
}
const at = (row: number) => ({ sheet: 0, row, column: 2 });

test("the rate that brings a bill to a given total, with the workbook left as it was", () => {
  const m = bill();
  try {
    assert.equal(m.getFormattedCellValue(0, 5, 2), "17700");
    const answer = solveFor(m, at(5), 25000, at(1));
    assert.equal(answer.found, true);
    if (!answer.found) return;
    assert.equal(Math.round(answer.result * 100) / 100, 25000);
    assert.ok(Math.abs(answer.value - 0.00847457627) < 1e-9);
    // A shorter rate to type, with what it actually comes out at.
    assert.deepEqual(answer.rounded, { value: 0.008475, result: 25001.25 });
    // Nothing was left behind: the rate and the total are as they were.
    assert.equal(m.getCellContent(0, 1, 2), "0.006");
    assert.equal(m.getFormattedCellValue(0, 5, 2), "17700");
    assert.ok(answer.tries < 20, `took ${answer.tries} tries`);
  } finally {
    m.free();
  }
});

test("a goal already met is said to be met, without changing anything", () => {
  const m = bill();
  try {
    const answer = solveFor(m, at(5), 17700, at(1));
    assert.equal(answer.found, true);
    if (!answer.found) return;
    assert.equal(answer.value, 0.006);
    assert.equal(answer.tries, 1);
  } finally {
    m.free();
  }
});

test("what cannot be solved is said plainly rather than guessed at", () => {
  const m = bill();
  try {
    // A cell that works itself out, a cell that changes nothing, and a
    // target that is not a formula.
    const formula = solveFor(m, at(5), 100, at(3));
    assert.equal(formula.found, false);
    if (!formula.found) assert.match(formula.why, /works its value out/);
    const unrelated = solveFor(m, at(5), 100, { sheet: 0, row: 40, column: 9 });
    assert.equal(unrelated.found, false);
    if (!unrelated.found) assert.match(unrelated.why, /does not move/);
    const typed = solveFor(m, at(2), 100, at(1));
    assert.equal(typed.found, false);
    if (!typed.found) assert.match(typed.why, /holds a typed value/);
    assert.equal(m.getCellContent(0, 1, 2), "0.006");
  } finally {
    m.free();
  }
});

test("a goal no value can reach is refused, with the closest it came", () => {
  const m = new Model("Quote", "en", "UTC", "en");
  try {
    m.setUserInput(0, 1, 1, "4");
    // A square: never negative, whatever the cell holds.
    m.setUserInput(0, 2, 1, "=A1*A1");
    m.evaluate();
    const answer = solveFor(m, { sheet: 0, row: 2, column: 1 }, -25, {
      sheet: 0,
      row: 1,
      column: 1,
    });
    assert.equal(answer.found, false);
    if (!answer.found) assert.match(answer.why, /No value of that cell/);
    assert.equal(m.getCellContent(0, 1, 1), "4");
  } finally {
    m.free();
  }
});

test("it works through a chain across sheets", () => {
  const m = new Model("Quote", "en", "UTC", "en");
  try {
    m.renameSheet(0, "Quote");
    m.newSheet();
    m.renameSheet(1, "Summary");
    m.setUserInput(0, 1, 1, "100");
    m.setUserInput(0, 2, 1, "=A1*12");
    m.setUserInput(1, 1, 1, "=Quote!A2*1.18");
    m.evaluate();
    const answer = solveFor(m, { sheet: 1, row: 1, column: 1 }, 2832, {
      sheet: 0,
      row: 1,
      column: 1,
    });
    assert.equal(answer.found, true);
    if (answer.found) assert.equal(answer.value, 200);
  } finally {
    m.free();
  }
});
