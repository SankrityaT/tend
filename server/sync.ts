import { Model, writing } from "./calculation.js";
import { removeRows } from "./sheet-lines.js";
import { MAX_COLS } from "./files.js";
import {
  isCopy,
  type Cursor,
  type Feed,
  type Feedline,
  type Wire,
} from "./feeds.js";
import { FeedError, places } from "./feeds.js";

/**
 * Putting what a feed brought into the sheet, again and again, without
 * the sheet slowly becoming wrong.
 *
 * Appending is the easy half and the dangerous one. A feed asked twice
 * hands over overlapping answers, a bank restates a pending payment at a
 * different amount once it settles, and a card processor fills in its fee
 * days after the sale. A workbook that only ever adds rows ends up
 * counting the same coffee three times, and nobody notices, because every
 * row in it looks perfectly reasonable.
 *
 * So a row belongs to the provider's own id for that record. A line whose
 * id is already on the sheet lands on the row it is already on and
 * overwrites what changed; a line whose id is new goes at the bottom; an
 * id the provider has taken back takes its row with it. Run this ten
 * times over the same window and the sheet is the same as after one.
 *
 * What the owner writes in their own columns is theirs. Only the columns
 * this brought are ever written, so a note typed beside a payment is
 * still beside it next month.
 */

/** The shape every feed lands in, in the order it reads best. */
export const HEADINGS = [
  "Date",
  "Time",
  "Reference",
  "Description",
  "Who",
  "Gross",
  "Tax",
  "Fee",
  "Net",
  "Currency",
  "Settles into",
  "Method",
  "Status",
] as const;
/** The column that makes all of this safe. Named plainly so that anyone
 *  looking at the sheet can see what it is for. */
export const ID_HEADING = "Feed id";

const HEADER_ROW = 1;

/**
 * Where a sheet keeps the id a feed gave each line, or zero.
 *
 * This one column is what makes asking a provider twice safe: it is how
 * a line already here is told from a new one. Change what is in it and
 * the next run recognises nothing, so every line it has ever brought
 * arrives again as if it were new. Take it away and the feed cannot
 * write to the sheet at all, and nothing that reads the sheet can see
 * a single row on it.
 *
 * So the things that offer to tidy, restructure or copy a workbook ask
 * here first, and leave this alone.
 */
export function feedIdColumn(m: Model, sheet: number): number {
  for (let c = 1; c <= MAX_COLS; c++)
    if (m.getFormattedCellValue(sheet, HEADER_ROW, c).trim() === ID_HEADING)
      return c;
  return 0;
}

/** How many of the rows in a band were brought in by a feed. */
export function feedLines(
  m: Model,
  sheet: number,
  top: number,
  bottom: number,
): number {
  const idColumn = feedIdColumn(m, sheet);
  if (!idColumn) return 0;
  return Array.from(m.getRowsWithData(sheet, idColumn)).filter(
    (row) => row > HEADER_ROW && row >= top && row <= bottom,
  ).length;
}
const MONEY = new Set(["Gross", "Tax", "Fee", "Net"]);
const DAYS = new Set(["Date", "Due"]);
const WRITTEN_DOWN = new Set(["Total", "Still owed"]);
/** Where an ordinary column would cut off what is usually in it. */
const WIDE: Record<string, number> = {
  What: 140,
  Who: 170,
  For: 230,
  Category: 130,
  Account: 150,
};

/**
 * Neighbouring rows that want the same number of decimal places, as
 * bands. A business with one currency has one band covering everything,
 * which is the single call this has always made; a sheet that mixes
 * yen and pounds gets one band each instead of one wrong format for
 * both.
 */
function runsOf(rows: Map<number, number>) {
  const out: { from: number; to: number; decimals: number }[] = [];
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    const decimals = rows.get(row)!;
    const last = out.at(-1);
    if (last && last.decimals === decimals && row === last.to + 1)
      last.to = row;
    else out.push({ from: row, to: row, decimals });
  }
  return out;
}

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
/** Text the workbook must not read as a formula, and codes it must not
 *  read as numbers and strip the front off. */
const safe = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
const asId = (value: string) => (value ? `'${value}` : "");

