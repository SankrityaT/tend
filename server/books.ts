import type { Model } from "./calculation.js";
import type { Close, State } from "./domain.js";
import {
  closeOn,
  coverOf,
  driftFrom,
  readyToClose,
  type Outstanding,
} from "./closing.js";
import { aboutWhen, looksLikeBank, monthOf, reader } from "./reconcile.js";
import type { Trouble } from "./connections.js";

/**
 * What state the books are in, in one answer.
 *
 * Everything this does is spread over several screens, each of which
 * only tells you about itself: what is connected, whether it ties,
 * whether a month can be signed. Somebody opening the app does not have
 * a screen in mind, they have a question, and it is always the same one:
 * is there anything I need to do. So this answers that, and puts the
 * single most useful next thing into one sentence.
 *
 * It looks at the months that could plausibly still need something: the
 * last few, rather than all of history, because a year-old month nobody
 * has touched is not news.
 */

/** How far back to keep asking. Three months covers a late close and the
 *  quarter most tax returns are cut to. */
const MONTHS = 3;

export type MonthState = {
  period: string;
  named: string;
  /** Signed off, and by whom. */
  closed: Close | null;
  /** Ready to be signed, where it is not already. */
  ready: boolean;
  outstanding: Outstanding[];
  /** Set where a signed month has moved since. */
  drift: string | null;
  deposits: number;
  tied: number;
  /** Nothing happened in it. A month with nothing in it is not a month
   *  with work in it, so it is never chased. */
  empty: boolean;
};

export type Books = {
  /** There is a sheet here that reads like a bank, so there is a month to
   *  close. Without one the question does not come up. */
  bank: boolean;
  months: MonthState[];
  /** Feeds that have stopped bringing anything in. */
  silent: { label: string; since: string; days: number; why: string }[];
  /**
   * How many things need a person. The sentence alone is not enough: a
   * headline with no visible scope cannot be triaged and will not be
   * trusted, so the number goes where the work is.
   */
  needing: number;
  /** The one thing most worth doing, said plainly, or nothing. */
  next: string | null;
  /** Where that thing is, as a route the app understands. */
  nextAt: string | null;
};

/** The months worth asking about: this one back through the last few. */
export function recentMonths(today: string, count = MONTHS) {
  const out: string[] = [];
  const at = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  for (let i = 0; i < count; i++) {
    out.push(at.toISOString().slice(0, 7));
    at.setUTCMonth(at.getUTCMonth() - 1);
  }
  return out;
}

/** How long ago, in whole days, without pretending to more precision. */
const daysBetween = (from: string, today: string) =>
  Math.max(
    0,
    Math.round(
      (Date.parse(`${today}T12:00:00Z`) - Date.parse(from)) / 86400_000,
    ),
  );

/** How each of the last few months stands, this one first. */
export function monthsState(
  s: State,
  m: Model,
  today: string,
  count = MONTHS,
  // One reader for the whole question. Without it each month reads every
  // sheet several times over and the answer costs more than the page.
  read = reader(m),
  bank = looksLikeBank(m, read),
): MonthState[] {
  const months: MonthState[] = [];
  for (const period of recentMonths(today, count)) {
    const closed = closeOn(s, period);
    let ready = false;
    let outstanding: Outstanding[] = [];
    let deposits = 0;
    let tied = 0;
    if (bank.length) {
      try {
        const out = readyToClose(m, period, { bank }, read);
        ready = out.ready;
        outstanding = out.outstanding;
        deposits = out.deposits;
        tied = out.tied;
      } catch {
        // A month this cannot judge is left unjudged rather than guessed.
      }
    }
    let empty: boolean;
    try {
      empty = coverOf(m, period, { bank, from: [] }, read).rows === 0;
    } catch {
      // Unreadable and empty are the same thing here: neither is work.
      empty = true;
    }
    let drift: string | null = null;
    if (closed)
      try {
        drift = driftFrom(
          closed,
          coverOf(m, period, closed.scope ?? { bank: [], from: [] }, read),
        );
      } catch {
        drift = null;
      }
    months.push({
      period,
      named: aboutWhen(monthOf(period).since, monthOf(period).until),
      closed,
      ready,
      outstanding,
      drift,
      deposits,
      tied,
      empty,
    });
  }
  return months;
}

export function booksState(
  s: State,
  m: Model,
  today: string,
  waiting: Record<string, number> = {},
  broken: Trouble[] = [],
  /** How many payments may be asked about just now, where something that
   *  knows better than a count has decided. */
  asking?: number,
): Books {
  const read = reader(m);
  const bank = looksLikeBank(m, read);
  const months = monthsState(s, m, today, MONTHS, read, bank);

  // The one thing most worth doing. Ordered by what would actually
  // trouble somebody: money that cannot go in, then a signed month that
  // has moved under them, then a month sitting there finished and
  // unsigned, then a month that needs work before it can be.
  //
  // Never the month still running, because it is not over, and never a
  // month nothing happened in: a business that was quiet in March does
  // not owe March anything.
  const done = months.slice(1).filter((one) => !one.empty);
  let next: string | null = null;
  let nextAt: string | null = null;
  const held = Object.entries(waiting).filter(([, n]) => n > 0);
  const drifted = done.find((one) => one.drift);
  // Payments nobody has said anything about. Signing a month off is there
  // for whoever wants it and is never suggested: most owners have an
  // accountant for that, and "is ready to sign" means nothing to them.
  const unexplained =
    asking ??
    done
      .filter((one) => !one.closed)
      .flatMap((one) => one.outstanding)
      .filter((one) => one.line && (!one.deposit || one.perhaps)).length;
  const silent = broken.map((one) => ({
    label: one.label,
    since: one.since,
    days: daysBetween(one.since, today),
    // What has happened and what would mend it. The provider's own
    // words are kept beside the connection, where somebody who wants
    // them is already looking; they are not what a first screen says.
    why: one.says,
  }));

  // A feed that stopped comes before everything else, because every
  // other answer here is about a set of records, and this one is about
  // records that are not there. A month cannot be judged finished, or
  // tied, or signed, on figures that stopped arriving three weeks ago.
  if (silent.length) {
    const first = silent[0];
    next =
      first.days > 0
        ? `Nothing has come from ${first.label} for ${first.days} ${first.days === 1 ? "day" : "days"}. ${first.why}`
        : `${first.label} stopped bringing anything in. ${first.why}`;
    nextAt = "history?tab=sources";
  } else if (held.length) {
    const total = held.reduce((sum, [, n]) => sum + n, 0);
    next = `${total} ${total === 1 ? "line is" : "lines are"} waiting to go into ${held.length === 1 ? "a month" : "months"} you have signed off. Nothing has changed in ${held.length === 1 ? "it" : "them"}.`;
    nextAt = `month?period=${held.map(([period]) => period).sort()[0]}`;
  } else if (drifted) {
    next = `${drifted.named} has changed since it was signed off.`;
    nextAt = `month?period=${drifted.period}`;
  } else if (unexplained) {
    next =
      unexplained === 1
        ? "Money came in and I’m not sure what it was. One quick question."
        : `Money came in and I’m not sure what it was. ${unexplained} quick questions.`;
    nextAt = "money";
  }
  const needing =
    silent.length +
    Object.values(waiting).reduce((sum, n) => sum + n, 0) +
    done.filter((one) => one.drift).length +
    unexplained;
  return { bank: bank.length > 0, months, silent, needing, next, nextAt };
}
