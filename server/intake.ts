import { Model } from "./calculation.js";
import { readOfx, type Statement } from "./statements.js";
import {
  dateIn,
  dateOrderOf,
  moneyIn,
  readColumn,
  sniffDelimiter,
} from "./reading.js";
import { identify, land, type Canonical } from "./sources.js";

/**
 * Taking a file in as what it is rather than as text. A CSV out of a till
 * or a card processor arrives as characters, and whether the workbook
 * ends up able to add it up is decided here, once, for the whole column:
 * 15/04/2026 typed into this engine is text, not a date, because it reads
 * months first, so a date is written the one way that always lands,
 * yyyy-mm-dd, and an amount is written as the number it means rather than
 * as the currency-signed, comma-grouped, bracket-negative string the
 * provider printed.
 *
 * What the file said is never thrown away: a column nothing understood is
 * still written, as text, and the reading of every column is reported so
 * the owner can see what was decided on their behalf.
 */

export type Intake = {
  provider: string;
  report: string;
  grain: string;
  sheet: string;
  rows: number;
  /** What each column was read as, and how much of it fitted. */
  columns: {
    header: string;
    as: Canonical | "";
    reading: string;
    fits: string;
  }[];
  /** Columns no profile claimed, which are still in the sheet. */
  unclaimed: string[];
  /** Rows where the file's own arithmetic does not hold. */
  disagrees: { row: number; why: string }[];
  notes: string[];
};

const MAX_ROWS = 20000,
  MAX_COLS = 60;

/** A sheet name the workbook will accept. */
const sheetName = (name: string) =>
  name
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Sheet1";

/**
 * The rows of a delimited file. Quotes, doubled quotes inside them and
 * newlines within a field are all part of the format, so this is a reader
 * rather than a split.
 */
