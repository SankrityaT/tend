import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { initSync, Model } from "@ironcalc/wasm";
import type { State, CostRecord, Metric } from "./domain.js";
import { opened, written } from "./follow.js";
import { lineInputs } from "./domain.js";
const require = createRequire(import.meta.url);
initSync({
  module: readFileSync(
    join(dirname(require.resolve("@ironcalc/wasm")), "wasm_bg.wasm"),
  ),
});
export { Model };
/**
 * Many writes at once. The engine recalculates the whole workbook after
 * every single setUserInput unless it is told to wait: on a sheet of ten
 * thousand formulas that is ten milliseconds a write, so a tool that sets
 * twenty thousand cells would take an afternoon. Measured at 549 times
 * quicker with the recalculation held to the end.
 */
export function writing<T>(m: Model, work: () => T): T {
  m.pauseEvaluation();
  try {
    return work();
  } finally {
    m.resumeEvaluation();
    m.evaluate();
  }
}
export function columnName(n: number) {
  let out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
export function cellRef(sheet: string, row: number, col: number) {
  return `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : "'" + sheet.replaceAll("'", "''") + "'"}!${columnName(col)}${row}`;
}
export function numeric(
  m: Model,
  sh: number,
  row: number,
  col: number,
  view?: Model,
) {
  if (m.getCellType(sh, row, col) !== 1)
    throw new Error(
      `Unverified number at ${cellRef(m.getWorksheetsProperties()[sh].name, row, col)}. Missing values are not zero.`,
    );
  const content = m.getCellContent(sh, row, col),
    literal = Number(content);
  if (content.trim() && !content.startsWith("=") && Number.isFinite(literal))
    return literal;
  const copy = view ?? Model.from_bytes(m.toBytes(), m.getLanguage());
  try {
    copy.updateRangeStyle(
      { sheet: sh, row, column: col, width: 1, height: 1 },
      "num_fmt",
      "general",
    );
    const text = copy.getFormattedCellValue(sh, row, col),
      value = Number(text);
    if (!text || !Number.isFinite(value))
      throw new Error(
        "Unverified calculation at " +
          cellRef(m.getWorksheetsProperties()[sh].name, row, col),
      );
    return value;
  } finally {
    if (!view) copy.free();
  }
}
export function layout(s: State, index: number) {
  return (
    s.binding ?? {
      sheet: s.projects[index].id,
      sheetIndex: index,
      headerRow: 4,
      totalRow: 9,
      columns: {
        code: 1,
        name: 2,
        budget: 3,
        committed: 4,
        invoiced: 5,
        paid: 6,
        remaining: 7,
        forecast: 8,
        variance: 9,
        outstanding: 10,
      },
      rows: s.projects[index].lines.map((l, i) => ({
        code: l.code,
        row: i + 5,
      })),
      confirmedAt: "",
    }
  );
}
export function decode(bytes: string) {
  const model = Model.from_bytes(
    new Uint8Array(Buffer.from(bytes, "base64")),
    "en",
  );
  opened(model, bytes);
  return model;
}
export function encode(model: Model) {
  const bytes = Buffer.from(model.toBytes()).toString("base64");
  written(model, bytes);
  return bytes;
}
export function buildCostWorkbook(
  s: State,
  records: CostRecord[],
  previous?: string,
): Model {
  const m = previous
    ? decode(previous)
    : new Model("Monthly project costs", "en", "UTC", "en");
  if (s.binding) {
    const b = s.binding;
    m.pauseEvaluation();
    lineInputs(s, records, s.projects[0]).forEach((l) => {
      const row = b.rows.find((r) => r.code === l.code)?.row;
      if (!row) throw new Error("Cost row mapping is missing.");
      for (const field of [
        "budget",
        "committed",
        "invoiced",
        "paid",
        "remaining",
      ] as const)
        m.setUserInput(b.sheetIndex, row, b.columns[field], String(l[field]));
    });
    m.resumeEvaluation();
    m.evaluate();
    return m;
  }
  if (!previous) {
    s.projects.forEach((p, i) => {
      if (i) m.newSheet();
      m.renameSheet(i, p.id);
    });
  }
  m.pauseEvaluation();
  s.projects.forEach((p, sh) => {
    const rows = lineInputs(s, records, p);
    m.setUserInput(sh, 1, 1, `${p.name} · ${s.period} · FICTIONAL`);
    m.setUserInput(
      sh,
      2,
      1,
      "Budget and forecast are distinct. Payments do not add cost.",
    );
    const headers = [
      "Cost code",
      "Work package",
      "Approved budget",
      "Committed",
      "Invoiced",
      "Paid",
      "Uncommitted ETC",
      "Forecast",
      "Budget remaining",
      "Unpaid invoices",
    ];
    headers.forEach((v, c) => m.setUserInput(sh, 4, c + 1, v));
    rows.forEach((l, i) => {
      const r = i + 5;
      const values = [
        l.code,
        l.name,
        l.budget,
        l.committed,
        l.invoiced,
        l.paid,
        l.remaining,
      ];
      values.forEach((v, c) => m.setUserInput(sh, r, c + 1, String(v)));
      if (!previous) {
        m.setUserInput(sh, r, 8, `=MAX(D${r},E${r})+G${r}`);
        m.setUserInput(sh, r, 9, `=C${r}-H${r}`);
        m.setUserInput(sh, r, 10, `=E${r}-F${r}`);
      }
    });
    m.setUserInput(sh, 9, 2, "PROJECT TOTAL");
    if (!previous) {
      for (let c = 3; c <= 10; c++)
        m.setUserInput(
          sh,
          9,
          c,
          `=SUM(${String.fromCharCode(64 + c)}5:${String.fromCharCode(64 + c)}7)`,
        );
      m.setColumnsWidth(sh, 1, 1, 98);
      m.setColumnsWidth(sh, 2, 2, 185);
      m.setColumnsWidth(sh, 3, 10, 145);
      m.setFrozenRowsCount(sh, 4);
      m.setFrozenColumnsCount(sh, 2);
      m.updateRangeStyle(
        { sheet: sh, row: 4, column: 1, width: 10, height: 1 },
        "font.b",
        "true",
      );
      m.updateRangeStyle(
        { sheet: sh, row: 9, column: 1, width: 10, height: 1 },
        "font.b",
        "true",
      );
      m.updateRangeStyle(
        { sheet: sh, row: 5, column: 3, width: 8, height: 5 },
        "num_fmt",
        "#,##0.00",
      );
    }
  });
  m.resumeEvaluation();
  m.evaluate();
  return m;
}
export function metrics(m: Model, s: State): Metric[] {
  const view = Model.from_bytes(m.toBytes(), m.getLanguage());
  try {
    return s.projects.map((p, sh) => {
      const b = layout(s, sh);
      const n = (col: number) => {
        return numeric(m, b.sheetIndex, b.totalRow, col, view);
      };
      for (const row of [...b.rows.map((r) => r.row), b.totalRow]) {
        const get = (col: number) => numeric(m, b.sheetIndex, row, col, view);
        if (
          Math.round(get(b.columns.variance) * 100) !==
          Math.round((get(b.columns.budget) - get(b.columns.forecast)) * 100)
        )
          throw new Error(
            "Budget remaining must equal approved budget minus forecast at " +
              cellRef(b.sheet, row, b.columns.variance) +
              ". Confirm a compatible definition before relying on this view.",
          );
        if (
          Math.round(get(b.columns.outstanding) * 100) !==
          Math.round((get(b.columns.invoiced) - get(b.columns.paid)) * 100)
        )
          throw new Error(
            "Unpaid invoices must equal invoiced minus paid at " +
              cellRef(b.sheet, row, b.columns.outstanding) +
              ". Confirm a compatible definition before relying on this view.",
          );
      }
      return {
        project: p.id,
        budget: n(b.columns.budget),
        committed: n(b.columns.committed),
        invoiced: n(b.columns.invoiced),
        paid: n(b.columns.paid),
        forecast: n(b.columns.forecast),
        variance: n(b.columns.variance),
        outstanding: n(b.columns.outstanding),
        cells: {
          ...Object.fromEntries(
            (
              [
                "budget",
                "committed",
                "invoiced",
                "paid",
                "forecast",
                "variance",
                "outstanding",
              ] as const
            ).map((k) => [k, cellRef(b.sheet, b.totalRow, b.columns[k])]),
          ),
        },
      };
    });
  } finally {
    view.free();
  }
}
/**
 * The cells the deterministic review reads, per project: for every cost row
 * and the total row, the six cells whose tie-outs it checks. Recorded as real
 * read events so the grid can show where the local check looked.
 */
export function checkedCells(
  s: State,
): { project: string; sheet: string; cells: string[] }[] {
  return s.projects.map((p, index) => {
    const b = layout(s, index);
    const cells: string[] = [];
    for (const row of [...b.rows.map((r) => r.row), b.totalRow])
      for (const field of [
        "budget",
        "forecast",
        "variance",
        "invoiced",
        "paid",
        "outstanding",
      ] as const)
        cells.push(cellRef(b.sheet, row, b.columns[field]));
    return { project: p.id, sheet: b.sheet, cells };
  });
}
export function checkCostStructure(m: Model, s: State) {
  const props = m.getWorksheetsProperties();
  s.projects.forEach((_p, index) => {
    const b = layout(s, index);
    if (props[b.sheetIndex]?.name !== b.sheet)
      throw new Error(
        "Mapped sheet names must remain unchanged. Undo structural changes or re-confirm the workbook mapping.",
      );
    for (const r of b.rows)
      if (
        m.getFormattedCellValue(b.sheetIndex, r.row, b.columns.code) !== r.code
      )
        throw new Error(
          "Mapped cost-code rows moved. Undo the structural edit before saving this bound workflow.",
        );
  });
}
