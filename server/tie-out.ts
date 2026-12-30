import { cellRef, columnName, decode, encode, writing } from "./calculation.js";
import {
  aboutWhen,
  monthOf,
  reader,
  reconcile,
  type Confidence,
} from "./reconcile.js";
import { monthSummary } from "./month.js";
import { places } from "./feeds.js";
import { taxLook } from "./tax-checks.js";

/**
 * Filing the answer: the reconciliation, what the month came to, and
 * what the tax in it looks like, written into the workbook as one sheet
 * somebody can keep and send on.
 *
 * It lives apart from the reconciling itself because it needs the things
 * that are built on top of that, and a module cannot sit both above and
 * below its neighbours.
 */

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The reconciliation as a sheet in the workbook, which is where it
 * belongs. Everything else this product does ends up in the workbook;
 * a reconciliation that only exists while a panel is open is the one
 * piece of work that cannot be kept, sent to an accountant or looked at
 * again in a year, which is exactly what a reconciliation is for.
 *
 * Every amount on it is a formula pointing at the row it came from, not
 * a copy of it. That matters more than it sounds. A reconciliation
 * written as typed numbers is true at the moment it is written and
 * silently false ever after; written as references, a deposit that later
 * changes shows the new figure, the difference recomputes, and the sheet
 * visibly stops tying. It tells the truth without being asked again.
 *
 * What cannot be a formula is the judgment: which bank entry a deposit
 * is, and how sure that was. Those are words, and they are stated with
 * the grade they were given rather than flattened into a tick.
 */

export type TieOutPlan = {
  title: string;
  /** The sheets holding the bank's own entries. */
  bank: string[];
  /** The sheets holding takings and deposits, or empty for all others. */
  from: string[];
  /** The sheet it is written on. Made if it is not there; replaced from
   *  the top if it is, because a reconciliation of the same period
   *  supersedes the last one rather than accumulating beside it. Give
   *  each period its own sheet, or closing May erases April. */
  place: string;
  /** The month this covers, as YYYY-MM. Left out, everything there is. */
  period?: string;
  /** Who is answerable for it, and the day they said so. A
   *  reconciliation nobody signed is a calculation, not a statement. */
  by?: string;
  on?: string;
  /**
   * What was still unsettled at the moment this was signed, in the
   * words it was said in.
   *
   * This is the document that leaves the building. Somebody reading it
   * on the other end has no way to ask what was known and what was
   * assumed, and a sheet of figures with nothing beside them reads as a
   * sheet of figures that were all fine. A month signed with a feed
   * that stopped on the tenth is a real thing that happens, and it is
   * only dishonest if the paper does not say so.
   */
  open?: string[];
};

const HOW_SURE: Record<Confidence, string> = {
  stated: "You said so",
  certain: "Certain",
  likely: "Likely, needs you",
  none: "Nothing matches",
};

/** 31 characters, and none of the ones a sheet name may not hold. */
const asSheetName = (name: string) =>
  name
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Tie out";

