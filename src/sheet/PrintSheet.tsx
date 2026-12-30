"use client";

import { colourOf } from "./paint";
import { useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { Model } from "@ironcalc/wasm";
import { readMerges } from "../../server/merges";
import { cellFont, fontStack } from "../../server/workbook-font";

/**
 * A sheet as a printed page. The grid on screen is drawn in absolute
 * positions to stay quick over thousands of rows; paper is a different
 * medium, so this is a plain table the browser can break into pages by
 * itself, with the heading rows repeated at the top of each one.
 *
 * What is printed is what the sheet shows: the formatted value of every
 * cell, its weight, colour, fill, alignment and borders, and its merges.
 * Formulas print as their results, the way Excel prints them.
 */

export type PrintArea = {
  top: number;
  left: number;
  bottom: number;
  right: number;
};
export type PrintOptions = {
  /** What to print: the whole sheet, or what is selected. */
  area: PrintArea;
  orientation: "portrait" | "landscape";
  /** Narrow the columns until they fit the page width. */
  fit: boolean;
  /** Rows repeated at the top of every page. */
  headingRows: number;
  /** The sheet's name above the table, for a sheet with no heading of
   *  its own. Off by default: a bill has its own. */
  title: string;
};

/** The width of an A4 page between its margins, in pixels at 96dpi. */
const PAGE = { portrait: 703, landscape: 1032 };

const letters = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};

const BORDER: Record<string, string> = {
  thin: "1px solid",
  dotted: "1px dotted",
  mediumdashed: "1px dashed",
  mediumdashdot: "1px dashed",
  mediumdashdotdot: "1px dashed",
  slantdashdot: "1px dashed",
  medium: "2px solid",
  thick: "3px solid",
  double: "3px double",
};

/**
 * What to print, before printing it: the whole sheet or what is selected,
 * which way round the page goes, whether the columns are narrowed to fit
 * it, and how many rows repeat at the top of each page.
 */
export function PrintSetup({
  sheetName,
  selection,
  extent,
  headingRows,
  onCancel,
  onPrint,
}: {
  sheetName: string;
  selection: { top: number; left: number; bottom: number; right: number };
  extent: { rows: number; columns: number };
  headingRows: number;
  onCancel: () => void;
  onPrint: (options: PrintOptions) => void;
}) {
  const hasRange =
    selection.bottom > selection.top || selection.right > selection.left;
  const [whole, setWhole] = useState(!hasRange);
  const [orientation, setOrientation] =
    useState<PrintOptions["orientation"]>("portrait");
  const [fit, setFit] = useState(true);
  const [heading, setHeading] = useState(Math.min(headingRows || 1, 5));
  const [named, setNamed] = useState(false);
  const area = whole
    ? { top: 1, left: 1, bottom: extent.rows, right: extent.columns }
    : selection;
  return (
    <div
      className="tend-sheet-menu tend-sheet-menu-right tend-sheet-print-setup"
      role="dialog"
      aria-label="Print this sheet"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="tend-sheet-menu-heading">Print</div>
      <fieldset>
        <legend>What</legend>
        <label>
          <input
            type="radio"
            name="tend-print-what"
            checked={whole}
            onChange={() => setWhole(true)}
          />
          The whole sheet
        </label>
        <label>
          <input
            type="radio"
            name="tend-print-what"
            checked={!whole}
            disabled={!hasRange}
            onChange={() => setWhole(false)}
          />
          What is selected
          {hasRange && (
            <small>
              {" "}
              {letters(selection.left)}
              {selection.top}:{letters(selection.right)}
              {selection.bottom}
            </small>
          )}
        </label>
      </fieldset>
      <fieldset>
        <legend>The page</legend>
        <label>
          <input
            type="radio"
            name="tend-print-way"
            checked={orientation === "portrait"}
            onChange={() => setOrientation("portrait")}
          />
          Upright
        </label>
        <label>
          <input
            type="radio"
            name="tend-print-way"
            checked={orientation === "landscape"}
            onChange={() => setOrientation("landscape")}
          />
          On its side
        </label>
        <label>
          <input
            type="checkbox"
            checked={fit}
            onChange={(event) => setFit(event.target.checked)}
          />
          Narrow the columns to fit the width
        </label>
        <label>
          <input
            type="checkbox"
            checked={named}
            onChange={(event) => setNamed(event.target.checked)}
          />
          Put the sheet&apos;s name at the top
        </label>
      </fieldset>
      <label className="tend-sheet-print-heading">
        Rows repeated at the top of each page
        <input
          type="number"
          min={0}
          max={5}
          value={heading}
          onChange={(event) =>
            setHeading(
              Math.max(0, Math.min(5, Number(event.target.value) || 0)),
            )
          }
        />
      </label>
      <div className="tend-sheet-print-actions">
        <button
          type="button"
          className="tend-sheet-text-button"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="tend-sheet-text-button is-primary"
          autoFocus
          onClick={() =>
            onPrint({
              area,
              orientation,
              fit,
              headingRows: Math.min(heading, area.bottom - area.top + 1),
              title: named ? sheetName : "",
            })
          }
        >
          Print
        </button>
      </div>
    </div>
  );
}

