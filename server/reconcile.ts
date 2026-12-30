import { cellRef, Model } from "./calculation.js";
import { fromSerial, ID_HEADING, ISO, plainView } from "./sync.js";
import { MAX_COLS } from "./files.js";
import { isCopy } from "./feeds.js";

/**
 * Does the money tie out, and if not, what is missing.
 *
 * This is the question underneath all the plumbing. A till says what was
 * sold, a card processor says what it took and what it kept, and a bank
 * says what actually arrived; the work of bookkeeping is mostly proving
 * those three tell the same story. Done by hand it is an afternoon,
 * because one deposit of 1,359.00 is forty-seven sales less what the
 * processor kept, and nothing on the bank statement says so.
 *
 * The chain is walked from both ends. A processor states outright which
 * sales a deposit is made of, so that half is exact and needs no
 * cleverness at all. What is left is one question: which line on the bank
 * statement is that deposit. That is matched on amount, direction and how
 * near the dates are, and the answer is graded honestly, because a wrong
 * match is worse than no match: it silently explains away a discrepancy
 * that was trying to tell someone something.
 *
 * Nothing here decides anything. It reports what ties, what does not, and
 * by how much, and leaves the judgment where it belongs.
 */

/** How many days apart a deposit and its bank line may be. Banks post a
 *  day or two late, and a weekend stretches that. */
const WINDOW = 6;
/** Amounts within half a penny are the same amount. */
const PENNY = 0.005;

/**
 * What a sheet of money calls the column that makes a row itself, and
 * the column saying how much, in the order they are preferred.
 *
 * A feed writes "Feed id"; a bank statement brought in as a file says
 * "Entry id" and "Amount"; somebody who made the sheet themselves says
 * whatever they say. Reading only our own wording meant the product's
 * own statement importer produced sheets the reconciling could not see,
 * and told the owner there was nothing here that reads like a bank.
 */
export const ID_HEADINGS = [
  ID_HEADING,
  "Entry id",
  "Transaction id",
  "Transaction reference",
  "Transaction number",
  "Reference",
  "Id",
];
const WORTH_HEADINGS = ["Net", "Gross", "Amount"];

/**
 * Whether two rows are even the same kind of money.
 *
 * A hundred euros and a hundred pounds are not a match, they are a
 * coincidence, and a product that calls that coincidence "certain" is
 * doing the precise thing it exists to prevent. A sheet that never said
 * what its money was is taken to agree with whatever it is put beside,
 * because a sheet with no Currency column is a business with one
 * currency that never had to write it down.
 */
const sameMoney = (a: { currency: string }, b: { currency: string }) => {
  const one = (a.currency || "").trim().toUpperCase();
  const other = (b.currency || "").trim().toUpperCase();
  return !one || !other || one === other;
};

export type Row = {
  sheet: string;
  row: number;
  id: string;
  date: string;
  description: string;
  party: string;
  gross: number | null;
  fee: number | null;
  net: number | null;
  tax: number | null;
  currency: string;
  settlesInto: string;
  status: string;
  /** Where the amount this row is worth actually lives, so anything
   *  written about it can point at it rather than copy it. */
  amountAt: string;
};

/** How sure the match is, and every grade means what it says. */
export type Confidence =
  /** The provider said so outright. Not a match, a fact. */
  | "stated"
  /** One thing in the window it could be, and it is exactly right. */
  | "certain"
  /** More than one it could be, or the amount is close but not equal. */
  | "likely"
  /** Nothing it could be. */
  | "none";

export type Tie = {
  settlement: Row;
  bank: Row | null;
  confidence: Confidence;
  why: string;
  /** Bank amount less deposit amount, when both are known. */
  difference: number | null;
  /** Other bank lines it could equally have been. */
  alsoCouldBe: Row[];
  /** The sales the provider says this deposit is made of. */
  covers: { count: number; gross: number; kept: number; net: number };
  /** Those sales against the deposit itself, when both are known. */
  shortBy: number | null;
};

