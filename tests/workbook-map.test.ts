import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { auditWorkbook, mapWorkbook } from "../server/workbook-map.js";

// A fictional commission bill, shaped like a real one: per-site annexures
// whose commission is a percentage of material value, and an invoice sheet
// that pulls each site's total and adds tax. Nothing here is a cost ledger.
async function bill() {
  const wb = new ExcelJS.Workbook();
  const north = wb.addWorksheet("North");
  north.getCell("A1").value = "Annexure";
  north.getCell("A2").value = "SITE: NORTH WORKS";
  [
    "Order",
    "Voucher",
    "Invoice",
    "Amount collected",
    "Material value",
    "Commission 1.6%",
  ].forEach((label, i) => (north.getCell(3, i + 1).value = label));
  const rows = [
    [4, "PO-1", "V-1", "INV-1", 1000, 900],
    [5, "PO-1", "V-2", "INV-2", 2000, 1800],
    [6, "PO-2", "V-3", "INV-3", 3000, 2500],
    [7, "PO-3", "V-4", "INV-4", 4000, 3500],
    [8, "PO-3", "V-5", "INV-5", 5000, 4000],
  ] as const;
  for (const [row, po, v, inv, amount, material] of rows) {
    north.getCell(row, 1).value = po;
    north.getCell(row, 2).value = v;
    north.getCell(row, 3).value = inv;
    north.getCell(row, 4).value = amount;
    north.getCell(row, 5).value = material;
    north.getCell(row, 6).value = { formula: `E${row}*1.6%` };
  }
  // The total stops at row 6, although rows 7 and 8 carry commission.
  north.getCell("A10").value = "Total";
  north.getCell("F10").value = { formula: "ROUND(SUM(F4:F6),0)" };

  const south = wb.addWorksheet("South");
  south.getCell("A3").value = "Order";
  south.getCell("B3").value = "Material value";
  south.getCell("C3").value = "Commission 1.6%";
  for (let row = 4; row <= 8; row++) {
    south.getCell(row, 1).value = `PO-${row}`;
    south.getCell(row, 2).value = row * 100;
    // One row uses a different rate from the rest of its column.
    south.getCell(row, 3).value = {
      formula: `B${row}*${row === 7 ? "0.6" : "1.6"}%`,
    };
  }
  south.getCell("A9").value = "Total";
  south.getCell("C9").value = { formula: "ROUND(SUM(C4:C8),0)" };

  const invoice = wb.addWorksheet("Invoice");
  invoice.getCell("A1").value = "Tax invoice";
  invoice.getCell("A3").value = "North";
  invoice.getCell("B3").value = { formula: "North!F10" };
  invoice.getCell("A4").value = "South";
  invoice.getCell("B4").value = { formula: "South!C9" };
  invoice.getCell("A5").value = "Total";
  invoice.getCell("B5").value = { formula: "SUM(B3:B4)" };
  invoice.getCell("C5").value = { formula: "ROUND(B5*18%,0)" };
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "fictional-bill.xlsx",
  );
  return model;
}

test("a total that stops short of rows with numbers under it is found, with the rows it skips", async () => {
  const model = await bill();
  try {
    const findings = auditWorkbook(model);
    const skip = findings.find((f) => f.kind === "total-skips-rows");
    assert.ok(skip, JSON.stringify(findings));
    assert.equal(skip.cell, "North!F10");
    assert.equal(skip.range, "North!F4:F6");
    assert.deepEqual(skip.skipped, ["North!F7", "North!F8"]);
    assert.equal(Math.round(skip.skippedTotal ?? 0), 120);
    // The fix is the same total, reaching the last row with a figure.
    assert.equal(skip.fix, "=ROUND(SUM(F4:F8),0)");
    // South's total covers every row: nothing to say about it.
    assert.ok(
      !findings.some(
        (f) => f.kind === "total-skips-rows" && f.cell.startsWith("South!"),
      ),
    );
  } finally {
    model.free();
  }
});

test("a formula that breaks its column's pattern is found; a consistent column is not", async () => {
  const model = await bill();
  try {
    const findings = auditWorkbook(model);
    const odd = findings.filter((f) => f.kind === "formula-outlier");
    assert.deepEqual(
      odd.map((f) => f.cell),
      ["South!C7"],
    );
    assert.match(odd[0].detail, /0\.6%/);
    assert.equal(odd[0].fix, "=B7*1.6%");
    assert.match(odd[0].detail, /1\.6%/);
  } finally {
    model.free();
  }
});

test("the map describes the workbook in its own words: sheets, headers, totals and links between sheets", async () => {
  const model = await bill();
  try {
    const map = mapWorkbook(model);
    assert.deepEqual(
      map.sheets.map((s) => s.name),
      ["North", "South", "Invoice"],
    );
    const north = map.sheets[0];
    assert.equal(north.headerRow, 3);
    assert.deepEqual(north.headers.slice(0, 3), [
      "Order",
      "Voucher",
      "Invoice",
    ]);
    assert.ok(
      north.totals.some((t) => t.cell === "North!F10" && t.label === "Total"),
    );
    const invoice = map.sheets[2];
    assert.deepEqual(
      invoice.links.map((l) => `${l.cell}=${l.to}`),
      ["Invoice!B3=North!F10", "Invoice!B4=South!C9"],
    );
    // Nothing in the map is a project-cost term the workbook did not use.
    assert.doesNotMatch(JSON.stringify(map), /budget|forecast|commitment/i);
  } finally {
    model.free();
  }
});

test("a clean workbook gives no findings", async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.getCell("A1").value = "Item";
  ws.getCell("B1").value = "Price";
  for (let row = 2; row <= 5; row++) {
    ws.getCell(row, 1).value = `Item ${row}`;
    ws.getCell(row, 2).value = row * 10;
  }
  ws.getCell("A6").value = "Total";
  ws.getCell("B6").value = { formula: "SUM(B2:B5)" };
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "clean.xlsx",
  );
  try {
    assert.deepEqual(auditWorkbook(model), []);
  } finally {
    model.free();
  }
});
