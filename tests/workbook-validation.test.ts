import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { Model } from "../server/calculation.js";
import { exportWorkbook, readWorkbook } from "../server/files.js";
import { decode, encode } from "../server/calculation.js";
import { planEdits } from "../server/sheet-tools.js";
import { breaksRules, planValidation } from "../server/sheet-validation.js";
import {
  readValidations,
  ruleAt,
  saysWhat,
  whyNot,
  writeValidations,
  type Validation,
} from "../server/workbook-validation.js";

const status: Validation = {
  top: 2,
  left: 3,
  bottom: 200,
  right: 3,
  rule: { kind: "list", options: ["Paid", "Unpaid", "Overdue"] },
};

test("rules are kept with the workbook and come back as they went in", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  try {
    m.renameSheet(0, "Bill");
    writeValidations(m, 0, [
      status,
      {
        top: 2,
        left: 4,
        bottom: 200,
        right: 4,
        rule: { kind: "whole", min: 1, max: 500 },
      },
      {
        top: 2,
        left: 5,
        bottom: 200,
        right: 5,
        rule: { kind: "date", min: "2026-04-01", max: "2026-04-30" },
      },
    ]);
    // Through the workbook's own bytes, the way it is saved and reopened.
    const back = Model.from_bytes(m.toBytes(), "en");
    try {
      const kept = readValidations(back, 0);
      assert.equal(kept.length, 3);
      assert.deepEqual(kept[0], status);
      assert.deepEqual(kept[1].rule, { kind: "whole", min: 1, max: 500 });
      assert.deepEqual(kept[2].rule, {
        kind: "date",
        min: "2026-04-01",
        max: "2026-04-30",
      });
      // The rule that covers a cell, and none where there is none.
      assert.deepEqual(ruleAt(kept, 5, 3)?.rule, status.rule);
      assert.equal(ruleAt(kept, 1, 3), null);
      assert.equal(ruleAt(kept, 5, 9), null);
    } finally {
      back.free();
    }
  } finally {
    m.free();
  }
});

test("an option holding the separator survives being written and read", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  try {
    const odd: Validation = {
      top: 1,
      left: 1,
      bottom: 9,
      right: 1,
      rule: { kind: "list", options: ["Paid | part", "Unpaid \\ held"] },
    };
    writeValidations(m, 0, [odd]);
    assert.deepEqual(readValidations(m, 0)[0].rule, odd.rule);
  } finally {
    m.free();
  }
});

test("a list too long to keep beside the cells says so instead of losing options", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  try {
    assert.throws(
      () =>
        writeValidations(m, 0, [
          {
            ...status,
            rule: {
              kind: "list",
              options: Array.from({ length: 20 }, (_, i) => `Category ${i}`),
            },
          },
        ]),
      /Put the options in cells/,
    );
  } finally {
    m.free();
  }
});

test("a value is checked against its rule, and said plainly when it does not fit", () => {
  const list = status.rule;
  assert.equal(whyNot(list, "Paid"), null);
  // Case is not the point: people type "paid".
  assert.equal(whyNot(list, "paid"), null);
  assert.equal(
    whyNot(list, "Pading"),
    "Pading is not one of Paid, Unpaid or Overdue.",
  );
  // Clearing a cell is how a wrong entry is corrected, so empty passes.
  assert.equal(whyNot(list, ""), null);
  assert.equal(
    whyNot({ kind: "notblank" }, ""),
    "This cell has to hold something.",
  );
  const whole = { kind: "whole", min: 1, max: 500 } as const;
  assert.equal(whyNot(whole, "12"), null);
  assert.equal(whyNot(whole, "1,200"), "1,200 is over 500.");
  assert.equal(whyNot(whole, "2.5"), "2.5 is not a whole number.");
  assert.equal(whyNot(whole, "twelve"), "twelve is not a number.");
  const when = { kind: "date", min: "2026-04-01", max: "2026-04-30" } as const;
  assert.equal(whyNot(when, "2026-04-15"), null);
  assert.equal(whyNot(when, "2026-03-31"), "2026-03-31 is before 2026-04-01.");
  assert.equal(
    whyNot({ kind: "from", range: "Lists!A1:A3" }, "Blue", ["Red", "Green"]),
    "Blue is not one of what Lists!A1:A3 holds.",
  );
  // And the rule itself reads as a sentence, for the card and the menu.
  assert.equal(saysWhat(list), "one of Paid, Unpaid or Overdue");
  assert.equal(saysWhat(whole), "a whole number from 1 to 500");
  assert.equal(
    saysWhat({ kind: "length", min: null, max: 10 }),
    "10 characters or fewer",
  );
});

