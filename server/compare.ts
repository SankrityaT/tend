import { columnName, type Model } from "./calculation.js";
import { ID_HEADINGS } from "./reconcile.js";
import { MAX_COLS } from "./files.js";

/**
 * What changed between two workbooks.
 *
 * A file goes out to an accountant and comes back, or last month's is
 * opened beside this month's, and the question is always the same and
 * always tedious: what is different. Done by eye it is unreliable in
 * exactly the way that matters, because the difference that costs money
 * is a single figure in a column of similar figures, and that is the one
 * the eye slides over.
 *
 * Two sheets are compared by row identity where they have one, and cell
 * by cell where they do not. That distinction matters more than it
 * sounds. Rows brought in by a connected account carry the provider's
 * own id, so a row inserted near the top is one row added rather than
 * four hundred rows changed; compared cell by cell, the same insertion
 * reads as if the whole sheet was rewritten, which is true and useless.
 */

export type CellChange = {
  at: string;
  was: string;
  now: string;
};

export type SheetChange = {
  sheet: string;
  /** Compared by the provider's own row ids rather than by position. */
  byRow: boolean;
  added: number;
  gone: number;
  changed: number;
  /** A few of each, to show rather than only count. */
  cells: CellChange[];
  rowsAdded: string[];
  rowsGone: string[];
};

export type Comparison = {
  /** What the two are called, in the owner's words. */
  mine: string;
  theirs: string;
  sheetsAdded: string[];
  sheetsGone: string[];
  sheets: SheetChange[];
  says: string[];
};

/** How many differences to show before counting the rest. */
const SHOW = 12;

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const refOf = (sheet: string, row: number, col: number) =>
  `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : `'${sheet}'`}!${columnName(col)}${row}`;

/** Where the headings are on a sheet, and which column gives a row its
 *  identity, if any. */
function layout(m: Model, sheet: number) {
  const columns = new Map<string, number>();
  let width = 0;
  for (let c = 1; c <= MAX_COLS; c++) {
    const heading = m.getFormattedCellValue(sheet, 1, c).trim();
    if (heading) {
      if (!columns.has(norm(heading))) columns.set(norm(heading), c);
      width = c;
    }
  }
  // Whatever this sheet calls the column that makes a row itself. A
  // statement brought in as a file says "Entry id" and a bank's own CSV
  // says whatever that bank says; compared by position instead, one
  // line inserted near the top reads as the whole sheet rewritten.
  const idColumn =
    ID_HEADINGS.map((heading) => columns.get(norm(heading)) ?? 0).find(
      Boolean,
    ) ?? 0;
  return { columns, width, idColumn };
}

/** Every populated row of a sheet, by the id in its identity column. */
function byId(m: Model, sheet: number, idColumn: number) {
  const out = new Map<string, number>();
  for (const row of m.getRowsWithData(sheet, idColumn)) {
    if (row <= 1) continue;
    const id = m.getFormattedCellValue(sheet, row, idColumn).trim();
    if (id) out.set(id, row);
  }
  return out;
}

/**
 * How far down and across a sheet actually goes. Measured from the cells
 * rather than from the headings, because a sheet with one heading over
 * four columns of figures is an ordinary sheet, and trusting the heading
 * row would compare the first column and call the rest identical.
 */
function extent(m: Model, sheet: number) {
  let lastRow = 0,
    lastCol = 0;
  for (let c = 1; c <= MAX_COLS; c++) {
    const rows = m.getRowsWithData(sheet, c);
    if (!rows.length) continue;
    lastCol = c;
    for (const row of rows) if (row > lastRow) lastRow = row;
  }
  return { lastRow, lastCol };
}

