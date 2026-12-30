import { Model, type Area } from "@ironcalc/wasm";

export const SHEET_LIMITS = {
  rows: 20000,
  columns: 60,
  pasteCells: 10000,
  inputLength: 8192,
};
export type Cell = { row: number; column: number };
export type Selection = { anchor: Cell; focus: Cell };
export type GridRange = {
  top: number;
  left: number;
  bottom: number;
  right: number;
};

export function columnLabel(value: number): string {
  let label = "";
  for (let n = value; n > 0; n = Math.floor((n - 1) / 26))
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  return label;
}

export function cellLabel(cell: Cell): string {
  return `${columnLabel(cell.column)}${cell.row}`;
}
export function qualifiedCellLabel(sheet: string, cell: Cell): string {
  return `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : "'" + sheet.replaceAll("'", "''") + "'"}!${cellLabel(cell)}`;
}
export function protectionReason(
  protectedCells: Record<string, string> | undefined,
  sheet: string,
  cell: Cell,
): string | null {
  return (
    protectedCells?.[qualifiedCellLabel(sheet, cell)] ??
    protectedCells?.[`${sheet}!${cellLabel(cell)}`] ??
    null
  );
}

export function parseAddress(address: string): Cell | null {
  const match = /^\$?([A-Z]{1,2})\$?([1-9]\d{0,4})$/i.exec(address.trim());
  if (!match) return null;
  const column = [...match[1].toUpperCase()].reduce(
    (n, char) => n * 26 + char.charCodeAt(0) - 64,
    0,
  );
  const row = Number(match[2]);
  return row <= SHEET_LIMITS.rows && column <= SHEET_LIMITS.columns
    ? { row, column }
    : null;
}

export function parseQualifiedAddress(
  address: string,
): { sheet: string; cell: Cell } | null {
  const match = /^(?:'((?:[^']|'')+)'|([^!]+))!([^!]+)$/.exec(address);
  if (!match) return null;
  const cell = parseAddress(match[3]);
  return cell
    ? { sheet: (match[1] ?? match[2]).replaceAll("''", "'"), cell }
    : null;
}

export function normalizeSelection(selection: Selection): GridRange {
  return {
    top: Math.min(selection.anchor.row, selection.focus.row),
    left: Math.min(selection.anchor.column, selection.focus.column),
    bottom: Math.max(selection.anchor.row, selection.focus.row),
    right: Math.max(selection.anchor.column, selection.focus.column),
  };
}

export function rangeArea(sheet: number, selection: Selection): Area {
  const range = normalizeSelection(selection);
  return {
    sheet,
    row: range.top,
    column: range.left,
    height: range.bottom - range.top + 1,
    width: range.right - range.left + 1,
  };
}

export function selectInModel(model: Model, selection: Selection): void {
  const { anchor, focus } = selection;
  model.setSelectedCell(anchor.row, anchor.column);
  model.setSelectedRange(
    Math.min(anchor.row, focus.row),
    Math.min(anchor.column, focus.column),
    Math.max(anchor.row, focus.row),
    Math.max(anchor.column, focus.column),
  );
}

export function assertSupportedInput(value: string): void {
  if (value.length > SHEET_LIMITS.inputLength)
    throw new Error(
      `A cell can contain up to ${SHEET_LIMITS.inputLength.toLocaleString()} characters in this release.`,
    );
  if (
    /^[=+-]/.test(value) &&
    (/[\u005b\u005d]/.test(value) ||
      /\b(?:WEBSERVICE|RTD|HYPERLINK|CALL|EXEC|REGISTER\.ID)\s*\(/i.test(
        value,
      ) ||
      /\|[^!]*!/.test(value))
  )
    throw new Error(
      "External links, executable functions, and structured references are not supported. Your previous value is unchanged.",
    );
}

/** Parse clipboard TSV, including quoted embedded tabs/newlines. Never execute HTML. */
export function parseClipboardText(text: string): string[][] {
  if (text.length > 1_000_000)
    throw new Error(
      "Paste is limited to 1 MB of text. Import a supported workbook for larger changes.",
    );
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && (quoted || cell === "")) {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (char === "\t" || char === "\n" || char === "\r")) {
      row.push(cell);
      cell = "";
      if (char !== "\t") {
        rows.push(row);
        row = [];
        if (char === "\r" && text[i + 1] === "\n") i++;
      }
    } else cell += char;
  }
  if (quoted)
    throw new Error(
      "The pasted range has an unfinished quoted value. Check the source and paste again.",
    );
  if (cell || row.length || !rows.length) {
    row.push(cell);
    rows.push(row);
  }
  const width = Math.max(...rows.map((r) => r.length));
  if (rows.length * width > SHEET_LIMITS.pasteCells)
    throw new Error(
      `Paste up to ${SHEET_LIMITS.pasteCells.toLocaleString()} cells at a time.`,
    );
  for (const values of rows) {
    while (values.length < width) values.push("");
    for (const value of values) assertSupportedInput(value);
  }
  return rows;
}

