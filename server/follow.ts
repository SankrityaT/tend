import { AsyncLocalStorage } from "node:async_hooks";
import type { Model } from "@ironcalc/wasm";
import {
  ANYTHING,
  applyAll,
  CHANGES,
  OTHERS,
  sumOf,
  type Mark,
} from "./change-marks.js";
import type { Area, Group, Shift } from "./edit-marks.js";

/**
 * What the server itself does to a workbook, as a change to send.
 *
 * Everything here that writes in a workbook opens a copy of it, writes, and
 * hands over the bytes. Inside `following` it is remembered how each copy came
 * about, so that when one of them takes the place of another it can be told as
 * what was done, and the people who have it open keep their own copy.
 */
type Work = {
  /** The workbook it was opened from. */
  from: string;
  parts: Uint8Array[];
  marks: Mark[];
};
type Seen = {
  open: WeakMap<Model, Work>;
  /** How each workbook that was written came from the one before it. */
  made: Map<string, Work>;
};
const seen = new AsyncLocalStorage<Seen>();

export function following<T>(run: () => T): T {
  if (seen.getStore()) return run();
  const here: Seen = { open: new WeakMap(), made: new Map() },
    // A timer set meanwhile holds on to this for as long as it runs, and
    // whole workbooks must not wait for that.
    over = () => here.made.clear();
  let after: T;
  try {
    after = seen.run(here, run);
  } catch (e) {
    over();
    throw e;
  }
  if (after instanceof Promise) return after.finally(over) as T;
  over();
  return after;
}

/** Rules for how cells look by what is in them move nothing. Only taking one
 *  back again can't be told, and nobody takes back what was done here. */
const PLAIN: Mark = { touches: [], shifts: [], again: false };

/** A workbook was opened, and may be about to be written in. */
export function opened(model: Model, from: string) {
  const here = seen.getStore();
  if (!here) return;
  const work: Work = { from, parts: [], marks: [] };
  here.open.set(model, work);
  model.flushSendQueue();
  const own = model as unknown as Record<string, unknown>;
  for (const name of [...Object.keys(CHANGES), ...OTHERS, "undo", "redo"]) {
    const real = own[name];
    if (typeof real !== "function") continue;
    own[name] = (...args: unknown[]) => {
      const mark =
        name === "addConditionalFormatting"
          ? PLAIN
          : (CHANGES[name]?.(model, ...args) ?? ANYTHING);
      const out = real.apply(model, args);
      work.marks.push(mark);
      return out;
    };
  }
}
/** And this is what it is now. */
export function written(model: Model, now: string) {
  const here = seen.getStore(),
    work = here?.open.get(model);
  if (!here || !work) return;
  const part = model.flushSendQueue();
  // One byte is nothing.
  if (part.length > 1) work.parts.push(part);
  if (now !== work.from)
    here.made.set(now, {
      from: work.from,
      parts: [...work.parts],
      marks: [...work.marks],
    });
}

/** More than this is quicker fetched whole. */
const TOO_LONG = 300_000;

/**
 * What was done between two workbooks, or null if that isn't known or can't
 * be told. With no diffs, nothing was.
 *
 * `open` opens one. It is tried on a copy first: whoever puts this on theirs
 * has to end with what is saved here, to the last cell.
 */
export function workedOut(
  from: string,
  to: string,
  open: (bytes: string) => Model,
): { change: Omit<Group, "id">; sheets: string[] } | null {
  const steps: Work[] = [];
  for (let at = to; at !== from; at = steps[0].from) {
    const step = seen.getStore()?.made.get(at);
    if (!step || steps.length > 20) return null;
    steps.unshift(step);
  }
  const parts = steps.flatMap((one) => one.parts),
    marks = steps.flatMap((one) => one.marks),
    { touches, shifts } = parts.length ? sumOf(marks) : PLAIN;
  if (parts.reduce((sum, one) => sum + one.length, 0) > TOO_LONG) return null;
  let sheets: string[];
  const theirs = open(from);
  try {
    const ours = open(to);
    try {
      applyAll(theirs, parts);
      if (!alike(theirs, ours, touches, shifts)) return null;
      sheets = ours
        .getWorksheetsProperties()
        .map((one) => one.name)
        .filter((_, i) => !touches || touches.some((one) => one.sheet === i));
    } finally {
      ours.free();
    }
  } catch {
    return null;
  } finally {
    theirs.free();
  }
  return {
    change: {
      diffs: parts.map((one) => Buffer.from(one).toString("base64")),
      touches,
      shifts,
    },
    sheets,
  };
}

/** The rules for how cells look by what is in them, and those looks. The
 *  engine sends a new rule without its look, so one that brings a look of its
 *  own is found out here, and the workbook is given whole. */
const rulesOf = (m: Model, sheet: number) =>
  m
    .getConditionalFormattingList(sheet)
    .map((rule, i) => [rule, m.getDxfForConditionalFormatting(sheet, i)]);

/** Past any sheet there can be here. */
const COLUMNS = 80;
/** More cells than this are not all read again for every payment: that would
 *  hold everybody up for seconds. Those that were written are, and that there
 *  is something in the same places. */
const MANY = 40_000;
function alike(a: Model, b: Model, touches: Area[] | null, shifts: Shift[]) {
  const sheets = a.getWorksheetsProperties(),
    said = (what: unknown) => JSON.stringify(what);
  if (
    a.getName() !== b.getName() ||
    said(sheets) !== said(b.getWorksheetsProperties()) ||
    said(a.getDefinedNameList()) !== said(b.getDefinedNameList())
  )
    return false;
  const columns: [number, number, Int32Array][] = [];
  let count = 0;
  for (let sheet = 0; sheet < sheets.length; sheet++) {
    if (
      a.getFrozenRowsCount(sheet) !== b.getFrozenRowsCount(sheet) ||
      a.getFrozenColumnsCount(sheet) !== b.getFrozenColumnsCount(sheet) ||
      said(rulesOf(a, sheet)) !== said(rulesOf(b, sheet))
    )
      return false;
    for (let column = 1; column <= COLUMNS; column++) {
      // The engine lists them in no order.
      const rows = a.getRowsWithData(sheet, column).sort(),
        others = b.getRowsWithData(sheet, column).sort();
      if (
        a.getColumnWidth(sheet, column) !== b.getColumnWidth(sheet, column) ||
        rows.length !== others.length ||
        rows.some((row, i) => row !== others[i])
      )
        return false;
      count += rows.length;
      if (rows.length) columns.push([sheet, column, rows]);
    }
  }
  const many = count > MANY;
  // Then nobody can say which ones to read, and it is given whole.
  if (many && (!touches || shifts.length)) return false;
  return columns.every(([sheet, column, rows]) => {
    const near = touches?.filter(
      (one) => one.sheet === sheet && one.left <= column && column <= one.right,
    );
    if (many && !near?.length) return true;
    return rows.every((row) => {
      const here = near?.some((one) => one.top <= row && row <= one.bottom);
      if (many && !here) return true;
      return (
        a.getCellContent(sheet, row, column) ===
          b.getCellContent(sheet, row, column) &&
        a.getFormattedCellValue(sheet, row, column) ===
          b.getFormattedCellValue(sheet, row, column) &&
        (!here ||
          said(a.getCellStyle(sheet, row, column)) ===
            said(b.getCellStyle(sheet, row, column)))
      );
    });
  });
}
