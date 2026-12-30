import { z } from "zod";
import { Model, cellRef, columnName, decode, encode } from "./calculation.js";
import { numberIn } from "./dashboard-spec.js";
import { parseCell } from "./evidence.js";
import { MAX_COLS, populated } from "./files.js";
import { assertSafeContent } from "./formula-guard.js";
import { breaksRules } from "./sheet-validation.js";
import { feedIdColumn } from "./sync.js";
import type { readValidations } from "./workbook-validation.js";

/**
 * Working on big sheets without reading them cell by cell. A question about
 * thousands of rows is answered here, on the server: rows are filtered,
 * grouped and totalled, and the agent sees only the answer and where it came
 * from. Edits are worked out the same way, on a copy, before anyone approves.
 */

const letter = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};
const columnOf = (letters: string) =>
  [...letters].reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0);
const norm = (text: string) =>
  text.replace(/^'/, "").replace(/\s+/g, " ").trim().toLowerCase();

function sheetIndex(m: Model, sheet: string) {
  const names = m.getWorksheetsProperties().map((p) => p.name);
  const i = names.findIndex(
    (n) => n.toLowerCase() === sheet.trim().toLowerCase(),
  );
  if (i < 0)
    throw new Error(
      `There is no sheet called ${sheet}. Sheets: ${names.join(", ")}.`,
    );
  return { index: i, name: names[i] };
}

/** The table under a header row: its columns by name, and its rows. */
export function tableOf(m: Model, sheet: number, headerRow: number) {
  const columns: { name: string; letter: string; column: number }[] = [];
  let last = headerRow;
  for (let c = 1; c <= MAX_COLS; c++) {
    // The engine lists a column's rows in no particular order.
    const rows = m.getRowsWithData(sheet, c);
    if (!rows.length) continue;
    for (const row of rows) if (row > last) last = row;
    const name = m.getFormattedCellValue(sheet, headerRow, c).trim();
    if (name) columns.push({ name, letter: letter(c), column: c });
  }
  return { columns, first: headerRow + 1, last };
}

export const querySchema = z.object({
  sheet: z.string().max(100),
  header_row: z.number().int().min(1).max(20000),
  columns: z.array(z.string().max(100)).max(8),
  where: z
    .array(
      z.object({
        column: z.string().max(100),
        op: z.enum([
          "=",
          "!=",
          ">",
          ">=",
          "<",
          "<=",
          "contains",
          "empty",
          "not_empty",
        ]),
        value: z.string().max(200),
      }),
    )
    .max(5),
  group_by: z.string().max(100),
  measures: z
    .array(
      z.object({
        column: z.string().max(100),
        fn: z.enum(["sum", "count", "avg", "min", "max"]),
      }),
    )
    .max(5),
  sort_by: z.string().max(120),
  descending: z.boolean(),
  limit: z.number().int().min(1).max(50),
});
export type QueryArgs = z.infer<typeof querySchema>;

export function queryTable(m: Model, args: QueryArgs) {
  const { index, name } = sheetIndex(m, args.sheet);
  const table = tableOf(m, index, args.header_row);
  if (table.last - table.first + 1 > 50000)
    throw new Error(
      "That table is larger than a query can scan (50,000 rows).",
    );
  const resolve = (ref: string) => {
    const wanted = norm(ref);
    const byName = table.columns.find((c) => norm(c.name) === wanted);
    if (byName) return byName;
    if (/^[A-Z]{1,2}$/.test(ref.trim()))
      return {
        name: ref.trim(),
        letter: ref.trim(),
        column: columnOf(ref.trim()),
      };
    throw new Error(
      `No column called ${ref} under row ${args.header_row}. Columns: ${table.columns
        .slice(0, 30)
        .map((c) => `${c.name} (${c.letter})`)
        .join(", ")}.`,
    );
  };
  const where = args.where.map((w) => ({ ...w, col: resolve(w.column) }));
  const group = args.group_by ? resolve(args.group_by) : null;
  const measures = args.measures.map((ms) => ({
    ...ms,
    col: resolve(ms.column),
    label: `${ms.fn} of ${resolve(ms.column).name}`,
  }));
  const shown = (
    args.columns.length
      ? args.columns
      : table.columns.slice(0, 6).map((c) => c.name)
  ).map(resolve);
  const value = (row: number, column: number) =>
    m.getFormattedCellValue(index, row, column).trim();
  const matches = (row: number) =>
    where.every((w) => {
      const v = value(row, w.col.column);
      if (w.op === "empty") return v === "";
      if (w.op === "not_empty") return v !== "";
      if (w.op === "contains")
        return v.toLowerCase().includes(w.value.toLowerCase());
      const a = numberIn(v),
        b = numberIn(w.value);
      const cmp =
        a !== null && b !== null
          ? a - b
          : v.toLowerCase().localeCompare(w.value.trim().toLowerCase());
      return w.op === "="
        ? cmp === 0
        : w.op === "!="
          ? cmp !== 0
          : w.op === ">"
            ? cmp > 0
            : w.op === ">="
              ? cmp >= 0
              : w.op === "<"
                ? cmp < 0
                : cmp <= 0;
    });
  const matched: number[] = [];
  let scanned = 0;
  for (let row = table.first; row <= table.last; row++) {
    // A row with nothing in any column the query uses is not a record.
    const used = [
      ...where.map((w) => w.col),
      ...measures.map((x) => x.col),
      ...(group ? [group] : []),
      ...shown,
    ];
    if (!used.some((c) => value(row, c.column) !== "")) continue;
    scanned++;
    if (matches(row)) matched.push(row);
  }
  const measure = (rows: number[]) =>
    Object.fromEntries(
      measures.map((ms) => {
        const nums = rows
          .map((row) => numberIn(value(row, ms.col.column)))
          .filter((n): n is number => n !== null);
        const out =
          ms.fn === "count"
            ? rows.filter((row) => value(row, ms.col.column) !== "").length
            : !nums.length
              ? null
              : ms.fn === "sum"
                ? nums.reduce((s, n) => s + n, 0)
                : ms.fn === "avg"
                  ? nums.reduce((s, n) => s + n, 0) / nums.length
                  : ms.fn === "min"
                    ? nums.reduce((a, b) => (b < a ? b : a))
                    : nums.reduce((a, b) => (b > a ? b : a));
        return [ms.label, out === null ? null : Math.round(out * 100) / 100];
      }),
    );
  const range = (col: { letter: string }) =>
    `${cellRef(name, table.first, 1).split("!")[0]}!${col.letter}${table.first}:${col.letter}${table.last}`;
  const read = [
    ...new Set(
      [...where, ...measures]
        .map((x) => range(x.col))
        .concat(group ? [range(group)] : []),
    ),
  ];
  let result: unknown;
  const cells: string[] = [];
  if (group) {
    const groups = new Map<string, number[]>();
    for (const row of matched) {
      const key = value(row, group.column) || "(blank)";
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const sortKey = args.sort_by || measures[0]?.label || "rows";
    const list = [...groups.entries()].map(([key, rows]) => ({
      [group.name]: key,
      rows: rows.length,
      ...measure(rows),
    })) as Record<string, string | number | null>[];
    list.sort((a, b) => {
      const x = a[sortKey] ?? 0,
        y = b[sortKey] ?? 0;
      const d =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y));
      return args.descending ? -d : d;
    });
    result = { groups: list.slice(0, args.limit), group_count: list.length };
  } else if (measures.length) {
    result = { totals: measure(matched) };
  } else {
    // Sorted across every match first, so "the ten largest" are the ten
    // largest of all of them.
    if (args.sort_by) {
      const key = resolve(args.sort_by);
      matched.sort((a, b) => {
        const va = value(a, key.column),
          vb = value(b, key.column);
        const x = numberIn(va),
          y = numberIn(vb);
        const d = x !== null && y !== null ? x - y : va.localeCompare(vb);
        return args.descending ? -d : d;
      });
    }
    const rows = matched.slice(0, args.limit).map((row) => {
      for (const c of shown) cells.push(cellRef(name, row, c.column));
      return {
        row,
        ...Object.fromEntries(shown.map((c) => [c.name, value(row, c.column)])),
      } as Record<string, string | number>;
    });
    result = { rows, more: Math.max(0, matched.length - rows.length) };
  }
  return {
    output: {
      sheet: name,
      header_row: args.header_row,
      rows_scanned: scanned,
      rows_matched: matched.length,
      columns: Object.fromEntries(
        table.columns.slice(0, 40).map((c) => [c.name, c.letter]),
      ),
      result,
      cite_as: read,
    },
    read,
    cells,
  };
}