export type Merged = {
  sheet: string;
  added: number;
  /** Already there, and rewritten because something about it changed. */
  changed: number;
  /** Already there and identical: the proof that asking twice is safe. */
  again: number;
  gone: number;
  /** The lines that made a new row, those that changed one that was there,
   *  and the ids of the rows taken out. */
  fresh: Feedline[];
  restated: Feedline[];
  taken: string[];
  /** Things further learned about rows that have not arrived yet, which
   *  wait for the feed that owns them rather than landing half a row. */
  waiting: number;
  /** Refused because they would have changed a month somebody signed.
   *  Kept whole, so they can be applied if that month is opened again. */
  held: Held[];
  notes: string[];
};

/**
 * A line a closed month refused. What it was going to do matters as much
 * as what it was, because "the bank withdrew an entry you have signed
 * for" and "a fee arrived late" need different answers from a person.
 */
export type Held = {
  /** The month that refused it. */
  period: string;
  kind: "new" | "restated" | "annotation" | "withdrawal";
  lineId: string;
  sheet: string;
  row: number;
  says: string;
  /** The whole line, so opening the month again can apply it. */
  line: Feedline | null;
};

const indexOf = (m: Model, name: string) => {
  const props = m.getWorksheetsProperties();
  const found = props.findIndex((p) => norm(p.name) === norm(name));
  if (found >= 0) return found;
  m.newSheet();
  const made = m.getWorksheetsProperties().length - 1;
  m.renameSheet(made, name.slice(0, 31));
  return made;
};

/** What a line puts in each of the columns this writes. */
function cellsOf(line: Feedline): Map<string, string> {
  const out = new Map<string, string>();
  if (line.as) {
    for (const [heading, value] of line.as)
      out.set(
        heading,
        value === null || value === ""
          ? ""
          : typeof value === "number" ||
              (DAYS.has(heading) && ISO.test(value)) ||
              // Plain words. Anything the engine could take for a number, a
              // day or an answer is said to be text: the number on an invoice
              // is a name.
              (/^\p{L}[\p{L}\s,.&’()-]*$/u.test(value) &&
                !/^(true|false)$/i.test(value))
            ? String(value)
            : asId(value),
      );
    out.set(ID_HEADING, asId(line.lineId));
    return out;
  }
  out.set("Date", line.businessDate || line.occurredAt.slice(0, 10));
  // A time is text here on purpose: this engine reads a date and a time
  // together as neither, and the date column is the one that has to stay
  // a real date so it can be sorted, filtered and summed by month.
  out.set("Time", line.occurredAt.slice(11, 16));
  out.set("Reference", asId(line.reference));
  out.set("Description", safe(line.description));
  out.set("Who", safe(line.party));
  out.set("Gross", line.gross === null ? "" : String(line.gross));
  out.set("Tax", line.tax === null ? "" : String(line.tax));
  out.set("Fee", line.fee === null ? "" : String(line.fee));
  out.set("Net", line.net === null ? "" : String(line.net));
  out.set("Currency", line.currency);
  out.set("Settles into", asId(line.settlementId));
  out.set("Method", safe(line.tender));
  out.set("Status", safe(line.status));
  out.set(ID_HEADING, asId(line.lineId));
  for (const [key, value] of Object.entries(line.rest))
    if (key && value) out.set(key.slice(0, 60), safe(value));
  return out;
}

/**
 * Reading a cell past its number format.
 *
 * A format is meant to be cosmetic, and here it is not: this engine
 * returns a date cell's content as whatever its format displays, so
 * putting dd/mm/yyyy on a Date column turns 2026-04-10 into 10/04/2026,
 * which compares and sorts as a different day entirely. Anything whose
 * meaning must not depend on its appearance is read from a copy with the
 * formats taken off, where a date is the number it really is. The copy
 * is made only when some cell actually needs it, which is almost never,
 * because these sheets are written here in the one spelling that always
 * reads back.
 */
export const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Excel counts days from the 30th of December 1899. */
const EPOCH = Date.UTC(1899, 11, 30);
export const fromSerial = (serial: number) =>
  Number.isFinite(serial) && serial > 0 && serial < 2958466
    ? new Date(EPOCH + Math.floor(serial) * 86400_000)
        .toISOString()
        .slice(0, 10)
    : "";