export function compareWorkbooks(
  mine: Model,
  theirs: Model,
  names: { mine: string; theirs: string },
): Comparison {
  const ours = mine.getWorksheetsProperties().map((p) => p.name);
  const yours = theirs.getWorksheetsProperties().map((p) => p.name);
  const shared = ours.filter((name) =>
    yours.some((other) => norm(other) === norm(name)),
  );
  const sheets: SheetChange[] = [];

  for (const name of shared) {
    const a = ours.findIndex((one) => norm(one) === norm(name));
    const b = yours.findIndex((one) => norm(one) === norm(name));
    const mineAt = layout(mine, a);
    const theirsAt = layout(theirs, b);
    const width = Math.max(mineAt.width, theirsAt.width, 1);
    const change: SheetChange = {
      sheet: name,
      byRow: false,
      added: 0,
      gone: 0,
      changed: 0,
      cells: [],
      rowsAdded: [],
      rowsGone: [],
    };

    // A sheet whose rows know what they are is compared by that, so an
    // insertion is one row added rather than everything below it moving.
    if (mineAt.idColumn && theirsAt.idColumn) {
      change.byRow = true;
      const here = byId(mine, a, mineAt.idColumn);
      const there = byId(theirs, b, theirsAt.idColumn);
      for (const [id, row] of there)
        if (!here.has(id)) {
          change.added++;
          if (change.rowsAdded.length < SHOW) change.rowsAdded.push(id);
        } else {
          const ours2 = here.get(id)!;
          for (let c = 1; c <= width; c++) {
            const was = mine.getCellContent(a, ours2, c);
            const now = theirs.getCellContent(b, row, c);
            if (was === now) continue;
            change.changed++;
            if (change.cells.length < SHOW)
              change.cells.push({ at: refOf(name, ours2, c), was, now });
          }
        }
      for (const [id] of here)
        if (!there.has(id)) {
          change.gone++;
          if (change.rowsGone.length < SHOW) change.rowsGone.push(id);
        }
    } else {
      // No identity to compare by, so position is all there is.
      const here = extent(mine, a),
        there = extent(theirs, b);
      const rows = Math.max(here.lastRow, there.lastRow);
      const cols = Math.max(here.lastCol, there.lastCol, width);
      for (let row = 1; row <= rows; row++)
        for (let c = 1; c <= cols; c++) {
          const was = mine.getCellContent(a, row, c);
          const now = theirs.getCellContent(b, row, c);
          if (was === now) continue;
          if (!was) change.added++;
          else if (!now) change.gone++;
          else change.changed++;
          if (change.cells.length < SHOW)
            change.cells.push({ at: refOf(name, row, c), was, now });
        }
    }
    if (change.added || change.gone || change.changed) sheets.push(change);
  }

  const sheetsAdded = yours.filter(
    (name) => !ours.some((one) => norm(one) === norm(name)),
  );
  const sheetsGone = ours.filter(
    (name) => !yours.some((one) => norm(one) === norm(name)),
  );

  const says: string[] = [];
  if (!sheets.length && !sheetsAdded.length && !sheetsGone.length)
    says.push(`${names.theirs} holds the same figures as ${names.mine}.`);
  for (const name of sheetsAdded) says.push(`${name} is new.`);
  for (const name of sheetsGone) says.push(`${name} is no longer there.`);
  for (const one of sheets) {
    const parts: string[] = [];
    if (one.changed)
      parts.push(
        `${one.changed} ${one.changed === 1 ? (one.byRow ? "figure" : "cell") : one.byRow ? "figures" : "cells"} changed`,
      );
    if (one.added)
      parts.push(
        `${one.added} ${one.byRow ? (one.added === 1 ? "line" : "lines") : one.added === 1 ? "cell" : "cells"} added`,
      );
    if (one.gone)
      parts.push(
        `${one.gone} ${one.byRow ? (one.gone === 1 ? "line" : "lines") : one.gone === 1 ? "cell" : "cells"} gone`,
      );
    says.push(
      `${one.sheet}: ${parts.join(", ")}${one.byRow ? ", compared by the id each line carries" : ""}.`,
    );
  }
  return { ...names, sheetsAdded, sheetsGone, sheets, says };
}
