import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { auditWorkbook } from "../server/workbook-map.js";
import { runQuery } from "../server/chart-query.js";
import { checkDashboard, dashboardSchema } from "../server/dashboards.js";

async function load(build: (wb: ExcelJS.Workbook) => void) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "fictional.xlsx",
  );
  return model;
}

test("checks catch a total that skips a subject and a number stored as text", async () => {
  const m = await load((wb) => {
    const ws = wb.addWorksheet("Marks");
    ["Roll", "English", "Maths", "Science", "Total"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    for (let r = 2; r <= 41; r++) {
      ws.getCell(r, 1).value = r;
      ws.getCell(r, 2).value = 50 + r;
      ws.getCell(r, 3).value = r === 17 ? "72" : 60 + r;
      ws.getCell(r, 4).value = 70;
      ws.getCell(r, 5).value = {
        formula: r === 30 ? `SUM(B${r}:C${r})` : `SUM(B${r}:D${r})`,
      };
    }
  });
  try {
    const findings = auditWorkbook(m);
    const outlier = findings.find((f) => f.kind === "formula-outlier");
    assert.equal(outlier?.cell, "Marks!E30");
    assert.equal(outlier?.fix, "=SUM(B30:D30)");
    const text = findings.find((f) => f.kind === "number-as-text");
    assert.equal(text?.cell, "Marks!C17");
    assert.equal(text?.fix, "72");
    // Evidence stays small however long the column is.
    assert.ok(findings.every((f) => (f.evidence?.length ?? 0) <= 30));
  } finally {
    m.free();
  }
});

test("a chart groups raw rows live: by a column, by month, filtered, with the rest as Other", async () => {
  const m = await load((wb) => {
    const ws = wb.addWorksheet("Visits");
    ["Date", "Doctor", "Fee", "Paid"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    const doctors = ["Mehta", "Khan", "Sen"];
    for (let i = 0; i < 90; i++) {
      const r = i + 2;
      ws.getCell(r, 1).value = `2026-0${(i % 3) + 1}-1${i % 9}`;
      ws.getCell(r, 2).value = doctors[i % 3];
      ws.getCell(r, 3).value = 100 * ((i % 3) + 1);
      ws.getCell(r, 4).value = i % 10 === 0 ? "No" : "Yes";
    }
  });
  try {
    const base = {
      sheet: "visits",
      header_row: 1,
      group_by: "Doctor",
      by_month: false,
      split_by: "",
      measure: "Fee",
      fn: "sum" as const,
      where: [],
      order: "value" as const,
      limit: 12,
    };
    const byDoctor = runQuery(m, base);
    assert.deepEqual(byDoctor.labels, ["Sen", "Khan", "Mehta"]);
    assert.deepEqual(byDoctor.values, [9000, 6000, 3000]);
    const byMonth = runQuery(m, {
      ...base,
      group_by: "Date",
      by_month: true,
      fn: "count",
      order: "label",
    });
    assert.deepEqual(byMonth.labels, ["2026-01", "2026-02", "2026-03"]);
    assert.deepEqual(byMonth.values, [30, 30, 30]);
    const unpaid = runQuery(m, {
      ...base,
      group_by: "",
      where: [{ column: "Paid", op: "=", value: "No" }],
    });
    assert.deepEqual(unpaid.labels, ["Total"]);
    assert.equal(unpaid.values[0], 1800);
    // Split by a second column: one series per paid state, per doctor.
    const split = runQuery(m, { ...base, split_by: "Paid" });
    assert.deepEqual(
      split.series.map((s) => s.name),
      ["Yes", "No"],
    );
    assert.deepEqual(
      split.series.map((s) => s.values.reduce((a, b) => a + b, 0)),
      [18000 - 1800, 1800],
    );
    // Doctor by month: the months come from the split column.
    const heat = runQuery(m, { ...base, split_by: "Date", by_month: true });
    assert.deepEqual(
      heat.series.map((s) => s.name),
      ["2026-01", "2026-02", "2026-03"],
    );
    const top = runQuery(m, { ...base, limit: 2 });
    assert.deepEqual(top.labels, ["Sen", "Other"]);
    assert.equal(top.values[1], 9000);
    // A dashboard design is checked by running it; a wrong column says
    // which columns exist.
    const design = (group: string) =>
      dashboardSchema.parse({
        title: "Clinic",
        subtitle: "",
        palette: "forest",
        charts: [
          {
            kind: "column",
            title: "Fees by doctor",
            note: "",
            labels: "",
            label_list: [],
            series: [{ name: "Fees", range: "" }],
            format: "currency",
            currency: "₹",
            width: "full",
            highlight: "",
            query: { ...base, group_by: group },
          },
        ],
      });
    const ok = checkDashboard(m, design("Doctor"));
    assert.equal(ok.charts[0].query?.group_by, "Doctor");
    assert.deepEqual(ok.shown[0].labels, ["Sen", "Khan", "Mehta"]);
    assert.throws(
      () => checkDashboard(m, design("Surgeon")),
      /Columns: Date \(A\), Doctor \(B\)/,
    );
  } finally {
    m.free();
  }
});
