import type { Model } from "@ironcalc/wasm";
import {
  isArrival,
  meet,
  moved,
  pageOf,
  type Group,
  type RefusedFor,
  type Shift,
  type Taken,
} from "../server/edit-marks";
import { applyAll } from "../server/change-marks";
import { besideOf, watch, type Done, type Typed } from "./sheet/watch-model";

/** What has to be typed again in a newer copy, once there is one. */
export type Owed = {
  typed: Typed[];
  /** The copy it was typed in, and how far that had got. */
  doc: string;
  seq: number;
  page: string;
  /** Something was not taken that can't be typed again. */
  lost: boolean;
  /** They may not change it any more, and that is why. */
  barred?: boolean;
};
export type Asked = { doc: string; base: number; groups: Group[] };
type Answer = {
  seq: number;
  refused?: RefusedFor;
  took?: number;
  stuck?: string;
};
type Mine = Done & { id: string; sent: boolean };

export type LiveBookPage = {
  readonly doc: string;
  /** How far in the order this copy is. */
  at: () => number;
  /** One that came down the line. */
  hear: (doc: string, edit: Taken) => void;
  /** The line was away: ask what came meanwhile. */
  catchUp: () => void;
  /** Something done here is not with the server yet. */
  waiting: () => boolean;
  /** Once everything done here is with the server. */
  settled: () => Promise<void>;
  /**
   * This copy goes away, for a newer one. What it says has to be typed again
   * there. Null is nothing, or not known yet: then what is on its way still
   * goes, and onLate says what was not taken.
   */
  close: () => Owed | null;
};

const SOONEST = 1000,
  LATEST = 15_000;

/**
 * This page's copy of a workbook others are typing in as well.
 *
 * What is done here shows at once and is sent. What others did comes down
 * the line with its place in the order. If something of one's own is still on
 * its way then, it will come after theirs in the order, so theirs is taken in
 * and one's own is put on top of it again.
 *
 * That works for anything that can be put on twice. Where rows, columns or
 * sheets move it can't be, and then this copy is let go for a newer one: that
 * is rare, always right, and what was typed is typed again where it belongs.
 */
