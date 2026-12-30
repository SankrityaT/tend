/**
 * What is said about a change besides the change itself, which only the
 * spreadsheet engine can read: which cells it is on, and whether it moved
 * any others. The page and the server both go by this.
 */
export type Area = {
  /** Which sheet, counted from the first. */
  sheet: number;
  top: number;
  left: number;
  bottom: number;
  right: number;
};
/** Rows or columns put in, or taken out where the count is below nothing.
 *  Or sheets themselves moved up, and then nothing before it can be trusted
 *  to be about the sheet it says. */
export type Shift =
  | { sheet: number; axis: "row" | "column"; at: number; count: number }
  | { sheets: true };
/** What one person did in one go. */
export type Group = {
  /** Its page, and a number of its own. */
  id: string;
  /** The engine's own records of it, in base64, in their order. */
  diffs: string[];
  /** Null is not known, and has to be taken for anything. */
  touches: Area[] | null;
  shifts: Shift[];
};
/** One that has its place in the order. */
export type Taken = Group & { seq: number; person: string; name: string };

export type RefusedFor =
  /** The workbook was replaced by another copy of it, or by another one. */
  | "MOVED_ON"
  /** Rows, columns or sheets moved after what it was made on. */
  | "SHIFTED"
  /** The engine would not take it. */
  | "BAD"
  /** They may not change it any more. */
  | "NOT_ALLOWED";

/** Suggestions for the sheet, and those of them that say which cells and
 *  what was in them. */
const NAMES_ITS_CELLS = new Set(["cell", "edits", "format"]);
export const ON_THE_SHEET = new Set([
  ...NAMES_ITS_CELLS,
  "structure",
  "summary",
  "tie_out",
  "validation",
  "cleanup",
  "workbook_copy",
]);
/**
 * Whether what a suggestion was worked out from has changed since.
 *
 * One for the sheet goes by the sheet: typing elsewhere is no matter to one
 * that names its cells, as long as those are where they were, and anything
 * is to one worked out from all of it. The rest go by the workspace.
 */
export function outdated(
  suggestion: {
    kind: string;
    base_revision: number;
    base_edits?: { doc: string; seq: number } | null;
    payload?: unknown;
  },
  now: {
    revision: number;
    edits?: {
      doc: string;
      seq: number;
      shifted: number;
      arrived?: Record<string, number>;
    };
  },
) {
  const { kind, base_revision, base_edits: read } = suggestion;
  if (!ON_THE_SHEET.has(kind) || !read || !now.edits)
    return base_revision !== now.revision;
  if (read.doc !== now.edits.doc) return true;
  if (!NAMES_ITS_CELLS.has(kind)) return now.edits.seq > read.seq;
  if (now.edits.shifted > read.seq) return true;
  // A total worked out before a payment came in would leave it out.
  const since = Object.entries(now.edits.arrived ?? {})
    .filter(([, seq]) => seq > read.seq)
    .map(([sheet]) => sheet);
  return since.length > 0 && readsAnyOf(suggestion.payload, since);
}
/** Whether a formula that is suggested goes by what is on one of these. */
function readsAnyOf(payload: unknown, sheets: string[]) {
  const said = (payload ?? {}) as {
      cell?: string;
      after?: string;
      changes?: { cell: string; after: string }[];
      fills?: { range: string; formula: string }[];
    },
    plain = (text: string) => text.replaceAll("''", "'").toLowerCase();
  return [
    { at: said.cell, says: said.after },
    ...(said.changes ?? []).map((one) => ({ at: one.cell, says: one.after })),
    ...(said.fills ?? []).map((one) => ({ at: one.range, says: one.formula })),
  ].some(
    ({ at, says }) =>
      typeof says === "string" &&
      says.trim().startsWith("=") &&
      // Where it stands is the sheet it means when it names none.
      sheets.some((name) => plain(`${at} ${says}`).includes(plain(name))),
  );
}

/** Changes Tend made and nobody typed are told by their name. */
export const ARRIVAL = "tend-";
export const isArrival = (id: string) => id.startsWith(ARRIVAL);

export const pageOf = (id: string) => id.slice(0, id.lastIndexOf(":"));

export function meet(a: Area[] | null, b: Area[] | null) {
  if (!a || !b) return true;
  return a.some((x) =>
    b.some(
      (y) =>
        x.sheet === y.sheet &&
        x.top <= y.bottom &&
        y.top <= x.bottom &&
        x.left <= y.right &&
        y.left <= x.right,
    ),
  );
}

/** Where areas are after these. What is taken out is not anywhere. */
export function areasAfter(areas: Area[], shifts: Shift[]): Area[] {
  let out = areas;
  for (const shift of shifts) {
    if ("sheets" in shift) continue;
    const { sheet, axis, at, count } = shift,
      [from, to] =
        axis === "row"
          ? (["top", "bottom"] as const)
          : (["left", "right"] as const);
    out = out.flatMap((one) => {
      if (one.sheet !== sheet) return [one];
      if (count > 0)
        return [
          {
            ...one,
            [from]: one[from] >= at ? one[from] + count : one[from],
            [to]: one[to] >= at ? one[to] + count : one[to],
          },
        ];
      const last = at - count - 1;
      if (one[from] >= at && one[to] <= last) return [];
      const move = (line: number, inside: number) =>
        line < at ? line : line > last ? line + count : inside;
      return [
        {
          ...one,
          [from]: move(one[from], at),
          [to]: move(one[to], at - 1),
        },
      ];
    });
  }
  return out;
}

export type Place = { sheet: number; row: number; column: number };
/** Where a cell is after these, or null if it is gone or can't be said. */
export function moved(cell: Place, shifts: Shift[]): Place | null {
  let { row, column } = cell;
  for (const shift of shifts) {
    if ("sheets" in shift) return null;
    if (shift.sheet !== cell.sheet) continue;
    const at = shift.axis === "row" ? row : column;
    if (at < shift.at) continue;
    if (shift.count < 0 && at < shift.at - shift.count) return null;
    if (shift.axis === "row") row += shift.count;
    else column += shift.count;
  }
  return { sheet: cell.sheet, row, column };
}
