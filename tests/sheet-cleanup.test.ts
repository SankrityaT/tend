import { test } from "node:test";
import assert from "node:assert/strict";
import { Model, decode, encode } from "../server/calculation.js";
import { planCleanup, type CleanupPlan } from "../server/sheet-cleanup.js";
import { writeValidations } from "../server/workbook-validation.js";

/** A ledger as it arrives from somewhere else: spaces, shouting, amounts
 *  held as text, two things in one column. */
function ledger() {
  const m = new Model("Ledger", "en", "UTC", "en");
  m.renameSheet(0, "Ledger");
  ["Vendor", "Amount", "Contact"].forEach((h, i) =>
    m.setUserInput(0, 1, i + 1, h),
  );
  (
    [
      ["  Flow   Services ", "₹15,703.00", "Asha Rao, Mumbai"],
      ["BENSON LTD", "400", "Ravi Shah, Pune"],
      ["", "(1,200)", "Meera Nair, Delhi"],
      ["cole & sons", "2 500", "Sam Ali, Kochi"],
    ] as const
  ).forEach(([vendor, amount, contact], i) => {
    m.setUserInput(0, i + 2, 1, vendor);
    m.setUserInput(0, i + 2, 2, amount);
    m.setUserInput(0, i + 2, 3, contact);
  });
  m.setUserInput(0, 6, 2, "=SUM(B2:B5)");
  m.evaluate();
  return m;
}

const step = { separator: "", into: "", parts: 2 };
const plan = (steps: CleanupPlan["steps"]): CleanupPlan => ({
  title: "Tidy the ledger",
  steps,
});

test("amounts kept as text become numbers, and the total under them starts working", () => {
  const m = ledger();
  try {
    // Before: only the one plain number counts, so the total is quietly
    // 400 rather than obviously broken. That is the whole problem.
    assert.equal(m.getFormattedCellValue(0, 6, 2), "400");
    const done = planCleanup(
      encode(m),
      plan([{ ...step, range: "Ledger!B2:B6", what: "numbers" }]),
    );
    assert.equal(done.steps[0].changed, 3);
    // The SUM in the range is a formula, so it is left as it is.
    assert.equal(done.steps[0].formulas, 1);
    const after = decode(done.preview);
    try {
      assert.equal(after.getCellContent(0, 2, 2), "15703");
      // A bracketed amount is how a report writes a minus.
      assert.equal(after.getCellContent(0, 4, 2), "-1200");
      assert.equal(after.getCellContent(0, 5, 2), "2500");
      assert.equal(after.getCellContent(0, 6, 2), "=SUM(B2:B5)");
      assert.equal(after.getFormattedCellValue(0, 6, 2), "17403");
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("spaces, case and the blanks under a value are tidied as asked", () => {
  const m = ledger();
  try {
    const done = planCleanup(
      encode(m),
      plan([
        { ...step, range: "Ledger!A2:A5", what: "trim" },
        { ...step, range: "Ledger!A2:A5", what: "title" },
        { ...step, range: "Ledger!A2:A5", what: "fill_down" },
      ]),
    );
    const after = decode(done.preview);
    try {
      assert.deepEqual(
        [2, 3, 4, 5].map((row) => after.getCellContent(0, row, 1)),
        ["Flow Services", "Benson Ltd", "Benson Ltd", "Cole & Sons"],
      );
    } finally {
      after.free();
    }
    // The card says what each step did and shows the first of them.
    assert.deepEqual(
      done.steps.map((s) => [s.did, s.changed]),
      [
        ["took the extra spaces out", 1],
        ["capitalised each word", 2],
        ["filled the blanks with the value above them", 1],
      ],
    );
    assert.deepEqual(done.steps[0].samples[0], {
      cell: "Ledger!A2",
      before: "  Flow   Services ",
      after: "Flow Services",
    });
  } finally {
    m.free();
  }
});

test("a column holding two things is cut into empty columns, never over what is there", () => {
  const m = ledger();
  try {
    const bytes = encode(m);
    const done = planCleanup(
      bytes,
      plan([
        {
          range: "Ledger!C2:C5",
          what: "split",
          separator: ",",
          into: "E",
          parts: 2,
        },
      ]),
    );
    const after = decode(done.preview);
    try {
      assert.equal(after.getCellContent(0, 2, 5), "Asha Rao");
      assert.equal(after.getCellContent(0, 2, 6), "Mumbai");
      // The column it read is left as it was.
      assert.equal(after.getCellContent(0, 2, 3), "Asha Rao, Mumbai");
    } finally {
      after.free();
    }
    assert.throws(
      () =>
        planCleanup(
          bytes,
          plan([
            {
              range: "Ledger!C2:C5",
              what: "split",
              separator: ",",
              into: "A",
              parts: 2,
            },
          ]),
        ),
      /Ledger!A2 already holds something/,
    );
  } finally {
    m.free();
  }
});

test("tidying stops rather than breaking a rule the owner set", () => {
  const m = ledger();
  try {
    writeValidations(m, 0, [
      {
        top: 2,
        left: 1,
        bottom: 5,
        right: 1,
        rule: { kind: "list", options: ["  Flow   Services ", "BENSON LTD"] },
      },
    ]);
    assert.throws(
      () =>
        planCleanup(
          encode(m),
          plan([{ ...step, range: "Ledger!A2:A5", what: "trim" }]),
        ),
      /would break what the workbook allows/,
    );
  } finally {
    m.free();
  }
});

test("cells that are already tidy are said to be, not changed", () => {
  const m = ledger();
  try {
    assert.throws(
      () =>
        planCleanup(
          encode(m),
          plan([{ ...step, range: "Ledger!A1:A1", what: "trim" }]),
        ),
      /already as asked for/,
    );
  } finally {
    m.free();
  }
});
