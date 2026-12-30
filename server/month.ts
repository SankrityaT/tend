import type { Model } from "./calculation.js";
import { money } from "./feeds.js";
import { feedSheets, monthOf, reader, type Reader } from "./reconcile.js";

/**
 * What a month came to.
 *
 * Everything else here checks: does it tie, is it finished, is anything
 * odd about the tax. None of that is what somebody actually wants at the
 * end of a month. They want to know what they took, what it cost them to
 * take it, and what is left, and until now the only way to ask was to
 * ask an agent, which needs a model. The whole chain from a card being
 * tapped to a month being signed works without one; it would be a poor
 * joke if the answer at the end of it did not.
 *
 * So this is arithmetic and nothing else. It adds up what is there and
 * says where each figure came from. It does not decide what is income
 * and what is a transfer between your own accounts, it does not know
 * what is deductible, and it says so: those are judgments, and the point
 * of this product is that judgments belong to the person.
 */

export type Side = {
  count: number;
  total: number;
  /** The largest few, by who or what they were. */
  most: { what: string; total: number; count: number }[];
};

/** What the bank itself saw: the only account of what actually moved. */
export type Bank = { in: Side; out: Side; net: number; sheets: string[] };

/** What was taken, before anyone took their cut. */
export type Takings = {
  count: number;
  gross: number;
  /** Money given back, counted apart so neither figure hides it. */
  refunds: { count: number; total: number };
  /** What the processors kept, where they said. */
  kept: number;
  net: number;
  /** Where the fee is not yet known, so the net is not either. */
  unsettled: number;
  sheets: string[];
};

/** One currency's worth of a month, whole and on its own terms. */
export type Worth = {
  currency: string;
  bank: Bank | null;
  takings: Takings | null;
};

export type Month = {
  period: string;
  /**
   * What the figures directly below are in. Blank where the sheets never
   * said, in which case this states no unit rather than inventing one.
   */
  currency: string;
  bank: Bank | null;
  takings: Takings | null;
  /**
   * Every other currency, worked out the same way and to the same depth.
   * Kept apart and never added in: what a euro came to in pounds is a
   * rate on a day, which is a judgment, and judgments belong to the
   * person. Kept whole rather than reduced to a footnote, because a
   * summary that quietly shrinks real money is a worse lie than a total
   * that is merely wrong.
   */
  alongside: Worth[];
  says: string[];
  caveat: string;
};

export const CAVEAT =
  "This adds up what is in the workbook and nothing more. It does not decide what counts as income, what is a transfer between your own accounts, or what any of it is deductible against.";

const round2 = (n: number) => Number(n.toFixed(2));
/** Enough of a name to group by, or nothing. */
const nameOf = (what: string, who: string) =>
  (who || what || "").trim().slice(0, 60);

function sideOf(rows: { amount: number; what: string }[], most = 4): Side {
  const by = new Map<string, { total: number; count: number }>();
  let total = 0;
  for (const row of rows) {
    total += row.amount;
    const key = row.what || "Not said";
    const seen = by.get(key);
    if (seen) {
      seen.total += row.amount;
      seen.count++;
    } else by.set(key, { total: row.amount, count: 1 });
  }
  return {
    count: rows.length,
    total: round2(total),
    most: [...by]
      .map(([what, one]) => ({
        what,
        total: round2(one.total),
        count: one.count,
      }))
      .sort((a, b) => Math.abs(b.total) - Math.abs(a.total))
      .slice(0, most),
  };
}

/** The code a row states, if it states one. */
const codeOf = (row: { currency: string }) =>
  (row.currency || "").trim().toUpperCase();

/**
 * Which currency these books are in.
 *
 * A sheet with no Currency column says nothing, and that is the ordinary
 * case: one business, one currency, nobody ever needed to write it down.
 * So a row that says nothing belongs to whatever the rest say.
 *
 * Where the rows do disagree, the bank decides, because a bank account
 * has exactly one currency and it is the one the business actually banks
 * in. Only with no bank to ask does this fall back to whichever carries
 * the most money, and that fallback is deliberately the second choice:
 * a business whose euro sales beat its pound sales in August would
 * otherwise have August stated in euros and July in pounds, and a figure
 * whose unit moves between months is worse than no figure.
 */
function mainCurrency(rows: { currency: string; worth: number }[]): string {
  const by = new Map<string, { worth: number; count: number }>();
  for (const row of rows) {
    const code = codeOf(row);
    if (!code) continue;
    const seen = by.get(code);
    if (seen) {
      seen.worth += Math.abs(row.worth);
      seen.count++;
    } else by.set(code, { worth: Math.abs(row.worth), count: 1 });
  }
  return (
    [...by]
      .sort(
        (a, b) =>
          b[1].worth - a[1].worth ||
          b[1].count - a[1].count ||
          a[0].localeCompare(b[0]),
      )
      .at(0)?.[0] ?? ""
  );
}