export function planTieOut(bytes: string, plan: TieOutPlan) {
  const m = decode(bytes);
  try {
    const bank = plan.bank.filter(Boolean);
    if (!bank.length)
      throw new Error(
        "Say which sheet holds the bank's own entries. Without them there is nothing to tie to.",
      );
    const period = plan.period
      ? monthOf(plan.period)
      : { since: undefined, until: undefined };
    const read = reader(m);
    const out = reconcile(
      m,
      {
        bank,
        ...(plan.from.length ? { from: plan.from.filter(Boolean) } : {}),
        ...period,
      },
      read,
    );
    const covers = aboutWhen(period.since, period.until);
    // No deposits is not the same as nothing to say. A business with
    // only a bank account never has a deposit from a card processor to
    // tie, and still closes its months; what it needs written down is
    // that the period was looked at and what was in it. Only a period
    // with nothing in it at all has nothing to record.
    const anything =
      out.ties.length + out.arrivedUnexplained.length + out.otherBankEntries;
    if (!anything)
      throw new Error(
        `There is nothing in ${covers} to write down: no deposits, and nothing on the bank.`,
      );

    const wanted = asSheetName(plan.place || plan.title);
    const props = m.getWorksheetsProperties();
    let sheet = props.findIndex((p) => norm(p.name) === norm(wanted));
    const made = sheet < 0;
    if (made) {
      m.newSheet();
      sheet = m.getWorksheetsProperties().length - 1;
      m.renameSheet(sheet, wanted);
    }
    const name = m.getWorksheetsProperties()[sheet].name;

    // What money this is in, taken from the bank, because a bank account
    // has one currency and this document is written against it. The
    // headings say it, so the sheet still means something once it is out
    // of the app and on somebody else's desk.
    const unit =
      bank
        .flatMap((sheetName) => read.rows(sheetName))
        .map((row) => (row.currency || "").trim().toUpperCase())
        .find(Boolean) ?? "";
    const inUnit = unit ? ` (${unit})` : "";
    const HEAD = [
      "Deposit on",
      "Deposit",
      `Amount${inUnit}`,
      "Found on the bank",
      "Bank entry",
      `Bank amount${inUnit}`,
      `Difference${inUnit}`,
      "How sure",
      "Sales in it",
      "Why",
    ];
    // Two decimal places on yen invents a hundredth of a yen; on a dinar
    // it drops a digit. What a currency counts in is not a preference.
    const FIGURE = places(unit) ? `#,##0.${"0".repeat(places(unit))}` : "#,##0";
    writing(m, () => {
      if (!made) {
        // A reconciliation replaces the last one rather than being laid
        // on top of it, where two answers would sit half over each other.
        for (const column of Array.from(
          { length: HEAD.length },
          (_, i) => i + 1,
        ))
          for (const row of m.getRowsWithData(sheet, column))
            m.setUserInput(sheet, row, column, "");
      }
      const put = (row: number, col: number, value: string) =>
        m.setUserInput(sheet, row, col, value);

      put(1, 1, (plan.title || `Tie out, ${covers}`).slice(0, 120));
      put(
        2,
        1,
        `${covers}. Deposits tied to ${bank.join(", ")}. Every amount below points at the row it came from, so this stays true as those rows change.`,
      );
      // Who is answerable. A reconciliation nobody signed is a
      // calculation; a name and a date make it a statement.
      if (plan.by)
        put(
          3,
          1,
          `Reconciled by ${plan.by}${plan.on ? ` on ${plan.on}` : ""}.`,
        );
      m.updateRangeStyle(
        { sheet, row: 1, column: 1, width: 1, height: 1 },
        "font.b",
        "true",
      );

      const header = 4;
      HEAD.forEach((heading, i) => put(header, i + 1, heading));
      m.updateRangeStyle(
        { sheet, row: header, column: 1, width: HEAD.length, height: 1 },
        "font.b",
        "true",
      );

      let row = header;
      if (!out.ties.length) {
        row++;
        put(
          row,
          1,
          "Nothing here sends deposits, so there was nothing to tie.",
        );
      }
      for (const tie of out.ties) {
        row++;
        const bankRow = tie.bank;
        put(row, 1, tie.settlement.date);
        put(row, 2, `'${tie.settlement.id}`);
        // Pointing, not copying: this is the whole reason it stays true.
        put(
          row,
          3,
          tie.settlement.amountAt ? `=${tie.settlement.amountAt}` : "",
        );
        put(row, 4, bankRow ? bankRow.date : "");
        put(row, 5, bankRow ? bankRow.description.slice(0, 120) : "");
        put(row, 6, bankRow?.amountAt ? `=${bankRow.amountAt}` : "");
        put(
          row,
          7,
          bankRow?.amountAt && tie.settlement.amountAt
            ? `=${columnName(6)}${row}-${columnName(3)}${row}`
            : "",
        );
        put(row, 8, HOW_SURE[tie.confidence]);
        put(row, 9, String(tie.covers.count));
        put(row, 10, tie.why.slice(0, 200));
      }
      const last = row;
      row++;
      put(row, 2, "In total");
      for (const col of [3, 6, 7])
        put(
          row,
          col,
          `=SUM(${columnName(col)}${header + 1}:${columnName(col)}${last})`,
        );
      m.updateRangeStyle(
        { sheet, row, column: 1, width: HEAD.length, height: 1 },
        "font.b",
        "true",
      );
      const totals = row;

      // What arrived that none of this explains. Money in, because a
      // supplier being paid is not a mystery and listing it would bury
      // the ones that are.
      let mysteries = 0;
      if (out.arrivedUnexplained.length) {
        row += 2;
        put(row, 1, "Arrived with nothing here to explain it");
        m.updateRangeStyle(
          { sheet, row, column: 1, width: HEAD.length, height: 1 },
          "font.b",
          "true",
        );
        row++;
        ["On", "Entry", "Who", `Amount${inUnit}`].forEach((heading, i) =>
          put(row, i + 1, heading),
        );
        m.updateRangeStyle(
          { sheet, row, column: 1, width: 4, height: 1 },
          "font.b",
          "true",
        );
        for (const entry of out.arrivedUnexplained) {
          row++;
          mysteries++;
          put(row, 1, entry.date);
          put(row, 2, entry.description.slice(0, 120));
          put(row, 3, entry.party.slice(0, 80));
          put(row, 4, entry.amountAt ? `=${entry.amountAt}` : "");
        }
      }

      // What it comes to, in words, so the sheet says its own verdict.
      row += 2;
      out.said.forEach((line, i) => put(row + i, 1, line));
      row += out.said.length;

      // And the two things its reader most wants that the matching does
      // not say: what the month came to, and what the tax in it looks
      // like. A reconciliation without them makes somebody open the app
      // to find out, which defeats sending it.
      const bold = (at: number) =>
        m.updateRangeStyle(
          { sheet, row: at, column: 1, width: HEAD.length, height: 1 },
          "font.b",
          "true",
        );
      if (plan.period) {
        try {
          const came = monthSummary(m, plan.period, { bank }, read);
          if (came.bank || came.takings) {
            row += 2;
            put(row, 1, `What ${covers} came to`);
            bold(row);
            for (const line of came.says) put(++row, 1, line);
            put(++row, 1, came.caveat);
          }
        } catch {
          // A figure that cannot be worked out is left out, not guessed.
        }
        if (plan.open?.length) {
          row += 2;
          put(row, 1, `Still unsettled when this was signed`);
          bold(row);
          for (const one of plan.open.slice(0, 20)) put(++row, 1, one);
          if (plan.open.length > 20)
            put(
              ++row,
              1,
              `and ${plan.open.length - 20} more, which are on the screen this was signed from.`,
            );
        }
        try {
          const tax = taxLook(m, plan.period, { bank }, read);
          if (tax.notes.length) {
            row += 2;
            put(row, 1, `About the tax in ${covers}`);
            bold(row);
            for (const note of tax.notes) put(++row, 1, note.says);
            put(++row, 1, tax.caveat);
          }
        } catch {
          // As above.
        }
      }

      for (const col of [3, 6, 7])
        m.updateRangeStyle(
          {
            sheet,
            row: header + 1,
            column: col,
            width: 1,
            height: Math.max(1, totals - header),
          },
          "num_fmt",
          FIGURE,
        );
      if (mysteries)
        m.updateRangeStyle(
          {
            sheet,
            row: totals + 4,
            column: 4,
            width: 1,
            height: mysteries,
          },
          "num_fmt",
          FIGURE,
        );
      // Wide enough to read. This is a document somebody keeps and sends
      // on, so a description cut off at "SQUARE IN" would defeat the point
      // of writing it down at all.
      const WIDTHS = [95, 110, 95, 110, 210, 95, 95, 115, 80, 340];
      WIDTHS.forEach((width, i) =>
        m.setColumnsWidth(sheet, i + 1, i + 1, width),
      );
      m.setFrozenRowsCount(sheet, header);
    });

    return {
      title: (plan.title || `Tie out, ${covers}`).trim(),
      covers,
      sheet: name,
      newSheet: made,
      deposits: out.ties.length,
      tied: out.ties.filter(
        (tie) => tie.confidence === "certain" || tie.confidence === "stated",
      ).length,
      needsADecision: out.ties.filter(
        (tie) => tie.confidence === "likely" || tie.confidence === "none",
      ).length,
      unexplained: out.arrivedUnexplained.length,
      said: out.said,
      range: `${cellRef(name, 4, 1)}:${columnName(HEAD.length)}${4 + out.ties.length + 1}`,
      /** The rows it rests on, for citing. */
      read: [
        ...out.ties.slice(0, 6).map((tie) => tie.settlement.amountAt),
        ...out.ties
          .slice(0, 6)
          .map((tie) => tie.bank?.amountAt ?? "")
          .filter(Boolean),
      ].filter(Boolean),
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
