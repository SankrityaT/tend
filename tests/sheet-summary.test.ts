import { test } from "node:test";
import assert from "node:assert/strict";
import { Model, decode, encode } from "../server/calculation.js";
import { planSummary, type SummaryPlan } from "../server/sheet-summary.js";

/** A month of invoices: a date, a vendor and an amount. */
function ledger(
  vendors = [
    "Flow Services",
    "Benson Ltd",
    "Flow Services",
    "Cole & Sons",
    "Benson Ltd",
  ],
) {
  const m = new Model("Ledger", "en", "UTC", "en");
  m.renameSheet(0, "Ledger");
  ["Date", "Vendor", "Amount"].forEach((h, i) =>
    m.setUserInput(0, 1, i + 1, h),
  );
  const amounts = [15703, 400, 900, 2500, 1200];
  vendors.forEach((vendor, i) => {
    m.setUserInput(0, i + 2, 1, `2026-04-0${i + 1}`);
    m.setUserInput(0, i + 2, 2, vendor);
    m.setUserInput(0, i + 2, 3, String(amounts[i] ?? 100));
  });
  m.evaluate();
  return m;
}

const plan: SummaryPlan = {
  title: "What each vendor billed",
  sheet: "Ledger",
  header_row: 1,
  group_by: "Vendor",
  measures: [{ column: "Amount", fn: "sum" }],
  place: "By vendor",
  descending: false,
};

test("a table is summarised a line per value, in formulas over the rows it came from", () => {
  const m = ledger();
  try {
    const done = planSummary(encode(m), plan);
    assert.equal(done.newSheet, "By vendor");
    assert.equal(done.groups, 3);
    assert.equal(done.rows, 5);
    assert.deepEqual(done.headings, ["Vendor", "Rows", "Total Amount"]);
    assert.deepEqual(done.totals, ["20703"]);
    const after = decode(done.preview);
    try {
      // Formulas, not typed results: the summary follows the rows.
      assert.equal(
        after.getCellContent(1, 2, 3),
        "=SUMIFS(Ledger!$C$2:$C$206,Ledger!$B$2:$B$206,$A2)",
      );
      assert.equal(after.getFormattedCellValue(1, 2, 3), "16603");
      assert.equal(after.getFormattedCellValue(1, 2, 2), "2");
      // Next month's invoice goes under the last one: the summary counts
      // it without being asked again.
      after.setUserInput(0, 7, 2, "Flow Services");
      after.setUserInput(0, 7, 3, "1000");
      after.evaluate();
      assert.equal(after.getFormattedCellValue(1, 2, 3), "17603");
      assert.equal(after.getFormattedCellValue(1, 5, 3), "21703");
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("a summary goes where there is room for it, and never over anything", () => {
  const m = ledger();
  try {
    const bytes = encode(m);
    // Onto the sheet the rows are on, in empty columns beside them.
    const beside = planSummary(bytes, { ...plan, place: "Ledger!E1" });
    assert.equal(beside.newSheet, "");
    assert.equal(beside.range, "Ledger!E1:G5");
    // Over the rows themselves: refused, naming what is in the way.
    assert.throws(
      () => planSummary(bytes, { ...plan, place: "Ledger!A1" }),
      /Ledger!A1 already holds something/,
    );
    assert.throws(
      () => planSummary(bytes, { ...plan, place: "Ledger" }),
      /already a sheet called Ledger/,
    );
    assert.throws(
      () => planSummary(bytes, { ...plan, group_by: "Supplier" }),
      /No column called Supplier/,
    );
  } finally {
    m.free();
  }
});

test("a summary is refused rather than quietly gathering the wrong rows", () => {
  const m = ledger(["A*B", "AxB", "A*B", "Cole & Sons", "Benson Ltd"]);
  try {
    assert.throws(
      () => planSummary(encode(m), plan),
      /\* \? ~ mean "anything"/,
    );
  } finally {
    m.free();
  }
});

test("the largest first, and averages and highests are taken over the rows, not over the lines", () => {
  const m = ledger();
  try {
    const done = planSummary(encode(m), {
      ...plan,
      descending: true,
      measures: [
        { column: "Amount", fn: "sum" },
        { column: "Amount", fn: "average" },
        { column: "Amount", fn: "max" },
      ],
    });
    assert.deepEqual(
      done.shown.map((line) => line.key),
      ["Flow Services", "Cole & Sons", "Benson Ltd"],
    );
    assert.deepEqual(
      done.shown.map((line) => line.rows),
      [2, 1, 2],
    );
    const after = decode(done.preview);
    try {
      // The average of the whole column, not the average of three lines.
      assert.equal(
        after.getCellContent(1, 5, 4),
        '=AVERAGEIFS(Ledger!$C$2:$C$206,Ledger!$B$2:$B$206,"<>")',
      );
      assert.equal(
        after.getCellContent(1, 5, 5),
        '=MAXIFS(Ledger!$C$2:$C$206,Ledger!$B$2:$B$206,"<>")',
      );
      assert.equal(after.getFormattedCellValue(1, 5, 5), "15703");
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});