/**
 * A copy of the workbook with the formats taken off, made once and only
 * if something asks for it, and stripped per sheet as each is asked
 * about. Annotations write across sheets, so a view that had only
 * undressed one of them would read the others through their formats
 * and quietly answer the wrong question.
 */
export function plainView(m: Model) {
  let copy: Model | null = null;
  let failed = false;
  const done = new Set<number>();
  return {
    of(sheet: number, last: number): Model | null {
      if (failed) return null;
      try {
        copy ??= Model.from_bytes(m.toBytes(), m.getLanguage());
        if (!done.has(sheet)) {
          done.add(sheet);
          copy.updateRangeStyle(
            {
              sheet,
              row: 1,
              column: 1,
              width: MAX_COLS,
              height: Math.max(1, last),
            },
            "num_fmt",
            "general",
          );
          copy.evaluate();
        }
        return copy;
      } catch {
        // Better a reading that may wear a format than no reading at all:
        // the caller finds out from the value, not from an exception.
        failed = true;
        return null;
      }
    },
    free() {
      copy?.free();
      copy = null;
    },
  };
}

/**
 * What a closed month refuses. Built from State by lockOf in closing.ts
 * and handed in, because this module is a pure function over a Model and
 * that is why it can be tested without a database.
 */
export type Lock = {
  /** The close standing over a day, or nothing. */
  on: (date: string) => { period: string; by: string } | null;
  /** True when anything at all is closed. A workbook with no closes pays
   *  nothing for any of this, not even a date read per row. */
  any: boolean;
};
export const noLock: Lock = { on: () => null, any: false };

/** A sheet as this writes to it: where its headings are and how far down
 *  it currently goes. */
type Place = {
  sheet: number;
  name: string;
  columns: Map<string, number>;
  width: number;
  idColumn: number;
  last: number;
};

/** What is already on a sheet, read by heading name so that a sheet the
 *  owner has rearranged still works. */
function layoutOf(
  m: Model,
  sheet: number,
  /** The headings a new one gets, or null to leave an empty one alone. */
  make: readonly string[] | null,
): Place | null {
  const name = m.getWorksheetsProperties()[sheet].name;
  const columns = new Map<string, number>();
  let width = 0;
  for (let c = 1; c <= MAX_COLS; c++) {
    const heading = m.getFormattedCellValue(sheet, HEADER_ROW, c).trim();
    if (heading) {
      if (!columns.has(norm(heading))) columns.set(norm(heading), c);
      width = c;
    }
  }
  if (!columns.size) {
    if (!make) return null;
    [...make, ID_HEADING].forEach((heading, i) => {
      m.setUserInput(sheet, HEADER_ROW, i + 1, heading);
      columns.set(norm(heading), i + 1);
    });
    width = make.length + 1;
    make.forEach((heading, i) => {
      const wide = WIDE[heading];
      if (wide && make !== HEADINGS)
        m.setColumnsWidth(sheet, i + 1, i + 1, wide);
    });
    m.updateRangeStyle(
      { sheet, row: HEADER_ROW, column: 1, width, height: 1 },
      "font.b",
      "true",
    );
  }
  const idColumn = columns.get(norm(ID_HEADING));
  if (!idColumn) return null;
  let last = HEADER_ROW;
  // Rows may run past the id column where the owner has written beside
  // them; new lines must go under those too rather than on top of them.
  for (let c = 1; c <= width; c++)
    for (const row of m.getRowsWithData(sheet, c)) if (row > last) last = row;
  return { sheet, name, columns, width, idColumn, last };
}

/** Where each id already sits on a sheet. */
function idsOn(m: Model, place: Place) {
  const where = new Map<string, number>();
  for (const row of m.getRowsWithData(place.sheet, place.idColumn)) {
    if (row <= HEADER_ROW) continue;
    const id = m.getFormattedCellValue(place.sheet, row, place.idColumn).trim();
    if (id) where.set(id, row);
  }
  return where;
}

/**
 * The sheet for one company's books: the one named after the service, unless
 * another company's are on it. The two on one sheet would read as one shop.
 */
