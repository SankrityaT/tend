import { guest } from "./context.js";
import { createHash } from "node:crypto";
import type { Model } from "./calculation.js";
import { decode } from "./calculation.js";
import { event } from "./domain.js";
import { noLock, type Lock } from "./sync.js";
import type { Close, State } from "./domain.js";
import {
  aboutWhen,
  feedSheets,
  looksLikeBank,
  monthOf,
  reader,
  reconcile,
  type Row,
  type Where,
} from "./reconcile.js";
import { planTieOut } from "./tie-out.js";
import { money } from "./feeds.js";

/**
 * Closing a month: saying that a period is finished and the numbers in it
 * can be relied on.
 *
 * The value of a close is entirely in what it refuses. A close that
 * happens whatever the state of the books is worth nothing, because it
 * says only that somebody pressed a button. So this asks the questions a
 * bookkeeper asks before signing anything, and each one is a reason the
 * month is not finished yet rather than a warning to scroll past:
 *
 *  - Is everything in? A feed whose last entry is a week before the month
 *    ended has probably not been asked lately, and closing on it would
 *    close on a month with a week missing.
 *  - Is anything still moving? An entry the bank calls pending can change
 *    amount, and a period closed over one is closed over a number that is
 *    not final.
 *  - Does it tie? Deposits nobody has matched, and money that arrived
 *    with nothing to explain it, are the whole reason to look.
 *
 * None of this stops anybody. A month can be closed with things
 * outstanding, because sometimes that is the right call and the person
 * making it knows why. What it cannot do is happen quietly.
 */

/** How stale a feed's last entry may be before it is worth saying so. */
const STALE_DAYS = 2;

export type Outstanding = {
  /** What kind of thing it is, so it can be grouped and counted. */
  kind: "missing" | "pending" | "undecided" | "unexplained" | "currency";
  says: string;
  /** Where to look, when there is a single place. */
  at?: string;
  /** The line it is about, for a page that can answer it where it
   *  stands: the money that arrived, or the deposit nobody has matched. */
  line?: Line;
  /** For a deposit: which one, what it most likely is on the bank, and
   *  how far out that would leave it. */
  deposit?: string;
  perhaps?: Line | null;
  outBy?: number | null;
  why?: string;
};
/** One line of the books, with what it takes to write on it. */
export type Line = {
  sheet: string;
  row: number;
  date: string;
  what: string;
  amount: number | null;
  currency: string;
};
const lineOf = (row: Row): Line => ({
  sheet: row.sheet,
  row: row.row,
  date: row.date,
  what: row.description || row.party || row.id,
  amount: row.net ?? row.gross,
  currency: row.currency,
});

export type Readiness = {
  period: string;
  since: string;
  until: string;
  bank: string[];
  ready: boolean;
  outstanding: Outstanding[];
  /** The reconciliation it is judging, so nothing is worked out twice. */
  deposits: number;
  tied: number;
  said: string[];
};

const day = (date: string, n: number) => {
  const at = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(at)
    ? new Date(at + n * 86400_000).toISOString().slice(0, 10)
    : date;
};

/**
 * Whether a month can be closed, and what is in the way. Worked out from
 * the workbook alone, so it says the same thing whether or not anything
 * is reachable just now.
 */
