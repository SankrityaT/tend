import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { fileJob } from "../server/file-jobs.js";
import {
  decode,
  numeric,
  buildCostWorkbook,
  metrics,
} from "../server/calculation.js";
import { newState, reconcile, type CostRecord } from "../server/domain.js";
const wb = new ExcelJS.Workbook(),
  sheet = wb.addWorksheet("Fictional benchmark");
for (let row = 1; row <= 1000; row++) {
  sheet.getCell(row, 1).value = row;
  for (let col = 2; col <= 10; col++)
    sheet.getCell(row, col).value =
      col <= 5 ? row * col : { formula: `A${row}*${col}` };
}
const bytes = Buffer.from(await wb.xlsx.writeBuffer());
let start = performance.now();
const imported = await fileJob<{ bytes: string; report: { errors: string[] } }>(
  { kind: "import", data: bytes, name: "fictional-benchmark.xlsx" },
);
assert.deepEqual(imported.report.errors, []);
const importMs = Math.round(performance.now() - start);
const m = decode(imported.bytes);
assert.equal(numeric(m, 0, 1000, 10), 10000);
m.free();
start = performance.now();
const exported = await fileJob<Uint8Array>({
  kind: "export",
  bytes: imported.bytes,
});
const exportMs = Math.round(performance.now() - start);
const reopened = new ExcelJS.Workbook();
await reopened.xlsx.load(Buffer.from(exported) as never);
assert.equal(reopened.worksheets[0].getCell("J1000").formula, "A1000*10");
const s = newState();
s.projects = s.projects.slice(0, 1);
s.pending = Array.from({ length: 5000 }, (_, i): CostRecord => ({
  id: "BENCH-" + i,
  revision: 1,
  project: "AC",
  code: "100",
  vendor: "Terra Works",
  kind: "invoice",
  amount: 100,
  period: "2026-01",
  reference: "",
  approved: true,
  attachment: "fictional-only",
  source: "benchmark",
}));
start = performance.now();
const records = reconcile(s);
const model = buildCostWorkbook(s, records.records);
assert.equal(metrics(model, s)[0].invoiced, 5000);
model.free();
console.log(
  JSON.stringify(
    {
      fictional: true,
      workbook: {
        cells: 10000,
        formulas: 5000,
        compressedBytes: bytes.length,
        importMs,
        exportMs,
        expectedJ1000: 10000,
        checked: true,
      },
      records: {
        count: 5000,
        expectedInvoiced: 5000,
        calculationMs: Math.round(performance.now() - start),
        checked: true,
      },
      note: "Single local smoke, not a concurrency, memory-ceiling or maximum-capacity guarantee.",
    },
    null,
    2,
  ),
);