export function PrintSheet({
  model,
  sheet,
  options,
  typeface,
}: {
  model: Model;
  sheet: number;
  options: PrintOptions;
  typeface: string | null;
}) {
  const { area, headingRows } = options;
  // A merge is drawn once, by its top left cell; the cells it covers are
  // not drawn at all.
  const merges = readMerges(model, sheet).filter(
    (m) =>
      m.bottom >= area.top &&
      m.top <= area.bottom &&
      m.right >= area.left &&
      m.left <= area.right,
  );
  const masters = new Map<string, (typeof merges)[number]>();
  const covered = new Set<string>();
  for (const merge of merges) {
    masters.set(`${merge.top}:${merge.left}`, merge);
    for (let row = merge.top; row <= merge.bottom; row++)
      for (let col = merge.left; col <= merge.right; col++)
        if (row !== merge.top || col !== merge.left)
          covered.add(`${row}:${col}`);
  }
  const widths: number[] = [];
  for (let col = area.left; col <= area.right; col++)
    widths.push(model.getColumnWidth(sheet, col) || 100);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const scale = options.fit
    ? Math.min(1, PAGE[options.orientation] / Math.max(total, 1))
    : 1;

  const styleOf = (row: number, column: number): CSSProperties => {
    const { style } = model.getCellStyle(sheet, row, column);
    const color = colourOf(model, style.font.color);
    const fill = colourOf(model, style.fill.color);
    const font = cellFont(style.font.name, typeface);
    const edge = (side: "top" | "right" | "bottom" | "left") => {
      const line = style.border[side];
      const kind = line?.style && BORDER[line.style];
      if (!kind) return undefined;
      return `${kind} ${colourOf(model, line.color) || "#1f1d1a"}`;
    };
    const type = model.getCellType(sheet, row, column);
    return {
      fontFamily: font ? fontStack(font) : undefined,
      fontWeight: style.font.b ? 600 : 400,
      fontStyle: style.font.i ? "italic" : undefined,
      fontSize:
        style.font.sz && style.font.sz !== 12
          ? Math.round((style.font.sz * 13) / 12)
          : undefined,
      textDecoration: [
        style.font.u ? "underline" : "",
        style.font.strike ? "line-through" : "",
      ]
        .filter(Boolean)
        .join(" "),
      color: color && color !== "#000000" ? color : undefined,
      background: fill || undefined,
      textAlign:
        style.alignment?.horizontal === "center" ||
        style.alignment?.horizontal === "centerContinuous"
          ? "center"
          : style.alignment?.horizontal === "right" ||
              (style.alignment?.horizontal !== "left" && type === 1)
            ? "right"
            : "left",
      verticalAlign:
        style.alignment?.vertical === "top"
          ? "top"
          : style.alignment?.vertical === "center"
            ? "middle"
            : "bottom",
      whiteSpace: style.alignment?.wrap_text ? "normal" : "nowrap",
      borderTop: edge("top"),
      borderRight: edge("right"),
      borderBottom: edge("bottom"),
      borderLeft: edge("left"),
    };
  };

  const cellsOf = (row: number) => {
    const out = [];
    for (let column = area.left; column <= area.right; column++) {
      if (covered.has(`${row}:${column}`)) continue;
      const merge = masters.get(`${row}:${column}`);
      out.push(
        <td
          key={column}
          id={`tend-print-${row}-${column}`}
          colSpan={merge ? Math.min(merge.right, area.right) - column + 1 : 1}
          rowSpan={merge ? Math.min(merge.bottom, area.bottom) - row + 1 : 1}
          style={styleOf(row, column)}
        >
          {model.getFormattedCellValue(sheet, row, column)}
        </td>,
      );
    }
    return out;
  };

  const heading = [];
  for (
    let row = area.top;
    row < area.top + headingRows && row <= area.bottom;
    row++
  )
    heading.push(
      <tr key={row} style={{ height: model.getRowHeight(sheet, row) / 1.67 }}>
        {cellsOf(row)}
      </tr>,
    );
  const body = [];
  for (let row = area.top + headingRows; row <= area.bottom; row++)
    body.push(
      <tr key={row} style={{ height: model.getRowHeight(sheet, row) / 1.67 }}>
        {cellsOf(row)}
      </tr>,
    );

  // The page hangs off the body, not off the grid: printing hides
  // everything beside it, and an ancestor cannot be hidden and shown at
  // the same time.
  const page = (
    <div className="tend-print" aria-hidden="true">
      <style>{`@page { size: A4 ${options.orientation}; margin: 12mm; }`}</style>
      {options.title && <h1 className="tend-print-title">{options.title}</h1>}
      <table
        className="tend-print-table"
        style={{
          width: scale < 1 ? total * scale : total,
          zoom: scale < 1 ? scale : undefined,
        }}
      >
        <colgroup>
          {widths.map((width, i) => (
            <col key={area.left + i} style={{ width }} />
          ))}
        </colgroup>
        {heading.length > 0 && <thead>{heading}</thead>}
        <tbody>{body}</tbody>
      </table>
    </div>
  );
  // Put there as this renders, not a frame later: printing happens on the
  // next frame, and a page that is not there yet prints as nothing.
  return typeof document === "undefined"
    ? null
    : createPortal(page, document.body);
}