export function readyToClose(
  m: Model,
  period: string,
  where: Pick<Where, "bank" | "from">,
  read = reader(m),
): Readiness {
  const { since, until } = monthOf(period);
  const bank = where.bank.length ? where.bank : looksLikeBank(m, read);
  if (!bank.length)
    throw new Error(
      "There is nothing here that reads like a bank statement, so there is nothing to close against. A sheet is read as one when it has a date, an amount, and a column telling one line from another, such as the entry id a bank statement carries.",
    );
  const out = reconcile(m, { ...where, bank, since, until }, read);
  const outstanding: Outstanding[] = [];

  // Is everything in? A feed that stops days before the month did has
  // most likely not been asked, rather than genuinely gone quiet.
  const sheets = where.from?.length
    ? where.from
    : feedSheets(m, read).filter((name) => !bank.includes(name));
  for (const name of [...bank, ...sheets]) {
    const rows = read.rows(name);
    const latest = (list: typeof rows) =>
      list.reduce((most, row) => (row.date > most ? row.date : most), "");
    const ever = latest(rows.filter((row) => row.date <= until));
    const here = latest(
      rows.filter((row) => row.date >= since && row.date <= until),
    );
    // Nothing at all, nothing in this period, and stopping partway
    // through it are three different situations, and the second is the
    // one most worth saying out loud: a feed with last month's takings
    // and none of this month's has almost certainly not been asked.
    if (!ever) {
      outstanding.push({
        kind: "missing",
        says: `${name} holds nothing up to the end of ${aboutWhen(since, until)}.`,
        at: name,
      });
      continue;
    }
    if (!here) {
      outstanding.push({
        kind: "missing",
        says: `${name} holds nothing in ${aboutWhen(since, until)} at all; the last thing on it is ${ever}.`,
        at: name,
      });
      continue;
    }
    if (here < day(until, -STALE_DAYS))
      outstanding.push({
        kind: "missing",
        says: `${name} has nothing after ${here}, so the end of the month may not be in yet.`,
        at: name,
      });
  }

  // Is it all the same money? Nothing here turns one currency into
  // another, on purpose: a rate is a date and a source and a policy, and
  // all three are judgments. So a month holding two currencies is a
  // month whose figures are two separate statements, and whoever is
  // about to put their name to it should know that before they do,
  // rather than find out from an accountant in August.
  const purses = new Map<string, { count: number; total: number }>();
  for (const name of [...bank, ...sheets])
    for (const row of read.rows(name)) {
      if (row.date < since || row.date > until) continue;
      const code = (row.currency || "").trim().toUpperCase();
      if (!code) continue;
      const seen = purses.get(code);
      const worth = Math.abs(row.gross ?? row.net ?? 0);
      if (seen) {
        seen.count++;
        seen.total += worth;
      } else purses.set(code, { count: 1, total: worth });
    }
  if (purses.size > 1)
    outstanding.push({
      kind: "currency",
      says: `This month holds money in ${purses.size} currencies: ${[...purses]
        .sort((a, b) => b[1].total - a[1].total)
        .map(
          ([code, one]) =>
            `${money(Number(one.total.toFixed(2)), code)} over ${one.count} ${one.count === 1 ? "line" : "lines"}`,
        )
        .join(
          ", ",
        )}. Nothing here turns one into the other, so each stands on its own and signing this signs for all of them as they are.`,
    });

  // Is anything still moving? A pending entry is not a final number.
  const pending = bank
    .flatMap((name) => read.rows(name))
    .filter(
      (row) =>
        row.date >= since && row.date <= until && /pending/i.test(row.status),
    );
  if (pending.length)
    outstanding.push({
      kind: "pending",
      says: `${pending.length} bank ${pending.length === 1 ? "entry is" : "entries are"} still pending, so ${pending.length === 1 ? "its amount" : "their amounts"} can still change.`,
    });

  // Does it tie? A deposit matched to an entry of exactly the right
  // amount, where the only doubt is which of several identical entries
  // it was, does not stop a month. The money is accounted for either
  // way, and a shop that takes much the same amount every day would
  // otherwise be asked thirty times a month to choose between answers
  // that mean the same thing, which is how people learn to stop reading.
  // A likely match that is out by an amount still stops it, because
  // that is money unaccounted for rather than a row unchosen.
  const undecided = out.ties.filter(
    (tie) =>
      tie.confidence === "none" ||
      (tie.confidence === "likely" && tie.difference !== 0),
  );
  for (const tie of undecided.slice(0, 10))
    outstanding.push({
      kind: "undecided",
      says: `The deposit of ${money(tie.settlement.net ?? tie.settlement.gross ?? 0, tie.settlement.currency)} on ${tie.settlement.date} is not settled: ${tie.why}`,
      at: tie.settlement.amountAt,
      line: lineOf(tie.settlement),
      deposit: tie.settlement.id,
      perhaps: tie.bank ? lineOf(tie.bank) : null,
      outBy: tie.difference,
      why: tie.why,
    });
  if (undecided.length > 10)
    outstanding.push({
      kind: "undecided",
      says: `and ${undecided.length - 10} more deposits nobody has matched.`,
    });
  for (const row of out.arrivedUnexplained.slice(0, 10))
    outstanding.push({
      kind: "unexplained",
      says: `${money(row.net ?? row.gross ?? 0, row.currency)} arrived on ${row.date} (${row.description}) with nothing here to explain it.`,
      at: row.amountAt,
      line: lineOf(row),
    });
  if (out.arrivedUnexplained.length > 10)
    outstanding.push({
      kind: "unexplained",
      says: `and ${out.arrivedUnexplained.length - 10} more payments nothing explains.`,
    });

  const tied = out.ties.filter(
    (tie) => tie.confidence === "certain" || tie.confidence === "stated",
  ).length;
  const said = [...out.said];
  if (!outstanding.length)
    said.unshift(
      `${aboutWhen(since, until)} is ready to close: everything is in, nothing is still moving, and every deposit is accounted for.`,
    );
  else
    said.unshift(
      `${aboutWhen(since, until)} is not finished: ${outstanding.length} ${outstanding.length === 1 ? "thing" : "things"} to look at first.`,
    );

  return {
    period,
    since,
    until,
    bank,
    ready: outstanding.length === 0,
    outstanding,
    deposits: out.ties.length,
    tied,
    said,
  };
}

