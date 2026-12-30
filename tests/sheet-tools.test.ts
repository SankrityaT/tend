import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { decode, encode } from "../server/calculation.js";
import { findCells, planEdits, queryTable } from "../server/sheet-tools.js";

/** A fictional sales ledger: 600 orders over three regions. */
async function ledger() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sales");
  ws.getCell("A1").value = "Fictional sales ledger";
  ["Date", "Region", "Product", "Qty", "Price", "Net"].forEach(
    (h, i) => (ws.getCell(3, i + 1).value = h),
  );
  const regions = ["North", "South", "West"];
  for (let i = 0; i < 600; i++) {
    const row = 4 + i;
    ws.getCell(row, 1).value = `2026-0${(i % 6) + 1}-15`;
    ws.getCell(row, 2).value = regions[i % 3];
    ws.getCell(row, 3).value = `Item ${i % 20}`;
    ws.getCell(row, 4).value = (i % 7) + 1;
    ws.getCell(row, 5).value = 100 + (i % 11) * 10;
    ws.getCell(row, 6).value = { formula: `D${row}*E${row}` };
  }
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "sales.xlsx",
  );
  return model;
}

const base = {
  columns: [] as string[],
  where: [] as never[],
  group_by: "",
  measures: [] as never[],
  sort_by: "",
  descending: false,
  limit: 10,
};

test("a big table is filtered, grouped and totalled on the server; only the answer comes back", async () => {
  const m = await ledger();
  try {
    const expected = { North: 0, South: 0, West: 0 } as Record<string, number>;
    for (let i = 0; i < 600; i++)
      expected[["North", "South", "West"][i % 3]] +=
        ((i % 7) + 1) * (100 + (i % 11) * 10);
    const grouped = queryTable(m, {
      ...base,
      sheet: "sales",
      header_row: 3,
      group_by: "region",
      measures: [{ column: "Net", fn: "sum" }],
      descending: true,
    });
    assert.equal(grouped.output.rows_scanned, 600);
    const groups = (
      grouped.output.result as { groups: Record<string, number>[] }
    ).groups;
    assert.equal(groups.length, 3);
    for (const g of groups)
      assert.equal(g["sum of Net"], expected[g.Region as unknown as string]);
    // Sorted largest first, and the ranges it covered can be cited.
    assert.ok(groups[0]["sum of Net"] >= groups[1]["sum of Net"]);
    assert.ok(grouped.read.includes("Sales!F4:F603"));
    // Filtered rows, sorted across all matches before the limit.
    const top = queryTable(m, {
      ...base,
      sheet: "Sales",
      header_row: 3,
      columns: ["Product", "Net"],
      where: [{ column: "Region", op: "=", value: "west" }] as never[],
      sort_by: "Net",
      descending: true,
      limit: 3,
    });
    const rows = (top.output.result as { rows: Record<string, string>[] }).rows;
    assert.equal(rows.length, 3);
    assert.equal(top.output.rows_matched, 200);
    assert.ok(top.cells.includes(`Sales!F${rows[0].row}`));
    assert.throws(
      () =>
        queryTable(m, {
          ...base,
          sheet: "Sales",
          header_row: 3,
          group_by: "Colour",
        }),
      /No column called Colour.*Region \(B\)/,
    );
    const found = findCells(m, { text: "item 19", sheet: "", limit: 5 });
    assert.equal(found.total, 30);
    assert.equal(found.found.length, 5);
  } finally {
    m.free();
  }
});

test("a piece of work is done on a copy: fills shift like Excel, errors and outside formulas are refused", async () => {
  const m = await ledger();
  const bytes = encode(m);
  m.free();
  const plan = planEdits(bytes, {
    title: "Add GST",
    changes: [{ cell: "Sales!G3", content: "GST 18%" }],
    fills: [{ range: "Sales!G4:G603", formula: "=F4*18%" }],
    new_sheets: ["Summary"],
  });
  assert.equal(plan.cells, 601);
  assert.deepEqual(plan.new_sheets, ["Summary"]);
  assert.equal(plan.fills[0].sample[1].content, "=F5*18%");
  const copy = decode(plan.preview);
  try {
    assert.equal(copy.getCellContent(0, 603, 7), "=F603*18%");
    assert.equal(copy.getWorksheetsProperties()[1].name, "Summary");
  } finally {
    copy.free();
  }
  // The saved workbook is untouched until approval.
  const saved = decode(bytes);
  try {
    assert.equal(saved.getCellContent(0, 4, 7), "");
  } finally {
    saved.free();
  }
  assert.throws(
    () =>
      planEdits(bytes, {
        title: "Break it",
        changes: [{ cell: "Sales!H4", content: "=F4/Nowhere!A1" }],
        fills: [],
        new_sheets: [],
      }),
    /errors/,
  );
  assert.throws(
    () =>
      planEdits(bytes, {
        title: "Call out",
        changes: [
          { cell: "Sales!H4", content: '=WEBSERVICE("https://example.com")' },
        ],
        fills: [],
        new_sheets: [],
      }),
    /outside the workbook/,
  );
});

test("no agent change may reach outside the workbook: other files, the network, other programs", async () => {
  const { assertSafeContent } = await import("../server/formula-guard.js");
  for (const bad of [
    '=HYPERLINK("http://evil.example","Pay here")',
    '=WEBSERVICE("https://example.com")',
    "=[Book2]Sheet1!A1",
    "=cmd|' /C calc'!A0",
    '=IMPORTXML("https://example.com","//a")',
    '+rtd("x",,"y")',
  ])
    assert.throws(() => assertSafeContent(bad), /not supported/, bad);
  for (const fine of [
    "=SUM(A1:A20)",
    '=IF(L2>25000,"High","Normal")',
    '="Call HYPERLINK( later" & A1',
    "HYPERLINK( is just words here",
    "45,000",
  ])
    assert.doesNotThrow(() => assertSafeContent(fine), fine);
  // The same guard stands in front of a single cell edit.
  const { cellEdit } = await import("../server/agent-loop.js");
  const { newState } = await import("../server/domain.js");
  const m = await ledger();
  const s = newState();
  s.importedWorkbook = encode(m);
  m.free();
  assert.throws(
    () => cellEdit(s, "Sales!H4", '=HYPERLINK("http://evil.example","x")'),
    /outside the workbook/,
  );
});