export type Reconciliation = {
  ties: Tie[];
  /** Money arriving in the bank that no deposit here explains. Money
   *  going out is not listed: a supplier being paid is not a mystery. */
  arrivedUnexplained: Row[];
  /** Everything else on the bank statement, counted rather than listed. */
  otherBankEntries: number;
  /** Sales naming a deposit that is not here, usually because the feed
   *  that brings deposits has not reached it yet. */
  awaitingDeposit: number;
  said: string[];
};

/** The first and last day of a month written as YYYY-MM. */
export function monthOf(period: string) {
  if (!/^\d{4}-\d{2}$/.test(period))
    throw new Error(
      `A period is a month, written like 2026-04, not ${period}.`,
    );
  const year = Number(period.slice(0, 4)),
    month = Number(period.slice(5, 7));
  if (month < 1 || month > 12) throw new Error(`There is no month ${month}.`);
  return {
    since: `${period}-01`,
    until: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

/** A period as somebody would say it. */
export function aboutWhen(since?: string, until?: string) {
  if (!since && !until) return "everything here";
  const month = (day: string) =>
    new Date(day + "T12:00:00Z").toLocaleDateString("en", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  // A whole calendar month is the ordinary case and is said as one.
  if (since && until && since.slice(0, 7) === until.slice(0, 7)) {
    const last = new Date(
      Date.UTC(Number(since.slice(0, 4)), Number(since.slice(5, 7)), 0),
    )
      .toISOString()
      .slice(0, 10);
    if (since.endsWith("-01") && until === last) return month(since);
  }
  if (since && until) return `${since} to ${until}`;
  return since ? `${since} onwards` : `up to ${until}`;
}

/* ---------------------------- reading ------------------------------- */

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Reading a cell past its number format.
 *
 * A format is meant to be cosmetic, and here it is not: this engine
 * returns a date cell's content as whatever its format displays, so
 * putting dd/mm/yyyy on a Date column turns 2026-04-10 into 10/04/2026,
 * which compares and sorts as a different day entirely. A month would
 * then quietly hold different rows than it did an hour ago, and every
 * reconciliation, period total and drift check built on it would move
 * because somebody changed how a date looks.
 *
 * Worse, a plain number wearing a date format reads back as a date:
 * =1234.56 shown as dd/mm/yyyy is "18/05/1903".
 *
 * So anything whose meaning must not depend on its appearance is read
 * from a copy with the formats taken off, where a date is the number it
 * really is. The copy is made only when it is needed, which is almost
 * never, because these sheets are written here in the one spelling that
 * always reads back.
 */
/** A number as the sheet holds it, whether typed or calculated. */
function amountAt(
  m: Model,
  sheet: number,
  row: number,
  col: number,
  plain: () => Model | null,
) {
  if (!col) return null;
  const content = m.getCellContent(sheet, row, col).trim();
  if (!content) return null;
  // A literal is already what it is. A formula has to be read as a
  // value, and its shown value wears whatever format the cell has.
  let text = content;
  if (content.startsWith("=")) {
    const copy = plain();
    text = copy
      ? copy.getFormattedCellValue(sheet, row, col)
      : m.getFormattedCellValue(sheet, row, col);
  }
  const value = Number(text.replace(/[^\d.,\-()]/g, "").replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** A day, whatever the column has been made to look like. */
function dayAt(
  m: Model,
  sheet: number,
  row: number,
  col: number,
  plain: () => Model | null,
) {
  if (!col) return "";
  const content = m.getCellContent(sheet, row, col).trim();
  if (!content) return "";
  // The spelling this writes, and the only one that needs no thought.
  if (ISO.test(content)) return content;
  // A number wearing some other date format: ask for the number itself.
  if (m.getCellType(sheet, row, col) === 1) {
    const copy = plain();
    const day = copy
      ? fromSerial(Number(copy.getFormattedCellValue(sheet, row, col)))
      : "";
    if (day) return day;
  }
  return content;
}

/**
 * The feed lines on a sheet, or nothing when that sheet is not one. A
 * sheet is one of ours only if it carries the column that gives every row
 * a provider's own identity; without it there is nothing to reconcile by.
 */
export function readFeedSheet(m: Model, sheetName: string): Row[] {
  const props = m.getWorksheetsProperties();
  const sheet = props.findIndex((p) => norm(p.name) === norm(sheetName));
  if (sheet < 0) return [];
  const name = props[sheet].name;
  const columns = new Map<string, number>();
  for (let c = 1; c <= MAX_COLS; c++) {
    const heading = m.getFormattedCellValue(sheet, 1, c).trim();
    if (heading && !columns.has(norm(heading))) columns.set(norm(heading), c);
  }
  const at = (heading: string) => columns.get(norm(heading)) ?? 0;
  const first = (headings: string[]) => headings.map(at).find(Boolean) ?? 0;
  const idColumn = first(ID_HEADINGS);
  if (!idColumn) return [];
  // A sheet a feed wrote says "Feed id" and is believed on that alone.
  // Anything else has to look like a ledger before it is read as money:
  // a day, an amount, and something that tells one row from another.
  // Without that, any list with an Id column would start being counted.
  if (!at(ID_HEADING) && !(at("Date") && first(WORTH_HEADINGS))) return [];
  const shown = (row: number, heading: string) => {
    const col = at(heading);
    return col ? m.getFormattedCellValue(sheet, row, col).trim() : "";
  };
  // What a row is worth comes from its net where there is one, so that is
  // the cell anything written about it should point at.
  const worthColumn = first(WORTH_HEADINGS);

  const rows = m.getRowsWithData(sheet, idColumn);
  const last = rows.reduce((most, row) => Math.max(most, row), 1);
  // Made once, and only if some cell turns out to need it.
  const view = plainView(m);
  const plain = () => view.of(sheet, last);

  const out: Row[] = [];
  try {
    for (const row of rows) {
      if (row <= 1) continue;
      const id = m.getFormattedCellValue(sheet, row, idColumn).trim();
      // Books kept elsewhere tell of the same money. It is not there twice.
      if (!id || isCopy(id)) continue;
      out.push({
        sheet: name,
        row,
        id,
        date: dayAt(m, sheet, row, at("Date"), plain),
        description: shown(row, "Description"),
        party: shown(row, "Who"),
        // A bank statement says "Amount" and means both at once: what
        // moved is all it knows, and it never says what was kept.
        gross: amountAt(m, sheet, row, at("Gross") || at("Amount"), plain),
        fee: amountAt(m, sheet, row, at("Fee"), plain),
        net: amountAt(m, sheet, row, at("Net") || at("Amount"), plain),
        tax: amountAt(m, sheet, row, at("Tax"), plain),
        currency: shown(row, "Currency"),
        settlesInto: shown(row, "Settles into"),
        status: shown(row, "Status"),
        amountAt: worthColumn ? cellRef(name, row, worthColumn) : "",
      });
    }
  } finally {
    view.free();
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
}

/**
 * A reader that reads each sheet once.
 *
 * Deciding whether a month can be signed off asks the same sheets the
 * same questions over and over: reconciling reads them, the close check
 * reconciles and then reads them again, and what a month covers reads
 * them a third time, once per month. On a workbook with a few months of
 * a busy shop in it that was a second and a half of repeated work on
 * every page load.
 *
 * A reader lives for one question and is thrown away after it, which is
 * what makes it safe: the model it reads is written to elsewhere, and a
 * cache that outlived the question would start answering with the
 * workbook as it used to be.
 */
export type Reader = { rows(sheetName: string): Row[]; sheets(): string[] };

export function reader(m: Model): Reader {
  const seen = new Map<string, Row[]>();
  let names: string[] | null = null;
  return {
    rows(sheetName) {
      const key = norm(sheetName);
      let got = seen.get(key);
      if (!got) {
        got = readFeedSheet(m, sheetName);
        seen.set(key, got);
      }
      return got;
    },
    sheets() {
      return (names ??= m
        .getWorksheetsProperties()
        .map((p) => p.name)
        .filter((name) => this.rows(name).length > 0));
    },
  };
}

/** Every sheet in the workbook that holds feed lines. */
export function feedSheets(m: Model, read = reader(m)) {
  return read.sheets();
}

/**
 * A row that is itself a settlement: a deposit, a payout, the thing the
 * bank statement will show. It says so by naming itself as what it
 * settles into, which is how the feeds write them.
 */
const isSettlement = (row: Row) =>
  !!row.settlesInto && row.settlesInto === row.id;

const days = (a: string, b: string) => {
  const from = Date.parse(a + "T00:00:00Z"),
    to = Date.parse(b + "T00:00:00Z");
  if (!Number.isFinite(from) || !Number.isFinite(to)) return Infinity;
  return Math.round((to - from) / 86400_000);
};
const round = (n: number) => Number(n.toFixed(2));
/** What a row is worth to the account: what arrived, or failing that,
 *  what was charged. */
const worth = (row: Row) => row.net ?? row.gross;

/* --------------------------- the matching ---------------------------- */

export type Where = {
  /** The sheets holding entries as the bank posted them. */
  bank: string[];
  /** The sheets holding what was taken and what was sent on. Left out,
   *  every other feed sheet in the workbook is used. */
  from?: string[];
  /** The period being looked at, as days. Left out, everything there is. */
  since?: string;
  until?: string;
};

/** A day, so many days along. */
const dayPlus = (date: string, n: number) => {
  const at = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(at)) return date;
  return new Date(at + n * 86400_000).toISOString().slice(0, 10);
};
const within = (date: string, since?: string, until?: string) =>
  (!since || (date >= since && !!date)) &&
  (!until || (!!date && date <= until));

export function reconcile(
  m: Model,
  where: Where,
  read = reader(m),
): Reconciliation {
  const { since, until } = where;
  const allBank = where.bank.flatMap((name) => read.rows(name));
  const fromSheets = (
    where.from ??
    feedSheets(m, read).filter((name) => !where.bank.includes(name))
  ).filter((name) => !where.bank.includes(name));
  const ours = fromSheets.flatMap((name) => read.rows(name));

  // A period's deposits are the ones sent in it. Its bank entries reach
  // past the end, because a deposit sent on the 29th lands in the month
  // after and still belongs to this month's reconciliation. They do not
  // reach back before the start: a deposit from last month settling on
  // the 1st was this period's predecessor's business, and saying so here
  // would have two closes both claiming it.
  const settlements = ours.filter(
    (row) => isSettlement(row) && within(row.date, since, until),
  );
  const inPeriod = new Set(settlements.map((one) => one.id));
  const bankRows = allBank.filter((row) => {
    if (!within(row.date, since, until && dayPlus(until, WINDOW))) return false;
    // An entry already given to a deposit outside this period belongs to
    // the period that gave it away.
    if (row.settlesInto && !inPeriod.has(row.settlesInto))
      return !ours.some((one) => one.id === row.settlesInto);
    return true;
  });
  const known = new Map(settlements.map((one) => [one.id, one]));
  // What each deposit is made of, as the provider stated it.
  const partsOf = new Map<string, Row[]>();
  let awaitingDeposit = 0;
  for (const row of ours) {
    if (isSettlement(row) || !row.settlesInto) continue;
    const list = partsOf.get(row.settlesInto);
    if (list) list.push(row);
    else partsOf.set(row.settlesInto, [row]);
  }
  for (const [id] of partsOf)
    if (!settlements.some((one) => one.id === id))
      awaitingDeposit += partsOf.get(id)!.length;

  // A bank line can only be one thing, so once a deposit has claimed it,
  // it is gone. Deposits are worked through oldest first so the claiming
  // follows the order the money actually moved.
  const claimed = new Set<string>();

  // What somebody already decided, which outranks anything worked out
  // here. A bank entry naming the deposit it is has been settled by a
  // person, and asking them again next month would make this a report
  // rather than a system: the same afternoon's work, every month, for
  // ever. A bank entry naming anything else is a person saying what it
  // was instead, and it is spoken for either way.
  const decided = new Map<string, Row>();
  let explainedByHand = 0;
  for (const row of bankRows) {
    if (!row.settlesInto) continue;
    const deposit = known.get(row.settlesInto);
    if (deposit && !decided.has(deposit.id)) decided.set(deposit.id, row);
    else explainedByHand++;
    claimed.add(row.sheet + row.row);
  }
  const ties: Tie[] = settlements
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((settlement) => {
      const parts = partsOf.get(settlement.id) ?? [];
      const covers = {
        count: parts.length,
        gross: round(parts.reduce((sum, one) => sum + (one.gross ?? 0), 0)),
        kept: round(parts.reduce((sum, one) => sum + (one.fee ?? 0), 0)),
        net: round(parts.reduce((sum, one) => sum + (one.net ?? 0), 0)),
      };
      const amount = worth(settlement);
      // What the provider says it sent, against what the sales it named
      // add up to. A difference is not necessarily wrong: a refund or an
      // adjustment is in the deposit without being a sale. It is worth
      // seeing either way.
      const shortBy =
        amount !== null && parts.length ? round(amount - covers.net) : null;

      // Already settled by a person. Not matched again, not second-
      // guessed; the difference is still shown, because confirming a
      // match does not make the amounts equal.
      const already = decided.get(settlement.id);
      if (already)
        return {
          settlement,
          bank: already,
          confidence: "stated" as const,
          why: "You said this is the one.",
          difference:
            amount !== null && worth(already) !== null
              ? round(worth(already)! - amount)
              : null,
          alsoCouldBe: [],
          covers,
          shortBy,
        };

      const near = bankRows.filter(
        (row) =>
          !claimed.has(row.sheet + row.row) &&
          Math.abs(days(settlement.date, row.date)) <= WINDOW &&
          // A deposit arriving is money in; an outgoing line is not it.
          (worth(row) ?? 0) * (amount ?? 0) > 0 &&
          sameMoney(settlement, row),
      );
      // Said apart, because "nothing on the bank" and "nothing on the
      // bank in this currency" send somebody looking in different
      // places. Counted only when it is about to be said: every deposit
      // otherwise walks every bank line a second time for a sentence
      // almost none of them will print.
      const otherMoney = () =>
        bankRows.filter(
          (row) =>
            !claimed.has(row.sheet + row.row) &&
            Math.abs(days(settlement.date, row.date)) <= WINDOW &&
            !sameMoney(settlement, row),
        ).length;
      const exact = near.filter(
        (row) =>
          amount !== null &&
          worth(row) !== null &&
          Math.abs(worth(row)! - amount) <= PENNY,
      );
      const closest = (list: Row[]) =>
        list
          .slice()
          .sort(
            (a, b) =>
              Math.abs(days(settlement.date, a.date)) -
              Math.abs(days(settlement.date, b.date)),
          );

      if (exact.length === 1) {
        const bank = exact[0];
        claimed.add(bank.sheet + bank.row);
        return {
          settlement,
          bank,
          confidence: "certain" as const,
          why: `The only entry within ${WINDOW} days for that amount.`,
          difference: 0,
          alsoCouldBe: [],
          covers,
          shortBy,
        };
      }
      if (exact.length > 1) {
        const [bank, ...rest] = closest(exact);
        claimed.add(bank.sheet + bank.row);
        return {
          settlement,
          bank,
          confidence: "likely" as const,
          // Same amount on nearby days is ordinary for a shop taking
          // similar money daily, so this is offered, not asserted.
          why: `${exact.length} entries within ${WINDOW} days are for exactly this amount, so which of them this is cannot be told apart. The nearest in time was taken, and the others are named. The money is accounted for whichever it was.`,
          difference: 0,
          alsoCouldBe: rest,
          covers,
          shortBy,
        };
      }
      // Nothing for the exact amount. Something close is worth saying so,
      // because the gap is usually the answer: a bank charge, an FX
      // difference, a fee taken on the way.
      const nearest = closest(near)[0];
      if (nearest && amount !== null && worth(nearest) !== null) {
        const difference = round(worth(nearest)! - amount);
        if (Math.abs(difference) <= Math.max(1, Math.abs(amount) * 0.02)) {
          claimed.add(nearest.sheet + nearest.row);
          return {
            settlement,
            bank: nearest,
            confidence: "likely" as const,
            why: `Close, but ${difference > 0 ? "more" : "less"} by ${Math.abs(difference)}. Something was taken or added on the way.`,
            difference,
            alsoCouldBe: [],
            covers,
            shortBy,
          };
        }
      }
      const elsewhere = near.length ? 0 : otherMoney();
      return {
        settlement,
        bank: null,
        confidence: "none" as const,
        why: near.length
          ? `Nothing within ${WINDOW} days for this amount. ${near.length} other ${near.length === 1 ? "entry is" : "entries are"} in that window, none of them close.`
          : elsewhere
            ? `Nothing on the bank within ${WINDOW} days in ${settlement.currency || "this currency"}. ${elsewhere} ${elsewhere === 1 ? "entry is" : "entries are"} in that window in other currencies, and this does not guess at a rate to compare them.`
            : `Nothing on the bank within ${WINDOW} days. It may not have arrived yet.`,
        difference: null,
        alsoCouldBe: [],
        covers,
        shortBy,
      };
    });

  const spare = bankRows.filter((row) => !claimed.has(row.sheet + row.row));
  // Reported only where it actually falls: money arriving after the
  // period ended is next period's business, not this one's mystery.
  const arrivedUnexplained = spare.filter(
    (row) => (worth(row) ?? 0) > 0 && within(row.date, since, until),
  );

  const said: string[] = [];
  const settled = ties.filter((tie) => tie.confidence === "stated").length;
  const tied =
    ties.filter((tie) => tie.confidence === "certain").length + settled;
  // Two quite different things were being counted as one. A deposit
  // matched to an entry of exactly the right amount, where several
  // entries share that amount, is accounted for; a deposit matched to
  // something that is not quite the right amount is money missing.
  const shared = ties.filter(
    (tie) => tie.confidence === "likely" && tie.difference === 0,
  ).length;
  const offered = ties.filter(
    (tie) => tie.confidence === "likely" && tie.difference !== 0,
  ).length;
  const missing = ties.filter((tie) => tie.confidence === "none").length;
  if (!ties.length)
    said.push(
      since || until
        ? `There are no deposits in ${aboutWhen(since, until)} to tie to the bank.`
        : "There are no deposits here to tie to the bank yet. Connect the account that sends them, or bring in the period they fall in.",
    );
  else {
    said.push(
      `${tied} of ${ties.length} ${ties.length === 1 ? "deposit ties" : "deposits tie"} to the bank${settled ? `, ${settled} of ${settled === 1 ? "them because you said so" : "them because you said so"}` : " exactly"}.`,
    );
    if (shared)
      said.push(
        `${shared} more ${shared === 1 ? "ties" : "tie"} to an entry of exactly the right amount, though other entries share that amount and which is which cannot be told apart. The money is accounted for whichever it was.`,
      );
    if (offered)
      said.push(
        `${offered} ${offered === 1 ? "needs" : "need"} a decision: the amount is not quite what arrived.`,
      );
    if (missing)
      said.push(
        `${missing} ${missing === 1 ? "has" : "have"} nothing on the bank at all, which is either money still in transit or money that never came.`,
      );
  }
  if (arrivedUnexplained.length)
    said.push(
      `${arrivedUnexplained.length} ${arrivedUnexplained.length === 1 ? "payment arrived" : "payments arrived"} that no deposit here explains. Someone may have paid directly, or an account is not connected.`,
    );
  const short = ties.filter(
    (tie) => tie.shortBy !== null && Math.abs(tie.shortBy) > PENNY,
  ).length;
  if (short)
    said.push(
      `${short} ${short === 1 ? "deposit does" : "deposits do"} not equal the sales named in ${short === 1 ? "it" : "them"}, which is usual where a refund or an adjustment was taken out of the same deposit.`,
    );
  if (explainedByHand)
    said.push(
      `${explainedByHand} bank ${explainedByHand === 1 ? "entry has" : "entries have"} a note from you saying what ${explainedByHand === 1 ? "it is" : "they are"}, so ${explainedByHand === 1 ? "it is" : "they are"} not asked about again.`,
    );
  if (awaitingDeposit)
    said.push(
      `${awaitingDeposit} ${awaitingDeposit === 1 ? "sale names a deposit" : "sales name deposits"} that ${awaitingDeposit === 1 ? "is" : "are"} not here yet.`,
    );

  return {
    ties,
    arrivedUnexplained,
    otherBankEntries: spare.length - arrivedUnexplained.length,
    awaitingDeposit,
    said,
  };
}

/* ------------------------- finding the bank -------------------------- */

/**
 * Which sheet holds the bank's own entries. A bank sheet is the one that
 * settles into nothing, because everything on it is already the end of
 * the line, and has money moving both ways, because an account both
 * receives and pays. A processor's sheet fails both tests: its deposits
 * name themselves, and its takings only ever come in.
 */
/**
 * What a sheet of bank entries tends to be called. The account types
 * are in here because that is what a statement file states and what the
 * importer names the sheet after: a month of nothing but money coming
 * in is an ordinary month, and without the name there would be nothing
 * left to recognise it by.
 */
const BANKISH =
  /bank|current|account|statement|checking|chequing|savings|money ?market|credit ?card/i;

export function looksLikeBank(m: Model, read = reader(m)): string[] {
  return feedSheets(m, read).filter((name) => {
    const rows = read.rows(name);
    if (!rows.length || rows.some(isSettlement)) return false;
    const amounts = rows
      .map(worth)
      .filter((value): value is number => value !== null);
    const bothWays =
      amounts.some((value) => value > 0) && amounts.some((value) => value < 0);
    return bothWays || BANKISH.test(name);
  });
}

/* --------------------------- saying it ------------------------------- */

/** Which of the unresolved ties is worth reading first. */
const weightOf = (tie: Tie) =>
  tie.confidence === "none" ? 0 : tie.difference === 0 ? 2 : 1;

/** A cell to point at, so every claim can be followed to its row. */
const refOf = (row: Row) =>
  `${/[^A-Za-z0-9_]/.test(row.sheet) ? `'${row.sheet}'` : row.sheet}!A${row.row}`;

/**
 * The reconciliation small enough to hand to an agent, and shaped so the
 * useful part is what is wrong. What ties needs no discussion; what does
 * not is the entire point, so that is what is listed, with the rows to
 * look at.
 */
export function inShort(out: Reconciliation, most = 20) {
  const needing = out.ties
    .filter(
      (tie) => tie.confidence !== "certain" && tie.confidence !== "stated",
    )
    // Money that did not arrive first, then money that arrived but
    // cannot be told from its neighbours. Both are worth showing; only
    // the first is worth somebody's morning.
    .sort((a, b) => weightOf(a) - weightOf(b));
  return {
    summary: out.said,
    tied: out.ties.filter(
      (tie) => tie.confidence === "certain" || tie.confidence === "stated",
    ).length,
    deposits: out.ties.length,
    needsADecision: needing.slice(0, most).map((tie) => ({
      deposit: {
        id: tie.settlement.id,
        date: tie.settlement.date,
        amount: tie.settlement.net ?? tie.settlement.gross,
        at: refOf(tie.settlement),
      },
      bankEntry: tie.bank
        ? {
            date: tie.bank.date,
            description: tie.bank.description,
            amount: tie.bank.net ?? tie.bank.gross,
            at: refOf(tie.bank),
            sheet: tie.bank.sheet,
            row: tie.bank.row,
          }
        : null,
      confidence: tie.confidence,
      why: tie.why,
      outBy: tie.difference,
      couldAlsoBe: tie.alsoCouldBe.map(refOf),
      sales: tie.covers.count,
      salesLessThanDepositBy: tie.shortBy,
    })),
    moreNeedingADecision: Math.max(0, needing.length - most),
    arrivedUnexplained: out.arrivedUnexplained.slice(0, most).map((row) => ({
      date: row.date,
      description: row.description,
      who: row.party,
      amount: row.net ?? row.gross,
      at: refOf(row),
      sheet: row.sheet,
      row: row.row,
    })),
    moreUnexplained: Math.max(0, out.arrivedUnexplained.length - most),
    otherBankEntries: out.otherBankEntries,
    awaitingDeposit: out.awaitingDeposit,
    /** Every row named above, for citing. */
    cells: [
      ...new Set([
        ...needing
          .slice(0, most)
          .flatMap((tie) => [
            refOf(tie.settlement),
            ...(tie.bank ? [refOf(tie.bank)] : []),
          ]),
        ...out.arrivedUnexplained.slice(0, most).map(refOf),
        // Not only what needs deciding. A month where everything ties has
        // nothing to discuss and is still a month that was read, and with
        // nothing to cite it could not be written down at all.
        ...out.ties
          .slice(0, most)
          .flatMap((tie) => [
            refOf(tie.settlement),
            ...(tie.bank ? [refOf(tie.bank)] : []),
          ]),
      ]),
    ],
  };
}

/* -------------------------- writing it down -------------------------- */

/** The heading a decision is written under. It already exists on every
 *  feed sheet, and it already means the same thing: what this connects
 *  to. On a sale, the deposit it went out in. On a bank entry, the
 *  deposit it is, or in the owner's own words what it was instead. */
const DECIDES = "Settles into";

/**
 * Writing down what somebody decided, so it is never asked again.
 *
 * This is the difference between a report and a system. Working out that
 * a 397.50 on the bank is a 400.00 deposit less a bank charge takes a
 * person a minute of thought; asking them to have that same thought
 * every month for ever is not a product. Once said, it is a fact about
 * that row, and reconciling reads it before it guesses anything.
 *
 * A later sync never undoes it, because nothing a feed brings blanks a
 * cell that already says something, and a bank entry's own feed has
 * nothing to put here.
 */
export function recordDecision(
  m: Model,
  sheetName: string,
  row: number,
  says: string,
): { sheet: string; row: number; was: string } {
  const props = m.getWorksheetsProperties();
  const sheet = props.findIndex((p) => norm(p.name) === norm(sheetName));
  if (sheet < 0) throw new Error(`There is no sheet called ${sheetName}.`);
  const name = props[sheet].name;

  let column = 0,
    width = 0;
  // Whatever this sheet calls the column that tells one row from
  // another, in the same order the reading of it prefers.
  const found = new Map<string, number>();
  for (let c = 1; c <= MAX_COLS; c++) {
    const heading = m.getFormattedCellValue(sheet, 1, c).trim();
    if (!heading) continue;
    width = c;
    if (norm(heading) === norm(DECIDES) && !column) column = c;
    if (!found.has(norm(heading))) found.set(norm(heading), c);
  }
  const idColumn =
    ID_HEADINGS.map((heading) => found.get(norm(heading)) ?? 0).find(Boolean) ??
    0;
  if (!idColumn)
    throw new Error(
      `${name} has no column telling one line from another, so there is nothing on it to decide about.`,
    );
  if (row <= 1 || !m.getFormattedCellValue(sheet, row, idColumn).trim())
    throw new Error(`There is no line at row ${row} of ${name}.`);
  if (!column) {
    if (width >= MAX_COLS)
      throw new Error(`${name} has no room for another column.`);
    column = width + 1;
    m.setUserInput(sheet, 1, column, DECIDES);
    m.updateRangeStyle(
      { sheet, row: 1, column, width: 1, height: 1 },
      "font.b",
      "true",
    );
  }
  const was = m.getFormattedCellValue(sheet, row, column).trim();
  const clean = says.trim().slice(0, 120);
  // Written as text so an id of digits keeps its shape and a note that
  // begins with a sign is not read as a formula.
  m.setUserInput(sheet, row, column, clean ? `'${clean}` : "");
  m.evaluate();
  return { sheet: name, row, was };
}
