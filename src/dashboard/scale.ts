/**
 * Where a chart's value axis begins and ends, and the tidy steps between.
 *
 * It always holds zero, because a bar that does not start at nothing lies
 * about its size. And it goes below zero when the figures do: a great many
 * workbooks write what went out as a minus, and an axis that stops at zero
 * draws a year of wages as a flat line along the bottom.
 */
export type Scale = {
  top: number;
  bottom: number;
  step: number;
  ticks: number[];
};

export function scaleOf(values: number[], steps = 4): Scale {
  let high = 0,
    low = 0;
  for (const value of values) {
    if (value > high) high = value;
    if (value < low) low = value;
  }
  const span = high - low;
  if (!Number.isFinite(span) || span <= 0)
    return { top: 1, bottom: 0, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const raw = span / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  // Only as far as the figures go on each side, but whole steps of it. With
  // nothing below zero it is always the same number of steps, as before.
  const below = Math.ceil(-low / step - 1e-9);
  const above = low < 0 ? Math.ceil(high / step - 1e-9) : steps;
  const ticks = Array.from(
    { length: below + above + 1 },
    // Worked out from whole numbers, so that nought is nought.
    (_, i) => (i - below) * step || 0,
  );
  return {
    top: above * step || 0,
    bottom: -below * step || 0,
    step,
    ticks,
  };
}

/**
 * The size of each figure, for a chart that compares sizes: a ring, a list
 * of the largest. Where everything is a cost they are all minuses and the
 * most negative is the biggest. Where they are mixed, only what is above
 * zero is a part of the whole.
 */
export function sizesOf(values: number[]): number[] {
  const costs =
    values.some((value) => value < 0) && values.every((value) => value <= 0);
  return values.map((value) => (costs ? -value || 0 : Math.max(0, value)));
}