/* -------------------------- signing it off --------------------------- */

/**
 * What a period held when it was signed. Not every row of it: a count, a
 * total and a mark over the two. A month that has changed since it was
 * closed can then be noticed without keeping a copy of every line, and
 * the tie-out sheet, whose amounts all point at the rows they came from,
 * already shows where the difference is. This shows that there is one.
 */
export function coverOf(
  m: Model,
  period: string,
  where: Pick<Where, "bank" | "from">,
  read = reader(m),
) {
  const { since, until } = monthOf(period);
  const bank = where.bank.length ? where.bank : looksLikeBank(m, read);
  const sheets = [
    ...bank,
    ...(where.from?.length
      ? where.from
      : feedSheets(m, read).filter((name) => !bank.includes(name))),
  ];
  const lines: string[] = [];
  let total = 0;
  for (const name of sheets)
    for (const row of read.rows(name)) {
      if (row.date < since || row.date > until) continue;
      const amount = row.net ?? row.gross ?? 0;
      total += amount;
      lines.push(`${name}|${row.id}|${amount}`);
    }
  lines.sort();
  return {
    rows: lines.length,
    total: Number(total.toFixed(2)),
    mark: createHash("sha256")
      .update(lines.join("\n"))
      .digest("hex")
      .slice(0, 16),
  };
}

/**
 * Whether a signed month still holds what it held when it was signed.
 * Nothing here prevents a change; a person may correct their own books
 * after closing and often should. What would be wrong is for the
 * correction to be invisible afterwards.
 */
export function driftFrom(
  close: Close,
  now: { rows: number; total: number; mark: string },
): string | null {
  if (now.mark === close.covered.mark) return null;
  const rows = now.rows - close.covered.rows;
  const by = Number((now.total - close.covered.total).toFixed(2));
  const parts: string[] = [];
  if (rows)
    parts.push(
      `${Math.abs(rows)} ${Math.abs(rows) === 1 ? "line" : "lines"} ${rows > 0 ? "added" : "gone"}`,
    );
  if (by) parts.push(`${by > 0 ? "up" : "down"} ${Math.abs(by)}`);
  const { since, until } = monthOf(close.period);
  return `${aboutWhen(since, until)} was signed off by ${close.by} on ${close.at.slice(0, 10)} holding ${close.covered.rows} lines totalling ${close.covered.total}. It now holds ${now.rows} totalling ${now.total}${parts.length ? ` (${parts.join(", ")})` : ""}, so it has changed since.`;
}

/**
 * Signing a month off, as a change to the workspace rather than as a
 * route. It files the reconciliation, records who said the month was
 * finished and what they knowingly closed over, and notes what the
 * period held at that moment so a later change can be seen.
 *
 * Closing a month that is already closed replaces the record, because
 * that is what happens after somebody goes and fixes what was wrong.
 */
export function signOff(
  s: State,
  period: string,
  where: Pick<Where, "bank" | "from">,
  who: string,
  now: string,
) {
  if (!s.importedWorkbook) throw new Error("There is no workbook to close.");
  const m = decode(s.importedWorkbook);
  let ready: Readiness;
  try {
    ready = readyToClose(m, period, where);
  } finally {
    m.free();
  }
  const made = planTieOut(s.importedWorkbook, {
    title: "",
    bank: ready.bank,
    from: where.from ?? [],
    place: `Tie out ${period}`,
    period,
    by: who,
    on: now.slice(0, 10),
    // Signing a month with things still open is allowed: it is the
    // owner's judgment and nobody else's. What is not allowed is the
    // paper going out without saying which things.
    open: ready.outstanding.map((one) => one.says),
  });
  s.importedWorkbook = made.preview;

  // Read from the workbook the sheet was written from, so the record and
  // the sheet describe the same thing.
  const after = decode(made.preview);
  let covered;
  try {
    covered = coverOf(after, period, { bank: ready.bank, from: where.from });
  } finally {
    after.free();
  }
  const close: Close = {
    period,
    at: now,
    by: who,
    sheet: made.sheet,
    // The sheets this was worked out over, so the same question can be
    // asked again the same way.
    scope: { bank: ready.bank, from: where.from ?? [] },
    covered,
    // Kept, and out loud: a month closed over four open things is a
    // different statement from one closed over none.
    closedOver: ready.outstanding.map((one) => one.says).slice(0, 20),
  };
  s.closes = [
    close,
    ...(s.closes ?? []).filter((one) => one.period !== period),
  ];
  return { close, made, ready };
}

