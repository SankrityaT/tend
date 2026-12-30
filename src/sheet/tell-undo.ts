import type { Model } from "@ironcalc/wasm";
import type { Area, Shift } from "../../server/edit-marks";

/** More cells than this are not looked at one by one. */
const TOO_MANY = 60_000;
export const NOT_WITH_OTHERS =
  "That can’t be taken back while other people are in this workbook. You can get it back from Earlier versions.";

/**
 * Does to a copy, as if by hand, what an undo did to the workbook it was
 * copied from.
 *
 * The engine's own word for an undo can't be sent to anybody. It names the
 * old text and formulas by their place in lists that every copy keeps in an
 * order of its own, so in somebody else's it would put back another formula,
 * and nobody would be told. What this leaves in the copy's queue says what
 * is in the cells, in full.
 *
 * `copy` is the workbook as it was before, `now` as it is after. True if a
 * formula that fills other cells is among it, which can't be put on twice.
 */
export function tellUndo(
  copy: Model,
  now: Model,
  did: {
    touches: Area[];
    shifts: Shift[];
    /** The sheet that was added, and isn't any more. */
    unmade?: number;
  },
) {
  const checks: (() => void)[] = [];
  let fills = false;
  copy.pauseEvaluation();
  try {
    if (did.unmade !== undefined) copy.deleteSheet(did.unmade);
    const looks = [...did.touches];
    for (const shift of did.shifts) {
      if ("sheets" in shift) continue;
      const { sheet, axis, at, count } = shift,
        rows = axis === "row";
      if (count < 0) {
        if (rows) copy.deleteRows(sheet, at, -count);
        else copy.deleteColumns(sheet, at, -count);
        continue;
      }
      if (rows) copy.insertRows(sheet, at, count);
      else copy.insertColumns(sheet, at, count);
      const last = at + count - 1,
        end = extent(now, sheet);
      looks.push({
        sheet,
        top: rows ? at : 1,
        bottom: rows ? last : end.rows,
        left: rows ? 1 : at,
        right: rows ? end.columns : last,
      });
      for (let line = at; line <= last; line++)
        if (rows) {
          const height = now.getRowHeight(sheet, line);
          if (copy.getRowHeight(sheet, line) !== height)
            copy.setRowsHeight(sheet, line, line, height);
        } else {
          const width = now.getColumnWidth(sheet, line);
          if (copy.getColumnWidth(sheet, line) !== width)
            copy.setColumnsWidth(sheet, line, line, width);
        }
    }
    // Lines that come or go change formulas anywhere that name them.
    const all = did.shifts.length > 0;
    now.getWorksheetsProperties().forEach((_, sheet) => {
      const areas = did.touches.filter((one) => one.sheet === sheet);
      if (!all && !areas.length) return;
      const cells = filled(copy, now, sheet, all ? null : areas);
      // A formula that fills cells beside it fills them by itself. Written
      // in as well they would be in its way, so they only have to be empty.
      const anchors: (() => void)[] = [];
      for (const [row, column] of cells) {
        const is = partOf(now, sheet, row, column),
          was = partOf(copy, sheet, row, column);
        if (is.kind === was.kind && is.text === was.text) continue;
        if (is.kind !== "anchor") {
          if (is.text !== was.text)
            copy.setUserInput(sheet, row, column, is.text);
        } else {
          fills = true;
          anchors.push(() =>
            is.array
              ? copy.setUserArrayFormula(
                  sheet,
                  row,
                  column,
                  is.array[0],
                  is.array[1],
                  is.text,
                )
              : copy.setUserInput(sheet, row, column, is.text),
          );
        }
      }
      for (const put of anchors) put();
      checks.push(() => {
        for (const [row, column] of cells) {
          const shows = copy.getFormattedCellValue(sheet, row, column);
          if (
            shows.startsWith("#") &&
            shows !== now.getFormattedCellValue(sheet, row, column)
          )
            throw new Error(NOT_WITH_OTHERS);
        }
      });
      // A line break makes its row taller, and it isn't there any more.
      for (const row of new Set(cells.map(([row]) => row))) {
        const height = now.getRowHeight(sheet, row);
        if (copy.getRowHeight(sheet, row) !== height)
          copy.setRowsHeight(sheet, row, row, height);
      }
    });
    // After the words, because some words bring a look of their own.
    for (const area of looks) lookLike(copy, now, area);
  } finally {
    copy.resumeEvaluation();
  }
  copy.evaluate();
  for (const check of checks) check();
  return fills;
}
/** What somebody put in a cell, and not what a formula elsewhere put there. */
function partOf(m: Model, sheet: number, row: number, column: number) {
  const is = m.getCellArrayStructure(sheet, row, column);
  if (typeof is === "object") {
    if ("DynamicChild" in is || "ArrayChild" in is)
      return { kind: "child", text: "" } as const;
    return {
      kind: "anchor",
      text: m.getCellContent(sheet, row, column),
      array: "ArrayAnchor" in is ? is.ArrayAnchor : null,
    } as const;
  }
  return { kind: "own", text: m.getCellContent(sheet, row, column) } as const;
}

/** Past any sheet there can be here. */
const COLUMNS = 80;
function extent(m: Model, sheet: number) {
  let rows = 1,
    columns = 1;
  for (let c = 1; c <= COLUMNS; c++) {
    const last = m.getRowsWithData(sheet, c).at(-1);
    if (last === undefined) continue;
    rows = Math.max(rows, last);
    columns = c;
  }
  return { rows, columns: columns + 1 };
}
/** The cells with anything in them, in either of the two. */
function filled(a: Model, b: Model, sheet: number, within: Area[] | null) {
  const found: [number, number][] = [];
  for (let c = 1; c <= COLUMNS; c++) {
    const areas = within?.filter((one) => c >= one.left && c <= one.right);
    if (areas && !areas.length) continue;
    const rows = new Set([
      ...a.getRowsWithData(sheet, c),
      ...b.getRowsWithData(sheet, c),
    ]);
    for (const r of rows)
      if (!areas || areas.some((one) => r >= one.top && r <= one.bottom))
        found.push([r, c]);
  }
  return found;
}
function lookLike(copy: Model, now: Model, area: Area) {
  const { sheet, top, left, bottom, right } = area;
  if ((bottom - top + 1) * (right - left + 1) > TOO_MANY)
    throw new Error(NOT_WITH_OTHERS);
  const style = (m: Model, r: number, c: number) =>
    m.getCellStyle(sheet, r, c).style;
  // Only the part that is different, as one rectangle.
  let box: [number, number, number, number] | null = null;
  for (let r = top; r <= bottom; r++)
    for (let c = left; c <= right; c++)
      if (
        JSON.stringify(style(copy, r, c)) !== JSON.stringify(style(now, r, c))
      )
        box = box
          ? [
              Math.min(box[0], r),
              Math.min(box[1], c),
              Math.max(box[2], r),
              Math.max(box[3], c),
            ]
          : [r, c, r, c];
  if (!box) return;
  const [t, l, b, r] = box;
  copy.setSelectedSheet(sheet);
  copy.setSelectedCell(t, l);
  copy.setSelectedRange(t, l, b, r);
  copy.onPasteStyles(
    Array.from({ length: b - t + 1 }, (_, i) =>
      Array.from({ length: r - l + 1 }, (_, j) => style(now, t + i, l + j)),
    ),
  );
}
