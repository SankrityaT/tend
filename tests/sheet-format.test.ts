import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { exportWorkbook, readWorkbook } from "../server/files.js";
import { decode, encode } from "../server/calculation.js";
import { planFormat, type FormatPlan } from "../server/sheet-format.js";

/** A small bill: references down one column, amounts down the next. */
async function bill() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Bill");
  ws.getCell("A1").value = "Reference";
  ws.getCell("B1").value = "Amount";
  [
    ["INV-1001", 15703],
    ["INV-1002", 400],
    ["INV-1001", 900],
  ].forEach(([ref, amount], i) => {
    ws.getCell(`A${i + 2}`).value = ref as string;
    ws.getCell(`B${i + 2}`).value = amount as number;
  });
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "bill.xlsx",
  );
  return model;
}

const noLook = {
  number_format: "",
  bold: "" as const,
  italic: "" as const,
  underline: "" as const,
  strike: "" as const,
  text_color: "" as const,
  fill_color: "" as const,
  align: "" as const,
  vertical: "" as const,
  wrap: "" as const,
  font_size: 0,
  border: "" as const,
  border_style: "" as const,
};
const noRule = { value: "", value2: "" };

test("a range can be given a look: a number format, weight, colour and alignment", async () => {
  const m = await bill();
  try {
    const plan = planFormat(encode(m), {
      title: "Amounts as money",
      looks: [
        { ...noLook, range: "Bill!B2:B4", number_format: '"₹"#,##0.00' },
        {
          ...noLook,
          range: "Bill!A1:B1",
          bold: "on",
          fill_color: "grey",
          align: "center",
        },
      ],
      rules: [],
    });
    assert.equal(plan.cells, 5);
    assert.equal(plan.looks[0].change, 'shown as "₹"#,##0.00');
    // The card shows how the cells will read, not just what was asked for.
    assert.deepEqual(
      plan.looks[0].samples.map((s) => [s.before, s.after]),
      [
        ["15703", "₹15,703.00"],
        ["400", "₹400.00"],
        ["900", "₹900.00"],
      ],
    );
    const after = decode(plan.preview);
    try {
      assert.equal(after.getFormattedCellValue(0, 2, 2), "₹15,703.00");
      // What the cell holds is untouched; only how it is shown changed.
      assert.equal(after.getCellContent(0, 2, 2), "15703");
      assert.equal(after.getCellStyle(0, 1, 1).style.font.b, true);
      assert.equal(
        after.getCellStyle(0, 1, 1).style.alignment?.horizontal,
        "center",
      );
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("rules colour cells by what they hold, and follow the numbers as they change", async () => {
  const m = await bill();
  try {
    const plan = planFormat(encode(m), {
      title: "Mark the outliers",
      looks: [],
      rules: [
        {
          ...noRule,
          range: "Bill!B2:B4",
          when: "greater_than",
          value: "1,000",
          look: "red",
        },
        {
          ...noRule,
          range: "Bill!A2:A4",
          when: "duplicate",
          look: "amber",
        },
      ],
    });
    assert.deepEqual(
      plan.rules.map((r) => r.change),
      ["cells over 1,000 turn red", "cells repeated in the range turn amber"],
    );
    const after = decode(plan.preview);
    try {
      const fill = (row: number, column: number) =>
        after.resolveColor(after.getCellStyle(0, row, column).style.fill.color);
      assert.equal(fill(2, 2), "#FFC7CE");
      assert.equal(after.getCellStyle(0, 3, 2).style.fill.color, undefined);
      // The repeated reference is marked on both of its rows.
      assert.equal(fill(2, 1), "#FFEB9C");
      assert.equal(fill(4, 1), "#FFEB9C");
      assert.equal(after.getCellStyle(0, 3, 1).style.fill.color, undefined);
      // A rule is not a paint job: change the number and the colour follows.
      after.setUserInput(0, 3, 2, "2000");
      after.evaluate();
      assert.equal(fill(3, 2), "#FFC7CE");
      // And it survives export to Excel as a rule.
      const out = new ExcelJS.Workbook();
      await out.xlsx.load((await exportWorkbook(after)) as never);
      const written = (
        out.worksheets[0] as unknown as {
          conditionalFormattings: { rules: { type: string }[] }[];
        }
      ).conditionalFormattings;
      assert.equal(written.length, 2);
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("formatting is refused rather than guessed at", async () => {
  const m = await bill();
  try {
    const bytes = encode(m);
    const plan = (over: Partial<FormatPlan>): FormatPlan => ({
      title: "Try it",
      looks: [],
      rules: [],
      ...over,
    });
    assert.throws(() => planFormat(bytes, plan({})), /Say what to format/);
    assert.throws(
      () =>
        planFormat(
          bytes,
          plan({ looks: [{ ...noLook, range: "Bill!B2:B4" }] }),
        ),
      /Say what Bill!B2:B4 should look like/,
    );
    assert.throws(
      () =>
        planFormat(
          bytes,
          plan({
            looks: [
              { ...noLook, range: "Ledger!B2:B4", number_format: "#,##0" },
            ],
          }),
        ),
      /no sheet called Ledger/,
    );
    assert.throws(
      () =>
        planFormat(
          bytes,
          plan({
            looks: [
              { ...noLook, range: "Bill!B2:B4", number_format: "DROP TABLE" },
            ],
          }),
        ),
      /is not a number format/,
    );
    assert.throws(
      () =>
        planFormat(
          bytes,
          plan({
            rules: [
              {
                ...noRule,
                range: "Bill!B2:B4",
                when: "greater_than",
                value: "a lot",
                look: "red",
              },
            ],
          }),
        ),
      /needs a number/,
    );
  } finally {
    m.free();
  }
});

test("text can be wrapped, underlined, struck, sized and sat anywhere", async () => {
  const m = await bill();
  try {
    const made = planFormat(encode(m), {
      title: "Readable",
      looks: [
        {
          ...noLook,
          range: "Bill!A2:A4",
          wrap: "on",
          vertical: "middle",
          font_size: 14,
        },
        { ...noLook, range: "Bill!A1", underline: "on", strike: "on" },
      ],
      rules: [],
    });
    const after = decode(made.preview);
    const sheet = after
      .getWorksheetsProperties()
      .findIndex((one) => one.name === "Bill");
    const wrapped = after.getCellStyle(sheet, 2, 1).style;
    assert.equal(wrapped.alignment?.wrap_text, true, "long text wraps");
    assert.equal(
      wrapped.alignment?.vertical,
      "center",
      "middle is what a person says and center is what the engine writes",
    );
    assert.equal(Math.round(wrapped.font.sz), 14);
    const heading = after.getCellStyle(sheet, 1, 1).style;
    assert.equal(heading.font.u, true);
    assert.equal(heading.font.strike, true);
    // And the card says what it did, in words somebody can check.
    assert.match(made.looks[0].change, /wrapped onto several lines/);
    assert.match(made.looks[0].change, /sitting at the middle/);
    assert.match(made.looks[0].change, /14pt/);
    assert.match(made.looks[1].change, /underlined/);
    after.free();
  } finally {
    m.free();
  }
});

test("a look that wraps text still reads that way out of an Excel file", async () => {
  const { exportWorkbook, readWorkbook } = await import("../server/files.js");
  const m = await bill();
  let bytes: string;
  try {
    bytes = planFormat(encode(m), {
      title: "Readable",
      looks: [
        {
          ...noLook,
          range: "Bill!A2",
          wrap: "on",
          underline: "on",
          font_size: 14,
        },
      ],
      rules: [],
    }).preview;
  } finally {
    m.free();
  }
  const before = decode(bytes);
  const out = await exportWorkbook(before);
  before.free();
  const { model } = await readWorkbook(out, "looks.xlsx");
  const sheet = model
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Bill");
  const style = model.getCellStyle(sheet, 2, 1).style;
  assert.equal(style.alignment?.wrap_text, true, "wrapping survives the trip");
  assert.equal(style.font.u, true);
  assert.equal(Math.round(style.font.sz), 14);
  model.free();
});

test("lines can be put round a block, between its cells, or taken off", async () => {
  const m = await bill();
  try {
    const made = planFormat(encode(m), {
      title: "Ruled",
      looks: [
        {
          ...noLook,
          range: "Bill!A1:B4",
          border: "outer",
          border_style: "medium",
        },
      ],
      rules: [],
    });
    const after = decode(made.preview);
    const sheet = after
      .getWorksheetsProperties()
      .findIndex((one) => one.name === "Bill");
    // Outer means the outside of the block, so a corner has two edges
    // and a cell in the middle of an edge has one.
    const corner = after.getCellStyle(sheet, 1, 1).style.border;
    assert.equal(corner?.top?.style, "medium");
    assert.equal(corner?.left?.style, "medium");
    assert.equal(corner?.bottom, undefined, "not on the inside edge");
    assert.match(made.looks[0].change, /medium line around it/);
    after.free();
  } finally {
    m.free();
  }
});

test("a line style the engine does not know is refused, not half applied", async () => {
  const m = await bill();
  try {
    assert.throws(
      () =>
        planFormat(encode(m), {
          title: "Ruled",
          looks: [
            {
              ...noLook,
              range: "Bill!A1:B4",
              border: "all",
              // Not one of the engine's, and not one the schema allows.
              border_style: "dashed" as "thin",
            },
          ],
          rules: [],
        }),
      /cannot be formatted that way/,
    );
  } finally {
    m.free();
  }
});
