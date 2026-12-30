import { z } from "zod";
import { decode, encode, cellRef, columnName } from "./calculation.js";
import type { Model } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { readMerges, shiftMerges, writeMerges } from "./merges.js";
import { removeLines, removeRows } from "./sheet-lines.js";
import { MAX_COLS, populated } from "./files.js";
import { feedIdColumn, feedLines } from "./sync.js";

/**
 * The shape of a sheet rather than its contents: rows and columns put in
 * and taken out, and repeated rows removed the way Excel's Remove
 * Duplicates does. People do this every day and no tool could, so an agent
 * asked to "add a column for GST" or "take out the rows we already billed"
 * had to answer instead of proposing.
 *
 * Every coordinate is read against the workbook as it stands, so the
 * operations are applied from the bottom up: what is written above a
 * change keeps its number while the change is made.
 */

const sheetName = z.string().max(100);
export const structureSchema = z.object({
  title: z.string().min(1).max(80),
  inserts: z
    .array(
      z.object({
        sheet: sheetName,
        what: z.enum(["rows", "columns"]),
        /** The row number or column letter the new ones go in front of. */
        at: z.string().max(10),
        count: z.number().int().min(1).max(200),
      }),
    )
    .max(10),
  deletes: z
    .array(
      z.object({
        sheet: sheetName,
        what: z.enum(["rows", "columns"]),
        /** The first row number or column letter to remove. */
        at: z.string().max(10),
        count: z.number().int().min(1).max(200),
      }),
    )
    .max(10),
  remove_duplicates: z
    .array(
      z.object({
        /** The rows to look through, without their heading row. */
        range: z.string().max(150),
        /** The column letters that make a row a repeat of another; empty
         *  means every column in the range. */
        columns: z.array(z.string().max(3)).max(5),
      }),
    )
    .max(3),
});
export type StructurePlan = z.infer<typeof structureSchema>;

const MAX_ROWS = 20000;
/** Rows removed in one go, so a proposal stays something a person can read. */
const MAX_REMOVED = 500;
/** What the engine takes to remove one block from a sheet of this size,
 *  measured on a 300,000-cell ledger. */
const BLOCK_SECONDS = 0.8,
  BLOCK_CELLS = 300_000,
  /** How long an owner should ever wait for a proposal to be worked out. */
  PATIENCE = 8;

/** How many blocks of neighbouring rows a list of rows falls into. */
function runsIn(rows: number[]) {
  const sorted = [...new Set(rows)].sort((a, b) => a - b);
  let runs = 0;
  for (let i = 0; i < sorted.length; i++)
    if (i === 0 || sorted[i] !== sorted[i - 1] + 1) runs++;
  return runs;
}

