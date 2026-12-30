import { Model } from "@ironcalc/wasm";
import { NOT_WITH_OTHERS, tellUndo } from "./tell-undo";
import {
  areasAfter,
  meet,
  type Area,
  type Group,
  type Place,
  type Shift,
} from "../../server/edit-marks";
import {
  ANYTHING,
  applyAll,
  CHANGES,
  OTHERS,
  sumOf,
  type Mark,
  type Step,
} from "../../server/change-marks";

/** Something typed in one cell, so that it can be typed again. */
export type Typed = Place & {
  /** The sheet by name, because its place among them may change. */
  name: string;
  /** What was in the cell, and what they put there. */
  before: string;
  text: string;
  /** What was beside it, to know the row by. */
  beside: string;
};
export type Done = Omit<Group, "id" | "diffs"> & {
  diffs: Uint8Array[];
  /** It can be taken in again on top of itself and nothing changes. */
  again: boolean;
  /** All of it, where it was only typing. */
  typed: Typed[] | null;
};
/** As many cells typed at once as are worth typing again one by one. */
const MOST_TYPED = 60;

const back = (step: Step): Mark => ({
  touches: step.touches,
  again: step.again,
  // The sheets after one that goes move up.
  shifts:
    step.made !== undefined
      ? [{ sheets: true }]
      : step.shifts
          .map((one) => ("sheets" in one ? one : { ...one, count: -one.count }))
          .reverse(),
});

export type Watched = {
  /** What was done since it was last asked, as one. */
  take: () => Done | null;
  /** Somebody else wrote here: what they wrote is not to be undone. */
  wrote: (touches: Area[] | null, name: string) => void;
  /** There is something to undo or do again. */
  history: () => boolean;
  stop: () => void;
};

/**
 * Listens to one copy of a workbook for what is done to it here.
 *
 * The engine says what it did in a form only it can read. What it was about
 * is worked out from how it was asked, which is why this stands in front of
 * its own functions, on this one copy and nowhere else.
 */
export function watch(model: Model, did: () => void): Watched {
  const own = model as unknown as Record<string, unknown>;
  let marks: Mark[] = [],
    parts: Uint8Array[] = [],
    typed: Typed[] | null = [];
  const past: Step[] = [],
    future: Step[] = [];
  const note = (mark: Mark) => {
    marks.push(mark);
    did();
  };
  /** What the engine has to say of what was done. One byte is nothing. */
  const said = () => {
    const part = model.flushSendQueue();
    if (part.length > 1) parts.push(part);
  };
  // What was done before this is somebody else's to have sent.
  model.flushSendQueue();
  // Done before anybody was listening, so nobody knows what it was.
  const unknown = model.canUndo() || model.canRedo();

  const put = (name: string, run: (...args: unknown[]) => unknown) => {
    const real = (own[name] as (...args: unknown[]) => unknown).bind(model);
    own[name] = (...args: unknown[]) => {
      const after = run(...args);
      const out = real(...args);
      (after as (() => void) | undefined)?.();
      return out;
    };
  };
  const names = [...Object.keys(CHANGES), ...OTHERS].filter(
    (name) => typeof own[name] === "function",
  );
  for (const name of names)
    put(name, (...args) => {
      // Called what it is called already, a sheet is not renamed, and the
      // engine has nothing to undo.
      if (
        name === "renameSheet" &&
        model.getWorksheetsProperties()[args[0] as number]?.name === args[1]
      )
        return undefined;
      const mark = CHANGES[name]?.(model, ...args) ?? ANYTHING;
      const one =
        name === "setUserInput"
          ? typedFrom(model, args as [number, number, number, string])
          : null;
      return () => {
        past.push(mark);
        future.length = 0;
        if (!one || !typed || typed.length >= MOST_TYPED) typed = null;
        else typed.push(one);
        note(mark);
      };
    });
  const mayTakeBack = (step: Step | undefined): Step => {
    if (step?.since !== undefined)
      throw new Error(
        `${step.since} has changed that since, so this can’t be taken back without losing what they did.`,
      );
    // Not known what it was, or a whole sheet with everything in it.
    if (!step?.touches) throw new Error(NOT_WITH_OTHERS);
    return step;
  };
  put("undo", () => {
    const step = mayTakeBack(past.at(-1)),
      mark = back(step);
    // Widths, names and what is frozen are said in full as it is.
    const plain = !step.touches!.length && !mark.shifts.length;
    said();
    const copy = plain ? null : Model.from_bytes(model.toBytes(), "en");
    copy?.flushSendQueue();
    return () => {
      typed = null;
      future.push(past.pop()!);
      if (!copy) return note(mark);
      model.flushSendQueue();
      try {
        const fills = tellUndo(copy, model, {
          touches: step.touches!,
          shifts: mark.shifts,
          unmade: step.made,
        });
        const part = copy.flushSendQueue();
        if (part.length > 1) {
          parts.push(part);
          // As they will have it, to the last digit.
          if (!mark.shifts.length && !fills) applyAll(model, [part]);
        }
      } catch (e) {
        // What can't be told to the others is not done here either.
        Model.prototype.redo.call(model);
        model.flushSendQueue();
        past.push(future.pop()!);
        throw e;
      } finally {
        copy.free();
      }
      note(mark);
    };
  });
  put("redo", () => {
    const step = mayTakeBack(future.at(-1));
    return () => {
      typed = null;
      past.push(future.pop()!);
      note(step);
    };
  });

  return {
    take: () => {
      said();
      const did = marks,
        words = typed,
        diffs = parts;
      marks = [];
      parts = [];
      typed = [];
      if (!diffs.length) return null;
      return {
        diffs,
        ...sumOf(did),
        typed: words?.length ? words : null,
      };
    },
    wrote: (touches, name) => {
      const on = (step: Step, more: Area[], since: Shift[]) => {
        if (
          !step.touches ||
          !touches ||
          meet(areasAfter([...step.touches, ...more], since), touches)
        )
          step.since = name;
      };
      // Each step is about the cells as they were then, and rows of one's own
      // may have come and gone since. So they are followed to where they are.
      let since: Shift[] = [];
      for (const step of [...past].reverse()) {
        on(step, step.puts ?? [], since);
        since = [...step.shifts, ...since];
      }
      since = [];
      for (const step of [...future].reverse()) {
        on(step, step.takes ?? [], since);
        since = [...back(step).shifts, ...since];
      }
    },
    history: () => unknown || past.length > 0 || future.length > 0,
    stop: () => {
      for (const name of [...names, "undo", "redo"]) delete own[name];
    },
  };
}
function typedFrom(
  model: Model,
  [sheet, row, column, text]: [number, number, number, string],
): Typed {
  return {
    sheet,
    row,
    column,
    text,
    name: model.getWorksheetsProperties()[sheet]?.name ?? "",
    before: model.getCellContent(sheet, row, column),
    beside: besideOf(model, sheet, row, column),
  };
}
export function besideOf(
  model: Model,
  sheet: number,
  row: number,
  column: number,
) {
  return Array.from({ length: 20 }, (_, i) =>
    i + 1 === column ? "" : model.getCellContent(sheet, row, i + 1),
  ).join("\n");
}
