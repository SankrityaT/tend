/**
 * A chart over raw rows: group them, filter them and total a column, live
 * from the workbook. "Fees by doctor" or "unpaid by month" from a sheet of
 * appointments needs no summary table; the grouping happens here, on the
 * page and on the server alike. Browser-safe: it only reads the engine.
 */
// No imports: the page loads this file too, and its bundler resolves only
// plain module paths. The number reading matches dashboard-spec's numberIn.
function numberIn(value: string) {
  const clean = value.replace(/[,\s₹$€£]/g, "");
  if (!clean || !/^[-+(]?\d*\.?\d+(?:[eE][-+]?\d+)?%?\)?$/.test(clean))
    return null;
  const negative = clean.startsWith("(") || clean.startsWith("-");
  const n = Number(clean.replace(/[()%+-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return (negative ? -n : n) / (clean.endsWith("%") ? 100 : 1);
}

type Reader = {
  getWorksheetsProperties(): { name: string }[];
  getRowsWithData(sheet: number, column: number): ArrayLike<number>;
  getFormattedCellValue(sheet: number, row: number, column: number): string;
};

export type ChartQuery = {
  sheet: string;
  header_row: number;
  /** A column whose values name the bars or slices; "" for one total. */
  group_by: string;
  /** Group dates by month ("2026-03") instead of by day. */
  by_month: boolean;
  /** A second column that splits each group into series: fees by doctor,
   *  split by month; "" for one series. */
  split_by?: string;
  measure: string;
  fn: "sum" | "count" | "avg" | "min" | "max";
  where: {
    column: string;
    op: "=" | "!=" | ">" | "<" | "contains";
    value: string;
  }[];
  /** Largest first, or in label order (months, names). */
  order: "value" | "label";
  limit: number;
};

const COLUMNS = 60;
export const MIXED =
  "These rows are records out of the books in QuickBooks, where one sale is an invoice, the payment of it and a deposit. Added together it would be counted several times. Take one kind at a time: group by What, or only take the rows where What is, say, Invoice.";
const norm = (text: string) =>
  text.replace(/^'/, "").replace(/\s+/g, " ").trim().toLowerCase();
const letters = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};

/** Labels and one value each, as the workbook stands now. */
export function runQuery(model: Reader, q: ChartQuery) {
  const sheet = model
    .getWorksheetsProperties()
    .findIndex((s) => s.name.toLowerCase() === q.sheet.trim().toLowerCase());
  if (sheet < 0) throw new Error(`There is no sheet called ${q.sheet}.`);
  const headers: { name: string; column: number }[] = [];
  let last = q.header_row;
  for (let c = 1; c <= COLUMNS; c++) {
    const rows = model.getRowsWithData(sheet, c);
    if (!rows.length) continue;
    for (let i = 0; i < rows.length; i++) if (rows[i] > last) last = rows[i];
    const name = model.getFormattedCellValue(sheet, q.header_row, c).trim();
    if (name) headers.push({ name, column: c });
  }
  const column = (ref: string) => {
    const found =
      headers.find((h) => norm(h.name) === norm(ref)) ??
      (/^[A-Z]{1,2}$/.test(ref.trim())
        ? {
            name: ref.trim(),
            column: [...ref.trim()].reduce(
              (s, ch) => s * 26 + ch.charCodeAt(0) - 64,
              0,
            ),
          }
        : undefined);
    if (!found)
      throw new Error(
        `No column called ${ref} under row ${q.header_row} of ${q.sheet}. Columns: ${headers
          .slice(0, 30)
          .map((h) => `${h.name} (${letters(h.column)})`)
          .join(", ")}.`,
      );
    return found.column;
  };
  const measure = column(q.measure);
  const group = q.group_by ? column(q.group_by) : 0;
  const split = q.split_by ? column(q.split_by) : 0;
  const where = q.where.map((w) => ({ ...w, column: column(w.column) }));
  const value = (row: number, c: number) =>
    model.getFormattedCellValue(sheet, row, c).trim();
  const buckets = new Map<string, number[]>();
  // Which kinds of record are added into each, where they are only records.
  const headed = (name: string) =>
    headers.find((h) => norm(h.name) === name)?.column ?? 0;
  const ids = q.fn === "sum" || q.fn === "avg" ? headed("feed id") : 0,
    what = headed("what"),
    kinds = new Map<string, Set<string>>();
  // Per group, per split value: the numbers for each series.
  const parts = new Map<string, Map<string, number[]>>();
  const month = (key: string) => {
    // 2026-03-15 and 15/03/2026 both become 2026-03.
    const iso = /^(\d{4})-(\d{2})/.exec(key);
    const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(key);
    return iso
      ? `${iso[1]}-${iso[2]}`
      : dmy
        ? `${dmy[3]}-${dmy[2].padStart(2, "0")}`
        : key;
  };
  for (let row = q.header_row + 1; row <= last; row++) {
    const raw = value(row, measure);
    if (raw === "" && q.fn !== "count") continue;
    const keep = where.every((w) => {
      const v = value(row, w.column);
      if (w.op === "contains")
        return v.toLowerCase().includes(w.value.toLowerCase());
      const a = numberIn(v),
        b = numberIn(w.value);
      const cmp =
        a !== null && b !== null
          ? a - b
          : v.toLowerCase().localeCompare(w.value.toLowerCase());
      return w.op === "="
        ? cmp === 0
        : w.op === "!="
          ? cmp !== 0
          : w.op === ">"
            ? cmp > 0
            : cmp < 0;
    });
    if (!keep) continue;
    let key = group ? value(row, group) : "Total";
    if (group && q.by_month) key = month(key);
    if (!key) key = "(blank)";
    if (ids && value(row, ids).startsWith("qb:")) {
      const mixed = kinds.get(key) ?? new Set();
      kinds.set(key, mixed.add(what ? value(row, what) : ""));
      if (mixed.size > 1) throw new Error(MIXED);
    }
    const list = buckets.get(key);
    const n = numberIn(raw) ?? 0;
    if (list) list.push(n);
    else buckets.set(key, [n]);
    if (split) {
      let part = value(row, split) || "(blank)";
      // Months, whichever column holds the dates (doctor by month).
      if (q.by_month) part = month(part);
      const byPart = parts.get(key) ?? new Map<string, number[]>();
      byPart.set(part, [...(byPart.get(part) ?? []), n]);
      parts.set(key, byPart);
    }
  }
  const total = (list: number[]) =>
    q.fn === "count"
      ? list.length
      : q.fn === "avg"
        ? list.reduce((s, n) => s + n, 0) / (list.length || 1)
        : q.fn === "min"
          ? list.reduce((a, b) => (b < a ? b : a), Infinity)
          : q.fn === "max"
            ? list.reduce((a, b) => (b > a ? b : a), -Infinity)
            : list.reduce((s, n) => s + n, 0);
  let rows = [...buckets.entries()].map(([label, list]) => ({
    label,
    value: total(list),
  }));
  rows.sort((a, b) =>
    q.order === "label"
      ? a.label.localeCompare(b.label, undefined, { numeric: true })
      : b.value - a.value,
  );
  const limit = Math.max(1, Math.min(24, q.limit || 12));
  if (rows.length > limit && q.order === "value" && q.fn !== "avg") {
    const rest = rows.slice(limit - 1).reduce((s, r) => s + r.value, 0);
    rows = [...rows.slice(0, limit - 1), { label: "Other", value: rest }];
  } else rows = rows.slice(0, limit);
  const labels = rows.map((r) => r.label);
  // The split values that carry the most, in order, up to eight series.
  const names = split
    ? [...new Set([...parts.values()].flatMap((byPart) => [...byPart.keys()]))]
        .map((name) => ({
          name,
          weight: [...parts.values()].reduce(
            (sum, byPart) => sum + total(byPart.get(name) ?? []),
            0,
          ),
        }))
        .sort((a, b) =>
          /^\d{4}-\d{2}$/.test(a.name) && /^\d{4}-\d{2}$/.test(b.name)
            ? a.name.localeCompare(b.name)
            : b.weight - a.weight,
        )
        .slice(0, 8)
        .map((n) => n.name)
    : [];
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    labels,
    values: rows.map((r) => round(r.value)),
    series: names.map((name) => ({
      name,
      values: labels.map((label) =>
        round(
          label === "Other"
            ? [...parts.entries()]
                .filter(([key]) => !labels.includes(key))
                .reduce(
                  (sum, [, byPart]) => sum + total(byPart.get(name) ?? []),
                  0,
                )
            : total(parts.get(label)?.get(name) ?? []),
        ),
      ),
    })),
    rows: last - q.header_row,
  };
}
