import type { Model } from "./calculation.js";
import { feedSheets, monthOf, reader, type Row } from "./reconcile.js";

/** The month so many months before this one. */
const monthBefore = (period: string, back: number) => {
  const at = new Date(`${period}-01T12:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() - back);
  return at.toISOString().slice(0, 7);
};

/**
 * What the tax in a month looks like, before somebody signs it off.
 *
 * This says nothing about what anybody owes. It cannot: what rate a
 * supply carries, where it was supplied, whether it is zero-rated or
 * exempt or reverse-charged, and which scheme a business is on are all
 * judgments about the law, and a reconciliation tool has no business
 * making them. Saying "your VAT is X" would be advice; saying "these
 * eleven sales imply a different rate from the other four hundred" is a
 * statement about the data, which is what this is.
 *
 * What makes it worth having at all is the thing nothing else here has:
 * the till, the card processor and the bank already reconciled against
 * each other. Nearly every real tax error is visible as an inconsistency
 * in that join long before it reaches a return, and the ones below are
 * the ones a person can actually act on.
 *
 * Every finding names where to look. None of them is a verdict.
 */

export type TaxNote = {
  kind: "rate" | "rounding" | "pennies" | "duplicate" | "shape";
  says: string;
  /** Where to look, when there is one place. */
  at?: string;
  /** How many rows it is about. */
  rows: number;
};

/** Enough lines to say anything about the shape of a month at all. */
const ENOUGH = 8;
/** A rate is "the same rate" within this much, for rounding's sake. One
 *  penny out on a ten pound sale moves the implied rate by about this. */
const SLACK = 0.006;

const round2 = (n: number) => Number(n.toFixed(2));
const pct = (n: number) => `${Number((n * 100).toFixed(2))}%`;

/** The tax inside a gross amount, as a fraction of the net. */
const impliedRate = (row: Row) =>
  row.tax !== null && row.gross !== null && row.gross - row.tax !== 0
    ? row.tax / (row.gross - row.tax)
    : null;

export type TaxLook = {
  period: string;
  /** How many lines in the period stated any tax at all. */
  stated: number;
  /** Lines with no tax stated, which is not wrong, only unknown here. */
  silent: number;
  /** The rate most of the stated lines imply, where there is one. */
  usualRate: number | null;
  notes: TaxNote[];
  /** Said once, where anybody reads the findings. */
  caveat: string;
};

export const CAVEAT =
  "These are observations about the figures in this workbook, not a tax return and not advice. What rate a sale carries, and what you owe, are yours and your accountant's to decide.";

export function taxLook(
  m: Model,
  period: string,
  where: { bank: string[]; from?: string[] },
  read = reader(m),
): TaxLook {
  const { since, until } = monthOf(period);
  const sheets = (
    where.from?.length
      ? where.from
      : feedSheets(m, read).filter((name) => !where.bank.includes(name))
  ).filter(Boolean);
  const rows = sheets
    .flatMap((name) => read.rows(name))
    .filter((row) => row.date >= since && row.date <= until);

  const stated = rows.filter((row) => row.tax !== null && row.tax !== 0);
  const silent = rows.length - stated.length;
  const notes: TaxNote[] = [];

  // The rate most of them imply. Not a rate anybody has to be on: just
  // what this month mostly looks like, so the odd ones out can be found.
  //
  // Read to the nearest half percent on purpose. A month of tax rounded
  // down implies 19.94%, not 20%, and taking that figure at face value
  // would make the rounding invisible: every line would be measured
  // against a rate derived from its own rounding and would agree with
  // itself. What the month is plainly aiming at is the thing to compare
  // against, and snapping to a round number is arithmetic, not a view
  // about what rate anything ought to carry.
  const rates = stated
    .map(impliedRate)
    .filter((rate): rate is number => rate !== null && rate > 0 && rate < 1);
  let usualRate: number | null = null;
  if (rates.length >= ENOUGH) {
    const counted = new Map<number, number>();
    for (const rate of rates) {
      const near = Math.round(rate * 200) / 200;
      counted.set(near, (counted.get(near) ?? 0) + 1);
    }
    const [best] = [...counted].sort((a, b) => b[1] - a[1]);
    if (best && best[1] >= rates.length * 0.6) usualRate = best[0];
  }

  if (usualRate) {
    const odd = stated.filter((row) => {
      const rate = impliedRate(row);
      // Generous enough that rounding a penny cannot make a line look
      // like a different rate, tight enough that a real one shows.
      return rate !== null && Math.abs(rate - usualRate!) > SLACK;
    });
    if (odd.length)
      notes.push({
        kind: "rate",
        rows: odd.length,
        at: odd[0].amountAt,
        says: `${odd.length} of ${stated.length} lines carry tax at a different rate from the ${pct(usualRate)} the rest of the month implies. That may be exactly right, and it is worth knowing which ones they are.`,
      });
  }

  // Rounding. Consistency is the thing that is actually required, and
  // nobody watches it, because it is invisible one line at a time.
  if (stated.length >= ENOUGH) {
    const down = stated.filter((row) => {
      const rate = usualRate ?? impliedRate(row);
      if (rate === null || row.gross === null || row.tax === null) return false;
      const exact = (row.gross * rate) / (1 + rate);
      return row.tax < exact - 0.004;
    }).length;
    const up = stated.filter((row) => {
      const rate = usualRate ?? impliedRate(row);
      if (rate === null || row.gross === null || row.tax === null) return false;
      const exact = (row.gross * rate) / (1 + rate);
      return row.tax > exact + 0.004;
    }).length;
    if (down && up)
      notes.push({
        kind: "rounding",
        rows: down + up,
        says: `Tax is rounded down on ${down} lines and up on ${up} others. One way or the other is fine; being asked which is which, a month at a time, is not.`,
      });
    else if (down >= stated.length * 0.9 && down >= ENOUGH)
      notes.push({
        kind: "rounding",
        rows: down,
        says: `Tax is rounded down on ${down} of ${stated.length} lines. Rounding down every time on tax-inclusive sales is the way this most often goes wrong, because it never rounds back.`,
      });
  }

  // Pennies that are not pennies.
  const subPenny = rows.filter(
    (row) =>
      (row.tax !== null && round2(row.tax) !== row.tax) ||
      (row.gross !== null && round2(row.gross) !== row.gross),
  );
  if (subPenny.length)
    notes.push({
      kind: "pennies",
      rows: subPenny.length,
      at: subPenny[0].amountAt,
      says: `${subPenny.length} ${subPenny.length === 1 ? "line carries" : "lines carry"} a fraction of a penny. It adds up differently depending on where it is rounded.`,
    });

  // The same money twice: a feed and a hand-typed row, or two feeds that
  // both saw the same sale. Same day, same amount, different id.
  const bySame = new Map<string, Row[]>();
  for (const row of rows) {
    const amount = row.gross ?? row.net;
    if (amount === null || !row.date) continue;
    // The currency is part of what makes two amounts the same amount.
    // A hundred euros beside a hundred pounds on one day is a
    // coincidence, and calling it double counting teaches people to
    // stop reading these.
    const key = `${row.date}|${amount}|${(row.currency || "").trim().toUpperCase()}`;
    const list = bySame.get(key);
    if (list) list.push(row);
    else bySame.set(key, [row]);
  }
  const twice = [...bySame.values()].filter(
    (list) => list.length > 1 && new Set(list.map((row) => row.sheet)).size > 1,
  );
  if (twice.length)
    notes.push({
      kind: "duplicate",
      rows: twice.reduce((sum, list) => sum + list.length, 0),
      at: twice[0][0].amountAt,
      says: `${twice.length} ${twice.length === 1 ? "amount appears" : "amounts appear"} on the same day on more than one sheet. That is ordinary where a till and a processor both saw the same sale, and it is how the same money gets counted twice.`,
    });

  // How this month compares with the ones before it. A month whose tax
  // runs at a visibly different rate from its neighbours is either a
  // real change in what is being sold or a mistake that has just
  // started, and both are worth knowing on the day rather than at the
  // end of a quarter. This is the check nothing without reconciled
  // feeds can make, because nothing else has the months side by side.
  if (usualRate && stated.length >= ENOUGH) {
    const before: number[] = [];
    for (let back = 1; back <= 3; back++) {
      const then = monthBefore(period, back);
      const was = monthOf(then);
      const rows = sheets
        .flatMap((name) => read.rows(name))
        .filter(
          (row) =>
            row.date >= was.since &&
            row.date <= was.until &&
            row.tax !== null &&
            row.tax !== 0,
        );
      const rates = rows
        .map(impliedRate)
        .filter(
          (rate): rate is number => rate !== null && rate > 0 && rate < 1,
        );
      if (rates.length >= ENOUGH)
        before.push(
          Math.round(
            (rates.reduce((sum, rate) => sum + rate, 0) / rates.length) * 200,
          ) / 200,
        );
    }
    if (before.length) {
      const usual = before.reduce((sum, rate) => sum + rate, 0) / before.length;
      if (Math.abs(usual - usualRate) > SLACK)
        notes.push({
          kind: "shape",
          rows: stated.length,
          says: `The tax this month runs at ${pct(usualRate)}, against ${pct(usual)} over the ${before.length === 1 ? "month" : `${before.length} months`} before it. Either what is being sold has changed, or something has.`,
        });
    }
  }

  if (silent && stated.length)
    notes.push({
      kind: "shape",
      rows: silent,
      says: `${silent} of ${rows.length} lines state no tax at all, while ${stated.length} do. Zero-rated and exempt sales look exactly like this, and so does a till that was not told.`,
    });

  return {
    period,
    stated: stated.length,
    silent,
    usualRate,
    notes,
    caveat: CAVEAT,
  };
}