/** Opening a month again. Deliberate, and it says why. */
export function reopen(
  s: State,
  period: string,
  why: string,
  who: string,
  now: string,
) {
  const close = (s.closes ?? []).find((one) => one.period === period);
  if (!close) throw new Error(`${period} is not closed.`);
  if (close.reopenedAt) throw new Error(`${period} is already open.`);
  close.reopenedAt = now;
  close.reopenedBy = who;
  close.reopenedWhy = why;
  return close;
}

/** The close standing over a period, or nothing where it is open. */
export const closeOn = (s: State, period: string) => {
  const found = (s.closes ?? []).find((one) => one.period === period);
  return found && !found.reopenedAt ? found : null;
};

/**
 * The closed month a day falls in, if any. This is the question every
 * write path has to ask, so it is one function rather than a rule each
 * of them remembers differently.
 */
export function closedOn(s: State, date: string) {
  if (!date) return null;
  return closeOn(s, date.slice(0, 7));
}

/* ---------------------------- the lock ------------------------------- */

/**
 * What the signed months refuse, as a value mergeLines can be handed.
 * It is a predicate rather than a list of months because refusing has to
 * be able to say who signed it, not only that somebody did.
 */
export function lockOf(s: State): Lock {
  const closes = (s.closes ?? []).filter((one) => !one.reopenedAt);
  if (!closes.length) return noLock;
  const byMonth = new Map(closes.map((one) => [one.period, one]));
  return {
    any: true,
    on: (date) => (date ? (byMonth.get(date.slice(0, 7)) ?? null) : null),
  };
}

/* --------------------------- and who did it -------------------------- */

/** How many changes a signed month remembers before it starts forgetting
 *  the oldest. A month with fifty is not short of evidence. */
const MAX_TOUCHES = 50;

/** What every signed month holds right now, to compare against later. */
export function marksOf(s: State) {
  const open = (s.closes ?? []).filter((one) => !one.reopenedAt);
  if (!open.length || !s.importedWorkbook) return null;
  try {
    const m = decode(s.importedWorkbook);
    try {
      return new Map(
        open.map((close) => [
          close.period,
          coverOf(m, close.period, close.scope ?? { bank: [], from: [] }),
        ]),
      );
    } finally {
      m.free();
    }
  } catch {
    // Never let the noticing be the thing that fails the work.
    return null;
  }
}

/** Having done it, say whose it was if a signed month moved. */
export function sayDrift(
  s: State,
  before: ReturnType<typeof marksOf>,
  what: string,
  who: string,
  now: string,
) {
  if (!before || !s.importedWorkbook) return;
  const after = marksOf(s);
  if (!after) return;
  for (const close of (s.closes ?? []).filter((one) => !one.reopenedAt)) {
    const was = before.get(close.period);
    const is = after.get(close.period);
    if (!was || !is || was.mark === is.mark) continue;
    const says = driftFrom({ ...close, covered: was }, is);
    if (!says) continue;
    close.touches = [
      { at: now, by: who, what, says },
      ...(close.touches ?? []),
    ].slice(0, MAX_TOUCHES);
    // And on the record everyone reads, naming the month, because a line
    // saying only "saved the workbook" hides the part that matters.
    // Somebody the owner let in is on the record as who they are.
    event(
      s,
      `Changed ${close.period} after it was closed: ${what}`,
      [],
      guest() ? undefined : who,
    );
  }
}

/**
 * Doing something, and saying so if it moved a month somebody signed.
 *
 * This is the attended half of the rule. Nothing is refused: a person
 * correcting their own books after closing is doing bookkeeping, and a
 * product that stopped them would be deciding it knows better. What it
 * does instead is put their name on it. A change to a signed month is
 * allowed to happen and is not allowed to be invisible.
 *
 * The cost is two readings of the workbook, so it is only paid where
 * there is a signed month that could move at all.
 */
export function notingDrift<T>(
  s: State,
  what: string,
  who: string,
  now: string,
  run: () => T,
): T {
  const before = marksOf(s);
  const out = run();
  sayDrift(s, before, what, who, now);
  return out;
}