export const findSchema = z.object({
  text: z.string().min(1).max(100),
  sheet: z.string().max(100),
  limit: z.number().int().min(1).max(30),
});

/** Cells whose value or formula holds the text, across the workbook. */
export function findCells(m: Model, args: z.infer<typeof findSchema>) {
  const sheets = m.getWorksheetsProperties().map((p) => p.name);
  const wanted = args.text.toLowerCase();
  const found: { cell: string; value: string; content: string }[] = [];
  let total = 0;
  for (let sh = 0; sh < sheets.length; sh++) {
    if (
      args.sheet &&
      sheets[sh].toLowerCase() !== args.sheet.trim().toLowerCase()
    )
      continue;
    for (const c of populated(m, sh)) {
      const value = m.getFormattedCellValue(sh, c.row, c.col);
      if (
        !value.toLowerCase().includes(wanted) &&
        !c.content.toLowerCase().includes(wanted)
      )
        continue;
      total++;
      if (found.length < args.limit)
        found.push({
          cell: cellRef(sheets[sh], c.row, c.col),
          value: value.slice(0, 120),
          content: c.content.slice(0, 160),
        });
    }
  }
  return { found, total, more: Math.max(0, total - found.length) };
}

export const editsSchema = z.object({
  title: z.string().min(1).max(80),
  changes: z
    .array(
      z.object({ cell: z.string().max(150), content: z.string().max(500) }),
    )
    .max(200),
  fills: z
    .array(
      z.object({
        range: z.string().max(150),
        formula: z.string().regex(/^=/).max(500),
      }),
    )
    .max(10),
  new_sheets: z.array(z.string().min(1).max(31)).max(3),
});
export type EditPlan = z.infer<typeof editsSchema>;