export function sheetFor(
  m: Model,
  title: string,
  start: string,
  company: string,
) {
  const sheet = m
      .getWorksheetsProperties()
      .findIndex((one) => norm(one.name) === norm(title)),
    place = sheet < 0 ? null : layoutOf(m, sheet, null);
  if (
    !place ||
    [...idsOn(m, place).keys()].every(
      (id) => !isCopy(id) || id.startsWith(start),
    )
  )
    return title;
  return `${title} ${company.replace(/[[\]:*?/\\']/g, " ")}`
    .replace(/\s+/g, " ")
    .slice(0, 31)
    .trim();
}

/** Every line anywhere in the workbook that a feed brought, by id. */
export function linesHere(m: Model): Set<string> {
  const all = new Set<string>();
  for (let sheet = 0; sheet < m.getWorksheetsProperties().length; sheet++) {
    const place = layoutOf(m, sheet, null);
    if (place) for (const id of idsOn(m, place).keys()) all.add(id);
  }
  return all;
}

/**
 * The lines onto the sheet. Nothing else on the sheet is touched: not the
 * rows above, not a column the owner added, not a formula pointing here.
 *
 * A line that only annotates one somebody else brought is the exception:
 * it goes wherever that line already is, on whichever sheet, because
 * which deposit a sale settled into is a fact about the sale and belongs
 * on the sale's own row rather than on a second row of its own.
 */
