import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { encode, buildCostWorkbook, metrics } from "../server/calculation.js";
import { bindWorkbook, inspect } from "../server/bindings.js";
import { newState, reconcile, stage } from "../server/domain.js";
test("an independently authored reordered workbook binds and updates without fixture coordinates", async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Read me").getCell("A1").value =
    "Independent fictional example";
  const ws = wb.addWorksheet("Project Ledger");
  const headers = [
    "Task",
    "Code",
    "Paid",
    "Invoice total",
    "Forecast",
    "Budget",
    "Contract",
    "To complete",
    "Variance",
    "Unpaid",
  ];
  headers.forEach((v, c) => (ws.getCell(8, c + 1).value = v));
  for (const [row, code, name, budget, commitment, invoiced, paid, etc] of [
    [10, "SURVEY", "Groundwork", 120000, 100000, 20000, 5000, 10000],
    [12, "FRAME", "Building shell", 180000, 140000, 40000, 10000, 20000],
  ] as const) {
    ws.getCell(row, 1).value = name;
    ws.getCell(row, 2).value = code;
    ws.getCell(row, 3).value = paid;
    ws.getCell(row, 4).value = invoiced;
    ws.getCell(row, 5).value = { formula: `MAX(G${row},D${row})+H${row}` };
    ws.getCell(row, 6).value = budget;
    ws.getCell(row, 7).value = commitment;
    ws.getCell(row, 8).value = etc;
  }
  const { model, report } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "independent.xlsx",
  );
  assert.equal(report.errors.length, 0);
  const state = newState();
  state.importedWorkbook = encode(model);
  model.free();
  const analysis = inspect(state.importedWorkbook);
  assert.equal(analysis[1].headers[0].row, 8);
  bindWorkbook(state, {
    sheet: "Project Ledger",
    headerRow: 8,
    totalRow: 15,
    projectId: "MEADOW",
    projectName: "Meadow Works",
    period: "2026-01",
    currency: "USD",
    columns: {
      name: 1,
      code: 2,
      paid: 3,
      invoiced: 4,
      forecast: 5,
      budget: 6,
      committed: 7,
      remaining: 8,
      variance: 9,
      outstanding: 10,
    },
  });
  const initial = buildCostWorkbook(state, [], state.workbook);
  const result = metrics(initial, state)[0];
  assert.deepEqual(
    [
      result.budget,
      result.committed,
      result.invoiced,
      result.paid,
      result.forecast,
    ],
    [300000, 240000, 60000, 15000, 270000],
  );
  assert.equal(result.cells.forecast, "'Project Ledger'!E15");
  initial.free();
  state.rules.mappings["Field Team"] = { vendor: "Field Team", code: "SURVEY" };
  stage(
    state,
    [
      {
        id: "INV-17",
        revision: 1,
        project: "MEADOW",
        code: "SURVEY",
        vendor: "Field Team",
        kind: "invoice",
        amount: 1000000,
        period: "2026-02",
        reference: "",
        approved: true,
        attachment: "invoice-17.txt",
        source: "February.csv",
      },
      {
        id: "PAY-17",
        revision: 1,
        project: "MEADOW",
        code: "SURVEY",
        vendor: "Field Team",
        kind: "payment",
        amount: 500000,
        period: "2026-02",
        reference: "INV-17",
        approved: true,
        attachment: "payment-17.txt",
        source: "February.csv",
      },
    ],
    "2026-02",
  );
  const proposed = reconcile(state);
  assert.equal(proposed.exceptions.length, 0);
  const updated = buildCostWorkbook(state, proposed.records, state.workbook);
  const current = metrics(updated, state)[0];
  assert.equal(current.invoiced, 70000);
  assert.equal(current.paid, 20000);
  assert.equal(current.forecast, 270000);
  assert.equal(updated.getCellContent(1, 10, 5), "=MAX(G10,D10)+H10");
  assert.equal(updated.getWorksheetsProperties()[0].name, "Read me");
  updated.free();
});
test("merged cells import as Excel has them: the value in the top-left cell, the rest empty", async () => {
  // Shaped like a real invoice: a merged taxable-value cell holding a formula,
  // a merged heading, and a total that sums across the merged columns.
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Invoice");
  ws.getCell("A1").value = "Fictional Traders, Tax Invoice";
  ws.mergeCells("A1:D1");
  ws.getCell("A2").value = 1000;
  ws.getCell("B2").value = 250;
  ws.getCell("C2").value = { formula: "A2-B2", result: 750 };
  ws.mergeCells("C2:D2");
  ws.getCell("A3").value = 400;
  ws.getCell("B3").value = 0;
  ws.getCell("C3").value = { formula: "A3-B3", result: 400 };
  ws.mergeCells("C3:D3");
  ws.getCell("C4").value = { formula: "SUM(C2:D3)", result: 1150 };
  const { model, report } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "merged.xlsx",
  );
  try {
    assert.equal(report.errors.length, 0);
    assert.equal(
      model.getFormattedCellValue(0, 1, 1),
      "Fictional Traders, Tax Invoice",
    );
    // The rest of a merge is empty, never a copy and never "[object Object]".
    for (const [row, col] of [
      [1, 2],
      [1, 4],
      [2, 4],
      [3, 4],
    ])
      assert.equal(
        model.getCellContent(0, row, col),
        "",
        `row ${row} col ${col}`,
      );
    assert.equal(model.getCellContent(0, 2, 3), "=A2-B2");
    // Summing across merged columns counts each value once.
    assert.equal(model.getFormattedCellValue(0, 4, 3), "1150");
  } finally {
    model.free();
  }
});