test("entry rules come in from Excel as blocks and go back out as Excel writes them", async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Bill");
  ws.getCell("A1").value = "Invoice";
  ws.getCell("B1").value = "Status";
  ws.getCell("C1").value = "Days";
  for (let row = 2; row <= 50; row++) {
    ws.getCell(`B${row}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"Paid,Unpaid,Overdue"'],
    };
    ws.getCell(`C${row}`).dataValidation = {
      type: "whole",
      operator: "between",
      allowBlank: true,
      formulae: [1, 90],
    };
  }
  const { model: m, report } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "bill.xlsx",
  );
  try {
    // Forty-nine cells each, kept as one rule over one block.
    const kept = readValidations(m, 0);
    assert.equal(kept.length, 2);
    const list = kept.find((v) => v.rule.kind === "list");
    assert.deepEqual(list, {
      top: 2,
      left: 2,
      bottom: 50,
      right: 2,
      rule: { kind: "list", options: ["Paid", "Unpaid", "Overdue"] },
    });
    assert.deepEqual(kept.find((v) => v.rule.kind === "whole")?.rule, {
      kind: "whole",
      min: 1,
      max: 90,
    });
    assert.equal(
      report.warnings.some((w) => /entry rules? .* could not be kept/.test(w)),
      false,
    );
    // And out again, as one range Excel understands.
    const out = new ExcelJS.Workbook();
    await out.xlsx.load((await exportWorkbook(m)) as never);
    const back = out.worksheets[0];
    assert.deepEqual(back.getCell("B7").dataValidation, {
      type: "list",
      allowBlank: true,
      formulae: ['"Paid,Unpaid,Overdue"'],
    });
    assert.equal(back.getCell("C7").dataValidation?.type, "whole");
    // Nothing outside the block picked a rule up on the way.
    assert.equal(back.getCell("A7").dataValidation, undefined);
  } finally {
    m.free();
  }
});

test("a rule is proposed with what already disagrees with it", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  let bytes: string;
  try {
    m.renameSheet(0, "Bill");
    m.setUserInput(0, 1, 1, "Status");
    ["Paid", "pd", "Unpaid", "done", ""].forEach((value, i) =>
      m.setUserInput(0, i + 2, 1, value),
    );
    m.evaluate();
    bytes = encode(m);
  } finally {
    m.free();
  }
  const done = planValidation(bytes, {
    title: "Statuses stay statuses",
    rules: [
      {
        range: "Bill!A2:A6",
        kind: "list",
        options: ["Paid", "Unpaid", "Overdue"],
        from_range: "",
        min: "",
        max: "",
      },
    ],
  });
  const rule = done.rules[0];
  assert.equal(rule.takes, "one of Paid, Unpaid or Overdue");
  // "pd" and "done" disagree; the empty cell is not a disagreement.
  assert.equal(rule.broken, 2);
  assert.deepEqual(
    rule.breaks.map((b) => [b.cell, b.value]),
    [
      ["Bill!A3", "pd"],
      ["Bill!A5", "done"],
    ],
  );
  const after = decode(done.preview);
  try {
    assert.deepEqual(readValidations(after, 0)[0].rule, {
      kind: "list",
      options: ["Paid", "Unpaid", "Overdue"],
    });
    // And the rule holds against later work, whoever proposes it.
    assert.equal(
      breaksRules(after, 0, 3, 1, "Maybe"),
      "Bill!A3 takes one of Paid, Unpaid or Overdue. Maybe is not one of Paid, Unpaid or Overdue.",
    );
    assert.equal(breaksRules(after, 0, 3, 1, "Unpaid"), null);
  } finally {
    after.free();
  }
});

test("a piece of work is refused when it would break the workbook's own rules", () => {
  const m = new Model("Bill", "en", "UTC", "en");
  let bytes: string;
  try {
    m.renameSheet(0, "Bill");
    m.setUserInput(0, 2, 1, "Paid");
    writeValidations(m, 0, [
      {
        top: 2,
        left: 1,
        bottom: 50,
        right: 1,
        rule: { kind: "list", options: ["Paid", "Unpaid"] },
      },
    ]);
    m.evaluate();
    bytes = encode(m);
  } finally {
    m.free();
  }
  assert.throws(
    () =>
      planEdits(bytes, {
        title: "Mark it settled",
        changes: [{ cell: "Bill!A3", content: "Settled" }],
        fills: [],
        new_sheets: [],
      }),
    /Bill!A3 takes one of Paid or Unpaid/,
  );
  // What the rule does allow goes through as any other change would.
  const fine = planEdits(bytes, {
    title: "Mark it unpaid",
    changes: [{ cell: "Bill!A3", content: "Unpaid" }],
    fills: [],
    new_sheets: [],
  });
  assert.equal(fine.changes[0].afterValue, "Unpaid");
});