const indexOf = (m: Model, name: string) => {
  const found = m
    .getWorksheetsProperties()
    .findIndex((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (found < 0) throw new Error(`There is no sheet called ${name}.`);
  return found;
};

const columnNumber = (letter: string) => {
  let n = 0;
  for (const ch of letter.trim().toUpperCase()) {
    if (ch < "A" || ch > "Z") return 0;
    n = n * 26 + ch.charCodeAt(0) - 64;
  }
  return n;
};

/** "12" or "C", whichever the axis needs, as a number. */
function positionOf(what: "rows" | "columns", at: string) {
  const text = at.trim().replace(/\$/g, "");
  const value = what === "rows" ? Number(text) : columnNumber(text);
  if (!Number.isInteger(value) || value < 1)
    throw new Error(
      what === "rows"
        ? `${at} is not a row number.`
        : `${at} is not a column letter.`,
    );
  if (what === "rows" ? value > MAX_ROWS : value > MAX_COLS)
    throw new Error(`${at} is outside the supported size.`);
  return value;
}

const place = (what: "rows" | "columns", at: number, count: number) =>
  what === "rows"
    ? count === 1
      ? `row ${at}`
      : `rows ${at} to ${at + count - 1}`
    : count === 1
      ? `column ${columnName(at)}`
      : `columns ${columnName(at)} to ${columnName(at + count - 1)}`;

/** The merges move with the rows and columns; the engine leaves them. */
function moveMerges(
  m: Model,
  sheet: number,
  axis: "row" | "column",
  at: number,
  count: number,
) {
  const list = readMerges(m, sheet);
  if (list.length) writeMerges(m, sheet, shiftMerges(list, axis, at, count));
}

/** What a row holds, for the card: the first few cells that are filled. */
function rowText(m: Model, sheet: number, row: number, upTo = MAX_COLS) {
  const out: { cell: string; value: string }[] = [];
  const name = m.getWorksheetsProperties()[sheet].name;
  for (let col = 1; col <= upTo && out.length < 4; col++) {
    const value = m.getFormattedCellValue(sheet, row, col);
    if (value) out.push({ cell: cellRef(name, row, col), value });
  }
  return out;
}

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
 * The change made on a copy: what each operation moves or removes, the
 * rows that go and what they hold, and the workbook that results.
 */
export function planStructure(bytes: string, plan: StructurePlan) {
  if (
    !plan.inserts.length &&
    !plan.deletes.length &&
    !plan.remove_duplicates.length
  )
    throw new Error("Say what to add or remove.");
  // Taking repeats out moves everything under them, so row numbers named
  // in the same breath would no longer mean what they meant.
  if (
    plan.remove_duplicates.length &&
    (plan.inserts.length || plan.deletes.length)
  )
    throw new Error(
      "Remove the repeats in one proposal and add or remove rows and columns in another: taking repeats out moves the rows under them.",
    );
  const m = decode(bytes);
  try {
    const name = (sheet: number) => m.getWorksheetsProperties()[sheet].name;
    const removed: { row: number; cell: string; holds: string }[] = [];
    const steps: { what: string; sheet: string }[] = [];
    // Repeats first: they are worked out from the numbers as they stand.
    const duplicates = plan.remove_duplicates.map((ask) => {
      const r = rangeOf(ask.range);
      const sheet = indexOf(m, r.sheet);
      // On a sheet a feed fills, two rows that look alike are two things
      // that happened: a shop takes the same amount twice in an
      // afternoon all the time. Each carries its own id and they are not
      // repeats, whatever the other columns say.
      if (feedLines(m, sheet, r.top, r.bottom))
        throw new Error(
          `${name(sheet)} is filled by a connected account and every line on it carries that account's own id, so two that look alike are two things that happened rather than one entered twice.`,
        );
      const keys = ask.columns.length
        ? ask.columns.map((letter) => {
            const col = columnNumber(letter);
            if (!col || col < r.left || col > r.right)
              throw new Error(`Column ${letter} is not inside ${ask.range}.`);
            return col;
          })
        : Array.from({ length: r.right - r.left + 1 }, (_, i) => r.left + i);
      // Excel refuses to delete rows that reach outside the selection
      // without saying so; here it is said.
      let filled = 0;
      for (const cell of populated(m, sheet)) {
        filled++;
        if (
          cell.row >= r.top &&
          cell.row <= r.bottom &&
          (cell.col < r.left || cell.col > r.right)
        )
          throw new Error(
            `${cellRef(name(sheet), cell.row, cell.col)} is in those rows but outside ${ask.range}. Give the whole row, or nothing outside it is safe to remove.`,
          );
      }
      const seen = new Map<string, number>();
      const repeats: { row: number; first: number; holds: string }[] = [];
      for (let row = r.top; row <= r.bottom; row++) {
        const values = keys.map((col) =>
          m.getFormattedCellValue(sheet, row, col).trim(),
        );
        // Length before each value, so "ab","c" and "a","bc" differ, and
        // case is ignored the way Excel ignores it.
        const key = values
          .map((v) => `${v.length}:${v.toLowerCase()}`)
          .join("|");
        if (!values.some(Boolean)) continue;
        const first = seen.get(key);
        if (first === undefined) seen.set(key, row);
        else
          repeats.push({
            row,
            first,
            holds: values.filter(Boolean).slice(0, 3).join(", "),
          });
      }
      if (repeats.length > MAX_REMOVED)
        throw new Error(
          `That would remove ${repeats.length} rows; ${MAX_REMOVED} is the most in one proposal.`,
        );
      // The engine takes rows out a block at a time, and each block costs
      // about the same however many rows are in it: taking out one row of
      // a full sheet is as dear as taking out a hundred together. Repeats
      // that sit together are one block and cost nothing to speak of;
      // repeats scattered down a large sheet are a block each, and
      // hundreds of those would leave the owner waiting minutes.
      const blocks = runsIn(repeats.map((repeat) => repeat.row));
      const each = BLOCK_SECONDS * (filled / BLOCK_CELLS);
      const waiting = blocks * each;
      if (waiting > PATIENCE)
        throw new Error(
          `Those repeats sit in ${blocks} separate places, and in a sheet this size taking them out would leave you waiting about ${Math.round(waiting)} seconds. Narrow the range, or take out the worst of them first.`,
        );
      // All of them at once: the formulas are read once rather than once
      // per repeat, which matters on a ledger with thousands of them.
      for (const repeat of [...repeats].sort((a, b) => b.row - a.row))
        removed.push({
          row: repeat.row,
          cell: cellRef(name(sheet), repeat.row, r.left),
          holds: repeat.holds,
        });
      for (const run of removeRows(
        m,
        sheet,
        repeats.map((repeat) => repeat.row),
      ))
        moveMerges(m, sheet, "row", run.at, -run.count);
      if (repeats.length)
        steps.push({
          what: `${repeats.length} repeated ${repeats.length === 1 ? "row" : "rows"} removed from ${ask.range}`,
          sheet: name(sheet),
        });
      return {
        range: ask.range,
        removed: repeats.length,
        rows: repeats
          .slice(0, 8)
          .map((r) => ({ row: r.row, first: r.first, holds: r.holds })),
      };
    });
    // Then what was asked for by position, bottom up for the same reason.
    const ordered = <T extends { sheet: string; what: "rows" | "columns" }>(
      list: (T & { at: string })[],
    ) =>
      list
        .map((item) => ({ ...item, from: positionOf(item.what, item.at) }))
        .sort((a, b) => b.from - a.from);
    const deletes = ordered(plan.deletes).map((item) => {
      const sheet = indexOf(m, item.sheet);
      // What a connected account brought is not this proposal's to take
      // away. Those lines have already been sent and will not be sent
      // again, and the column their ids sit in is the only reason the
      // next run can tell a line it has seen from a new one.
      const idColumn = feedIdColumn(m, sheet);
      if (item.what === "rows") {
        const lines = feedLines(
          m,
          sheet,
          item.from,
          item.from + item.count - 1,
        );
        if (lines)
          throw new Error(
            `${lines} of those rows on ${name(sheet)} were brought in by a connected account, which has moved past them and will not send them again. Removing them here would take them out of the books for good.`,
          );
      } else if (
        idColumn &&
        item.from <= idColumn &&
        idColumn < item.from + item.count
      )
        throw new Error(
          `Column ${columnName(idColumn)} of ${name(sheet)} holds the ids a connected account gave its lines. Without it that account cannot tell a line already here from a new one, and nothing that reads the sheet can see a row on it.`,
        );
      const lost: { cell: string; value: string }[] = [];
      // One cell per line that holds anything, so what goes has to have
      // been read, plus a few values for the card.
      const named: string[] = [];
      if (item.what === "rows") {
        for (let row = item.from; row < item.from + item.count; row++) {
          const cells = rowText(m, sheet, row);
          if (cells[0]) named.push(cells[0].cell);
          for (const cell of cells) lost.push(cell);
        }
        removeLines(m, sheet, "row", item.from, item.count);
        moveMerges(m, sheet, "row", item.from, -item.count);
      } else {
        const first = new Set<number>();
        for (const cell of populated(m, sheet)) {
          if (cell.col < item.from || cell.col >= item.from + item.count)
            continue;
          if (!first.has(cell.col)) {
            first.add(cell.col);
            named.push(cellRef(name(sheet), cell.row, cell.col));
          }
          if (lost.length < 8)
            lost.push({
              cell: cellRef(name(sheet), cell.row, cell.col),
              value: m.getFormattedCellValue(sheet, cell.row, cell.col),
            });
        }
        removeLines(m, sheet, "column", item.from, item.count);
        moveMerges(m, sheet, "column", item.from, -item.count);
      }
      const where = place(item.what, item.from, item.count);
      steps.push({ what: `${where} removed`, sheet: name(sheet) });
      return {
        sheet: name(sheet),
        what: item.what,
        where,
        holds: lost.slice(0, 8),
        more: Math.max(0, lost.length - 8),
        named,
      };
    });
    const inserts = ordered(plan.inserts).map((item) => {
      const sheet = indexOf(m, item.sheet);
      if (item.what === "rows") {
        m.insertRows(sheet, item.from, item.count);
        moveMerges(m, sheet, "row", item.from, item.count);
      } else {
        m.insertColumns(sheet, item.from, item.count);
        moveMerges(m, sheet, "column", item.from, item.count);
      }
      const where = place(item.what, item.from, item.count);
      steps.push({ what: `${where} added, empty`, sheet: name(sheet) });
      return { sheet: name(sheet), what: item.what, where };
    });
    m.evaluate();
    return {
      title: plan.title.trim(),
      inserts,
      deletes,
      duplicates,
      steps,
      removedRows: removed.length,
      /** A cell on every line a deletion takes away, so the caller can
       *  insist they were read before it is proposed. Repeats the tool
       *  found itself are not in here: it found them, not the agent. */
      lost: deletes.flatMap((d) => d.named),
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
