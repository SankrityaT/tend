import type { Here, Message, Spot } from "../server/live";

export type { Here, Spot };
/** Who else is here, for whatever draws them. */
export type OthersSource = {
  subscribe: (changed: () => void) => () => void;
  others: () => Here[];
};
export type Live = OthersSource & {
  /** Where this page is now. Null while no sheet is in front of anybody. */
  say: (at: Spot | null) => void;
  close: () => void;
};
/** One for each person, on the page of theirs that has a sheet open. */
export function inPerson(here: Here[]): Here[] {
  const found = new Map<string, Here>();
  for (const one of here)
    if (one.at || !found.has(one.person)) found.set(one.person, one);
  return [...found.values()];
}
type Line = Pick<EventSource, "addEventListener" | "close" | "readyState">;
type Screen = Pick<
  Document,
  "hidden" | "addEventListener" | "removeEventListener"
>;

/** Moving through the sheet is said this often at most. */
export const EVERY = 120;
/** Without a word for this long, nobody is shown where they last were. */
const UNSURE = 8000;
const SOONEST = 2000,
  LATEST = 30_000;
const CLOSED = 2;
const NOBODY: Here[] = [];

/**
 * The line to the server that says who else is here.
 *
 * It is open while somebody is looking at the page and not otherwise: a
 * browser holds six connections to one place, and a tab in the background
 * that kept one would in the end stop the others from loading anything.
 */
export function connect({
  open,
  post,
  screen = document,
  onHello,
  onLost,
  onMessage,
}: {
  open: () => Line;
  post: (at: Spot | null) => Promise<unknown>;
  screen?: Screen;
  /** Every time the line opens: something may have happened without it. */
  onHello: () => void;
  /** It was refused, which can mean they are not let in any more. */
  onLost: () => void;
  onMessage: (message: Message) => void;
}): Live {
  const hearing = new Set<() => void>();
  let here = NOBODY,
    line: Line | null = null,
    done = false,
    wait = SOONEST,
    again: ReturnType<typeof setTimeout> | undefined,
    unsure: ReturnType<typeof setTimeout> | undefined;
  const show = (next: Here[]) => {
    if (next === here || (!next.length && !here.length)) return;
    here = next;
    for (const changed of hearing) changed();
  };

  let want: Spot | null = null,
    said: string | undefined,
    sending = false,
    last = 0,
    soon: ReturnType<typeof setTimeout> | undefined;
  // One at a time, because two on their way at once can arrive the wrong way
  // round and leave somebody standing where they were.
  const send = () => {
    if (done || sending || soon || !line || !here.length) return;
    if (JSON.stringify(want) === said) return;
    soon = setTimeout(
      () => {
        soon = undefined;
        if (done || !line || !here.length) return;
        const now = JSON.stringify(want);
        said = now;
        sending = true;
        last = Date.now();
        void post(want)
          .catch(() => {
            // Said again the next time they move or the line opens.
            if (said === now) said = undefined;
            return "failed";
          })
          .then((how) => {
            sending = false;
            if (how !== "failed") send();
          });
      },
      Math.max(0, last + EVERY - Date.now()),
    );
  };

  const shut = () => {
    clearTimeout(again);
    clearTimeout(unsure);
    line?.close();
    line = null;
  };
  const start = () => {
    if (done || line || screen.hidden) return;
    const mine = (line = open());
    const on = <T>(type: string, run: (body: T) => void) =>
      mine.addEventListener(type, (event) => {
        if (line === mine) run(JSON.parse((event as MessageEvent).data) as T);
      });
    on("hello", () => {
      wait = SOONEST;
      clearTimeout(unsure);
      unsure = undefined;
      said = undefined;
      onHello();
    });
    on<{ here: Here[] }>("here", (body) => {
      show(body.here);
      send();
    });
    for (const type of ["moved", "run", "edit", "stuck", "people"] as const)
      on<object>(type, (body) => onMessage({ type, ...body } as Message));
    mine.addEventListener("error", () => {
      if (line !== mine) return;
      unsure ??= setTimeout(() => show(NOBODY), UNSURE);
      // It comes back by itself unless it was refused.
      if (mine.readyState !== CLOSED) return;
      line = null;
      again = setTimeout(start, wait);
      wait = Math.min(wait * 2, LATEST);
      onLost();
    });
  };
  const looked = () => {
    if (!screen.hidden) return start();
    shut();
    unsure = undefined;
    show(NOBODY);
  };
  screen.addEventListener("visibilitychange", looked);
  start();
  return {
    subscribe: (changed) => {
      hearing.add(changed);
      return () => hearing.delete(changed);
    },
    others: () => here,
    say: (at) => {
      want = at;
      send();
    },
    close: () => {
      done = true;
      clearTimeout(soon);
      shut();
      show(NOBODY);
      screen.removeEventListener("visibilitychange", looked);
    },
  };
}
