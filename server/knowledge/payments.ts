import type { Model } from "@ironcalc/wasm";
import { looksLikeBank, reader, reconcile, type Row } from "../reconcile.js";
import type { Gap, Noticed, Topic } from "./engine.js";

/**
 * Who pays this business, and what for.
 *
 * It learns from what was written beside a payment, in this workbook or an
 * older one, and what it wants to know is what the rest of them were.
 */

export type Books = {
  model: Model;
  /** Which file, to tell where something was seen. */
  name: string;
  today: string;
  /** A month that is signed off is not asked about. */
  settled?: (date: string) => boolean;
};

/** Who it came from, whatever date or number the bank put after the name. */
export const payer = (what: string) =>
  what
    .toLowerCase()
    .replace(/[^a-z\s&]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1)
    .join(" ")
    .trim();
const who = (row: Row) => row.party || row.description;
/** What was written there was a deposit's own number, not a description. */
const isReference = (said: string) => /\d/.test(said) && !/\s/.test(said);
const yearBefore = (day: string) =>
  `${Number(day.slice(0, 4)) - 1}${day.slice(4, 7)}-01`;

/** The payments nobody has explained, under who they came from. */
export function unplaced(books: Books): Map<string, Row[]> {
  const read = reader(books.model),
    bank = looksLikeBank(books.model, read),
    found = new Map<string, Row[]>();
  if (!bank.length) return found;
  const { arrivedUnexplained } = reconcile(
    books.model,
    { bank, since: yearBefore(books.today), until: books.today },
    read,
  );
  for (const row of arrivedUnexplained) {
    const from = payer(who(row));
    if (!from || books.settled?.(row.date)) continue;
    found.set(from, [...(found.get(from) ?? []), row]);
  }
  return found;
}

export const payments: Topic<Books> = {
  name: "payment",
  notice({ model, name, today }): Noticed[] {
    const read = reader(model);
    return looksLikeBank(model, read).flatMap((sheet) =>
      read
        .rows(sheet)
        .filter(
          (row) =>
            (row.net ?? row.gross ?? 0) > 0 &&
            row.settlesInto &&
            !isReference(row.settlesInto),
        )
        .map((row) => ({
          topic: "payment",
          subject: payer(who(row)),
          value: row.settlesInto,
          by: "file" as const,
          from: `${name}, ${row.date} ${row.id}`,
          at: row.date || today,
        })),
    );
  },
  gaps(books): Gap[] {
    return [...unplaced(books)].map(([subject, rows]) => ({
      topic: "payment",
      subject,
      weight: rows.reduce((sum, row) => sum + (row.net ?? row.gross ?? 0), 0),
    }));
  },
};
