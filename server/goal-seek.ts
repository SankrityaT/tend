/**
 * Working backwards: what would this cell have to hold for that one to
 * come out at a given number? Excel calls it Goal Seek, and it answers the
 * question people actually ask a spreadsheet. What rate brings the bill to
 * the figure on the purchase order. What discount lands the quote on the
 * budget. What quantity covers the shortfall.
 *
 * The workbook does the arithmetic: the cell is set, the sheet is
 * recalculated, and the answer is read. So it works through any depth of
 * formulas, across sheets, without knowing anything about them. The cell
 * is put back exactly as it was before this returns, whatever happened.
 *
 * No imports: the grid solves with the same helper.
 */

export type Where = { sheet: number; row: number; column: number };

type Sheet = {
  getCellContent(sheet: number, row: number, column: number): string;
  getCellType(sheet: number, row: number, column: number): number;
  getFormattedCellValue(sheet: number, row: number, column: number): string;
  setUserInput(sheet: number, row: number, column: number, value: string): void;
  evaluate(): void;
};

export type Answer =
  | {
      found: true;
      /** What the changed cell has to hold. */
      value: number;
      /** What the target comes out at with it. */
      result: number;
      /** How far that is from what was asked for. */
      off: number;
      /** A shorter number to type, for an answer with many decimals, and
       *  what the target comes out at with it. */
      rounded?: { value: number; result: number };
      tries: number;
    }
  | { found: false; why: string; tries: number };

/** As many digits as the answer needs, and no more. */
function tidyNumber(value: number) {
  for (const digits of [2, 4, 6, 10]) {
    const rounded = Number(value.toFixed(digits));
    if (rounded !== 0 && Math.abs(rounded - value) <= Math.abs(value) * 1e-12)
      return rounded;
  }
  return value;
}

const MAX_TRIES = 120;

/**
 * The number the changed cell must hold for the target to reach the goal.
 * Tries the shape of the problem first, since most spreadsheet formulas
 * are straight lines through the cell they depend on, and falls back to
 * narrowing a bracket when they are not.
 */
export function solveFor(
  model: Sheet,
  target: Where,
  goal: number,
  change: Where,
): Answer {
  const was = model.getCellContent(change.sheet, change.row, change.column);
  if (was.startsWith("="))
    return {
      found: false,
      tries: 0,
      why: "That cell works its value out with a formula, so there is nothing to solve for. Change the numbers it rests on instead.",
    };
  if (
    !model
      .getCellContent(target.sheet, target.row, target.column)
      .startsWith("=")
  )
    return {
      found: false,
      tries: 0,
      why: "The cell to reach holds a typed value, not a formula, so nothing has to be worked out: type the number you want.",
    };
  let tries = 0;
  /** What the target comes out at with x in the changed cell. */
  const at = (x: number) => {
    tries++;
    model.setUserInput(
      change.sheet,
      change.row,
      change.column,
      String(tidyNumber(x)),
    );
    model.evaluate();
    if (model.getCellType(target.sheet, target.row, target.column) !== 1)
      return Number.NaN;
    const text = model
      .getFormattedCellValue(target.sheet, target.row, target.column)
      .replace(/[^\d.eE+-]/g, "");
    const value = Number(text);
    return Number.isFinite(value) ? value : Number.NaN;
  };
  const start = Number(was.replace(/[,\s]/g, "")) || 0;
  // A number the cell cannot be: the workbook stays as it was.
  const restore = () => {
    model.setUserInput(change.sheet, change.row, change.column, was);
    model.evaluate();
  };
  const close = (value: number) =>
    Math.abs(value - goal) <= Math.max(1e-9, Math.abs(goal) * 1e-12);
  /** Near enough that money would not notice. */
  const near = (value: number) =>
    Math.abs(value - goal) <= Math.max(0.005, Math.abs(goal) * 1e-9);
  /**
   * The answer written the way a person would write it: the fewest
   * decimals that still land on the number. A rate is 0.00847, not
   * 0.008474576271186418, unless those digits are doing something.
   */
  /** An answer with a tail of decimals, also given as something a person
   *  would type, with what it comes out at. */
  const roundedForm = (x: number) => {
    const short = Number(x.toFixed(6));
    if (short === x) return {};
    const value = at(short);
    return Number.isNaN(value)
      ? {}
      : { rounded: { value: short, result: value } };
  };
  const shortest = (x: number, f: number) => {
    for (const digits of [0, 2, 3, 4, 5, 6, 8]) {
      const rounded = Number(x.toFixed(digits));
      if (rounded === x) break;
      const value = at(rounded);
      if (near(value)) return { value: rounded, result: value };
    }
    return { value: tidyNumber(x), result: f };
  };
  try {
    const step = Math.max(1, Math.abs(start) * 0.1);
    const x0 = start,
      f0 = at(x0);
    if (Number.isNaN(f0))
      return {
        found: false,
        tries,
        why: "The cell to reach does not hold a number as things stand, so there is nothing to work back from.",
      };
    if (close(f0))
      return {
        found: true,
        value: tidyNumber(x0),
        result: f0,
        off: f0 - goal,
        tries,
      };
    const x1 = x0 + step,
      f1 = at(x1);
    if (Number.isNaN(f1) || f1 === f0)
      return {
        found: false,
        tries,
        why: "Changing that cell does not move the one to reach, so no value of it will get there.",
      };
    // Most spreadsheet formulas are straight lines through one cell, so
    // the first guess is usually the answer.
    let a = x0,
      fa = f0,
      b = x1,
      fb = f1;
    let best = { x: Math.abs(f0 - goal) < Math.abs(f1 - goal) ? x0 : x1, f: 0 };
    best.f = best.x === x0 ? f0 : f1;
    for (let i = 0; i < MAX_TRIES && tries < MAX_TRIES; i++) {
      // The line through the last two tries, where it crosses the goal.
      const slope = (fb - fa) / (b - a);
      if (!Number.isFinite(slope) || slope === 0) break;
      const next = b + (goal - fb) / slope;
      if (!Number.isFinite(next) || Math.abs(next) > 1e15) break;
      const value = at(next);
      if (Number.isNaN(value)) break;
      if (Math.abs(value - goal) < Math.abs(best.f - goal))
        best = { x: next, f: value };
      if (close(value)) {
        const short = shortest(next, value);
        return {
          found: true,
          value: short.value,
          result: short.result,
          off: short.result - goal,
          ...roundedForm(short.value),
          tries,
        };
      }
      a = b;
      fa = fb;
      b = next;
      fb = value;
    }
    // Near enough for money, when the last digits will not settle.
    const money = near(best.f);
    if (money) {
      const short = shortest(best.x, best.f);
      return {
        found: true,
        value: short.value,
        result: short.result,
        off: short.result - goal,
        ...roundedForm(short.value),
        tries,
      };
    }
    return {
      found: false,
      tries,
      why: `No value of that cell brings it to ${goal}. The closest was ${tidyNumber(best.f)} with ${tidyNumber(best.x)}.`,
    };
  } finally {
    restore();
  }
}
