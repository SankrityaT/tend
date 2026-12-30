/**
 * Working out what a column of values actually is, before anything is
 * done with it. Data arriving from a till, a card, a bank or an accounts
 * package is text until someone decides otherwise, and the deciding is
 * where the money goes wrong: 03/04 read as March in one file and April
 * in another, €119,90 read as one hundred and nineteen thousand, a GL
 * code losing its leading zero, a card statement writing a refund as
 * (45.99) and another writing it 45.99-.
 *
 * So the column is read as a whole rather than cell by cell. One date
 * with a day over twelve settles the order for every other date in it;
 * one amount with three digits after a comma settles that the comma is
 * not a decimal point. What cannot be settled is said, not guessed.
 *
 * No imports: the grid reads a pasted column the same way.
 */

export type Kind = "empty" | "date" | "number" | "money" | "id" | "text";
export type DateOrder = "dmy" | "mdy" | "ymd";
export type Negatives = "minus" | "brackets" | "trailing";

export type Reading = {
  kind: Kind;
  /** How many of the filled values the reading fits. */
  fits: number;
  filled: number;
  /** Values the reading does not fit, for the owner to look at. */
  strangers: string[];
  /** Which way round the numbers in a date are, when it is a date. */
  order?: DateOrder;
  /** True when every date could be read either way round. */
  ambiguous?: boolean;
  /** The character the decimal point is, when it is a number. */
  decimal?: "." | ",";
  /** How a negative is written, when any are. */
  negatives?: Negatives;
  /** The currency sign the column carries, if one. */
  currency?: string;
  /** Why this column must stay text: leading zeros, or too long to hold
   *  as a number without losing its last digits. */
  why?: string;
};

