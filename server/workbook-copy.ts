import { cellRef, decode, encode } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { assertSafeContent } from "./formula-guard.js";
import { populated } from "./files.js";
import { feedLines } from "./sync.js";

/**
 * Next month's version of a workbook, made from this one: the same sheets,
 * formulas and look, with its period labels changed and last period's typed
 * entries cleared so the new ones can go in. Worked out on a copy, so the
 * owner sees every change before a new workbook exists, and this one stays
 * exactly as it is.
 */
export type CopyPlan = {
  name: string;
  /** Cells to change, like "ISP!D2" to "MONTH: JUN'2026". */
  changes: { cell: string; content: string }[];
  /** Ranges whose typed entries are cleared; formulas in them stay. */
  clear: string[];
};
export type CopyPreview = {
  name: string;
  changes: {
    cell: string;
    before: string;
    beforeValue: string;
    after: string;
    afterValue: string;
  }[];
  clear: string[];
  cleared: number;
  preview: string;
};

const ERROR_TYPE = 16;
const MAX_CHANGES = 40,
  MAX_CLEARS = 12,
  // A whole period of a big ledger may clear: as many cells as a workbook
  // may hold, walked by filled cells rather than by the range's area.
  MAX_CLEARED = 300000;

export function copyName(name: string) {
  const title = name.trim().replace(/\s+/g, " ");
  if (!title || title.length > 80)
    throw new Error("Name the new workbook in 1 to 80 characters.");
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|]/.test(title) || /[\x00-\x1f]/.test(title))
    throw new Error('A workbook name cannot contain \\ / : * ? " < > |.');
  return title;
}

function range(text: string) {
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

export function planCopy(bytes: string, plan: CopyPlan): CopyPreview {
  const name = copyName(plan.name);
  if (plan.changes.length > MAX_CHANGES)
    throw new Error(`Change at most ${MAX_CHANGES} cells in the new version.`);
  if (plan.clear.length > MAX_CLEARS)
    throw new Error(`Clear at most ${MAX_CLEARS} ranges in the new version.`);
  if (!plan.changes.length && !plan.clear.length)
    throw new Error("Say what changes in the new version.");
  const m = decode(bytes);
  try {
    const sheets = m.getWorksheetsProperties().map((p) => p.name);
    const index = (sheet: string) => {
      const i = sheets.indexOf(sheet);
      if (i < 0) throw new Error(`There is no sheet called ${sheet}.`);
      return i;
    };
    const errors = () =>
      sheets.reduce(
        (sum, _, sh) =>
          sum +
          populated(m, sh).filter(
            (c) =>
              m.getCellType(sh, c.row, c.col) === ERROR_TYPE &&
              // Dividing by an entry not yet filled in is expected.
              !m.getFormattedCellValue(sh, c.row, c.col).startsWith("#DIV/0"),
          ).length,
        0,
      );
    const errorsBefore = errors();
    // What each changed cell holds now, before anything is cleared.
    const original = new Map<string, { content: string; value: string }>();
    for (const { cell } of plan.changes) {
      const p = parseCell(cell.trim());
      if (!p || !sheets.includes(p.sheet)) continue;
      const sh = sheets.indexOf(p.sheet);
      original.set(cellRef(p.sheet, p.row, p.col), {
        content: m.getCellContent(sh, p.row, p.col),
        value: m.getFormattedCellValue(sh, p.row, p.col),
      });
    }
    // Typed entries go; formulas and the look stay.
    let cleared = 0;
    const clear: string[] = [];
    for (const text of plan.clear) {
      const r = range(text);
      const sh = index(r.sheet);
      if (r.bottom > 20000 || r.right > 60)
        throw new Error(`${text} is outside the workbook's supported size.`);
      // A connected account has moved past the lines it has already sent
      // and will never send them again, so clearing them here takes them
      // out of the working books for good. The owner can still empty
      // those rows in the grid themselves, which is their own act with
      // the rows in front of them; this is not.
      if (feedLines(m, sh, r.top, r.bottom))
        throw new Error(
          `${r.sheet} is filled by a connected account. Its lines cannot be cleared into a new version: that account has moved past them and will not send them again. Leave them where they are, or take them out in the sheet itself.`,
        );
      // Column by column, clearing each run of typed cells in one call and
      // stepping over formulas, so a 12,000-row ledger clears in moments.
      for (let col = r.left; col <= r.right; col++) {
        const rows = Array.from(m.getRowsWithData(sh, col))
          .filter((row) => row >= r.top && row <= r.bottom)
          .sort((a, b) => a - b);
        let start = 0,
          end = 0;
        const flush = () => {
          if (start) m.rangeClearContents(sh, start, col, end, col);
          start = 0;
        };
        for (const row of rows) {
          if (m.getCellContent(sh, row, col).startsWith("=")) {
            flush();
            continue;
          }
          if (!start) start = row;
          end = row;
          cleared++;
        }
        flush();
        if (cleared > MAX_CLEARED)
          throw new Error("That is more than a workbook can hold to clear.");
      }
      clear.push(
        `${cellRef(r.sheet, r.top, r.left)}:${cellRef(r.sheet, r.bottom, r.right).split("!")[1]}`,
      );
    }
    // Held to the end: every cell set or cleared would otherwise
    // recalculate the whole new version.
    m.pauseEvaluation();
    const seen = new Set<string>();
    const staged = plan.changes.map(({ cell, content }) => {
      const p = parseCell(cell.trim());
      if (!p) throw new Error(`${cell} is not a cell.`);
      if (p.row > 20000 || p.col > 60)
        throw new Error(`${cell} is outside the workbook's supported size.`);
      const ref = cellRef(p.sheet, p.row, p.col);
      if (seen.has(ref)) throw new Error(`${ref} is changed twice.`);
      seen.add(ref);
      const text = content.trim();
      if (text.length > 500)
        throw new Error(
          "A cell in the new version holds up to 500 characters.",
        );
      assertSafeContent(text);
      const sh = index(p.sheet);
      const before = original.get(ref)?.content ?? "";
      const beforeValue = original.get(ref)?.value ?? "";
      m.setUserInput(sh, p.row, p.col, text);
      return { sh, p, ref, before, beforeValue, after: text };
    });
    m.resumeEvaluation();
    m.evaluate();
    if (errors() > errorsBefore)
      throw new Error(
        "Those changes would leave errors in the new version. Nothing was proposed.",
      );
    return {
      name,
      changes: staged.map((c) => ({
        cell: c.ref,
        before: c.before,
        beforeValue: c.beforeValue,
        after: c.after,
        afterValue: m.getFormattedCellValue(c.sh, c.p.row, c.p.col),
      })),
      clear,
      cleared,
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
