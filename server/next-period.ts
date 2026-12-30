import type { Model } from "@ironcalc/wasm";
import { cellRef, columnName } from "./calculation.js";
import { MAX_COLS, populated } from "./files.js";
import { ID_HEADING } from "./sync.js";
import { wordsValue } from "./amount-words.js";
import type { WorkbookMap } from "./workbook-map.js";

/**
 * What changes when a workbook moves to its next period, worked out from
 * the workbook itself so an agent can propose next month's version without
 * reading every sheet first. Nothing here knows what the workbook is for:
 * a bill, a payroll, a rent roll or a stock sheet all move the same way.
 *
 * - Period labels: typed text naming a month and year ("MONTH: JULY'2026",
 *   "Salary for Mar 2026"), a quarter ("Q3 2026") or a labelled date
 *   ("Invoice date: 01.08.26"), each with its next value in the same style.
 *   Whether dates are day first or month first comes from the workbook's
 *   own dates, never from where the code was written.
 * - Entries: with the owner's previous workbook to compare, the tables
 *   whose typed rows changed between the two are this period's entries, to
 *   be cleared; tables that stayed the same are the template and stay.
 * - Other cells that changed last time, such as an invoice number or an
 *   amount in words: the agent asks or works them out, never guesses.
 */
export type NextPeriod = {
  labels: { cell: string; now: string; next: string }[];
  entries: { range: string; typed: number }[];
  changedLastTime: {
    cell: string;
    now: string;
    before: string;
    amountInWords?: boolean;
  }[];
  comparedWith: string | null;
};
export type DateOrder = "day-first" | "month-first";

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const MONTH =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(\s*['’.,-]?\s*)(\d{4}|\d{2})\b/i;
const QUARTER = /\b(Q)([1-4])(\s*['’.,-]?\s*)(\d{4}|\d{2})\b/i;
const DATE = /\b(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})\b/;

function cased(word: string, like: string) {
  if (like === like.toUpperCase()) return word.toUpperCase();
  if (like[0] === like[0].toUpperCase())
    return word[0].toUpperCase() + word.slice(1);
  return word;
}
const nextYear = (year: string, add: number) => {
  const y = Number(year) + add;
  return year.length === 2 ? String(y % 100).padStart(2, "0") : String(y);
};

/** The same text one period on, or null when it names no period. */
export function advance(
  text: string,
  order: DateOrder = "day-first",
): string | null {
  const quarter = QUARTER.exec(text);
  if (quarter) {
    const [whole, q, n, gap, year] = quarter;
    const next = (Number(n) % 4) + 1;
    return text.replace(
      whole,
      `${q}${next}${gap}${nextYear(year, next === 1 ? 1 : 0)}`,
    );
  }
  const month = MONTH.exec(text);
  if (month) {
    const [whole, name, gap, year] = month;
    const index = MONTHS.findIndex((m) =>
      m.startsWith(name.toLowerCase().slice(0, 3)),
    );
    const nextIndex = (index + 1) % 12;
    const full = MONTHS[nextIndex];
    // The original's form: "Jul" and "Sept" stay short, "July" stays full.
    const word = MONTHS.includes(name.toLowerCase()) ? full : full.slice(0, 3);
    return text.replace(
      whole,
      `${cased(word, name)}${gap}${nextYear(year, nextIndex === 0 ? 1 : 0)}`,
    );
  }
  // A labelled date ("Invoice date: 01.08.26"), never a bare one: bare
  // dates in rows are entries.
  const date = DATE.exec(text);
  if (date && /[A-Za-z]{2,}/.test(text.replace(date[0], ""))) {
    const [whole, a, sep, b, year] = date;
    // A part over 12 can only be the day, whatever the workbook's habit.
    const dayFirst =
      Number(a) > 12 ? true : Number(b) > 12 ? false : order === "day-first";
    const day = Number(dayFirst ? a : b),
      month = Number(dayFirst ? b : a);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const nextMonth = (month % 12) + 1;
    const fullYear =
      (year.length === 2 ? 2000 : 0) + Number(year) + (nextMonth === 1 ? 1 : 0);
    const last = new Date(Date.UTC(fullYear, nextMonth, 0)).getUTCDate();
    const dayText = String(Math.min(day, last)).padStart(
      (dayFirst ? a : b).length,
      "0",
    );
    const monthText = String(nextMonth).padStart(
      (dayFirst ? b : a).length,
      "0",
    );
    const y =
      year.length === 2
        ? String(fullYear % 100).padStart(2, "0")
        : String(fullYear);
    return text.replace(
      whole,
      dayFirst
        ? `${dayText}${sep}${monthText}${sep}${y}`
        : `${monthText}${sep}${dayText}${sep}${y}`,
    );
  }
  return null;
}

/**
 * How this workbook writes dates. A date that can only be read one way
 * (31/01 or 01/31) decides. Failing that, a labelled date that moved since
 * last period shows which part is the month. Failing that, day first.
 */
export function dateOrder(
  values: Iterable<string>,
  moved: [now: string, before: string][] = [],
): DateOrder {
  let dayFirst = 0,
    monthFirst = 0;
  for (const value of values) {
    const d = DATE.exec(value);
    if (!d) continue;
    if (Number(d[1]) > 12 && Number(d[3]) <= 12) dayFirst++;
    else if (Number(d[3]) > 12 && Number(d[1]) <= 12) monthFirst++;
  }
  if (dayFirst !== monthFirst)
    return dayFirst > monthFirst ? "day-first" : "month-first";
  for (const [now, before] of moved) {
    const a = DATE.exec(now),
      b = DATE.exec(before);
    if (!a || !b) continue;
    if (a[1] === b[1] && a[3] !== b[3]) return "day-first";
    if (a[3] === b[3] && a[1] !== b[1]) return "month-first";
  }
  return "day-first";
}

type Table = {
  sheet: string;
  top: number;
  bottom: number;
  right: number;
  /** Written into by a connected account rather than typed by the owner. */
  fed: boolean;
};

/**
 * Each sheet's table body: the rows under its header, down to its first
 * total, or to the last row when the sheet has no total (a ledger).
 */
function bodies(map: WorkbookMap, fed: Set<string>): Table[] {
  return map.sheets.flatMap((sheet) => {
    if (sheet.headerRow === null) return [];
    // A total row adds a column up to itself; a SUM across its own row (a
    // row total, like marks added across subjects) does not end the table.
    const below = sheet.totals
      .map((t) => {
        const row = Number(/(\d+)$/.exec(t.cell)?.[1]);
        const col = /!\$?([A-Z]+)\$?\d+$/.exec(t.cell)?.[1];
        const range = /\(\s*\$?([A-Z]+)\$?(\d+)\s*:\s*\$?([A-Z]+)\$?(\d+)/.exec(
          t.formula,
        );
        const vertical =
          !!range &&
          range[1] === range[3] &&
          range[1] === col &&
          Number(range[4]) < row;
        return vertical ? row : 0;
      })
      .filter((row) => row > sheet.headerRow! + 1);
    const bottom = below.length
      ? below.reduce((a, b) => (b < a ? b : a)) - 1
      : sheet.rows;
    return bottom > sheet.headerRow
      ? [
          {
            sheet: sheet.name,
            top: sheet.headerRow + 1,
            bottom,
            right: sheet.columns,
            fed: fed.has(sheet.name),
          },
        ]
      : [];
  });
}

/**
 * Which sheets a connected account writes into, by the column it puts on
 * every row it brings. They are still tables, so their dates are not
 * mistaken for a period label somebody typed; they are simply never
 * offered for clearing.
 */
function fedSheets(m: Model, map: WorkbookMap) {
  const out = new Set<string>();
  m.getWorksheetsProperties().forEach((p, sh) => {
    const header =
      map.sheets.find((one) => one.name === p.name)?.headerRow ?? 1;
    for (let c = 1; c <= MAX_COLS; c++)
      if (m.getFormattedCellValue(sh, header, c).trim() === ID_HEADING) {
        out.add(p.name);
        break;
      }
  });
  return out;
}

/** Every typed cell of a workbook, as sheet -> "row:col" -> what was typed. */
function typedCells(m: Model) {
  const out = new Map<string, Map<string, string>>();
  m.getWorksheetsProperties().forEach((p, sh) => {
    const cells = new Map<string, string>();
    for (const c of populated(m, sh))
      // Formatted blanks are not entries.
      if (c.content.trim() && !c.content.startsWith("="))
        cells.set(`${c.row}:${c.col}`, c.content.replace(/^'/, ""));
    out.set(p.name, cells);
  });
  return out;
}

const brief = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 120);

export function nextPeriod(
  m: Model,
  map: WorkbookMap,
  previous?: { name: string; model: Model },
): NextPeriod {
  const tables = bodies(map, fedSheets(m, map));
  const tableOf = (sheet: string, row: number) =>
    tables.find((t) => t.sheet === sheet && row >= t.top && row <= t.bottom);
  const now = typedCells(m);
  const before = previous ? typedCells(previous.model) : null;
  const same = (sheet: string, key: string) =>
    (now.get(sheet)?.get(key) ?? "").trim() ===
    (before?.get(sheet)?.get(key) ?? "").trim();
  const ref = (sheet: string, key: string) => {
    const [row, col] = key.split(":").map(Number);
    return cellRef(sheet, row, col);
  };

  // Text outside the tables that names a period.
  const texts: { sheet: string; key: string; value: string }[] = [];
  for (const [sheet, cells] of now)
    for (const [key, value] of cells) {
      if (tableOf(sheet, Number(key.split(":")[0]))) continue;
      if (QUARTER.test(value) || MONTH.test(value) || DATE.test(value))
        texts.push({ sheet, key, value });
    }
  const moved: [string, string][] = before
    ? texts
        .filter((t) => !same(t.sheet, t.key))
        .map((t) => [t.value, before.get(t.sheet)?.get(t.key) ?? ""])
    : [];
  const order = dateOrder(
    [...now.values()].flatMap((cells) => [...cells.values()]),
    moved,
  );
  const labels: NextPeriod["labels"] = [];
  for (const t of texts) {
    if (labels.length >= 20) break;
    // Without last period's workbook, only month names and quarters count:
    // a labelled date may be an order's date that never moves. With it, a
    // label that did not change last time is not a period label.
    const skip = before
      ? same(t.sheet, t.key)
      : !QUARTER.test(t.value) && !MONTH.test(t.value);
    if (skip) continue;
    const next = advance(t.value, order);
    if (next && next !== t.value)
      labels.push({ cell: ref(t.sheet, t.key), now: brief(t.value), next });
  }
  if (!previous || !before)
    return { labels, entries: [], changedLastTime: [], comparedWith: null };

  // Entries are the columns of a table that change from period to period:
  // most of their typed cells differ from last time (dates, amounts, invoice
  // numbers). Columns that stay (employee names, item codes, a rate) are the
  // template, even when a few of their cells changed.
  const entries: NextPeriod["entries"] = [];
  for (const t of tables) {
    // A connected account's rows are not this period's entries, and
    // clearing them is not starting a new period. The account has moved
    // past them and will never send them again, so what is cleared here
    // leaves the books for good. It keeps filling the same sheet
    // whatever month it is.
    if (t.fed) continue;
    if (!before.has(t.sheet)) continue;
    const columns = new Map<
      number,
      { cells: number; changed: number; typed: number; values: Set<string> }
    >();
    const count = (key: string, isNow: boolean) => {
      const [row, col] = key.split(":").map(Number);
      if (row < t.top || row > t.bottom) return;
      const c = columns.get(col) ?? {
        cells: 0,
        changed: 0,
        typed: 0,
        values: new Set<string>(),
      };
      if (isNow) {
        c.typed++;
        c.values.add(now.get(t.sheet)!.get(key)!.trim());
      }
      // Each place counted once: from now, or from before when it is empty now.
      if (isNow || !now.get(t.sheet)?.has(key)) {
        c.cells++;
        if (!same(t.sheet, key)) c.changed++;
      }
      columns.set(col, c);
    };
    for (const key of now.get(t.sheet)?.keys() ?? []) count(key, true);
    for (const key of before.get(t.sheet)?.keys() ?? []) count(key, false);
    // Are the rows the same things as last time? A roster (the same
    // employees, items, students) keeps a column of unique names or codes;
    // a ledger's rows are new each period. In a roster only the columns that
    // mostly changed are entries; in a ledger every column that changed is,
    // even one of Yes and No that often lands on the same value.
    const roster = [...columns.values()].some(
      (c) =>
        c.typed >= 3 &&
        c.values.size / c.typed >= 0.9 &&
        c.changed / c.cells < 0.5,
    );
    const moves = (col: number) => {
      const c = columns.get(col);
      return (
        !!c &&
        c.typed > 0 &&
        (roster ? c.changed / c.cells >= 0.5 : c.changed > 0)
      );
    };
    // Neighbouring entry columns make one range; columns with nothing typed
    // (formulas, blanks) between them do not break it, since clearing keeps
    // formulas.
    let from = 0,
      to = 0,
      typed = 0;
    const flush = () => {
      if (from && entries.length < 12)
        entries.push({
          range: `${cellRef(t.sheet, t.top, from)}:${columnName(to)}${t.bottom}`,
          typed,
        });
      from = 0;
      typed = 0;
    };
    for (let col = 1; col <= t.right; col++) {
      if (moves(col)) {
        if (!from) from = col;
        to = col;
        typed += columns.get(col)!.typed;
      } else if ((columns.get(col)?.typed ?? 0) > 0) flush();
    }
    flush();
  }

  // Everything else that changed last time: ask, or work it out.
  const labelled = new Set(labels.map((l) => l.cell));
  const changedLastTime: NextPeriod["changedLastTime"] = [];
  for (const [sheet, cells] of now)
    for (const [key, value] of cells) {
      if (changedLastTime.length >= 12) break;
      const cell = ref(sheet, key);
      if (labelled.has(cell) || tableOf(sheet, Number(key.split(":")[0])))
        continue;
      if (!before.get(sheet)?.has(key) || same(sheet, key)) continue;
      changedLastTime.push({
        cell,
        now: brief(value),
        before: brief(before.get(sheet)?.get(key) ?? ""),
        ...(wordsValue(value) !== null ? { amountInWords: true } : {}),
      });
    }
  return { labels, entries, changedLastTime, comparedWith: previous.name };
}