export function mergeLines(
  m: Model,
  sheetName: string,
  lines: Feedline[],
  removed: string[] = [],
  /**
   * What the signed months refuse. Required on purpose, with no default:
   * this is the one place every automated write converges, and a caller
   * that could quietly omit the check is a caller that eventually does.
   * Tests and unattended-safe callers pass noLock, which greps.
   */
  lock: Lock = noLock,
): Merged {
  const notes: string[] = [];
  const held: Held[] = [];
  const homeSheet = indexOf(m, sheetName);
  const own = lines.find((line) => line.as)?.as?.map(([heading]) => heading);
  // They come one kind after another, and are read by the day.
  // The last word on each, first: the same one can come twice in a run, and
  // with another day on it the second time.
  if (own)
    lines = [
      ...new Map(lines.map((line) => [line.lineId, line])).values(),
    ].sort((a, b) => a.businessDate.localeCompare(b.businessDate));

  return writing(m, () => {
    const home = layoutOf(m, homeSheet, own ?? HEADINGS);
    if (!home)
      throw new Error(
        `The sheet ${m.getWorksheetsProperties()[homeSheet].name} has no ${ID_HEADING} column, so there is no way to tell a line that is already there from a new one. Rename the sheet or restore that column before syncing into it.`,
      );
    const here = idsOn(m, home);

    /** Every sheet that holds feed lines, read only when something
     *  arrives that belongs on one of them rather than here. */
    const across = new Map<string, { place: Place; row: number }>();
    let looked = false;
    const findAnywhere = (id: string) => {
      if (!looked) {
        looked = true;
        const sheets = m.getWorksheetsProperties().length;
        for (let sh = 0; sh < sheets; sh++) {
          const place = sh === home.sheet ? home : layoutOf(m, sh, null);
          if (!place) continue;
          for (const [known, row] of idsOn(m, place))
            if (!across.has(known)) across.set(known, { place, row });
        }
      }
      return across.get(id);
    };

    const column = (place: Place, heading: string) => {
      const found = place.columns.get(norm(heading));
      if (found) return found;
      if (place.width >= MAX_COLS) return 0;
      const made = ++place.width;
      m.setUserInput(place.sheet, HEADER_ROW, made, heading);
      m.updateRangeStyle(
        {
          sheet: place.sheet,
          row: HEADER_ROW,
          column: made,
          width: 1,
          height: 1,
        },
        "font.b",
        "true",
      );
      place.columns.set(norm(heading), made);
      return made;
    };

    // Made once, and only when some row's date turns out to be wearing
    // a format that hides which day it is.
    const view = plainView(m);

    /** The day a row is already sitting on, past its number format. */
    const dayOn = (place: Place, row: number) => {
      const col = place.columns.get(norm("Date"));
      if (!col) return "";
      const content = m.getCellContent(place.sheet, row, col).trim();
      if (!content || ISO.test(content)) return content;
      // Someone has formatted the column. The month a row is in must not
      // depend on how its date is displayed, so read the day itself.
      if (m.getCellType(place.sheet, row, col) !== 1) return content;
      const copy = view.of(place.sheet, Math.max(place.last, row));
      return copy
        ? fromSerial(Number(copy.getFormattedCellValue(place.sheet, row, col)))
        : content;
    };

    /**
     * One line onto one row: "same", "held" or "wrote".
     *
     * The obvious gate, refusing anything aimed at a closed month, would
     * be a disaster. Stripe re-reads its whole window every hour, so
     * every April row comes back every time; refusing them all would
     * manufacture thousands of held lines describing changes that are not
     * changes, and break the promise this module exists to keep, that
     * asking twice is free. So what would change is worked out first, and
     * only a line that really would change something is refused.
     */
    const write = (place: Place, row: number, line: Feedline) => {
      const want = cellsOf(line);
      // Both sides, and for different reasons. The stored day, because an
      // annotation carries no day of its own. The incoming day, because a
      // restatement can drag a row out of a signed month or drop one in.
      // Not where it is only written down: an invoice from a signed month is
      // paid in a later one, and nothing that was signed is worked out from it.
      const locks = lock.any && !isCopy(line.lineId);
      const was = locks ? dayOn(place, row) : "";
      const now = locks ? (want.get("Date") ?? "") : "";
      const shut = (was && lock.on(was)) || (now && lock.on(now)) || null;

      let differs = false;
      const puts: [number, string][] = [];
      for (const [heading, value] of want) {
        // A refused line must not leave a new column behind it, so the
        // column is only created once the write is known to be allowed.
        const col = shut
          ? (place.columns.get(norm(heading)) ?? 0)
          : column(place, heading);
        if (!col) {
          if (shut && value) differs = true;
          continue;
        }
        // Compared as the sheet holds it, so an unchanged line does not
        // count as a change and a changed one always does.
        const at = m.getCellContent(place.sheet, row, col);
        if (at === value) continue;
        // Nothing this brought is ever blanked by a later pull that
        // simply does not know: a fee that has not settled leaves what is
        // there alone rather than wiping what settled yesterday.
        // A record out of somebody's books comes whole, and what is no longer
        // on it was taken off.
        if (!value && at && !line.as) continue;
        puts.push([col, value]);
        differs = true;
      }
      if (!differs) return "same" as const;
      if (shut) {
        held.push({
          period: shut.period,
          kind: line.onlyWhereKnown ? "annotation" : "restated",
          lineId: line.lineId,
          sheet: place.name,
          row,
          says: line.onlyWhereKnown
            ? `More was learned about the line on row ${row} of ${place.name}, but ${shut.period} was signed off by ${shut.by} and this would have changed it.`
            : `The provider restated the line on row ${row} of ${place.name}, but ${shut.period} was signed off by ${shut.by} and this would have changed it.`,
          line,
        });
        return "held" as const;
      }
      for (const [col, value] of puts)
        m.setUserInput(place.sheet, row, col, value);
      return "wrote" as const;
    };

    const fresh: Feedline[] = [],
      restated: Feedline[] = [];
    let added = 0,
      changed = 0,
      again = 0,
      waiting = 0,
      dropped = 0;
    // Which rows were written, and what money each of them is in. The
    // currency matters because a number format is a claim about the
    // money: two decimal places on yen invents a hundredth of a yen that
    // does not exist, and one on a dinar drops a digit that does.
    const touched = new Map<Place, Map<number, number>>();
    const marks = (place: Place, row: number, currency: string) => {
      const rows = touched.get(place) ?? new Map<number, number>();
      rows.set(row, places(currency));
      touched.set(place, rows);
    };
    for (const line of lines) {
      if (!line.lineId) {
        dropped++;
        continue;
      }
      if (line.onlyWhereKnown) {
        // Something further learned about a row that belongs to another
        // feed. It waits rather than becoming a row that states almost
        // nothing; the feed that owns it will bring it along in its time.
        const found = findAnywhere(line.lineId);
        if (!found) {
          waiting++;
          continue;
        }
        const did = write(found.place, found.row, line);
        if (did === "wrote") {
          restated.push(line);
          marks(found.place, found.row, line.currency);
          changed++;
        } else if (did === "same") again++;
        continue;
      }
      const known = here.get(line.lineId);
      if (known === undefined) {
        // A line with a day inside a signed month, arriving now. The
        // classic case is a bank posting a transaction days late; it
        // would land at the bottom of the sheet and change a month that
        // has been signed for.
        const day = line.businessDate || line.occurredAt.slice(0, 10);
        const shut = lock.any && !isCopy(line.lineId) ? lock.on(day) : null;
        if (shut) {
          held.push({
            period: shut.period,
            kind: "new",
            lineId: line.lineId,
            sheet: home.name,
            row: 0,
            says: `A line dated ${day} arrived, but ${shut.period} was signed off by ${shut.by} and adding it would change what was signed.`,
            line,
          });
          continue;
        }
      }
      const row = known ?? home.last + 1;
      const did = write(home, row, line);
      if (did === "held") continue;
      if (did === "wrote") (known === undefined ? fresh : restated).push(line);
      if (known === undefined) {
        if (did === "wrote") {
          home.last = row;
          marks(home, row, line.currency);
          added++;
          here.set(line.lineId, row);
          across.set(line.lineId, { place: home, row });
        }
        continue;
      }
      if (did === "wrote") {
        marks(home, row, line.currency);
        changed++;
      } else again++;
    }
    if (dropped)
      notes.push(
        `${dropped} ${dropped === 1 ? "line had" : "lines had"} no id from the provider and could not be added safely, because there would be no way to recognise ${dropped === 1 ? "it" : "them"} next time.`,
      );

    // What the provider has taken back: usually a pending entry that has
    // now settled under a different id and amount. Leaving it would count
    // the same money twice, so the row goes.
    //
    // Unless the month has been signed for. Then the row stays exactly as
    // it was signed and nothing at all is written onto it, not even a
    // note saying the bank withdrew it: that would be an unattended write
    // into a signed month, and because what a month covers is marked by
    // its ids and amounts, a note would not move the mark and the change
    // would be invisible. Silent and unnoticeable is the one combination
    // this refuses outright. The withdrawal becomes something loud
    // instead. Deleting the row would be worse still: taking a row out
    // rewrites every formula in the workbook that pointed past it, and
    // the signed reconciliation sheet points at these very cells.
    const going: number[] = [],
      taken: string[] = [];
    for (const id of removed) {
      const row = here.get(id);
      if (row === undefined) continue;
      const shut = lock.any && !isCopy(id) ? lock.on(dayOn(home, row)) : null;
      if (shut) {
        held.push({
          period: shut.period,
          kind: "withdrawal",
          lineId: id,
          sheet: home.name,
          row,
          says: `The provider has taken back the line on row ${row} of ${home.name}, but ${shut.period} was signed off by ${shut.by}. The row has been left exactly as it was signed.`,
          line: null,
        });
        continue;
      }
      going.push(row);
      taken.push(id);
    }
    if (going.length) removeRows(m, home.sheet, going);

    // Only the rows actually written. Restyling the whole column would
    // reach into signed months to change three rows, and a number format
    // is not nothing: it is what a date or an amount reads back as.
    if (added + changed)
      for (const [place, rows] of touched)
        for (const heading of own ? WRITTEN_DOWN : MONEY) {
          const col = place.columns.get(norm(heading));
          if (!col) continue;
          // Runs of neighbouring rows that want the same format, which
          // in the ordinary single-currency case is one run of all of
          // them: the same single call this used to make.
          for (const run of runsOf(rows))
            m.updateRangeStyle(
              {
                sheet: place.sheet,
                row: run.from,
                column: col,
                width: 1,
                height: run.to - run.from + 1,
              },
              "num_fmt",
              run.decimals ? `#,##0.${"0".repeat(run.decimals)}` : "#,##0",
            );
        }
    if (added + changed + going.length)
      m.setFrozenRowsCount(home.sheet, HEADER_ROW);
    view.free();
    if (held.length) {
      const months = [...new Set(held.map((one) => one.period))].sort();
      notes.push(
        `${held.length} ${held.length === 1 ? "line was" : "lines were"} held back because ${months.length === 1 ? `${months[0]} has` : `${months.join(" and ")} have`} been signed off. Nothing was changed in ${months.length === 1 ? "it" : "them"}.`,
      );
    }
    return {
      sheet: home.name,
      added,
      changed,
      again,
      waiting,
      held,
      gone: going.length,
      fresh,
      restated,
      taken,
      notes,
    };
  });
}

