/**
 * Turning an agent's words into places in the workbook. "ISP!H20",
 * "H4:H18", "rows 17 and 18" and "column H" become chips that open the sheet
 * right there. A bare reference or a row belongs to the sheet named last,
 * or to the sheet the conversation is about.
 */
export type Place = {
  sheet: string;
  /** A cell or range, "H20" or "H4:H18"; a row or column as a range too. */
  ref: string;
  kind: "cell" | "range" | "row" | "column";
};
export type Segment = string | { text: string; place: Place };

const SHEET = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)`;
const CELL = String.raw`\$?[A-Z]{1,2}\$?\d{1,5}`;
const PATTERN = new RegExp(
  [
    String.raw`(?<qualified>${SHEET}!${CELL}(?::${CELL})?)`,
    String.raw`(?<bare>\b${CELL}(?::${CELL})?\b)`,
    String.raw`(?<rows>\b[Rr]ows? \d{1,5}(?:(?:\s*,\s*|\s+and\s+|\s*(?:to|-|–)\s*)\d{1,5})*\b)`,
    String.raw`(?<column>\b[Cc]olumns? [A-Z]{1,2}\b)`,
  ].join("|"),
  "g",
);

const unquote = (sheet: string) =>
  sheet.startsWith("'") ? sheet.slice(1, -1).replace(/''/g, "'") : sheet;

/** Split text into plain runs and places. */
export function placesIn(
  text: string,
  sheets: string[],
  fallbackSheet: string,
): Segment[] {
  const known = new Set(sheets.map((s) => s.toLowerCase()));
  let current = fallbackSheet;
  const out: Segment[] = [];
  let last = 0;
  for (const match of text.matchAll(PATTERN)) {
    const { qualified, bare, rows, column } = match.groups ?? {};
    let place: Place | null = null;
    if (qualified) {
      const at = qualified.lastIndexOf("!");
      const sheet = unquote(qualified.slice(0, at));
      if (!known.has(sheet.toLowerCase())) continue;
      current = sheets.find((s) => s.toLowerCase() === sheet.toLowerCase())!;
      const ref = qualified.slice(at + 1).replace(/\$/g, "");
      place = {
        sheet: current,
        ref,
        kind: ref.includes(":") ? "range" : "cell",
      };
    } else if (bare) {
      // A word like "Q3" in prose is rare enough; an unknown sheet context
      // (no workbook) has no chips at all.
      if (!current) continue;
      const ref = bare.replace(/\$/g, "");
      place = {
        sheet: current,
        ref,
        kind: ref.includes(":") ? "range" : "cell",
      };
    } else if (rows && current) {
      const numbers = [...rows.matchAll(/\d{1,5}/g)].map((m) => Number(m[0]));
      const top = Math.min(...numbers),
        bottom = Math.max(...numbers);
      place = { sheet: current, ref: `${top}:${bottom}`, kind: "row" };
    } else if (column && current) {
      const letter = column.split(" ")[1];
      place = { sheet: current, ref: `${letter}:${letter}`, kind: "column" };
    }
    if (!place) continue;
    if (match.index > last) out.push(text.slice(last, match.index));
    out.push({ text: match[0], place });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** "ISP!H20" or "ISP!H4:H18" as a place, if the sheet exists. */
export function placeOf(source: string, sheets: string[]): Place | null {
  const [first] = placesIn(source, sheets, "");
  return typeof first === "object" ? first.place : null;
}

export const columnNumber = (letters: string) =>
  [...letters].reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0);
export const columnLetters = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};

/** The rows and columns a place covers. */
export function bounds(place: Place) {
  if (place.kind === "row") {
    const [top, bottom] = place.ref.split(":").map(Number);
    return { top, bottom, left: 1, right: 8 };
  }
  if (place.kind === "column") {
    const column = columnNumber(place.ref.split(":")[0]);
    return { top: 1, bottom: 12, left: column, right: column };
  }
  const [a, b = a] = place.ref.split(":");
  const parse = (cell: string) => {
    const m = /^([A-Z]{1,2})(\d{1,5})$/.exec(cell)!;
    return { column: columnNumber(m[1]), row: Number(m[2]) };
  };
  const [p, q] = [parse(a), parse(b)];
  return {
    top: Math.min(p.row, q.row),
    bottom: Math.max(p.row, q.row),
    left: Math.min(p.column, q.column),
    right: Math.max(p.column, q.column),
  };
}
