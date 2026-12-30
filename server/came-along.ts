/**
 * What a workbook brought in from Excel did and did not keep, said to the
 * person who brought it.
 *
 * The same list carries both: what is always kept, and what was left behind
 * this time. The first is reassurance and the second is news, so whoever
 * shows them has to be able to tell them apart.
 */
export const CAME_ALONG =
  "Values, formulas, number formats, fonts, fills, borders, alignment, conditional colours, entry rules, merged cells and sizes came along.";

/** Something in the file that this workbook does not have. */
export const stayed = (what: string) =>
  `${what} stayed in the file you brought.`;

/** Only the news. What was read, and what is always kept, is neither. */
export const leftBehind = (notes: string[]) =>
  notes.filter((note) => !/^(Values, formulas|Read as )/.test(note));
