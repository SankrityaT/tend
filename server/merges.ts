/**
 * Merged cells. The engine has no merges of its own, so each merge is kept in
 * the workbook as a sheet-scoped defined name holding its range
 * (`_TendMerge3` = `'Invoice'!$A$1:$J$1`). It travels with the saved file,
 * follows sheet renames, and never reaches formulas or the export's names.
 * Browser-safe: the grid reads and shifts merges with the same helpers.
 */
export type Merge = {
  top: number;
  left: number;
  bottom: number;
  right: number;
};

type Names = {
  getDefinedNameList(): {
    name: string;
    scope?: number | null;
    formula: string;
  }[];
  newDefinedName(
    name: string,
    scope: number | null | undefined,
    formula: string,
  ): void;
  deleteDefinedName(name: string, scope?: number | null): void;
  getWorksheetsProperties(): { name: string }[];
};

export const MERGE_PREFIX = "_TendMerge";
export const isMergeName = (name: string) => name.startsWith(MERGE_PREFIX);

const letters = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};
const number = (col: string) =>
  [...col].reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0);

export function parseRange(text: string): Merge | null {
  const match = /\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/.exec(
    text.trim(),
  );
  if (!match) return null;
  const [a, b] = [number(match[1]), number(match[3])];
  const [r1, r2] = [Number(match[2]), Number(match[4])];
  return {
    top: Math.min(r1, r2),
    left: Math.min(a, b),
    bottom: Math.max(r1, r2),
    right: Math.max(a, b),
  };
}
export const rangeText = (m: Merge) =>
  `${letters(m.left)}${m.top}:${letters(m.right)}${m.bottom}`;

export function readMerges(model: Names, sheet: number): Merge[] {
  return model
    .getDefinedNameList()
    .filter((n) => n.scope === sheet && isMergeName(n.name))
    .map((n) => parseRange(n.formula))
    .filter((m): m is Merge => !!m && (m.bottom > m.top || m.right > m.left));
}

export function writeMerges(model: Names, sheet: number, merges: Merge[]) {
  for (const n of model.getDefinedNameList())
    if (n.scope === sheet && isMergeName(n.name))
      model.deleteDefinedName(n.name, sheet);
  const name = model.getWorksheetsProperties()[sheet]?.name ?? "Sheet1";
  const quoted = `'${name.replace(/'/g, "''")}'`;
  merges.forEach((m, i) =>
    model.newDefinedName(
      `${MERGE_PREFIX}${i + 1}`,
      sheet,
      `${quoted}!$${letters(m.left)}$${m.top}:$${letters(m.right)}$${m.bottom}`,
    ),
  );
}

/**
 * Merges after rows or columns are inserted (count > 0) or deleted
 * (count < 0) at `at`. A merge a deletion cuts into shrinks; one it removes
 * entirely, or that shrinks to a single cell, is dropped.
 */
export function shiftMerges(
  merges: Merge[],
  axis: "row" | "column",
  at: number,
  count: number,
): Merge[] {
  const [lo, hi] =
    axis === "row"
      ? (["top", "bottom"] as const)
      : (["left", "right"] as const);
  return merges
    .map((m) => {
      const next = { ...m };
      if (count > 0) {
        if (m[lo] >= at) next[lo] += count;
        if (m[hi] >= at) next[hi] += count;
      } else {
        const end = at - count - 1;
        const shift = (v: number) => (v < at ? v : v > end ? v + count : at);
        next[lo] = shift(m[lo]);
        next[hi] = m[hi] > end ? m[hi] + count : Math.min(m[hi], at - 1);
        if (next[hi] < next[lo]) return null;
      }
      return next;
    })
    .filter((m): m is Merge => !!m && (m.bottom > m.top || m.right > m.left));
}
