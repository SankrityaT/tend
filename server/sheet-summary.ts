import { MIXED } from "./chart-query.js";
import { isCopy } from "./feeds.js";
import { feedIdColumn } from "./sync.js";
import { z } from "zod";
import { decode, encode, cellRef, columnName, writing } from "./calculation.js";
import type { Model } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { tableOf } from "./sheet-tools.js";
import { MAX_COLS } from "./files.js";

/**
 * What people build pivot tables for: one line per customer, per vendor,
 * per month, with the totals beside it. The agents could already work a
 * grouping out and say it in an answer; this writes it into the workbook
 * as SUMIFS and COUNTIFS over the rows it came from, so it is still right
 * next month when the rows change, the way a pivot table refreshes.
 *
 * The groups are read from the column itself rather than guessed, and
 * every number is a formula pointing at the source rows: nothing typed,
 * nothing to go stale.
 */

const FUNCTIONS = {
  sum: { excel: "SUMIFS", label: "Total" },
  count: { excel: "COUNTIFS", label: "Count" },
  average: { excel: "AVERAGEIFS", label: "Average" },
  min: { excel: "MINIFS", label: "Lowest" },
  max: { excel: "MAXIFS", label: "Highest" },
} as const;

export const summarySchema = z.object({
  title: z.string().min(1).max(80),
  /** The sheet the rows are on, and the row its headings are in. */
  sheet: z.string().max(100),
  header_row: z.number().int().min(1).max(20000),
  /** The column whose values become the lines of the summary. */
  group_by: z.string().max(100),
  measures: z
    .array(
      z.object({
        column: z.string().max(100),
        fn: z.enum(["sum", "count", "average", "min", "max"]),
      }),
    )
    .min(1)
    .max(4),
  /** Where it goes: a new sheet of that name, or the top left cell of an
   *  empty place on a sheet that exists. */
  place: z.string().max(150),
  /** Largest first, by the first measure. */
  descending: z.boolean(),
});
export type SummaryPlan = z.infer<typeof summarySchema>;

const MAX_GROUPS = 200;
/** How far under the last row the formulas reach, for rows added later. */
const BELOW = 200;
const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

const indexOf = (m: Model, sheet: string) => {
  const names = m.getWorksheetsProperties().map((p) => p.name);
  const found = names.findIndex((n) => norm(n) === norm(sheet));
  if (found < 0)
    throw new Error(
      `There is no sheet called ${sheet}. Sheets: ${names.join(", ")}.`,
    );
  return found;
};

/** A sheet name for a formula: quoted only when it has to be. */
const sheetRef = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ? name
    : `'${name.replaceAll("'", "''")}'`;

/**
 * The summary written onto a copy of the workbook: a heading row, one row
 * per value in the grouping column with its totals as formulas, and a
 * total line under them.
 */