export function clipboardText(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((value) =>
          /[\t\r\n"]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value,
        )
        .join("\t"),
    )
    .join("\n");
}

export function pasteText(
  model: Model,
  sheet: number,
  target: Cell,
  text: string,
): Selection {
  const rows = parseClipboardText(text);
  const height = rows.length,
    width = rows[0].length;
  if (
    target.row + height - 1 > SHEET_LIMITS.rows ||
    target.column + width - 1 > SHEET_LIMITS.columns
  )
    throw new Error(
      "This paste extends beyond Tend's supported 3,000 rows or 60 columns.",
    );
  const result = {
    anchor: target,
    focus: { row: target.row + height - 1, column: target.column + width - 1 },
  };
  model.setSelectedCell(target.row, target.column);
  model.pasteCsvText(rangeArea(sheet, result), clipboardText(rows));
  model.evaluate();
  return result;
}

export function sheetExtent(
  model: Model,
  sheet: number,
): { rows: number; columns: number; populated: number } {
  let rows = 1,
    columns = 1,
    populated = 0;
  for (let column = 1; column <= SHEET_LIMITS.columns; column++) {
    const cells = model.getRowsWithData(sheet, column);
    if (cells.length) {
      columns = column;
      populated += cells.length;
      for (const row of cells) rows = Math.max(rows, row);
    }
  }
  return { rows, columns, populated };
}

/** Reorder complete visual rows only. Workbook coordinates and formulas never move. */
export function projectRows(
  model: Model,
  sheet: number,
  count: number,
  sort: {
    column: number;
    direction: "asc" | "desc";
    firstRow: number;
    lastRow: number;
  } | null,
  filter: {
    column: number;
    query: string;
    firstRow: number;
    lastRow: number;
  } | null,
): number[] {
  const rows = Array.from({ length: count }, (_, i) => i + 1);
  const sortValues = new Map<
    number,
    { display: string; numeric: number | null }
  >();
  if (sort) {
    // Ask the existing calculation engine for general-format results in an
    // isolated copy. This correctly compares dates and accounting formats
    // without changing a single style or value in the user's model.
    const numericView = Model.from_bytes(model.toBytes(), model.getLanguage());
    try {
      numericView.updateRangeStyle(
        {
          sheet,
          row: sort.firstRow,
          column: sort.column,
          width: 1,
          height: sort.lastRow - sort.firstRow + 1,
        },
        "num_fmt",
        "general",
      );
      for (let row = sort.firstRow; row <= sort.lastRow; row++) {
        const number =
          numericView.getCellType(sheet, row, sort.column) === 1
            ? Number(numericView.getFormattedCellValue(sheet, row, sort.column))
            : null;
        sortValues.set(row, {
          display: model.getFormattedCellValue(sheet, row, sort.column),
          numeric: number !== null && Number.isFinite(number) ? number : null,
        });
      }
    } finally {
      numericView.free();
    }
  }
  const sorted = sort
    ? rows
        .filter((r) => r >= sort.firstRow && r <= sort.lastRow)
        .sort((a, b) => {
          const aValue = sortValues.get(a)!,
            bValue = sortValues.get(b)!;
          const delta =
            aValue.numeric !== null && bValue.numeric !== null
              ? aValue.numeric - bValue.numeric
              : aValue.display.localeCompare(bValue.display, undefined, {
                  numeric: true,
                  sensitivity: "base",
                });
          return (sort.direction === "asc" ? delta : -delta) || a - b;
        })
    : [];
  let i = 0;
  return rows
    .map((r) =>
      sort && r >= sort.firstRow && r <= sort.lastRow ? sorted[i++] : r,
    )
    .filter(
      (r) =>
        !filter ||
        r < filter.firstRow ||
        r > filter.lastRow ||
        model
          .getFormattedCellValue(sheet, r, filter.column)
          .toLocaleLowerCase()
          .includes(filter.query.toLocaleLowerCase()),
    );
}
