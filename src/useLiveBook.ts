import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Model } from "@ironcalc/wasm";
import { api } from "./api";
import {
  openLiveBook,
  shiftsSince,
  typeAgain,
  type Asked,
  type LiveBookPage,
  type Owed,
} from "./live-book";
import type { Area, RefusedFor, Shift, Taken } from "../server/edit-marks";

/** How somebody else's change reaches the grid. */
type Changed = (shifts: Shift[], landed?: Landed) => void;
export type FromOthers = { subscribe: (changed: Changed) => () => void };
/** What nobody typed: an account brought it, or somebody said yes to it. */
export type Landed = { id: string; name: string; areas: Area[] };
export const LOST =
  "Somebody changed this part of the sheet at the same moment, so your last change there wasn’t kept. Please do it again.";
const BARRED =
  "You can’t change this workbook any more, so your last change wasn’t kept. Its owner can let you, under Share.";
/** Copies that are gone from the page and still have something to send. */
const leaving = new Set<LiveBookPage>();
/** Until then nobody has to know that it takes a moment. */
const SLOW = 700,
  AWAY = 4000;

type After = { doc: string | null; edits?: Taken[] };
const after = (doc: string, seq: number) =>
  api<After>(`/live/edits?doc=${encodeURIComponent(doc)}&after=${seq}`);

/**
 * Typing together, for as long as `model` is a copy others are in as well.
 *
 * What is typed goes by itself and there is nothing to save. When this copy
 * is let go for a newer one, `bring` fetches it, and whatever this one still
 * held is typed again there.
 */
export function useLiveBook({
  model,
  from,
  busy,
  bring,
  say,
}: {
  /** Null while nobody types together here. */
  model: Model | null;
  /** Which run of changes it is in, and how far it had got when it opened. */
  from: { doc: string; seq: number } | null;
  busy: () => boolean;
  bring: () => Promise<void>;
  say: (problem: string) => void;
}) {
  const book = useRef<LiveBookPage | null>(null),
    owed = useRef<Owed[]>([]),
    grids = useRef(new Set<Changed>()),
    writers = useRef(new Set<() => void>()),
    now = useRef({ busy, bring, say, from });
  now.current = { busy, bring, say, from };
  const [sending, setSending] = useState<"in" | "going" | "away">("in");
  /** Types again whatever is owed, in the copy that is open now. */
  const late = useRef<() => Promise<void>>(async () => {});
  const redraw = (shifts: Shift[], landed?: Landed) => {
    for (const changed of grids.current) changed(shifts, landed);
    for (const wrote of writers.current) wrote();
  };

  useLayoutEffect(() => {
    if (!model || !now.current.from) return;
    const { doc, seq } = now.current.from;
    let slow: ReturnType<typeof setTimeout> | undefined,
      away: ReturnType<typeof setTimeout> | undefined,
      gone = false;
    const settle = async () => {
      for (const one of owed.current.splice(0)) {
        // Where things went between that copy and this one, up to this very
        // moment: this one goes on while the server is asked.
        let between: Taken[] | undefined;
        while (!gone && one.doc === doc) {
          const answer = await after(doc, one.seq).catch(() => null);
          if (answer && !answer.doc) break;
          if (answer?.edits && one.seq + answer.edits.length >= mine.at()) {
            between = answer.edits;
            break;
          }
          await new Promise((go) => setTimeout(go, answer ? 50 : 1500));
        }
        if (gone) {
          owed.current.push(one);
          continue;
        }
        const lost = typeAgain(
          model,
          one,
          shiftsSince(one, { doc, seq: mine.at() }, between),
        );
        redraw([]);
        if (lost) now.current.say(one.barred ? BARRED : LOST);
      }
    };
    const mine = openLiveBook({
      doc,
      seq,
      model,
      page: crypto.randomUUID(),
      busy: () => now.current.busy(),
      ask: after,
      send: (asked: Asked) =>
        api<{ seq: number; refused?: RefusedFor; took?: number }>(
          "/live/edits",
          asked,
        ),
      onChanged: ({ id, shifts, person, name, touches }) =>
        redraw(
          shifts,
          person || !touches?.length ? undefined : { id, name, areas: touches },
        ),
      onNewer: () => void now.current.bring(),
      onLate: (one) => {
        owed.current.push(one);
        // The copy after this one is open already.
        void late.current();
      },
      onStuck: (why) => now.current.say(why),
      onSending: (waiting) => {
        clearTimeout(slow);
        clearTimeout(away);
        if (gone) return;
        for (const wrote of writers.current) wrote();
        if (!waiting) return setSending("in");
        slow = setTimeout(() => setSending("going"), SLOW);
        away = setTimeout(() => setSending("away"), AWAY);
      },
    });
    book.current = mine;
    late.current = settle;
    void settle();
    return () => {
      gone = true;
      clearTimeout(slow);
      clearTimeout(away);
      setSending("in");
      const left = mine.close();
      if (mine.waiting()) {
        leaving.add(mine);
        void mine.settled().then(() => leaving.delete(mine));
      }
      if (left && (left.typed.length || left.lost)) owed.current.push(left);
      if (book.current === mine) book.current = null;
    };
  }, [model, from?.doc]);

  useEffect(() => {
    const stay = (e: BeforeUnloadEvent) => {
      if (!book.current?.waiting() && !leaving.size) return;
      e.preventDefault();
      e.returnValue = "";
    };
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, []);

  /** Before anything that reads or changes the workspace on the server. With
   *  the line down that would wait for ever, so not longer than this. */
  const settled = useCallback(
    () =>
      Promise.race([
        Promise.all(
          [book.current, ...leaving].map((one) => one?.settled()),
        ).then(() => {}),
        new Promise<void>((done) => setTimeout(done, 8000)),
      ]),
    [],
  );
  const [others] = useState<FromOthers>(() => ({
    subscribe: (changed) => {
      grids.current.add(changed);
      return () => grids.current.delete(changed);
    },
  }));
  /** Told whenever anybody wrote anything, here or elsewhere. */
  const onWritten = useCallback((wrote: () => void) => {
    writers.current.add(wrote);
    return () => void writers.current.delete(wrote);
  }, []);
  return { book, sending, settled, others, onWritten };
}
