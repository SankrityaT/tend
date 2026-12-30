import type { Model } from "./calculation.js";

/**
 * Rows and columns taken out of a sheet, with the formulas that pointed at
 * them still pointing at the right cells.
 *
 * The engine moves a range that a deletion cuts through the middle of, but
 * turns one whose first or last line goes into #REF!: deleting row 3 or
 * row 6 under `=SUM(C3:C6)` leaves `=SUM(#REF!:C5)` or `=SUM(C3:#REF!)`,
 * where Excel leaves `=SUM(C4:C6)` and `=SUM(C3:C5)`. A total at the foot
 * of a block breaks when its top or bottom line is removed, which is the
 * commonest deletion there is.
 *
 * So the ranges that end at an edge of what is going are pulled in first,
 * by one line, and the engine's own shift then lands them where Excel
 * would. Ranges wholly inside the deletion are left alone: those really
 * are gone, and #REF! is the honest answer.
 */

/** A range reference in a formula: an optional sheet, then two corners. */
const RANGE =
  /(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))?(!?)(\$?)([A-Z]{1,3})(\$?)(\d{1,5}):(\$?)([A-Z]{1,3})(\$?)(\d{1,5})/g;

const columnNumber = (letters: string) =>
  letters
    .toUpperCase()
    .split("")
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

const columnLetters = (n: number) => {
  let out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};

/** The parts of a formula that are not inside a "quoted string". */
function outsideStrings(formula: string) {
  const parts: { text: string; at: number }[] = [];
  let at = 0,
    quoted = false;
  for (let i = 0; i < formula.length; i++) {
    if (formula[i] !== '"') continue;
    if (!quoted) parts.push({ text: formula.slice(at, i), at });
    else at = i + 1;
    quoted = !quoted;
  }
  if (!quoted) parts.push({ text: formula.slice(at), at });
  return parts;
}

/**
 * One formula with the ranges that touch any removed row pulled in, for a
 * deletion that takes many rows at once. An edge that lands on a removed
 * row moves to the nearest row that survives, so the engine's own shift
 * lands it where Excel would; a range the deletion swallows whole is left
 * to become #REF!, which is the honest answer.
 */
export function pullInRows(
  formula: string,
  own: string,
  target: string,
  removed: Set<number>,
) {
  if (!formula.startsWith("=") || !removed.size) return formula;
  const same = (name: string) => name.toLowerCase() === target.toLowerCase();
  const survivorAfter = (from: number, to: number) => {
    for (let row = from; row <= to; row++) if (!removed.has(row)) return row;
    return null;
  };
  const survivorBefore = (from: number, to: number) => {
    for (let row = from; row >= to; row--) if (!removed.has(row)) return row;
    return null;
  };
  let out = "";
  let read = 0;
  for (const part of outsideStrings(formula)) {
    out += formula.slice(read, part.at);
    read = part.at + part.text.length;
    out += part.text.replace(
      RANGE,
      (
        whole,
        quotedSheet: string | undefined,
        plainSheet: string | undefined,
        bang: string,
        firstColAbsolute: string,
        firstCol: string,
        firstRowAbsolute: string,
        firstRow: string,
        lastColAbsolute: string,
        lastCol: string,
        lastRowAbsolute: string,
        lastRow: string,
      ) => {
        const named = quotedSheet ?? plainSheet;
        if (named && !bang) return whole;
        if (named ? !same(named.replaceAll("''", "'")) : !same(own))
          return whole;
        const top = Number(firstRow),
          bottom = Number(lastRow);
        if (top > bottom) return whole;
        let first = top,
          last = bottom;
        if (removed.has(top)) {
          const moved = survivorAfter(top, bottom);
          if (moved === null) return whole;
          first = moved;
        }
        if (removed.has(bottom)) {
          const moved = survivorBefore(bottom, first);
          if (moved === null) return whole;
          last = moved;
        }
        if (first === top && last === bottom) return whole;
        const sheet = named
          ? `${quotedSheet ? `'${quotedSheet}'` : plainSheet}!`
          : "";
        return `${sheet}${firstColAbsolute}${firstCol}${firstRowAbsolute}${first}:${lastColAbsolute}${lastCol}${lastRowAbsolute}${last}`;
      },
    );
  }
  return out + formula.slice(read);
}

/**
 * One formula with the ranges that touch the removed lines pulled in. The
 * result is what the formula should say *before* the engine shifts it.
 */