export function openLiveBook({
  doc,
  seq,
  model,
  page,
  send,
  ask,
  busy,
  onChanged,
  onNewer,
  onLate,
  onStuck,
  onSending = () => {},
  soonest = SOONEST,
}: {
  doc: string;
  /** How far the typing had got in this copy. */
  seq: number;
  model: Model;
  /** This page's own name, in front of everything it sends. */
  page: string;
  send: (asked: Asked) => Promise<Answer>;
  ask: (
    doc: string,
    after: number,
  ) => Promise<{ doc: string | null; edits?: Taken[] }>;
  /** Somebody has a cell open, and a newer copy would take it from them. */
  busy: () => boolean;
  /** Somebody else's change is in it now. */
  onChanged: (edit: Taken) => void;
  /** This copy is no good any more. Said once, when nothing is on its way.
   *  Whatever is done in it from then on is handed over by closing it. */
  onNewer: () => void;
  onLate: (owed: Owed) => void;
  onStuck: (why: string) => void;
  onSending?: (waiting: boolean) => void;
  /** How long after a failure it tries again, the first time. */
  soonest?: number;
}): LiveBookPage {
  const mine: Mine[] = [],
    ahead = new Map<number, Taken>(),
    owed: Owed = { typed: [], doc, seq, page, lost: false };
  let count = 0,
    collecting = false,
    sending = false,
    leaving = false,
    closed = false,
    over = false,
    asking = false,
    askAgain = false,
    pause = soonest,
    later: ReturnType<typeof setTimeout> | undefined,
    again: ReturnType<typeof setTimeout> | undefined;
  const waiters = new Set<() => void>();
  const unsent = () => collecting || mine.some((one) => !one.sent);
  const say = () => {
    onSending(unsent());
    if (unsent()) return;
    for (const done of waiters) done();
    waiters.clear();
  };

  const collect = () => {
    if (!collecting) return;
    collecting = false;
    const done = watched.take();
    if (done) mine.push({ ...done, id: `${page}:${++count}`, sent: false });
    say();
    void push();
  };
  // Everything asked of the engine in one go is one change.
  const watched = watch(model, () => {
    if (collecting) return;
    collecting = true;
    queueMicrotask(collect);
  });

  const leave = () => {
    if (leaving) return;
    leaving = true;
    const finish = () => {
      if (over) return;
      // What is open is finished first, and then it is refused like the rest
      // and typed again in the newer copy.
      if (!closed && busy()) return void setTimeout(finish, 120);
      collect();
      if (sending || unsent()) return void setTimeout(finish, 60);
      over = true;
      if (!closed) onNewer();
      else if (owed.typed.length || owed.lost) onLate({ ...owed, seq });
    };
    finish();
  };
  /** With `hopeless` it would only be refused again. */
  const give = (from: number, hopeless = false) => {
    // After rows of one's own that never went in, no cell is where it was.
    let astray = false;
    for (const one of mine.splice(from)) {
      // It has its place already, and is in any newer copy.
      if (one.sent) continue;
      if (one.typed && !astray && !hopeless) owed.typed.push(...one.typed);
      else owed.lost = true;
      astray ||= one.shifts.length > 0;
    }
  };
  const refused = (from: number, hopeless: boolean) => {
    give(from, hopeless);
    say();
    leave();
  };

  const push = async () => {
    if (sending || over) return;
    const batch = mine.filter((one) => !one.sent).slice(0, 100);
    if (!batch.length) return;
    sending = true;
    try {
      const answer = await send({
        doc,
        base: seq,
        groups: batch.map(({ id, diffs, touches, shifts }) => ({
          id,
          diffs: diffs.map(base64),
          touches,
          shifts,
        })),
      });
      pause = soonest;
      const took = answer.refused ? batch.slice(0, answer.took ?? 0) : batch;
      for (const one of took) one.sent = true;
      if (answer.stuck) onStuck(answer.stuck);
      sending = false;
      if (answer.refused)
        refused(
          mine.findIndex((one) => one === batch[took.length]),
          answer.refused === "BAD",
        );
      say();
      void push();
    } catch (e) {
      sending = false;
      // Told no is an answer. Anything else is a line that is down, and it
      // goes again as it was: what got there already is known by its name.
      const { status } = e as { status?: number };
      if (status === 403 || status === 400 || status === 413) {
        owed.barred ||= status === 403;
        return refused(
          mine.findIndex((one) => !one.sent),
          true,
        );
      }
      clearTimeout(again);
      again = setTimeout(() => void push(), pause);
      pause = Math.min(pause * 2, LATEST);
    }
  };

  const take = (edit: Taken) => {
    const own = mine.findIndex((one) => one.id === edit.id);
    if (own >= 0) {
      mine[own].sent = true;
      mine.splice(own, 1);
      seq = edit.seq;
      say();
      return true;
    }
    const moves = edit.shifts.length > 0;
    if (
      // It went where something of one's own was meant for, that is not in
      // yet: that is not to be written over it.
      (isArrival(edit.id) &&
        mine.some((one) => meet(one.touches, edit.touches))) ||
      (moves &&
        (mine.length ||
          collecting ||
          watched.history() ||
          busy() ||
          edit.shifts.some((one) => "sheets" in one))) ||
      ((mine.length || collecting) &&
        (collecting || mine.some((one) => !one.again)))
    )
      return false;
    try {
      applyAll(model, [
        ...edit.diffs.map(bytes),
        ...mine.flatMap((one) => one.diffs),
      ]);
    } catch {
      return false;
    }
    seq = edit.seq;
    watched.wrote(edit.touches, edit.name);
    onChanged(edit);
    return true;
  };
  const drain = () => {
    if (closed) return;
    // Finish what is being done here first, so that it is one change.
    collect();
    for (let next; !leaving && (next = ahead.get(seq + 1));)
      if (take(next)) ahead.delete(next.seq);
      else leave();
  };
  const hear = (of: string, edit: Taken) => {
    if (over || of !== doc || edit.seq <= seq) return;
    ahead.set(edit.seq, edit);
    if (!leaving) drain();
    if (!leaving && ahead.size) catchUp();
  };
  const catchUp = () => {
    // The line is back, so what waited for it need not wait any longer.
    pause = soonest;
    clearTimeout(again);
    void push();
    if (closed || leaving) return;
    // The one that is out may be on a line that is dead already.
    if (asking) return void (askAgain = true);
    asking = true;
    clearTimeout(later);
    const from = seq;
    ask(doc, from).then(
      (answer) => {
        asking = askAgain = false;
        if (closed || leaving) return;
        if (!answer.doc) return leave();
        for (const edit of answer.edits ?? [])
          if (edit.seq > seq) ahead.set(edit.seq, edit);
        drain();
        void push();
      },
      () => {
        asking = false;
        later = setTimeout(catchUp, askAgain ? 0 : soonest * 2);
        askAgain = false;
      },
    );
  };
  catchUp();

  return {
    doc,
    at: () => seq,
    hear,
    catchUp,
    waiting: unsent,
    settled: () => {
      collect();
      return unsent()
        ? new Promise((done) => waiters.add(done))
        : Promise.resolve();
    },
    close: () => {
      if (closed) return null;
      collect();
      closed = true;
      watched.stop();
      if (!over) return null;
      give(0);
      return { ...owed, seq };
    },
  };
}

/** Where things went between the copy it was typed in and the newer one.
 *  Null is another workbook altogether, or no telling. */
export function shiftsSince(
  owed: Owed,
  now: { doc: string; seq: number },
  edits: Taken[] | undefined,
): Shift[] | null {
  if (now.doc !== owed.doc || !edits) return null;
  const between = edits.filter(
    (one) => one.seq > owed.seq && one.seq <= now.seq && one.shifts.length,
  );
  // Rows of their own went in between, which the cells had moved for already.
  if (between.some((one) => pageOf(one.id) === owed.page))
    return [{ sheets: true }];
  return between.flatMap((one) => one.shifts);
}

/** Type it again. True if there is something that couldn't be. */
export function typeAgain(
  model: Model,
  owed: Owed,
  shifts: Shift[] | null,
): boolean {
  let lost = owed.lost;
  for (const one of owed.typed) {
    const to = moved(one, shifts ?? []),
      sheet = model
        .getWorksheetsProperties()
        .findIndex((there) => there.name === one.name);
    if (
      !to ||
      sheet < 0 ||
      // It names other cells, and those have moved as well.
      (one.text.startsWith("=") && !!shifts?.length) ||
      // Nobody can say what moved, so it has to be the same row to look at.
      (!shifts && besideOf(model, sheet, to.row, to.column) !== one.beside) ||
      // Not the cell it was, or somebody has written in it.
      model.getCellContent(sheet, to.row, to.column) !== one.before
    )
      lost = true;
    else model.setUserInput(sheet, to.row, to.column, one.text);
  }
  if (owed.typed.length) model.evaluate();
  return lost;
}

function base64(from: Uint8Array) {
  let out = "";
  for (let i = 0; i < from.length; i += 0x8000)
    out += String.fromCharCode(...from.subarray(i, i + 0x8000));
  return btoa(out);
}
const bytes = (from: string) =>
  Uint8Array.from(atob(from), (one) => one.charCodeAt(0));
