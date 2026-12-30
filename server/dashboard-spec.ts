/**
 * What a dashboard is, with nothing that needs a server: shared by the API
 * and the page. Every number on it is a range in the workbook, read live,
 * so a dashboard never holds figures of its own.
 */
export const CHART_KINDS = [
  "kpi",
  "ranked",
  "gauge",
  "column",
  "stacked",
  "bar",
  "line",
  "area",
  "donut",
  "heatmap",
  "table",
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
import type { ChartQuery } from "./chart-query.js";

export const PALETTES = [
  "ember",
  "ocean",
  "forest",
  "plum",
  "graphite",
] as const;
export type PaletteName = (typeof PALETTES)[number];
export const FORMATS = ["number", "currency", "percent"] as const;
export const WIDTHS = ["full", "half", "third"] as const;

export type DashboardChart = {
  kind: ChartKind;
  title: string;
  /** One line on what the chart shows, in the owner's terms. */
  note: string;
  /** A range holding the category names, or "" with names in labelList. */
  labels: string;
  labelList: string[];
  /** Up to four series, each a range as long as the labels. A KPI sums its
   *  range. */
  series: { name: string; range: string }[];
  format: (typeof FORMATS)[number];
  /** The symbol to show before amounts, like "₹" or "$". */
  currency: string;
  width: (typeof WIDTHS)[number];
  /** Rows grouped and totalled live, instead of labels and series ranges. */
  query?: ChartQuery;
  /** A label to call out: the bar or slice to lift, the share a gauge
   *  shows. "" for none. */
  highlight?: string;
};
export type Dashboard = {
  id: string;
  title: string;
  subtitle: string;
  palette: PaletteName;
  charts: DashboardChart[];
  /** Who made it, from which run, for which workbook, when. */
  agentId: string;
  runId?: string;
  workbook: string;
  createdAt: string;
};

export const MAX_DASHBOARDS = 20;

/** A number from a cell's shown value: "1,23,456.00", "₹ 5,000", "16%". */
export function numberIn(value: string) {
  const clean = value.replace(/[,\s₹$€£]/g, "");
  if (!clean || !/^[-+(]?\d*\.?\d+(?:[eE][-+]?\d+)?%?\)?$/.test(clean))
    return null;
  const negative = clean.startsWith("(") || clean.startsWith("-");
  const n = Number(clean.replace(/[()%+-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return (negative ? -n : n) / (clean.endsWith("%") ? 100 : 1);
}
