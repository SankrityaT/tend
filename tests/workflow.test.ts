import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  newState,
  fixture,
  reconcile,
  stage,
  recordKey,
  sourceImportedAt,
  type State,
} from "../server/domain.js";
import {
  buildCostWorkbook,
  metrics,
  encode,
  decode,
  Model,
} from "../server/calculation.js";
import {
  readWorkbook,
  exportWorkbook,
  recordsCsv,
  recordsFromCsv,
} from "../server/files.js";
function apply(s: State) {
  const r = reconcile(s);
  s.records = r.records;
  s.pending = r.exceptions.map((e) => e.record);
  s.exceptions = r.exceptions;
  return r;
}
function calculate(s: State) {
  const m = buildCostWorkbook(s, reconcile(s).records);
  try {
    return metrics(m, s);
  } finally {
    m.free();
  }
}
test("record identity ignores JSONB property order and preserves legacy exception decisions", () => {
  const original = fixture("2026-01")[0];
  const reordered = Object.fromEntries(
    Object.entries(original).reverse(),
  ) as typeof original;
  assert.equal(recordKey(original), recordKey(reordered));
  assert.notEqual(
    recordKey(original),
    recordKey({ ...reordered, amount: original.amount! + 100 }),
  );
  const s = newState();
  s.pending = s.pending.map(
    (r) => Object.fromEntries(Object.entries(r).reverse()) as typeof r,
  );
  stage(s, fixture("2026-01"), "2026-01");
  assert.equal(s.pending.length, 11);
  assert.equal(reconcile(s).exceptions.length, 0);
  assert.equal(calculate(s)[0].invoiced, 80000);
  const missing = { ...original, id: "MISSING", amount: null };
  s.pending = [missing];
  s.exceptions = [
    {
      id: "legacy-noncanonical-id",
      record: missing,
      reason: "Cost is missing.",
      assignee: "Named human",
      status: "closed",
      closure: "Waiting for original invoice",
    },
  ];
  const restored = reconcile(s).exceptions[0];
  assert.equal(restored.assignee, "Named human");
  assert.equal(restored.status, "closed");
  assert.equal(restored.closure, "Waiting for original invoice");
  assert.equal(restored.id, recordKey(missing));
});
test("business source freshness excludes unrelated independent imports", () => {
  const s = newState();
  s.activity = [
    {
      id: "2",
      at: "2026-02-02T00:00:00Z",
      actor: "You",
      action: "Imported independent workbook: notes.xlsx",
      sources: [],
    },
    {
      id: "1",
      at: "2026-02-01T00:00:00Z",
      actor: "You",
      action: "Imported 5 source records for 2026-02",
      sources: [],
    },
  ];
  assert.equal(sourceImportedAt(s), "2026-02-01T00:00:00Z");
  s.lastSourceImportAt = null;
  assert.equal(sourceImportedAt(s), null);
});
test("January independently specified project amounts, distinct payments and costs", () => {
  const s = newState(),
    [ac, ch] = calculate(s);
  assert.deepEqual(
    [
      ac.budget,
      ac.committed,
      ac.invoiced,
      ac.paid,
      ac.forecast,
      ac.variance,
      ac.outstanding,
    ],
    [750000, 620000, 80000, 25000, 680000, 70000, 55000],
  );
  assert.deepEqual(
    [ch.budget, ch.committed, ch.invoiced, ch.paid, ch.forecast],
    [500000, 430000, 40000, 15000, 470000],
  );
});
test("February reuses mappings, excludes unknown facts, and deduplicates across sources", () => {
  const s = newState();
  apply(s);
  stage(s, fixture("2026-02"), "2026-02");
  let r = reconcile(s);
  assert.equal(r.duplicates.length, 1);
  assert.equal(r.exceptions.length, 4);
  assert.ok(r.exceptions.some((e) => e.reason.includes("Vendor mapping")));
  s.rules.mappings["Frame and Company"] = { vendor: "Frame & Co", code: "200" };
  r = reconcile(s);
  assert.equal(r.exceptions.length, 3);
  const [ac, ch] = calculate(s);
  assert.deepEqual(
    [ac.budget, ac.committed, ac.invoiced, ac.paid, ac.forecast, ac.variance],
    [780000, 645000, 160000, 30000, 705000, 75000],
  );
  assert.deepEqual([ch.invoiced, ch.paid, ch.forecast], [75000, 25000, 470000]);
  const before = r.records.length;
  apply(s);
  stage(s, fixture("2026-02"), "2026-02");
  assert.equal(reconcile(s).records.length, before);
});
test("March correction changes current figures without modifying January snapshot", () => {
  const s = newState();
  const jan = calculate(s);
  const snapshot = JSON.stringify(jan);
  apply(s);
  s.rules.mappings["Frame and Company"] = { vendor: "Frame & Co", code: "200" };
  stage(s, fixture("2026-02"), "2026-02");
  apply(s);
  stage(s, fixture("2026-03"), "2026-03");
  const r = reconcile(s);
  assert.equal(r.exceptions.length, 4);
  const [ac, ch] = calculate(s);
  assert.equal(ac.invoiced, 205000);
  assert.equal(ac.paid, 80000);
  assert.equal(ac.forecast, 705000);
  assert.equal(ch.invoiced, 87000);
  assert.equal(JSON.stringify(jan), snapshot);
  assert.equal(s.rules.mappings["Frame and Company"].code, "200");
});
test("conflicting same-revision rows are both excluded; invoice payment is project scoped", () => {
  const s = newState();
  apply(s);
  const r = fixture("2026-02")[1];
  stage(
    s,
    [
      r,
      { ...r, amount: 2100000 },
      {
        ...fixture("2026-02")[3],
        id: "BAD",
        project: "CH",
        reference: "I-002",
      },
    ],
    "2026-02",
  );
  const result = reconcile(s);
  assert.equal(result.accepted.length, 0);
  assert.equal(result.exceptions.length, 3);
});
test("overpayments and corrections below paid balance are rejected", () => {
  const s = newState();
  apply(s);
  const invoice = s.records.find(
    (r) => r.id === "I-001" && r.project === "AC",
  )!;
  stage(
    s,
    [
      { ...invoice, revision: 2, amount: 2000000 },
      { ...fixture("2026-02")[3], amount: 900000 },
    ],
    "2026-02",
  );
  const r = reconcile(s);
  assert.equal(r.accepted.length, 0);
  assert.equal(r.exceptions.length, 2);
});
test("a revised payment replaces its old amount before another payment is checked", () => {
  const s = newState();
  apply(s);
  const old = s.records.find((r) => r.project === "AC" && r.id === "P-001")!;
  stage(
    s,
    [
      { ...old, revision: 2, amount: 2000000 },
      { ...old, id: "P-NEW", amount: 1000000 },
    ],
    "2026-02",
  );
  const result = reconcile(s);
  assert.equal(result.exceptions.length, 0);
  assert.equal(calculate(s)[0].paid, 30000);
});
test("exception assignment and closure persist; closing does not invent a cost", () => {
  const s = newState();
  apply(s);
  stage(s, fixture("2026-02"), "2026-02");
  s.exceptions = reconcile(s).exceptions;
  const missing = s.exceptions.find((e) => e.record.amount === null)!;
  missing.assignee = "Project lead";
  missing.status = "closed";
  missing.closure = "Excluded pending supplier evidence";
  const restored: State = JSON.parse(JSON.stringify(s));
  const r = reconcile(restored);
  const e = r.exceptions.find((e) => e.id === missing.id)!;
  assert.equal(e.assignee, "Project lead");
  assert.equal(e.status, "closed");
  assert.ok(!r.records.some((r) => r.id === "I-005"));
});
test("engine edit, undo, redo and serialized reload retain formulas and results", () => {
  const s = newState(),
    m = buildCostWorkbook(s, fixture("2026-01"));
  m.setUserInput(0, 5, 7, "35000");
  assert.equal(metrics(m, s)[0].forecast, 685000);
  m.undo();
  assert.equal(metrics(m, s)[0].forecast, 680000);
  m.redo();
  const restored = decode(encode(m));
  assert.equal(metrics(restored, s)[0].forecast, 685000);
  assert.equal(restored.getCellContent(0, 5, 8), "=MAX(D5,E5)+G5");
  m.free();
  restored.free();
});
test("XLSX export/reimport preserves coordinates, formulas, formats and calculated amounts", async () => {
  const s = newState(),
    m = buildCostWorkbook(s, fixture("2026-01"));
  const bytes = await exportWorkbook(m);
  const { model, report } = await readWorkbook(bytes, "fixture.xlsx");
  assert.equal(report.errors.length, 0);
  assert.equal(model.getWorksheetsProperties()[1].name, "CH");
  assert.equal(model.getCellContent(0, 9, 8), "=SUM(H5:H7)");
  assert.equal(model.getCellStyle(0, 9, 8).style.num_fmt, "#,##0.00");
  assert.equal(metrics(model, s)[0].forecast, 680000);
  m.free();
  model.free();
});
test("CSV uses values only and does not execute formula-looking content", async () => {
  const { model } = await readWorkbook(
    Buffer.from("Name,Value\nFormula,=1+1\n"),
    "input.csv",
  );
  assert.notEqual(model.getFormattedCellValue(0, 2, 2), "2");
  model.free();
  const records = await recordsFromCsv(
    Buffer.from(recordsCsv(fixture("2026-02"))),
    "roundtrip.csv",
  );
  assert.equal(records[7].amount, null);
  assert.equal(records[1].amount, 2000000);
});
test("record imports reject ambiguous duplicate column headers instead of selecting the first value", async () => {
  const csv = recordsCsv(fixture("2026-01"));
  await assert.rejects(
    recordsFromCsv(
      Buffer.from(csv.replace("id,revision", "id,id,revision")),
      "duplicate-header.csv",
    ),
    /distinct header/,
  );
});
test("unsupported external workbook references rejected, formula errors block verified exports", async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Test").getCell("A1").value = {
    formula: "[Other.xlsx]Sheet1!A1",
  };
  const { model, report } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "external.xlsx",
  );
  assert.ok(report.errors.length);
  model.free();
  const m = new Model("error", "en", "UTC", "en");
  m.setUserInput(0, 1, 1, "=1/0");
  await assert.rejects(exportWorkbook(m), /Cannot verify/);
  m.free();
});
test("text identifiers, booleans and boolean formulas preserve their value types", async () => {
  const wb = new ExcelJS.Workbook(),
    ws = wb.addWorksheet("Types");
  ws.getCell("B3").value = "00123";
  ws.getCell("C3").value = true;
  ws.getCell("D3").value = { formula: "1=1" };
  const { model, report } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "types.xlsx",
  );
  assert.equal(report.errors.length, 0);
  assert.equal(model.getFormattedCellValue(0, 3, 2), "00123");
  const out = new ExcelJS.Workbook();
  await out.xlsx.load((await exportWorkbook(model)) as never);
  assert.equal(out.worksheets[0].getCell("B3").value, "00123");
  assert.equal(out.worksheets[0].getCell("C3").value, true);
  assert.equal(out.worksheets[0].getCell("D3").formula, "1=1");
  model.free();
});