export function pullIn(
  formula: string,
  /** The sheet the formula is written on, for references with no sheet. */
  own: string,
  /** The sheet the lines are being removed from. */
  target: string,
  axis: "row" | "column",
  at: number,
  count: number,
) {
  if (!formula.startsWith("=")) return formula;
  const end = at + count - 1;
  const same = (name: string) => name.toLowerCase() === target.toLowerCase();
  let out = "";
  let read = 0;
  for (const part of outsideStrings(formula)) {
    out += formula.slice(read, part.at);
    read = part.at + part.text.length;
    out += part.text.replace(
      RANGE,
      (
        whole,
        quotedSheet: string | undefined,
        plainSheet: string | undefined,
        bang: string,
        firstColAbsolute: string,
        firstCol: string,
        firstRowAbsolute: string,
        firstRow: string,
        lastColAbsolute: string,
        lastCol: string,
        lastRowAbsolute: string,
        lastRow: string,
      ) => {
        const named = quotedSheet ?? plainSheet;
        // "AB12:AB20" with no sheet is this sheet's; "Other!A1:A9" is not
        // ours unless it names the sheet the lines leave.
        if (named && !bang) return whole;
        if (named ? !same(named.replaceAll("''", "'")) : !same(own))
          return whole;
        const from = axis === "row" ? Number(firstRow) : columnNumber(firstCol);
        const to = axis === "row" ? Number(lastRow) : columnNumber(lastCol);
        if (from > to) return whole;
        let first = from,
          last = to;
        // Only a range the deletion cuts an edge off is pulled in; one it
        // swallows whole is left to become #REF!.
        if (from >= at && from <= end && to > end) first = end + 1;
        else if (to >= at && to <= end && from < at) last = at - 1;
        else return whole;
        const sheet = named
          ? `${quotedSheet ? `'${quotedSheet}'` : plainSheet}!`
          : "";
        const corner = (
          colAbsolute: string,
          col: string,
          rowAbsolute: string,
          row: string,
          line: number,
        ) =>
          axis === "row"
            ? `${colAbsolute}${col}${rowAbsolute}${line}`
            : `${colAbsolute}${columnLetters(line)}${rowAbsolute}${row}`;
        return `${sheet}${corner(firstColAbsolute, firstCol, firstRowAbsolute, firstRow, first)}:${corner(lastColAbsolute, lastCol, lastRowAbsolute, lastRow, last)}`;
      },
    );
  }
  return out + formula.slice(read);
}

/** The workbook's bounds, the same ones the grid and the importer keep. */
const ROWS = 20000,
  COLS = 60;

/** Every formula on a sheet, without walking the empty cells. */
function formulasIn(m: Model, sheet: number) {
  const out: { row: number; col: number; content: string }[] = [];
  const rows = new Set<number>();
  for (let col = 1; col <= COLS; col++)
    for (const row of m.getRowsWithData(sheet, col))
      if (row <= ROWS) rows.add(row);
  for (const row of rows)
    for (const col of m.getColumnsWithData(sheet, row)) {
      if (col > COLS) continue;
      const content = m.getCellContent(sheet, row, col);
      if (content.startsWith("=")) out.push({ row, col, content });
    }
  return out;
}

/**
 * Many rows removed at once: every formula is read once, repaired against
 * the whole set, and then the rows go bottom up in runs. Repairing per row
 * would read every formula again for each one, which on a ledger with
 * thousands of repeats is the difference between a second and an hour.
 * Merged ranges are the caller's to shift, as ever.
 */
export function removeRows(m: Model, sheet: number, rows: number[]) {
  const removed = new Set(rows.filter((row) => row >= 1));
  if (!removed.size) return [];
  const props = m.getWorksheetsProperties();
  const target = props[sheet].name;
  // The repairs are held to the end: the engine recalculates after every
  // formula it is given, and a sheet can hold thousands of them.
  m.pauseEvaluation();
  for (let sh = 0; sh < props.length; sh++)
    for (const cell of formulasIn(m, sh)) {
      const pulled = pullInRows(cell.content, props[sh].name, target, removed);
      if (pulled !== cell.content)
        m.setUserInput(sh, cell.row, cell.col, pulled);
    }
  m.resumeEvaluation();
  // Bottom up in runs of neighbours: fewer calls, and the rows above keep
  // their numbers while the ones below them go.
  const ordered = [...removed].sort((a, b) => b - a);
  const runs: { at: number; count: number }[] = [];
  for (const row of ordered) {
    const last = runs.at(-1);
    if (last && last.at === row + 1) {
      last.at = row;
      last.count++;
    } else runs.push({ at: row, count: 1 });
  }
  for (const run of runs) m.deleteRows(sheet, run.at, run.count);
  return runs;
}

/**
 * Rows or columns removed from a sheet: the formulas that lean on their
 * edges first, then the lines themselves. Merged ranges are the caller's
 * to shift, the way inserting lines leaves them to the caller too.
 */
export function removeLines(
  m: Model,
  sheet: number,
  axis: "row" | "column",
  at: number,
  count: number,
) {
  const props = m.getWorksheetsProperties();
  const target = props[sheet].name;
  m.pauseEvaluation();
  for (let sh = 0; sh < props.length; sh++)
    for (const cell of formulasIn(m, sh)) {
      const pulled = pullIn(
        cell.content,
        props[sh].name,
        target,
        axis,
        at,
        count,
      );
      if (pulled !== cell.content)
        m.setUserInput(sh, cell.row, cell.col, pulled);
    }
  m.resumeEvaluation();
  if (axis === "row") m.deleteRows(sheet, at, count);
  else m.deleteColumns(sheet, at, count);
}