const MAX_FILL_CELLS = 20000;
const ERROR_TYPE = 16;

function rangeOf(text: string) {
  const [start, end = ""] = text.trim().split(":");
  const from = parseCell(start);
  if (!from) throw new Error(`${text} is not a range.`);
  const to = end
    ? parseCell(end.includes("!") ? end : `${start.split("!")[0]}!${end}`)
    : from;
  if (!to || to.sheet !== from.sheet)
    throw new Error(`${text} is not a range.`);
  return {
    sheet: from.sheet,
    top: Math.min(from.row, to.row),
    bottom: Math.max(from.row, to.row),
    left: Math.min(from.col, to.col),
    right: Math.max(from.col, to.col),
  };
}

/**
 * A piece of spreadsheet work, done on a copy: new sheets, cells set, and
 * formulas filled across ranges the way Excel fills them. Refused if it
 * would leave new errors. Returns what changes, for the approval card.
 */
/**
 * Refuse to write into the column a feed keeps its own ids in.
 *
 * It is the one thing that lets the next run tell a line already here
 * from a new one. Anything written over it, a corrected value or a
 * formula alike, means the run recognises nothing and brings every line
 * that account has ever sent again, as new.
 */
function keepFeedIds(
  m: Model,
  sheet: number,
  name: string,
  left: number,
  right: number,
) {
  const idColumn = feedIdColumn(m, sheet);
  if (idColumn && left <= idColumn && idColumn <= right)
    throw new Error(
      `Column ${columnName(idColumn)} of ${name} holds the ids a connected account gave its lines, and they have to stay exactly as it wrote them. Anything written over them makes that account bring every line it has ever sent again, as new.`,
    );
}

