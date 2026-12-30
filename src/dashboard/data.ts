import type { Model } from "@ironcalc/wasm";
import {
  numberIn,
  type DashboardChart,
  type PaletteName,
} from "../../server/dashboard-spec";
import { columnNumber } from "../chat/refs";
import { runQuery } from "../../server/chart-query";

/**
 * Palettes chosen for charts: a lead colour, companions that stay apart on
 * screen, and the deep tone each 3D side is shaded with.
 */
export const PALETTE: Record<
  PaletteName,
  { colors: string[]; deep: string; wash: string }
> = {
  ember: {
    colors: ["#E0703A", "#F2A65A", "#B5462A", "#F6C9A0", "#8E5B3F", "#D98C6A"],
    deep: "#6E2F17",
    wash: "#FFF4EC",
  },
  ocean: {
    colors: ["#2F6FD6", "#6FA6F2", "#1F4B91", "#A9C9F6", "#4C86C2", "#8FB3E0"],
    deep: "#15325F",
    wash: "#EEF4FD",
  },
  forest: {
    colors: ["#2E8B57", "#7CC49A", "#1D6041", "#B7DDC6", "#56A177", "#9CCBB0"],
    deep: "#123D29",
    wash: "#EEF7F1",
  },
  plum: {
    colors: ["#7A4FD1", "#B08BF0", "#553196", "#D6C6F7", "#9468DD", "#C1A9F2"],
    deep: "#301B5C",
    wash: "#F4F0FD",
  },
  graphite: {
    colors: ["#3D4452", "#8C95A8", "#262B35", "#C8CEDA", "#5E6778", "#A6AEBE"],
    deep: "#161A21",
    wash: "#F2F4F7",
  },
};

/** The shown values of a range, in reading order. */
export function readRange(model: Model, range: string): string[] {
  const [start, end = ""] = range.split(":");
  const at = start.lastIndexOf("!");
  const sheetName = start
    .slice(0, at)
    .replace(/^'(.*)'$/, "$1")
    .replace(/''/g, "'");
  const sheet = model
    .getWorksheetsProperties()
    .findIndex((s) => s.name === sheetName);
  if (sheet < 0) return [];
  const cell = (ref: string) => {
    const m = /^\$?([A-Z]{1,2})\$?(\d{1,5})$/.exec(ref);
    return m ? { col: columnNumber(m[1]), row: Number(m[2]) } : null;
  };
  const a = cell(start.slice(at + 1)),
    b = end ? cell(end.includes("!") ? end.split("!")[1] : end) : a;
  if (!a || !b) return [];
  const out: string[] = [];
  for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
    for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++)
      out.push(model.getFormattedCellValue(sheet, row, col));
  return out.slice(0, 200);
}

export type ChartData = {
  labels: string[];
  series: { name: string; values: number[] }[];
};

/** A chart's figures, read from the workbook as it is now. */
export function chartData(model: Model, chart: DashboardChart): ChartData {
  if (chart.query?.sheet) {
    // Raw rows, grouped and totalled live.
    try {
      const q = runQuery(model, chart.query);
      return {
        labels: q.labels,
        series: q.series.length
          ? q.series
          : [
              {
                name: chart.series[0]?.name || chart.query.measure,
                values: q.values,
              },
            ],
      };
    } catch {
      return { labels: [], series: [{ name: chart.title, values: [] }] };
    }
  }
  const labels = chart.labels
    ? readRange(model, chart.labels)
    : chart.labelList;
  const series = chart.series.map((s) => ({
    name: s.name,
    values: readRange(model, s.range).map((v) => numberIn(v) ?? 0),
  }));
  return { labels: labels.map((l) => l.replace(/^'/, "").trim()), series };
}

/** Amounts the way the workbook's people read them: lakh and crore for ₹. */
export function formatter(chart: Pick<DashboardChart, "format" | "currency">) {
  const indian = chart.currency === "₹";
  const locale = indian ? "en-IN" : "en-US";
  const full = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const symbol = chart.format === "currency" ? chart.currency || "" : "";
  // The minus goes before the sign for the money: -$5,000, as it is written.
  const written = (n: number, as: Intl.NumberFormat) => {
    const text = as.format(Math.abs(n));
    const minus = n < 0 && /[1-9]/.test(text) ? "-" : "";
    return `${minus}${symbol}${symbol.length > 1 ? " " : ""}${text}`;
  };
  const short = (n: number) =>
    chart.format === "percent"
      ? percent.format(n)
      : Math.abs(n) >= 10000
        ? written(n, compact)
        : written(Math.round(n), full);
  return {
    full: (n: number) =>
      chart.format === "percent" ? percent.format(n) : written(n, full),
    short,
    /** The steps of one axis, all of them in the same unit. */
    axis: (steps: number[]) =>
      chart.format !== "percent" && steps.some((n) => Math.abs(n) >= 10000)
        ? (n: number) => written(n, compact)
        : short,
  };
}