/* -------------------------- going and asking ------------------------- */

export type Gathered = {
  lines: Feedline[];
  removed: string[];
  cursor: Cursor;
  /** Whether there is still more waiting, because a limit was reached. */
  more: boolean;
  pages: number;
  notes: string[];
  tell?: string;
};
export type Ran = Merged & { cursor: Cursor; more: boolean; pages: number };

/** How much one run will do before stopping and leaving the rest for the
 *  next one. A first connection to a busy shop could otherwise walk a
 *  year of history in one request. */
export const MAX_PAGES = 40;

/**
 * Asking from where it last got to, page by page, until the provider says
 * there is no more or enough has been done for one go. Nothing is written
 * here: going out to the network and changing the workbook are kept apart
 * so that a slow provider never holds the workbook open while everyone
 * else waits on it.
 */
export async function collectFeed(
  feed: Feed,
  credential: Record<string, string>,
  from: Cursor,
  wire: Wire,
  limit = MAX_PAGES,
): Promise<Gathered> {
  const lines: Feedline[] = [];
  const removed: string[] = [];
  const notes: string[] = [];
  // What this feed has to find out before it can start: asked once,
  // here, rather than once for every page it goes on to read.
  let facts: Record<string, string> = {};
  if (feed.ready) {
    const got = await feed.ready(credential, wire);
    facts = got.facts;
    for (const note of got.notes) if (!notes.includes(note)) notes.push(note);
  }
  let tell: string | undefined;
  let cursor = from,
    pages = 0,
    more = true;
  while (more && pages < limit) {
    const pull = await feed.pull(credential, cursor, wire, facts);
    lines.push(...pull.lines);
    removed.push(...(pull.removed ?? []));
    for (const note of pull.notes) if (!notes.includes(note)) notes.push(note);
    tell = pull.tell ?? tell;
    cursor = pull.cursor;
    more = pull.more;
    pages++;
    // A provider that says there is more but hands over nothing would
    // otherwise be asked the same question until the limit ran out.
    if (more && !pull.lines.length && !(pull.removed ?? []).length) break;
  }
  if (more)
    notes.push(
      `There is more still waiting. This run stopped after ${pages} ${pages === 1 ? "request" : "requests"} and the next one will carry on from here.`,
    );
  return { lines, removed, cursor, more, pages, notes, tell };
}

/**
 * One run of one connection against a workbook in hand. The cursor only
 * moves over ground that has actually been written, so stopping early,
 * failing halfway or being killed mid-run costs a repeat, never a gap.
 */
export async function runFeed(
  m: Model,
  feed: Feed,
  credential: Record<string, string>,
  from: Cursor,
  sheet: string,
  wire: Wire,
  limit = MAX_PAGES,
): Promise<Ran> {
  const got = await collectFeed(feed, credential, from, wire, limit);
  const merged = mergeLines(m, sheet, got.lines, got.removed);
  return {
    ...merged,
    notes: [...got.notes, ...merged.notes],
    cursor: got.cursor,
    more: got.more,
    pages: got.pages,
  };
}

/** The live wire, with the waiting and the timeout a shared service expects. */
export const web: Wire = async (url, init) => {
  const stop = AbortSignal.timeout(30_000);
  const response = await fetch(url, { ...init, signal: stop }).catch((e) => {
    throw new FeedError(
      e instanceof Error && e.name === "TimeoutError"
        ? "They did not answer within thirty seconds."
        : `Could not reach them: ${e instanceof Error ? e.message : String(e)}`,
      0,
      true,
    );
  });
  return response;
};
