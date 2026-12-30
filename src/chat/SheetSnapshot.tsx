import type { CSSProperties } from "react";
import type { Model } from "@ironcalc/wasm";
import { ArrowUpRight, FileSpreadsheet } from "lucide-react";
import { readMerges } from "../../server/merges";
import { edgeOf, fillOf, inkOf, WRONG, colourOf } from "../sheet/paint";
import { bounds, columnLetters, type Place } from "./refs";

const ROW_NUMBERS = 30;
/** The conversation's own column, which is the widest this is ever drawn. */
const WIDEST = 720;

/**
 * The cells an answer is about, drawn from the live workbook with its own
 * look: a window onto the sheet, not a picture of it. The cited cells carry
 * the agent's colour. Opening it goes to the sheet, at the first of them.
 */
export function SheetSnapshot({
  model,
  workbookName,
  places,
  color,
  onOpen,
}: {
  model: Model;
  workbookName: string;
  /** Places on one sheet. */
  places: Place[];
  color: string;
  onOpen: (place: Place) => void;
}) {
  const sheetName = places[0]?.sheet;
  const sheet = model
    .getWorksheetsProperties()
    .findIndex((s) => s.name === sheetName);
  if (sheet < 0 || !places.length) return null;
  // Centred on the first place; others show when they are near it.
  const first = bounds(places[0]);
  const areas = places
    .map(bounds)
    .filter(
      (a) =>
        a.top >= first.top - 8 &&
        a.bottom <= first.bottom + 8 &&
        a.left >= first.left - 4 &&
        a.right <= first.right + 4,
    );
  const cited = (row: number, column: number) =>
    areas.some(
      (a) =>
        row >= a.top &&
        row <= a.bottom &&
        column >= a.left &&
        column <= a.right,
    );
  const top = Math.min(...areas.map((a) => a.top)),
    bottom = Math.max(...areas.map((a) => a.bottom)),
    left = Math.min(...areas.map((a) => a.left));
  // A little of what surrounds them: the rows above and the columns to the
  // left usually say what the cells are.
  const firstRow = Math.max(1, top - 2),
    lastRow = Math.min(firstRow + 11, Math.max(bottom + 1, firstRow + 4));
  const width = (column: number) =>
    Math.round(
      Math.max(40, Math.min(170, model.getColumnWidth(sheet, column) * 0.72)),
    );
  // As many columns as the widest place this is shown can hold, whatever is
  // in them: a window onto a sheet has no empty side. Narrower, it is cut at
  // the edge the way a sheet is.
  const firstColumn = Math.max(1, left - 3);
  let lastColumn = firstColumn;
  for (
    let across = ROW_NUMBERS + width(firstColumn);
    across < WIDEST && lastColumn < firstColumn + 15;
  )
    across += width(++lastColumn);
  const rows = Array.from(
    { length: lastRow - firstRow + 1 },
    (_, i) => firstRow + i,
  );
  const columns = Array.from(
    { length: lastColumn - firstColumn + 1 },
    (_, i) => firstColumn + i,
  );
  // Merges clipped to the window: the first cell spans, the rest step aside.
  const spans = new Map<string, { rows: number; columns: number }>();
  const hidden = new Set<string>();
  for (const m of readMerges(model, sheet)) {
    const t = Math.max(m.top, firstRow),
      b = Math.min(m.bottom, lastRow),
      l = Math.max(m.left, firstColumn),
      r = Math.min(m.right, lastColumn);
    if (t > b || l > r) continue;
    spans.set(`${t}:${l}`, { rows: b - t + 1, columns: r - l + 1 });
    for (let row = t; row <= b; row++)
      for (let column = l; column <= r; column++)
        if (row !== t || column !== l) hidden.add(`${row}:${column}`);
  }
  /** One ring round everything cited together, not a box round each cell. A
   *  side that goes on past the window is left open. */
  const ring = (row: number, column: number) => {
    if (!cited(row, column)) return undefined;
    const span = spans.get(`${row}:${column}`);
    const sides = [
      !cited(row - 1, column) && "inset 0 1.5px 0",
      !cited(row, column + (span?.columns ?? 1)) && "inset -1.5px 0 0",
      !cited(row + (span?.rows ?? 1), column) && "inset 0 -1.5px 0",
      !cited(row, column - 1) && "inset 1.5px 0 0",
    ].filter(Boolean);
    return sides.length
      ? sides.map((side) => `${side} var(--chat-agent)`).join(", ")
      : undefined;
  };
  const cellStyle = (row: number, column: number): CSSProperties => {
    const { style } = model.getCellStyle(sheet, row, column);
    const fill = colourOf(model, style.fill.color);
    const ink = colourOf(model, style.font.color);
    const line = (edge?: { style?: string }) =>
      edge?.style ? `1px solid ${edgeOf()}` : undefined;
    const type = model.getCellType(sheet, row, column);
    return {
      fontWeight: style.font.b ? 600 : undefined,
      fontStyle: style.font.i ? "italic" : undefined,
      fontSize:
        style.font.sz && style.font.sz !== 12
          ? Math.max(10, Math.min(17, style.font.sz))
          : undefined,
      color: type === 16 ? WRONG : inkOf(ink),
      backgroundColor: fillOf(fill),
      boxShadow: ring(row, column),
      textAlign:
        style.alignment?.horizontal === "center"
          ? "center"
          : style.alignment?.horizontal === "right" ||
              (style.alignment?.horizontal !== "left" && type === 1)
            ? "right"
            : "left",
      whiteSpace: style.alignment?.wrap_text ? "normal" : "nowrap",
      borderBottom: line(style.border.bottom),
      borderRight: line(style.border.right),
      borderTop: line(style.border.top),
      borderLeft: line(style.border.left),
    };
  };
  const opening = places[0];
  return (
    <figure
      className="chat-snap"
      style={{ "--chat-agent": color } as CSSProperties}
    >
      <button
        type="button"
        className="chat-snap-open"
        onClick={() => onOpen(opening)}
        aria-label={`Open ${sheetName}!${opening.ref} in the sheet`}
      >
        <span className="chat-snap-file">
          <FileSpreadsheet size={14} strokeWidth={1.75} aria-hidden="true" />
          <strong>{workbookName}</strong>
          <span>{sheetName}</span>
        </span>
        <span className="chat-snap-go">
          Open sheet
          <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>
      <div className="chat-snap-window" aria-hidden="true">
        <table>
          <colgroup>
            <col style={{ width: ROW_NUMBERS }} />
            {columns.map((column) => (
              <col key={column} style={{ width: width(column) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th />
              {columns.map((column) => (
                <th
                  key={column}
                  className={
                    areas.some((a) => column >= a.left && column <= a.right)
                      ? "is-cited"
                      : undefined
                  }
                >
                  {columnLetters(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row}>
                <th
                  className={
                    areas.some((a) => row >= a.top && row <= a.bottom)
                      ? "is-cited"
                      : undefined
                  }
                >
                  {row}
                </th>
                {columns.map((column) => {
                  const key = `${row}:${column}`;
                  if (hidden.has(key)) return null;
                  const span = spans.get(key);
                  return (
                    <td
                      key={column}
                      rowSpan={span?.rows}
                      colSpan={span?.columns}
                      className={cited(row, column) ? "is-cited" : undefined}
                      style={cellStyle(row, column)}
                    >
                      {model.getFormattedCellValue(sheet, row, column)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