export function monthSummary(
  m: Model,
  period: string,
  where: { bank: string[]; from?: string[] },
  read: Reader = reader(m),
): Month {
  const { since, until } = monthOf(period);
  const inPeriod = (date: string) => date >= since && date <= until;
  const bankSheets = where.bank.filter(Boolean);
  const ourSheets = (
    where.from?.length
      ? where.from
      : feedSheets(m, read).filter((name) => !bankSheets.includes(name))
  ).filter(Boolean);

  const bankRows = bankSheets
    .flatMap((name) => read.rows(name))
    .filter((row) => inPeriod(row.date));
  const ourRows = ourSheets
    .flatMap((name) => read.rows(name))
    .filter((row) => inPeriod(row.date));
  const worthOfRow = (row: {
    currency: string;
    net: number | null;
    gross: number | null;
  }) => ({
    currency: row.currency,
    worth: row.net ?? row.gross ?? 0,
  });
  const currency =
    mainCurrency(bankRows.map(worthOfRow)) ||
    mainCurrency(ourRows.map(worthOfRow));

  /** One currency's month, worked out over only the rows that are in it. */
  function worthOf(code: string): Worth {
    // A row saying nothing is in whatever the books are in. It is only
    // ever silent because one business with one currency never had to
    // write it down, and that business is most of them.
    const mine = (row: { currency: string }) => {
      const said = codeOf(row);
      return said ? said === code : code === currency;
    };

    let bank: Bank | null = null;
    if (bankSheets.length) {
      const rows = bankRows.filter(mine).map((row) => ({
        amount: row.net ?? row.gross ?? 0,
        what: nameOf(row.description, row.party),
      }));
      const came = rows.filter((row) => row.amount > 0);
      const went = rows.filter((row) => row.amount < 0);
      if (rows.length || code === currency)
        bank = {
          in: sideOf(came),
          out: sideOf(went),
          net: round2(
            came.reduce((sum, r) => sum + r.amount, 0) +
              went.reduce((sum, r) => sum + r.amount, 0),
          ),
          sheets: bankSheets,
        };
    }

    let takings: Takings | null = null;
    if (ourSheets.length) {
      // A deposit is not a sale. It is the same money again, on its way
      // to the bank, and counting both would double every penny taken.
      const sales = ourRows.filter(
        (row) => mine(row) && !(row.settlesInto && row.settlesInto === row.id),
      );
      if (sales.length) {
        // Money given back is not a sale, and it is not a cost either.
        // It is a sale undone, and it has to be visible rather than
        // folded into a total that then quietly disagrees with the till.
        const given = sales.filter((row) => (row.gross ?? 0) < 0);
        const took = sales.filter((row) => (row.gross ?? 0) >= 0);
        const gross = took.reduce((sum, row) => sum + (row.gross ?? 0), 0);
        const back = given.reduce((sum, row) => sum + (row.gross ?? 0), 0);
        const kept = sales.reduce((sum, row) => sum + (row.fee ?? 0), 0);
        const unsettled = sales.filter((row) => row.fee === null).length;
        takings = {
          count: took.length,
          gross: round2(gross),
          refunds: { count: given.length, total: round2(Math.abs(back)) },
          kept: round2(kept),
          net: round2(gross + back - kept),
          unsettled,
          sheets: ourSheets,
        };
      }
    }
    return { currency: code, bank, takings };
  }

  const here = worthOf(currency);
  const { bank, takings } = here;
  const others = [
    ...new Set(
      [...bankRows, ...ourRows]
        .map(codeOf)
        .filter((code) => code && code !== currency),
    ),
  ];
  const alongside = others
    .map(worthOf)
    .filter((one) => one.bank || one.takings)
    .sort(
      (a, b) =>
        Math.abs(b.takings?.gross ?? b.bank?.net ?? 0) -
          Math.abs(a.takings?.gross ?? a.bank?.net ?? 0) ||
        a.currency.localeCompare(b.currency),
    );

  const says: string[] = [];
  for (const one of [here, ...alongside]) {
    const at = (amount: number) => money(amount, one.currency);
    // Said once per currency, on whichever sentence comes first. Which
    // currency each one is about is already on every figure in it.
    const also = one === here ? "" : "Separately, ";
    if (one.takings)
      says.push(
        `${also}${one.takings.count} ${one.takings.count === 1 ? "sale" : "sales"} came to ${at(one.takings.gross)}${one.takings.refunds.count ? `, less ${at(one.takings.refunds.total)} given back over ${one.takings.refunds.count} ${one.takings.refunds.count === 1 ? "refund" : "refunds"}` : ""}${one.takings.kept ? `, of which the processors kept ${at(one.takings.kept)}, leaving ${at(one.takings.net)}` : ""}.`,
      );
    if (one.takings?.unsettled)
      says.push(
        `${one.takings.unsettled} of those ${one.takings.unsettled === 1 ? "has" : "have"} not settled, so what was kept on ${one.takings.unsettled === 1 ? "it" : "them"} is not known yet and is not in that figure.`,
      );
    if (one.bank && (one === here || one.bank.in.count || one.bank.out.count)) {
      const leading = also && !one.takings;
      says.push(
        `${leading ? `${also}the` : "The"} bank took in ${at(one.bank.in.total)} and paid out ${at(Math.abs(one.bank.out.total))}, leaving it ${one.bank.net >= 0 ? "up" : "down"} ${at(Math.abs(one.bank.net))} over the month.`,
      );
    }
  }
  // Said once at the end rather than after every currency, because it is
  // one point and repeating it turns it into noise.
  if (alongside.length)
    says.push(
      `Those totals are kept apart and are not added together. What ${alongside.length === 1 ? `${alongside[0].currency} came` : "they came"} to in ${currency || "one currency"} is a rate on a day, and that is yours to decide rather than this product's.`,
    );
  if (!bank && !takings && !alongside.length)
    says.push("There is nothing in this month to add up yet.");

  return { period, currency, bank, takings, alongside, says, caveat: CAVEAT };
}