export function planEdits(bytes: string, plan: EditPlan) {
  if (!plan.changes.length && !plan.fills.length && !plan.new_sheets.length)
    throw new Error("Say what to change.");
  const m = decode(bytes);
  try {
    const errors = () => {
      let n = 0;
      const count = m.getWorksheetsProperties().length;
      for (let sh = 0; sh < count; sh++)
        for (const c of populated(m, sh))
          if (
            m.getCellType(sh, c.row, c.col) === ERROR_TYPE &&
            !m.getFormattedCellValue(sh, c.row, c.col).startsWith("#DIV/0")
          )
            n++;
      return n;
    };
    const before = errors();
    const made: string[] = [];
    // Held to the end: the engine would otherwise recalculate the whole
    // workbook after every cell this sets.
    m.pauseEvaluation();
    for (const title of plan.new_sheets) {
      const name = title.trim();
      if (!name || /[[\]:*?/\\]/.test(name))
        throw new Error(`${title} cannot be a sheet name.`);
      if (
        m
          .getWorksheetsProperties()
          .some((p) => p.name.toLowerCase() === name.toLowerCase())
      )
        throw new Error(`There is already a sheet called ${name}.`);
      m.newSheet();
      m.renameSheet(m.getWorksheetsProperties().length - 1, name);
      made.push(name);
    }
    const index = (sheet: string) => sheetIndex(m, sheet).index;
    const guard = assertSafeContent;
    const seen = new Set<string>();
    const changes = plan.changes.map(({ cell, content }) => {
      const p = parseCell(cell.trim());
      if (!p) throw new Error(`${cell} is not a cell.`);
      if (p.row > 20000 || p.col > MAX_COLS)
        throw new Error(`${cell} is outside the supported size.`);
      const ref = cellRef(p.sheet, p.row, p.col);
      if (seen.has(ref)) throw new Error(`${ref} is changed twice.`);
      seen.add(ref);
      const text = content.trim();
      guard(text);
      const sh = index(p.sheet);
      keepFeedIds(m, sh, p.sheet, p.col, p.col);
      const was = m.getCellContent(sh, p.row, p.col);
      const wasValue = m.getFormattedCellValue(sh, p.row, p.col);
      m.setUserInput(sh, p.row, p.col, text);
      return { ref, sh, p, before: was, beforeValue: wasValue, after: text };
    });
    let filled = 0;
    const fills = plan.fills.map((fill) => {
      const r = rangeOf(fill.range);
      guard(fill.formula);
      keepFeedIds(m, index(r.sheet), r.sheet, r.left, r.right);
      const cells = (r.bottom - r.top + 1) * (r.right - r.left + 1);
      filled += cells;
      if (filled > MAX_FILL_CELLS)
        throw new Error(
          `Fill at most ${MAX_FILL_CELLS.toLocaleString()} cells in one piece of work.`,
        );
      const sh = index(r.sheet);
      m.setUserInput(sh, r.top, r.left, fill.formula.trim());
      if (r.right > r.left)
        m.autoFillColumns(
          { sheet: sh, row: r.top, column: r.left, width: 1, height: 1 },
          r.right,
        );
      if (r.bottom > r.top)
        m.autoFillRows(
          {
            sheet: sh,
            row: r.top,
            column: r.left,
            width: r.right - r.left + 1,
            height: 1,
          },
          r.bottom,
        );
      return { r, sh, formula: fill.formula.trim(), cells };
    });
    m.resumeEvaluation();
    m.evaluate();
    if (errors() > before)
      throw new Error(
        "That work would leave errors in the workbook. Nothing was proposed.",
      );
    // The workbook's own entry rules are the owner's, not ours to walk
    // over: a value they said a cell may not hold stops the work.
    const rules = new Map<number, ReturnType<typeof readValidations>>();
    const refused: string[] = [];
    for (const change of changes) {
      const why = breaksRules(
        m,
        change.sh,
        change.p.row,
        change.p.col,
        m.getFormattedCellValue(change.sh, change.p.row, change.p.col),
        rules,
      );
      if (why) refused.push(why);
    }
    for (const fill of fills)
      for (let row = fill.r.top; row <= fill.r.bottom; row++)
        for (let col = fill.r.left; col <= fill.r.right; col++) {
          if (refused.length > 3) break;
          const why = breaksRules(
            m,
            fill.sh,
            row,
            col,
            m.getFormattedCellValue(fill.sh, row, col),
            rules,
          );
          if (why) refused.push(why);
        }
    if (refused.length)
      throw new Error(
        `That work breaks what the workbook allows. ${refused.slice(0, 3).join(" ")}`,
      );
    const sheetName = (sh: number) => m.getWorksheetsProperties()[sh].name;
    return {
      title: plan.title.trim(),
      new_sheets: made,
      changes: changes.map((c) => ({
        cell: c.ref,
        before: c.before,
        beforeValue: c.beforeValue,
        after: c.after,
        afterValue: m.getFormattedCellValue(c.sh, c.p.row, c.p.col),
      })),
      fills: fills.map((f) => ({
        range: `${cellRef(sheetName(f.sh), f.r.top, f.r.left)}:${letter(f.r.right)}${f.r.bottom}`,
        formula: f.formula,
        cells: f.cells,
        sample: [0, 1, 2]
          .map((i) => f.r.top + i)
          .filter((row) => row <= f.r.bottom)
          .map((row) => ({
            cell: cellRef(sheetName(f.sh), row, f.r.left),
            content: m.getCellContent(f.sh, row, f.r.left),
            value: m.getFormattedCellValue(f.sh, row, f.r.left),
          })),
      })),
      cells: changes.length + filled,
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
