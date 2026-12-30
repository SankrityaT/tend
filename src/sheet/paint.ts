import type { Color, Model } from "@ironcalc/wasm";

/**
 * The colours a workbook brings with it, on a page that may be dark.
 *
 * In the light they are exactly the workbook's own: a sheet that came from
 * somebody's accountant looks here the way it looks to them. In the dark the
 * same colours are kept but turned down, fills towards the paper and writing
 * towards the ink, because a yellow row on a black page is a lamp and black
 * figures on it are gone.
 */
export const fillOf = (color?: string | null) =>
  color
    ? `light-dark(${color}, color-mix(in oklab, ${color} 26%, #181817))`
    : undefined;

export const inkOf = (color?: string | null) =>
  color
    ? `light-dark(${color}, color-mix(in oklab, ${color} 42%, #ffffff))`
    : undefined;

/** A line somebody drew in the sheet. Without a colour it is ink. */
export const edgeOf = (color?: string | null) =>
  color
    ? `light-dark(${color}, color-mix(in oklab, ${color} 45%, #ffffff))`
    : "var(--t-ink)";

/** A heading somebody only made bold is given a quiet ground of its own. */
export const HEADING =
  "color-mix(in oklab, var(--color-ink) 3%, var(--color-well))";

/** What a formula that cannot be worked out is written in. */
export const WRONG = "var(--color-danger)";

const known = new WeakMap<Model, Map<string, string>>();
/**
 * What a colour in a workbook comes to, or nothing where it has none.
 *
 * The engine is asked once for each. It works out which kind of colour it was
 * given by trying, and every wrong try makes an error it then throws away:
 * asked for every cell on every keystroke, that was most of the time an edit
 * took. A workbook has a handful of colours and thousands of cells.
 */
export function colourOf(model: Model, color: Color): string {
  if (!color) return "";
  let colours = known.get(model);
  if (!colours) known.set(model, (colours = new Map()));
  const key = String(color);
  let css = colours.get(key);
  if (css === undefined) colours.set(key, (css = model.resolveColor(color)));
  return css;
}
