import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { exportWorkbook, readWorkbook } from "../server/files.js";
import { decode, encode } from "../server/calculation.js";
import {
  rangeText,
  readMerges,
  shiftMerges,
  type Merge,
} from "../server/merges.js";
import type { Feedline } from "../server/feeds.js";

async function bill() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("ISP");
  ws.getCell("A1").value = "Annexure";
  ws.mergeCells("A1:D1");
  ws.getCell("A1").style = {
    font: { bold: true, size: 14, color: { theme: 1 } },
    alignment: { horizontal: "center", vertical: "middle", wrapText: true },
    border: { bottom: { style: "medium" }, left: { style: "thin" } },
  };
  ws.getCell("B3").value = 1200;
  ws.getCell("B3").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFFF2CC" },
  };
  ws.getCell("C3").font = {
    color: { theme: 4, tint: 0.4 } as Partial<ExcelJS.Color>,
    italic: true,
  };
  // An empty cell that only has a border still keeps it.
  ws.getCell("D5").border = { top: { style: "thin" } };
  ws.getRow(1).height = 30;
  ws.views = [{ state: "frozen", ySplit: 1, xSplit: 0 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test("an Excel workbook keeps its look: fonts, fills, alignment, borders, merges, row heights and frozen rows", async () => {
  const { model: m } = await readWorkbook(await bill(), "bill.xlsx");
  try {
    const a1 = m.getCellStyle(0, 1, 1).style;
    assert.equal(a1.font.b, true);
    assert.equal(a1.font.sz, 15); // 14pt in the engine's scale
    assert.equal(a1.alignment?.horizontal, "center");
    assert.equal(a1.alignment?.vertical, "center");
    assert.equal(a1.alignment?.wrap_text, true);
    assert.equal(a1.border.bottom?.style, "medium");
    assert.equal(a1.border.left?.style, "thin");
    assert.equal(
      m.resolveColor(m.getCellStyle(0, 3, 2).style.fill.color),
      "#FFF2CC",
    );
    // Theme accent 1 with a 40% tint resolves to a real colour.
    const c3 = m.getCellStyle(0, 3, 3).style;
    assert.equal(c3.font.i, true);
    assert.match(m.resolveColor(c3.font.color), /^#[0-9A-F]{6}$/i);
    assert.equal(m.getCellStyle(0, 5, 4).style.border.top?.style, "thin");
    assert.equal(m.getRowHeight(0, 1), 50);
    assert.equal(m.getFrozenRowsCount(0), 1);
    assert.deepEqual(readMerges(m, 0).map(rangeText), ["A1:D1"]);
    // It survives saving, and exports back to Excel with the same look.
    const saved = decode(encode(m));
    assert.deepEqual(readMerges(saved, 0).map(rangeText), ["A1:D1"]);
    saved.free();
    const again = new ExcelJS.Workbook();
    await again.xlsx.load((await exportWorkbook(m)) as never);
    const ws = again.getWorksheet("ISP")!;
    assert.deepEqual(ws.model.merges, ["A1:D1"]);
    assert.equal(ws.getCell("A1").font.bold, true);
    assert.equal(ws.getCell("A1").font.size, 14);
    assert.equal(ws.getCell("A1").alignment.horizontal, "center");
    assert.equal(ws.getCell("A1").border.bottom?.style, "medium");
    assert.equal(ws.getRow(1).height, 30);
    assert.equal(
      (ws.getCell("B3").fill as ExcelJS.FillPattern).fgColor?.argb,
      "FFFFF2CC",
    );
  } finally {
    m.free();
  }
});

test("merges move with inserted and deleted rows and columns", () => {
  const merges: Merge[] = [
    { top: 2, left: 1, bottom: 4, right: 1 },
    { top: 6, left: 2, bottom: 6, right: 5 },
  ];
  const text = (list: Merge[]) => list.map(rangeText);
  assert.deepEqual(text(shiftMerges(merges, "row", 1, 2)), ["A4:A6", "B8:E8"]);
  assert.deepEqual(text(shiftMerges(merges, "row", 3, 1)), ["A2:A5", "B7:E7"]);
  // Deleting row 3 shrinks the first; deleting 2 to 4 leaves one cell, so
  // it is no longer a merge.
  assert.deepEqual(text(shiftMerges(merges, "row", 3, -1)), ["A2:A3", "B5:E5"]);
  assert.deepEqual(text(shiftMerges(merges, "row", 2, -3)), ["B3:E3"]);
  assert.deepEqual(text(shiftMerges(merges, "column", 3, -2)), [
    "A2:A4",
    "B6:C6",
  ]);
});

test("a workbook's typeface carries over: shown, kept once, and written back to every cell", async () => {
  const { workbookFont } = await import("../server/workbook-font.js");
  const source = new ExcelJS.Workbook();
  const ws = source.addWorksheet("Bill");
  const serif = { name: "Times New Roman", size: 11 };
  ws.getCell("A1").value = "Tax Invoice";
  ws.getCell("A1").font = { name: "Arial", bold: true, size: 14 };
  for (let r = 2; r <= 6; r++) {
    ws.getCell(r, 1).value = `Line ${r}`;
    ws.getCell(r, 1).font = serif;
    ws.getCell(r, 2).value = r * 100;
    ws.getCell(r, 2).font = serif;
  }
  const { model } = await readWorkbook(
    Buffer.from(await source.xlsx.writeBuffer()),
    "serif-bill.xlsx",
  );
  try {
    // The main typeface once; the heading keeps its own.
    assert.equal(workbookFont(model.getDefinedNameList()), "Times New Roman");
    assert.equal(model.getCellStyle(0, 1, 1).style.font.name, "Arial");
    assert.equal(model.getCellStyle(0, 1, 1).style.font.b, true);
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(
      (await exportWorkbook(model)) as unknown as ArrayBuffer,
    );
    const out = back.getWorksheet("Bill")!;
    assert.equal(out.getCell("A1").font?.name, "Arial");
    assert.equal(out.getCell("A1").font?.bold, true);
    assert.equal(out.getCell("A4").font?.name, "Times New Roman");
    assert.equal(out.getCell("B6").font?.name, "Times New Roman");
    // Tend's own bookkeeping never reaches Excel as a named range.
    assert.equal(back.definedNames.model.length, 0);
  } finally {
    model.free();
  }
});

async function flagged() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Ledger");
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
  // What people really set up: big amounts in red, repeated references
  // marked, and a colour scale down the column.
  ws.addConditionalFormatting({
    ref: "B2:B4",
    rules: [
      {
        type: "cellIs",
        operator: "greaterThan",
        formulae: ["1000"],
        priority: 1,
        style: {
          font: { bold: true, color: { argb: "FF9C0006" } },
          fill: {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFFC7CE" },
          },
        },
      },
    ],
  });
  ws.addConditionalFormatting({
    ref: "A2:A4",
    rules: [
      {
        type: "containsText",
        operator: "containsText",
        text: "INV-1001",
        priority: 2,
        style: {
          fill: {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFFEB9C" },
          },
        },
      } as ExcelJS.ConditionalFormattingRule,
    ],
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test("conditional formatting comes in from Excel, colours the cells, and goes back out as rules", async () => {
  const { model: m, report } = await readWorkbook(
    await flagged(),
    "ledger.xlsx",
  );
  try {
    assert.equal(
      report.warnings.some((w) =>
        /conditional formatting .* could not be kept/.test(w),
      ),
      false,
    );
    const rules = m.getConditionalFormattingList(0);
    assert.equal(rules.length, 2);
    // The rule decides the look: 15,703 is red and bold, 400 is left alone.
    assert.equal(
      m.resolveColor(m.getCellStyle(0, 2, 2).style.fill.color),
      "#FFC7CE",
    );
    assert.equal(m.getCellStyle(0, 2, 2).style.font.b, true);
    assert.equal(m.getCellStyle(0, 3, 2).style.fill.color, undefined);
    assert.equal(
      m.resolveColor(m.getCellStyle(0, 2, 1).style.fill.color),
      "#FFEB9C",
    );
    // Changing the number changes the colour, which is the whole point.
    m.setUserInput(0, 3, 2, "2000");
    m.evaluate();
    assert.equal(
      m.resolveColor(m.getCellStyle(0, 3, 2).style.fill.color),
      "#FFC7CE",
    );
    // Exported, the rules are rules again, and the plain cells stay plain.
    const out = new ExcelJS.Workbook();
    await out.xlsx.load((await exportWorkbook(m)) as never);
    const sheet = out.worksheets[0];
    const written = (
      sheet as unknown as {
        conditionalFormattings: { ref: string; rules: { type: string }[] }[];
      }
    ).conditionalFormattings;
    assert.deepEqual(written.map((cf) => cf.ref).sort(), ["A2:A4", "B2:B4"]);
    assert.equal(
      written.flatMap((cf) => cf.rules).some((r) => r.type === "cellIs"),
      true,
    );
    // B3 is coloured by the rule, so it must not carry a fill of its own.
    assert.notEqual(
      (sheet.getCell("B3").fill as ExcelJS.FillPattern | undefined)?.pattern,
      "solid",
    );
  } finally {
    m.free();
  }
});

test("a column of money keeps the places its currency counts in, out and back", async () => {
  const { Model } = await import("../server/calculation.js");
  const { mergeLines } = await import("../server/sync.js");
  const at = (lineId: string, gross: number, currency: string): Feedline => ({
    lineId,
    occurredAt: "",
    businessDate: "2026-04-10",
    reference: "",
    description: "Sale",
    party: "",
    gross,
    fee: 0,
    net: gross,
    tax: null,
    currency,
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  });
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Sales", [
    at("a", 1200, "JPY"),
    at("b", 1.5, "KWD"),
    at("c", 12.5, "GBP"),
  ]);
  const grossAt = (model: InstanceType<typeof Model>, sheet: number) => {
    for (let c = 1; c <= 16; c++)
      if (model.getFormattedCellValue(sheet, 1, c).trim() === "Gross") return c;
    return 0;
  };
  const sheetOf = (model: InstanceType<typeof Model>) =>
    model.getWorksheetsProperties().findIndex((one) => one.name === "Sales");
  const before = [2, 3, 4].map((r) =>
    m.getFormattedCellValue(sheetOf(m), r, grossAt(m, sheetOf(m))),
  );
  assert.deepEqual(before, ["1,200", "1.500", "12.50"]);

  const bytes = await exportWorkbook(m);
  m.free();
  const { model } = await readWorkbook(bytes, "round.xlsx");
  const after = [2, 3, 4].map((r) =>
    model.getFormattedCellValue(
      sheetOf(model),
      r,
      grossAt(model, sheetOf(model)),
    ),
  );
  assert.deepEqual(
    after,
    before,
    "a yen that grows a hundredth on the way out has been changed, not exported",
  );
  model.free();
});
