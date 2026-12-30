import { z } from "zod";
import type { Model } from "@ironcalc/wasm";
import { cellRef } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { runQuery } from "./chart-query.js";
import {
  CHART_KINDS,
  FORMATS,
  PALETTES,
  WIDTHS,
  numberIn,
  type DashboardChart,
} from "./dashboard-spec.js";

export * from "./dashboard-spec.js";

/**
 * A dashboard as an agent designs it. Every field is present, empty when
 * unused, because the model's tool schema is strict.
 */
export const dashboardSchema = z.object({
  title: z.string().min(1).max(80),
  subtitle: z.string().max(200),
  palette: z.enum(PALETTES),
  charts: z
    .array(
      z.object({
        kind: z.enum(CHART_KINDS),
        title: z.string().min(1).max(80),
        note: z.string().max(200),
        labels: z.string().max(150),
        label_list: z.array(z.string().max(40)).max(24),
        series: z
          .array(
            z.object({ name: z.string().max(40), range: z.string().max(150) }),
          )
          .min(1)
          .max(4),
        format: z.enum(FORMATS),
        currency: z.string().max(4),
        width: z.enum(WIDTHS),
        highlight: z.string().max(60),
        // Raw rows grouped live: sheet "" when the chart uses ranges.
        query: z.object({
          sheet: z.string().max(100),
          header_row: z.number().int().min(0).max(20000),
          group_by: z.string().max(100),
          by_month: z.boolean(),
          split_by: z.string().max(100),
          measure: z.string().max(100),
          fn: z.enum(["sum", "count", "avg", "min", "max"]),
          where: z
            .array(
              z.object({
                column: z.string().max(100),
                op: z.enum(["=", "!=", ">", "<", "contains"]),
                value: z.string().max(200),
              }),
            )
            .max(4),
          order: z.enum(["value", "label"]),
          limit: z.number().int().min(1).max(24),
        }),
      }),
    )
    .min(1)
    .max(8),
});
export type DashboardInput = z.infer<typeof dashboardSchema>;

/** The cells of a range, in reading order, capped. */
export function cellsOf(range: string, limit = 200) {
  const [start, end = ""] = range.trim().split(":");
  const from = parseCell(start);
  if (!from) throw new Error(`${range} is not a range in this workbook.`);
  const to = end
    ? parseCell(end.includes("!") ? end : `${start.split("!")[0]}!${end}`)
    : from;
  if (!to || to.sheet !== from.sheet)
    throw new Error(`${range} is not a range in this workbook.`);
  const cells: { sheet: string; row: number; col: number }[] = [];
  for (
    let row = Math.min(from.row, to.row);
    row <= Math.max(from.row, to.row);
    row++
  )
    for (
      let col = Math.min(from.col, to.col);
      col <= Math.max(from.col, to.col);
      col++
    )
      cells.push({ sheet: from.sheet, row, col });
  if (cells.length > limit)
    throw new Error(
      `${range} is larger than a chart can show (${limit} cells).`,
    );
  return cells;
}

/**
 * Check a design against the workbook: every range exists, series line up
 * with their labels, and there are numbers to show. Returns the chart specs
 * to save and what each chart shows now, for the agent to describe.
 */
export function checkDashboard(model: Model, input: DashboardInput) {
  const sheets = model.getWorksheetsProperties().map((p) => p.name);
  const read = (range: string) =>
    cellsOf(range).map((c) => {
      const sheet = sheets.indexOf(c.sheet);
      if (sheet < 0) throw new Error(`There is no sheet called ${c.sheet}.`);
      return model.getFormattedCellValue(sheet, c.row, c.col);
    });
  const shown: {
    title: string;
    labels: string[];
    series: { name: string; values: (number | null)[] }[];
  }[] = [];
  const charts: DashboardChart[] = input.charts.map((chart) => {
    if (chart.query.sheet) {
      // Grouped live from raw rows: checked by running it now.
      const q = runQuery(model, chart.query);
      if (!q.values.some((v) => v !== 0))
        throw new Error(`${chart.title} has no numbers for that query.`);
      if (
        (chart.kind === "stacked" || chart.kind === "heatmap") &&
        !q.series.length
      )
        throw new Error(
          `${chart.title}: a ${chart.kind} needs query.split_by, a second column to split each group by.`,
        );
      shown.push({
        title: chart.title,
        labels: q.labels,
        series: q.series.length
          ? q.series
          : [
              {
                name: chart.series[0]?.name || chart.query.measure,
                values: q.values,
              },
            ],
      });
      return {
        kind: chart.kind,
        title: chart.title,
        note: chart.note,
        labels: "",
        labelList: [],
        series: [
          { name: chart.series[0]?.name || chart.query.measure, range: "" },
        ],
        format: chart.format,
        currency: chart.currency,
        width: chart.width,
        query: chart.query,
        highlight: chart.highlight,
      };
    }
    const labels = chart.labels ? read(chart.labels) : chart.label_list;
    const series = chart.series.map((s) => ({
      name: s.name,
      values: read(s.range).map(numberIn),
    }));
    if (chart.kind !== "kpi") {
      if (!labels.length)
        throw new Error(
          `${chart.title} needs category labels: a range or a list.`,
        );
      for (const s of series)
        if (s.values.length !== labels.length)
          throw new Error(
            `${chart.title}: ${s.name || "the series"} has ${s.values.length} values for ${labels.length} labels.`,
          );
    }
    if (!series.some((s) => s.values.some((v) => v !== null)))
      throw new Error(`${chart.title} has no numbers in its ranges.`);
    if (chart.kind === "donut" && series.length > 1)
      throw new Error(`${chart.title}: a donut shows one series.`);
    shown.push({ title: chart.title, labels, series });
    return {
      kind: chart.kind,
      title: chart.title,
      note: chart.note,
      labels: chart.labels,
      labelList: chart.label_list,
      series: chart.series.map((s) => ({
        name: s.name,
        range: normalized(s.range),
      })),
      format: chart.format,
      currency: chart.currency,
      width: chart.width,
      highlight: chart.highlight,
    };
  });
  return { charts, shown };
}

function normalized(range: string) {
  const cells = cellsOf(range);
  const a = cells[0],
    b = cells[cells.length - 1];
  const from = cellRef(a.sheet, a.row, a.col);
  return a === b
    ? from
    : `${from}:${cellRef(b.sheet, b.row, b.col).split("!")[1]}`;
}

/** Every range a design reads, for checking it was read first. */
export function rangesOf(input: DashboardInput) {
  return input.charts.flatMap((chart) =>
    chart.query.sheet
      ? []
      : [
          ...(chart.labels ? [chart.labels] : []),
          ...chart.series.map((s) => s.range),
        ],
  );
}