export function planSummary(bytes: string, plan: SummaryPlan) {
  const m = decode(bytes);
  try {
    const source = indexOf(m, plan.sheet);
    const sourceName = m.getWorksheetsProperties()[source].name;
    const table = tableOf(m, source, plan.header_row);
    if (!table.columns.length)
      throw new Error(
        `Row ${plan.header_row} of ${sourceName} holds no headings.`,
      );
    if (table.last < table.first)
      throw new Error(`There are no rows under row ${plan.header_row}.`);
    const column = (name: string) => {
      const found = table.columns.find((c) => norm(c.name) === norm(name));
      if (found) return found;
      throw new Error(
        `No column called ${name} under row ${plan.header_row}. Columns: ${table.columns
          .slice(0, 30)
          .map((c) => `${c.name} (${c.letter})`)
          .join(", ")}.`,
      );
    };
    const group = column(plan.group_by);
    const measures = plan.measures.map((ms) => ({
      ...ms,
      at: column(ms.column),
      heading: `${FUNCTIONS[ms.fn].label} ${ms.column}`.slice(0, 60),
    }));
    // The values as they stand, in the order they first appear, so a
    // summary reads like the rows it came from.
    const groups: { key: string; rows: number }[] = [];
    const seen = new Map<string, number>();
    for (let row = table.first; row <= table.last; row++) {
      const key = m.getFormattedCellValue(source, row, group.column).trim();
      if (!key) continue;
      const at = seen.get(norm(key));
      if (at === undefined) {
        seen.set(norm(key), groups.length);
        groups.push({ key, rows: 1 });
      } else groups[at].rows++;
    }
    if (!groups.length)
      throw new Error(`${group.name} is empty in every row of that table.`);
    const ids = feedIdColumn(m, source),
      what = table.columns.find((c) => norm(c.name) === "what");
    if (
      ids &&
      group !== what &&
      measures.some((ms) => ms.fn === "sum" || ms.fn === "average") &&
      new Set(
        Array.from(m.getRowsWithData(source, ids))
          .filter((row) => isCopy(m.getCellContent(source, row, ids)))
          .map((row) =>
            what ? m.getFormattedCellValue(source, row, what.column) : "",
          ),
      ).size > 1
    )
      throw new Error(MIXED);
    // SUMIFS reads * and ? as "anything", in this engine as in Excel, so a
    // value holding one would quietly gather other rows in with it.
    const wild = groups.find((g) => /[*?~]/.test(g.key));
    if (wild)
      throw new Error(
        `${group.name} holds ${wild.key}, and * ? ~ mean "anything" to the formulas a summary is made of, so its total would take in other rows too. Group by another column.`,
      );
    if (groups.length > MAX_GROUPS)
      throw new Error(
        `${group.name} holds ${groups.length} different values; a summary takes up to ${MAX_GROUPS}. Group by something with fewer, or filter the rows first.`,
      );
    // Where it goes: a sheet of its own, or an empty place on one that
    // exists. Nothing is written over.
    const cell = parseCell(plan.place.trim());
    let target: number,
      top: number,
      left: number,
      made = "";
    if (cell) {
      target = indexOf(m, cell.sheet);
      top = cell.row;
      left = cell.col;
    } else {
      const name = plan.place.trim();
      if (!name || /[[\]:*?/\\]/.test(name) || name.length > 31)
        throw new Error(
          `${plan.place} is neither a cell to write at nor a name for a new sheet.`,
        );
      if (m.getWorksheetsProperties().some((p) => norm(p.name) === norm(name)))
        throw new Error(
          `There is already a sheet called ${name}. Give a cell on it to write at, or another name.`,
        );
      m.newSheet();
      target = m.getWorksheetsProperties().length - 1;
      m.renameSheet(target, name);
      made = name;
      top = 1;
      left = 1;
    }
    const width = 2 + measures.length;
    const height = groups.length + 2;
    if (left + width - 1 > MAX_COLS || top + height - 1 > 20000)
      throw new Error("That summary would not fit where it is going.");
    const targetName = m.getWorksheetsProperties()[target].name;
    if (!made)
      for (let row = top; row < top + height; row++)
        for (let col = left; col < left + width; col++)
          if (m.getCellContent(target, row, col).trim())
            throw new Error(
              `${cellRef(targetName, row, col)} already holds something. A summary is written where there is room for it: ${width} columns and ${height} rows.`,
            );
    const from = sheetRef(sourceName);
    // Next month's rows go under this month's, so the formulas reach past
    // the last row there is now. Blank rows add nothing, and a row with no
    // value in the grouping column belongs to no line.
    const reach = Math.min(table.last + BELOW, 20000);
    const range = (letter: string) =>
      `${from}!$${letter}$${table.first}:$${letter}$${reach}`;
    const set = (row: number, col: number, text: string) =>
      m.setUserInput(target, row, col, text);
    // Held to the end of the block: a summary of two hundred lines is
    // eight hundred cells, and each one would otherwise recalculate the
    // workbook it summarises.
    m.pauseEvaluation();
    set(top, left, group.name);
    set(top, left + 1, "Rows");
    measures.forEach((ms, i) => set(top, left + 2 + i, ms.heading));
    const keyAt = (row: number) => `$${columnName(left)}${row}`;
    groups.forEach((g, i) => {
      const row = top + 1 + i;
      // The value itself, and every number worked out from the rows it
      // came from, so the summary follows them as they change.
      set(row, left, g.key);
      set(row, left + 1, `=COUNTIFS(${range(group.letter)},${keyAt(row)})`);
      measures.forEach((ms, at) => {
        const where = `${range(group.letter)},${keyAt(row)}`;
        const over = range(ms.at.letter);
        set(
          row,
          left + 2 + at,
          ms.fn === "count"
            ? `=COUNTIFS(${where})`
            : `=${FUNCTIONS[ms.fn].excel}(${over},${where})`,
        );
      });
    });
    const totalRow = top + 1 + groups.length;
    set(totalRow, left, "Total");
    // The total is taken over the rows themselves rather than over the
    // lines above it: a total of averages would be a made-up number, and a
    // value that first appears after this is written still belongs in it.
    const every = `${range(group.letter)},"<>"`;
    set(totalRow, left + 1, `=COUNTIFS(${every})`);
    measures.forEach((ms, at) => {
      const over = range(ms.at.letter);
      set(
        totalRow,
        left + 2 + at,
        ms.fn === "count"
          ? `=COUNTIFS(${every})`
          : `=${FUNCTIONS[ms.fn].excel}(${over},${every})`,
      );
    });
    m.updateRangeStyle(
      { sheet: target, row: top, column: left, width, height: 1 },
      "font.b",
      "true",
    );
    m.updateRangeStyle(
      { sheet: target, row: totalRow, column: left, width, height: 1 },
      "font.b",
      "true",
    );
    m.resumeEvaluation();
    m.evaluate();
    if (plan.descending && measures.length) {
      // Sorted once the numbers exist, by rewriting the lines in order:
      // each formula is built from its own row, so they stay right.
      const order = groups
        .map((g, i) => ({
          key: g.key,
          value: Number(
            m
              .getFormattedCellValue(target, top + 1 + i, left + 2)
              .replace(/[^\d.-]/g, ""),
          ),
        }))
        .sort((a, b) => (b.value || 0) - (a.value || 0));
      writing(m, () => order.forEach((g, i) => set(top + 1 + i, left, g.key)));
    }
    // Read back from the sheet, so what the card shows is what the
    // summary says, in the order it ended up in.
    const shown = groups.slice(0, 8).map((_, i) => ({
      key: m.getFormattedCellValue(target, top + 1 + i, left),
      rows: Number(
        m
          .getFormattedCellValue(target, top + 1 + i, left + 1)
          .replace(/,/g, ""),
      ),
      values: measures.map((_, at) =>
        m.getFormattedCellValue(target, top + 1 + i, left + 2 + at),
      ),
    }));
    return {
      title: plan.title.trim(),
      sheet: targetName,
      newSheet: made,
      range: `${cellRef(targetName, top, left)}:${columnName(left + width - 1)}${totalRow}`,
      headings: [group.name, "Rows", ...measures.map((ms) => ms.heading)],
      groups: groups.length,
      rows: table.last - table.first + 1,
      shown,
      totals: measures.map((_, at) =>
        m.getFormattedCellValue(target, totalRow, left + 2 + at),
      ),
      /** The source cells it rests on, for the agent to cite. */
      read: [
        `${cellRef(sourceName, table.first, group.column)}:${group.letter}${table.last}`,
        ...measures.map(
          (ms) =>
            `${cellRef(sourceName, table.first, ms.at.column)}:${ms.at.letter}${table.last}`,
        ),
      ],
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