export function readDelimited(text: string, delimiter = sniffDelimiter(text)) {
  const body = text.replace(/^\ufeff/, "").replace(/^sep=.\r?\n/i, "");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

/** Text a workbook must not mistake for a formula or a command. */
const safeText = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

/**
 * A file landed as a workbook: the columns typed the way the column as a
 * whole reads, the headings frozen, and a report of every decision.
 */
export function intakeDelimited(text: string, name: string) {
  const all = readDelimited(text);
  if (!all.length) throw new Error("That file holds no rows.");
  const headers = (all[0] ?? []).map(
    (header, i) => header.trim() || `Column ${i + 1}`,
  );
  const body = all.slice(1, MAX_ROWS + 1);
  if (headers.length > MAX_COLS)
    throw new Error(
      `That file has ${headers.length} columns; ${MAX_COLS} is the most a workbook here holds.`,
    );
  const identified = identify(headers);
  const landed = land(headers, body, identified);
  const title = sheetName(
    identified.known
      ? `${identified.known.provider} ${identified.known.report}`
      : name.replace(/\.[^.]+$/, ""),
  );

  const m = new Model(name.slice(0, 80) || "Imported", "en", "UTC", "en");
  m.renameSheet(0, title);
  m.pauseEvaluation();
  try {
    headers.forEach((header, col) =>
      m.setUserInput(0, 1, col + 1, safeText(header)),
    );
    // Every column is read as a whole: one value settles the rest.
    const readings = headers.map((_, col) => {
      const values = body.map((row) => (row[col] ?? "").trim());
      const reading = readColumn(values);
      const order = reading.kind === "date" ? dateOrderOf(values).order : "dmy";
      return { reading, order, values };
    });
    readings.forEach(({ reading, order, values }, col) => {
      values.forEach((value, i) => {
        const row = i + 2;
        if (!value) return;
        if (reading.kind === "date") {
          // The one way this engine always reads as a date.
          const iso = dateIn(value, order);
          m.setUserInput(0, row, col + 1, iso ?? safeText(value));
          return;
        }
        if (reading.kind === "number" || reading.kind === "money") {
          const number = moneyIn(value, reading.decimal ?? ".");
          m.setUserInput(
            0,
            row,
            col + 1,
            number ? String(number.value) : safeText(value),
          );
          return;
        }
        // An id keeps its zeros, and anything else stays as it came.
        m.setUserInput(
          0,
          row,
          col + 1,
          reading.kind === "id" ? `'${value}` : safeText(value),
        );
      });
      if (reading.kind === "money")
        m.updateRangeStyle(
          {
            sheet: 0,
            row: 2,
            column: col + 1,
            width: 1,
            height: Math.max(1, values.length),
          },
          "num_fmt",
          "#,##0.00",
        );
    });
    m.updateRangeStyle(
      { sheet: 0, row: 1, column: 1, width: headers.length, height: 1 },
      "font.b",
      "true",
    );
  } finally {
    m.resumeEvaluation();
    m.evaluate();
  }
  m.setFrozenRowsCount(0, 1);

  const notes: string[] = [];
  if (!identified.known)
    notes.push(
      "No profile matched this file, so its columns were read by their names.",
    );
  if (landed.unclaimed.length)
    notes.push(
      `Kept as they came: ${landed.unclaimed.slice(0, 8).join(", ")}${landed.unclaimed.length > 8 ? ` and ${landed.unclaimed.length - 8} more` : ""}.`,
    );
  if (landed.disagrees.length)
    notes.push(
      `${landed.disagrees.length} ${landed.disagrees.length === 1 ? "row does" : "rows do"} not add up the way the file states.`,
    );
  return {
    model: m,
    intake: {
      provider: landed.provider,
      report: landed.report,
      grain: landed.grain,
      sheet: title,
      rows: body.length,
      columns: landed.columns,
      unclaimed: landed.unclaimed,
      disagrees: landed.disagrees,
      notes,
    } satisfies Intake,
  };
}

const STATEMENT_HEADERS = [
  "Date",
  "Description",
  "Memo",
  "Type",
  "Cheque",
  "Amount",
  // The file says what money it is in, and a column of figures with no
  // unit on it is a different claim from one with.
  "Currency",
  "Entry id",
];

/** A bank statement landed as a workbook: one sheet for each account. */
export function intakeOfx(text: string, name: string) {
  const read = readOfx(text);
  const first = read.statements[0];
  const m = new Model(name.slice(0, 80) || "Statement", "en", "UTC", "en");
  m.pauseEvaluation();
  const sheets: string[] = [];
  try {
    read.statements.forEach((statement: Statement, index) => {
      if (index > 0) m.newSheet();
      const title = sheetName(
        statement.account
          ? `${statement.accountType || "Account"} ${statement.account}`
          : `Statement ${index + 1}`,
      );
      m.renameSheet(index, title);
      sheets.push(title);
      STATEMENT_HEADERS.forEach((header, col) =>
        m.setUserInput(index, 1, col + 1, header),
      );
      statement.lines.forEach((line, i) => {
        const row = i + 2;
        m.setUserInput(index, row, 1, line.posted);
        m.setUserInput(index, row, 2, safeText(line.description));
        m.setUserInput(index, row, 3, safeText(line.memo));
        m.setUserInput(index, row, 4, safeText(line.kind));
        if (line.cheque) m.setUserInput(index, row, 5, `'${line.cheque}`);
        m.setUserInput(index, row, 6, String(line.amount));
        if (statement.currency)
          m.setUserInput(index, row, 7, statement.currency);
        if (line.id) m.setUserInput(index, row, 8, `'${line.id}`);
      });
      const last = statement.lines.length + 1;
      if (statement.lines.length) {
        m.setUserInput(index, last + 1, 5, "Moved in this period");
        m.setUserInput(index, last + 1, 6, `=SUM(F2:F${last})`);
        if (statement.balance !== null) {
          m.setUserInput(index, last + 2, 5, "Balance the bank states");
          m.setUserInput(index, last + 2, 6, String(statement.balance));
        }
        m.updateRangeStyle(
          { sheet: index, row: last + 1, column: 5, width: 2, height: 2 },
          "font.b",
          "true",
        );
      }
      // Every amount on the sheet reads as money, the total and the
      // bank's own balance included.
      m.updateRangeStyle(
        {
          sheet: index,
          row: 2,
          column: 6,
          width: 1,
          height: Math.max(1, last + 1),
        },
        "num_fmt",
        "#,##0.00",
      );
      m.updateRangeStyle(
        {
          sheet: index,
          row: 1,
          column: 1,
          width: STATEMENT_HEADERS.length,
          height: 1,
        },
        "font.b",
        "true",
      );
    });
  } finally {
    m.resumeEvaluation();
    m.evaluate();
  }
  read.statements.forEach((_, index) => m.setFrozenRowsCount(index, 1));

  const notes = [...read.notes];
  if (first?.from && first?.to)
    notes.unshift(`${first.from} to ${first.to}, as the file states.`);
  if (first?.institution) notes.unshift(`From ${first.institution}.`);
  return {
    model: m,
    intake: {
      provider: first?.institution || "Bank",
      report: read.format === "ofx-xml" ? "Statement (OFX)" : "Statement (OFX)",
      grain: "one entry",
      sheet: sheets[0] ?? "Statement",
      rows: read.statements.reduce((sum, s) => sum + s.lines.length, 0),
      columns: STATEMENT_HEADERS.map((header) => ({
        header,
        as:
          header === "Date"
            ? ("occurredAt" as Canonical)
            : header === "Amount"
              ? ("gross" as Canonical)
              : header === "Currency"
                ? ("currency" as Canonical)
                : header === "Entry id"
                  ? ("lineId" as Canonical)
                  : header === "Description"
                    ? ("description" as Canonical)
                    : "",
        reading:
          header === "Date" ? "date" : header === "Amount" ? "money" : "text",
        fits: "",
      })),
      unclaimed: [],
      disagrees: [],
      notes,
    } satisfies Intake,
  };
}

/** Whether a file looks like a bank's own statement download. */
export const isStatement = (name: string, text: string) =>
  /\.(ofx|qfx|qbo)$/i.test(name) || /<OFX>/i.test(text.slice(0, 4000));