const CURRENCY = /[₹$€£¥₩₺฿]/g;
const clean = (value: string) =>
  value
    .replace(/[\u00a0\u2007\u202f\u200b\ufeff\u2060]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The pieces of a written date, or null when it is not one. */
function dateParts(text: string) {
  const value = clean(text);
  // 2026-04-15, 15/04/2026, 15-04-26, 15.04.2026, and the same with time.
  const match =
    /^(\d{1,4})[-/. ](\d{1,2})[-/. ](\d{1,4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)?$/i.exec(
      value,
    );
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return {
    parts,
    yearFirst: match[1].length === 4,
    yearLast: match[3].length >= 3,
  };
}

/** A date written with the month in words: 15 Apr 2026, April 15, 2026. */
const MONTHS = /jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i;
const worded = (text: string) =>
  MONTHS.test(text) && /\d{1,2}/.test(text) && /\d{2,4}/.test(text);

/** What a number written as text comes to, and how it was written. */
export function moneyIn(
  text: string,
  decimal: "." | "," = ".",
): { value: number; negatives?: Negatives; currency?: string } | null {
  const raw = clean(text);
  if (!raw) return null;
  const currency = raw.match(CURRENCY)?.[0];
  let value = raw.replace(CURRENCY, "").replace(/\s/g, "");
  let negatives: Negatives | undefined;
  if (/^\(.*\)$/.test(value)) {
    negatives = "brackets";
    value = value.slice(1, -1);
  } else if (/-$/.test(value)) {
    negatives = "trailing";
    value = value.slice(0, -1);
  } else if (/^-/.test(value)) negatives = "minus";
  // The separator that is not the decimal point groups the thousands.
  value =
    decimal === ","
      ? value.replace(/\./g, "").replace(",", ".")
      : value.replace(/,/g, "");
  if (!/^[-+]?\d*\.?\d+(?:e[-+]?\d+)?$/i.test(value)) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return {
    value: negatives && number > 0 ? -number : number,
    negatives,
    ...(currency ? { currency } : {}),
  };
}

/** Which character is the decimal point in these values. */
function decimalPoint(values: string[]): "." | "," {
  let dotDecimal = 0,
    commaDecimal = 0;
  for (const raw of values) {
    const value = clean(raw).replace(CURRENCY, "").replace(/\s/g, "");
    const comma = value.lastIndexOf(","),
      dot = value.lastIndexOf(".");
    if (comma < 0 && dot < 0) continue;
    // Whichever comes last is the decimal point, when both are there.
    if (comma >= 0 && dot >= 0) {
      if (comma > dot) commaDecimal++;
      else dotDecimal++;
      continue;
    }
    // Only one of them: three digits after it means it groups thousands.
    const at = comma >= 0 ? comma : dot;
    const after = value.length - at - 1;
    const isComma = comma >= 0;
    if (after === 3) {
      if (isComma) dotDecimal++;
      else commaDecimal++;
    } else if (after > 0 && after !== 3) {
      if (isComma) commaDecimal++;
      else dotDecimal++;
    }
  }
  return commaDecimal > dotDecimal ? "," : ".";
}

/**
 * Which way round a column of dates is. One value with a first number
 * over twelve settles it for the whole column, which is why the column is
 * read together rather than a value at a time.
 */
export function dateOrderOf(values: string[]): {
  order: DateOrder;
  ambiguous: boolean;
} {
  let dayFirst = 0,
    monthFirst = 0,
    yearFirst = 0,
    both = 0;
  for (const value of values) {
    const parsed = dateParts(value);
    if (!parsed) continue;
    const [a, b] = parsed.parts;
    if (parsed.yearFirst) {
      yearFirst++;
      continue;
    }
    if (a > 12 && b <= 12) dayFirst++;
    else if (b > 12 && a <= 12) monthFirst++;
    else both++;
  }
  if (yearFirst > dayFirst && yearFirst > monthFirst)
    return { order: "ymd", ambiguous: false };
  if (dayFirst === 0 && monthFirst === 0)
    // Nothing in the column settles it. Day first is the world's way, and
    // the caller is told it could be read the other way.
    return { order: "dmy", ambiguous: both > 0 };
  return {
    order: dayFirst >= monthFirst ? "dmy" : "mdy",
    ambiguous: dayFirst > 0 && monthFirst > 0,
  };
}

/** A date as the workbook should hold it: 2026-04-15. */
export function dateIn(text: string, order: DateOrder): string | null {
  const value = clean(text);
  if (worded(value)) {
    const at = Date.parse(value);
    if (Number.isFinite(at)) return new Date(at).toISOString().slice(0, 10);
  }
  const parsed = dateParts(value);
  if (!parsed) return null;
  const [a, b, c] = parsed.parts;
  let day: number, month: number, year: number;
  if (parsed.yearFirst) [year, month, day] = [a, b, c];
  else if (order === "mdy") [month, day, year] = [a, b, c];
  else [day, month, year] = [a, b, c];
  if (year < 100) year += year < 70 ? 2000 : 1900;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // The day has to exist in that month: 31 April is not a date.
  const made = new Date(Date.UTC(year, month - 1, day));
  if (made.getUTCMonth() !== month - 1 || made.getUTCDate() !== day)
    return null;
  return made.toISOString().slice(0, 10);
}

const LEADING_ZERO = /^0\d+$/;
const LONG_DIGITS = /^\d{16,}$/;

/**
 * What a column is, read as a whole: its kind, how many values fit that
 * reading, and the ones that do not.
 */
export function readColumn(raw: string[]): Reading {
  const values = raw.map(clean);
  const filled = values.filter(Boolean);
  if (!filled.length)
    return { kind: "empty", fits: 0, filled: 0, strangers: [] };

  const strangersOf = (fits: (value: string) => boolean) => {
    const out: string[] = [];
    let count = 0;
    for (const value of filled)
      if (fits(value)) count++;
      else if (out.length < 5) out.push(value);
    return { count, out };
  };

  // Text that must stay text, whatever it looks like: a code with a
  // leading zero, or a number too long to hold without losing its end.
  const zeros = filled.filter((v) => LEADING_ZERO.test(v)).length;
  const longs = filled.filter((v) => LONG_DIGITS.test(v)).length;
  if (zeros + longs > filled.length * 0.3)
    return {
      kind: "id",
      fits: zeros + longs,
      filled: filled.length,
      strangers: [],
      why:
        zeros >= longs
          ? "these start with a zero, which a number would lose"
          : "these are too long to hold as numbers without losing their last digits",
    };

  // A column is what most of it is. Half is enough to name it, because a
  // column of amounts with a few "n/a" rows is still a column of amounts,
  // and naming the strangers is the useful part.
  const ENOUGH = 0.5;
  const dates = strangersOf((v) => !!dateParts(v) || worded(v));
  if (dates.count >= filled.length * ENOUGH) {
    const { order, ambiguous } = dateOrderOf(filled);
    return {
      kind: "date",
      fits: dates.count,
      filled: filled.length,
      strangers: dates.out,
      order,
      ambiguous,
    };
  }

  const decimal = decimalPoint(filled);
  const numbers = strangersOf((v) => moneyIn(v, decimal) !== null);
  if (numbers.count >= filled.length * ENOUGH) {
    const written = filled
      .map((v) => moneyIn(v, decimal))
      .filter((n): n is NonNullable<typeof n> => n !== null);
    const currency = written.find((n) => n.currency)?.currency;
    const negatives = written.find((n) => n.negatives)?.negatives;
    return {
      kind:
        currency || written.some((n) => n.negatives === "brackets")
          ? "money"
          : "number",
      fits: numbers.count,
      filled: filled.length,
      strangers: numbers.out,
      decimal,
      ...(negatives ? { negatives } : {}),
      ...(currency ? { currency } : {}),
    };
  }
  return {
    kind: "text",
    fits: filled.length,
    filled: filled.length,
    strangers: [],
  };
}

/** The separator a delimited file is written with. */
export function sniffDelimiter(text: string): "," | ";" | "\t" | "|" {
  const head = text.slice(0, 64_000);
  // A file may say outright, as some accounts packages do.
  const said = /^sep=(.)\r?\n/i.exec(head);
  if (said && [",", ";", "\t", "|"].includes(said[1]))
    return said[1] as "," | ";" | "\t" | "|";
  const lines = head
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, 20);
  if (!lines.length) return ",";
  let best: "," | ";" | "\t" | "|" = ",",
    bestScore = -1;
  for (const candidate of [",", ";", "\t", "|"] as const) {
    // Counted outside quotes, so a comma inside "Smith, John" does not
    // make a file comma separated when it is not.
    const counts = lines.map((line) => {
      let quoted = false,
        count = 0;
      for (const ch of line) {
        if (ch === '"') quoted = !quoted;
        else if (ch === candidate && !quoted) count++;
      }
      return count;
    });
    const first = counts[0];
    if (!first) continue;
    // The same number on every line is what a real separator looks like.
    const steady = counts.filter((n) => n === first).length / counts.length;
    const score = steady * 100 + Math.min(first, 40);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}
