import { z } from "zod";
import { decode, encode, numeric, columnName, metrics } from "./calculation.js";
import { populated } from "./files.js";
import { event, type State, type ColumnBindings } from "./domain.js";
import { BINDING_ALIASES, normalizeHeader } from "./binding-aliases.js";
const col = z.number().int().min(1).max(60);
export const bindingSchema = z.object({
  sheet: z.string().min(1).max(100),
  headerRow: z.number().int().min(1).max(100),
  totalRow: z.number().int().min(2).max(3000),
  projectId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  projectName: z.string().trim().min(1).max(100),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  currency: z.literal("USD"),
  columns: z.object({
    code: col,
    name: col,
    budget: col,
    committed: col,
    invoiced: col,
    paid: col,
    remaining: col,
    forecast: col,
    variance: col,
    outstanding: col,
  }),
});
export function inspect(bytes: string) {
  const m = decode(bytes);
  try {
    return m.getWorksheetsProperties().map((sheet, sh) => {
      const cells = populated(m, sh),
        maxRow = cells.reduce((max, c) => (c.row > max ? c.row : max), 1),
        maxCol = cells.reduce((max, c) => (c.col > max ? c.col : max), 1);
      const headers = [];
      for (let row = 1; row <= Math.min(maxRow, 40); row++) {
        const values = cells
          .filter((c) => c.row === row)
          .map((c) => ({
            column: c.col,
            value: m.getFormattedCellValue(sh, row, c.col),
          }));
        const columns: Partial<ColumnBindings> = {};
        for (const field of Object.keys(
          BINDING_ALIASES,
        ) as (keyof ColumnBindings)[]) {
          const cell = values.find((c) =>
            BINDING_ALIASES[field].includes(normalizeHeader(c.value)),
          );
          if (cell) columns[field] = cell.column;
        }
        if (Object.keys(columns).length >= 4)
          headers.push({ row, values, columns });
      }
      return {
        name: sheet.name,
        index: sh,
        maxRow,
        maxCol,
        headers,
        sample: cells
          .filter((c) => c.row <= Math.min(maxRow, 30))
          .slice(0, 120)
          .map((c) => ({
            row: c.row,
            column: c.col,
            value: m.getFormattedCellValue(sh, c.row, c.col),
            formula: c.content.startsWith("=") ? c.content : null,
          })),
      };
    });
  } finally {
    m.free();
  }
}
export function bindWorkbook(s: State, input: unknown) {
  const b = bindingSchema.parse(input);
  if (!s.importedWorkbook) throw new Error("Import a workbook first.");
  if (new Set(Object.values(b.columns)).size !== 10)
    throw new Error("Each business field must have its own column.");
  const m = decode(s.importedWorkbook);
  try {
    const sh = m.getWorksheetsProperties().findIndex((p) => p.name === b.sheet);
    if (sh < 0) throw new Error("Selected sheet does not exist.");
    const rows = populated(m, sh)
      .filter(
        (c) =>
          c.col === b.columns.code && c.row > b.headerRow && c.row < b.totalRow,
      )
      .map((c) => ({
        row: c.row,
        code: m.getFormattedCellValue(sh, c.row, c.col).trim(),
      }))
      .filter((r) => r.code);
    if (!rows.length || rows.length > 200)
      throw new Error(
        "Map between 1 and 200 cost-code rows before the total row.",
      );
    if (new Set(rows.map((r) => r.code)).size !== rows.length)
      throw new Error(
        "Cost codes must be unique. Sorting may have detached the mapped records.",
      );
    const lines = rows.map((r) => {
      const name = m.getFormattedCellValue(sh, r.row, b.columns.name);
      if (!name) throw new Error("Each cost code needs a work-package name.");
      const budget = numeric(m, sh, r.row, b.columns.budget),
        remaining = numeric(m, sh, r.row, b.columns.remaining);
      const committed = numeric(m, sh, r.row, b.columns.committed),
        invoiced = numeric(m, sh, r.row, b.columns.invoiced),
        paid = numeric(m, sh, r.row, b.columns.paid);
      if (
        [budget, remaining, committed, invoiced, paid].some((n) => n < 0) ||
        paid > invoiced
      )
        throw new Error(
          "The initial supported baseline requires nonnegative amounts and paid no greater than invoiced.",
        );
      if (!m.getCellContent(sh, r.row, b.columns.forecast).startsWith("="))
        throw new Error(
          "Forecast must retain an explicit supported formula in every cost row.",
        );
      numeric(m, sh, r.row, b.columns.forecast);
      for (const [field, formula] of [
        [
          "variance",
          `=${columnName(b.columns.budget)}${r.row}-${columnName(b.columns.forecast)}${r.row}`,
        ],
        [
          "outstanding",
          `=${columnName(b.columns.invoiced)}${r.row}-${columnName(b.columns.paid)}${r.row}`,
        ],
      ] as const) {
        if (!m.getCellContent(sh, r.row, b.columns[field]))
          m.setUserInput(sh, r.row, b.columns[field], formula);
      }
      return {
        code: r.code,
        name,
        budget: Math.round(budget * 100),
        remaining: Math.round(remaining * 100),
        baseline: {
          committed: Math.round(committed * 100),
          invoiced: Math.round(invoiced * 100),
          paid: Math.round(paid * 100),
        },
      };
    });
    for (const field of [
      "budget",
      "committed",
      "invoiced",
      "paid",
      "remaining",
      "forecast",
      "variance",
      "outstanding",
    ] as const) {
      const c = b.columns[field];
      if (!m.getCellContent(sh, b.totalRow, c))
        m.setUserInput(
          sh,
          b.totalRow,
          c,
          "=SUM(" + rows.map((r) => `${columnName(c)}${r.row}`).join(",") + ")",
        );
      numeric(m, sh, b.totalRow, c);
    }
    s.projects = [
      {
        id: b.projectId,
        name: b.projectName,
        address: "Imported project-cost workbook",
        baselinePeriod: b.period,
        lines,
      },
    ];
    // The imported workbook becomes the project: what was remembered about
    // it becomes what is remembered about the project.
    s.memory = (s.memory ?? [])
      .filter((item) => item.workbook === "imported")
      .map((item) => ({ ...item, workbook: "project" as const }));
    s.questions = (s.questions ?? [])
      .filter((q) => q.workbook === "imported")
      .map((q) => ({ ...q, workbook: "project" as const, period: b.period }));
    s.binding = {
      sheet: b.sheet,
      sheetIndex: sh,
      headerRow: b.headerRow,
      totalRow: b.totalRow,
      columns: b.columns,
      rows,
      confirmedAt: new Date().toISOString(),
    };
    s.fictional = false;
    s.period = b.period;
    s.records = [];
    s.pending = [];
    s.exceptions = [];
    s.reports = [];
    s.rules.confirmed = false;
    s.rules.confirmedAt = null;
    s.rules.mappings = {};
    metrics(m, s);
    s.workbook = encode(m);
    s.workbookOriginalId = s.importedOriginalId ?? null;
    s.workbookName = s.importedName;
    s.workbookCompatibility = [...s.compatibility];
    s.lastSourceImportAt = s.importedAt ?? new Date().toISOString();
    s.importedAt = null;
    s.importedOriginalId = null;
    s.importedWorkbook = null;
    s.explanation = null;
    s.explanationRevision = null;
    event(
      s,
      "Confirmed imported workbook meanings and baseline; approved empty total/variance formula creation",
    );
  } finally {
    m.free();
  }
}
