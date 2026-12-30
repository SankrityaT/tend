import { decode, encode } from "./calculation.js";
import { lockOf } from "./closing.js";
import type { State } from "./domain.js";
import type { Feedline } from "./feeds.js";
import { editsOf } from "./live-books.js";
import { Conflict, getState } from "./store.js";
import { mergeLines, type Merged } from "./sync.js";

/**
 * Two people writing at once, where one of them is the bank.
 *
 * Somebody is typing in the sheet and a payment arrives. Their copy is now
 * an old one, and refusing to save it would lose an afternoon's work to a
 * coffee somebody bought. Neither has touched what the other wrote: a feed
 * only writes its own rows, and finds them by the provider's id. So what
 * arrived is put onto their copy in the same way it was put onto the other,
 * and both are kept.
 *
 * That only holds while accounts are the only ones to have written. A change
 * by an agent or in another window is somebody's decision about the same
 * cells, and there it still says so and stops. It stops as well wherever
 * putting it back would not come out the same: losing nothing is the whole
 * point, and a guess about money is not that.
 */
export type Landing = {
  revision: number;
  sheet: string;
  /** Lines that made a row of their own. */
  fresh: Feedline[];
  /** Lines that changed a row, wherever it was. If that row has been
   *  deleted since, it stays deleted. */
  restated: Feedline[];
  /** Rows taken out, by id. */
  gone: string[];
  /** Which run of changes the workbook has been in since. */
  edits?: { doc: string; seq: number };
};
/** Which run of changes a page has that was opened on a version. */
const editsAt = (s: State, revision: number) =>
  (
    s.sinceHand?.landed.find((one) => one.revision === revision) ??
    (s.sinceHand?.revision === revision ? s.sinceHand : undefined)
  )?.edits;
/** Past this many, starting from the latest version is the better answer. */
const MOST = 400;
const CONFLICT =
  "This workspace changed. Reload the latest state before applying your edit.";

/** Writes down what one run changed, for the version it is about to make.
 *  `sheets` are the ones there were before it. */
export function noteLanding(s: State, landed: Merged, sheets: string[]) {
  if (!s.sinceHand) return;
  // As they were when somebody last wrote, so only the first run says.
  s.sinceHand.sheets ??= sheets;
  s.sinceHand.landed.push({
    revision: s.revision + 1,
    sheet: landed.sheet,
    fresh: landed.fresh,
    restated: landed.restated,
    gone: landed.taken,
  });
  const all = s.sinceHand.landed.reduce(
    (sum, one) =>
      sum + one.fresh.length + one.restated.length + one.gone.length,
    0,
  );
  if (all > MOST) s.sinceHand = undefined;
}

/** What has landed on top of a version, or null if anything else has. */
export function landedAfter(s: State, revision: number): Landing[] | null {
  if (!s.sinceHand || revision < s.sinceHand.revision || revision > s.revision)
    return null;
  return s.sinceHand.landed.filter((one) => one.revision > revision);
}

/** Somebody's copy, made on an earlier version, with what arrived since. */
export async function withWhatArrived(
  bytes: string,
  revision: number,
  /** How far the typing had got in it, if the page said. */
  read?: { doc: string; seq: number },
) {
  const state = await getState();
  const had = editsAt(state, revision);
  if (
    read
      ? had && (had.doc !== read.doc || had.seq !== read.seq)
      : editsOf(state).typed
  )
    throw new Conflict(CONFLICT);
  const landings = landedAfter(state, revision);
  if (!landings) throw new Conflict(CONFLICT);
  const m = decode(bytes);
  try {
    // A sheet the first payment has just made is not in their copy yet, and
    // is made there too. One they have renamed or taken out is another matter.
    const names = () =>
      m.getWorksheetsProperties().map((one) => one.name.trim().toLowerCase());
    const there = new Set(state.sinceHand?.sheets ?? []);
    for (const one of landings) {
      if (
        !names().includes(one.sheet.trim().toLowerCase()) &&
        there.has(one.sheet)
      )
        throw new Conflict(CONFLICT);
      const merged = mergeLines(
        m,
        one.sheet,
        [
          ...one.fresh,
          ...one.restated.map((line) => ({ ...line, onlyWhereKnown: true })),
        ],
        one.gone,
        lockOf(state),
      );
      if (merged.held.length) throw new Conflict(CONFLICT);
    }
    return {
      bytes: encode(m),
      revision: state.revision,
      edits: editsOf(state),
    };
  } finally {
    m.free();
  }
}
