import { z } from "zod";
import { decode, encode, cellRef, columnName, writing } from "./calculation.js";
import type { Model } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { breaksRules } from "./sheet-validation.js";
import { MAX_COLS } from "./files.js";
import { feedIdColumn } from "./sync.js";

/**
 * Tidying a column that came from somewhere else: spaces on the ends,
 * numbers that are really text, SHOUTING or lower case names, one field
 * holding two, and the blanks under a heading that only look filled in
 * because the eye carries the value down.
 *
 * This is Excel's TRIM, Text to Columns, and the numbers-stored-as-text
 * warning, which is the work people do by hand before a lookup or a total
 * can work at all. A formula is never touched: what it says is its own
 * business, and rewriting its text would change what it computes.
 */

export const cleanupSchema = z.object({
  title: z.string().min(1).max(80),
  steps: z
    .array(
      z.object({
        range: z.string().max(150),
        what: z.enum([
          /** Spaces on the ends and doubles in the middle. */
          "trim",
          /** Numbers kept as text, with their currency signs and commas. */
          "numbers",
          "upper",
          "lower",
          /** Each Word Capitalised. */
          "title",
          /** One field holding two, cut at a separator. */
          "split",
          /** Blanks under a value, filled with the value above them. */
          "fill_down",
        ]),
        /** What to cut at, for a split: "," ";" "-" "/" or "space". */
        separator: z.string().max(4),
        /** The first column the pieces go in, for a split. */
        into: z.string().max(3),
        /** How many pieces to keep, for a split. */
        parts: z.number().int().min(2).max(6),
      }),
    )
    .min(1)
    .max(6),
});
export type CleanupPlan = z.infer<typeof cleanupSchema>;

const MAX_CELLS = 50_000;
const SAMPLES = 4;

function rangeOf(text: string) {
  const [start, end = ""] = text.trim().split(":");
  const from = parseCell(start);
  if (!from) throw new Error(`${text} is not a range.`);
  const to = end
    ? parseCell(end.includes("!") ? end : `${start.split("!")[0]}!${end}`)
    : from;
  if (!to || to.sheet !== from.sheet)
    throw new Error(`${text} is not a range.`);
  const top = Math.min(from.row, to.row),
    bottom = Math.max(from.row, to.row),
    left = Math.min(from.col, to.col),
    right = Math.max(from.col, to.col);
  if (bottom > 20000 || right > MAX_COLS)
    throw new Error(`${text} is outside the supported size.`);
  return { sheet: from.sheet, top, bottom, left, right };
}

const sheetIndex = (m: Model, name: string) => {
  const found = m
    .getWorksheetsProperties()
    .findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
  if (found < 0) throw new Error(`There is no sheet called ${name}.`);
  return found;
};

const columnNumber = (letters: string) => {
  const text = letters.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(text)) return 0;
  return [...text].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
};

/** Spaces of every kind, including the one a web page pastes in. */
const tidy = (text: string) =>
  text
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The value without the engine's "this is text" mark. */
const bare = (content: string) =>
  content.startsWith("'") ? content.slice(1) : content;

/** A number written as text, or null when it is really text. */
export function numberIn(text: string) {
  const cleaned = tidy(bare(text))
    .replace(/[\u20b9$\u20ac\u00a3\u00a5]/g, "")
    .replace(/,/g, "")
    .replace(/\s/g, "");
  if (!cleaned) return null;
  // (1,200) and 1200- are both how a minus is written in reports.
  const negative = /^\(.*\)$/.test(cleaned) || /-$/.test(cleaned);
  const digits = cleaned.replace(/^\(|\)$|-$/g, "");
  if (!/^[-+]?\d*\.?\d+(?:e[-+]?\d+)?$/i.test(digits)) return null;
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  return negative && value > 0 ? -value : value;
}

const titled = (text: string) =>
  text.replace(
    /\p{L}[\p{L}\p{M}'’]*/gu,
    (word) => word[0].toUpperCase() + word.slice(1).toLowerCase(),
  );

const separatorOf = (text: string) => {
  const raw = text.trim();
  if (!raw || raw.toLowerCase() === "space") return " ";
  if (raw.toLowerCase() === "tab") return "\t";
  return raw;
};

/**
 * The tidying done on a copy: what each step changes, the first few
 * before and after, and what it left alone.
 */
export function planCleanup(bytes: string, plan: CleanupPlan) {
  const m = decode(bytes);
  try {
    let touched = 0;
    const steps = writing(m, () =>
      plan.steps.map((step) => {
        const r = rangeOf(step.range);
        const sheet = sheetIndex(m, r.sheet);
        const name = m.getWorksheetsProperties()[sheet].name;
        // The column a feed keeps its own ids in is left exactly as the
        // provider wrote it. Tidying it is not tidying: trimming or
        // recasing an id means the next run recognises none of them and
        // brings every line it has ever sent again, as new.
        const idColumn = feedIdColumn(m, sheet);
        if (idColumn && r.left <= idColumn && idColumn <= r.right)
          throw new Error(
            `${name} holds the ids a connected account gave its lines, in column ${columnName(idColumn)}, and they have to stay exactly as it wrote them. Tidy the other columns and leave that one out.`,
          );
        touched += (r.bottom - r.top + 1) * (r.right - r.left + 1);
        if (touched > MAX_CELLS)
          throw new Error(
            `Tidy at most ${MAX_CELLS.toLocaleString()} cells at a time.`,
          );
        const samples: { cell: string; before: string; after: string }[] = [];
        let changed = 0,
          formulas = 0;
        const rules = new Map<number, never[]>();
        const write = (
          row: number,
          col: number,
          value: string,
          was: string,
        ) => {
          const why = breaksRules(m, sheet, row, col, value, rules as never);
          if (why)
            throw new Error(
              `Tidying would break what the workbook allows. ${why}`,
            );
          m.setUserInput(sheet, row, col, value);
          changed++;
          if (samples.length < SAMPLES)
            samples.push({
              cell: cellRef(name, row, col),
              before: was,
              after: value,
            });
        };
        if (step.what === "split") {
          if (r.right !== r.left)
            throw new Error(
              `${step.range} is more than one column. A split reads one column and writes the pieces beside it.`,
            );
          const into = columnNumber(step.into);
          if (!into) throw new Error(`${step.into} is not a column letter.`);
          if (into + step.parts - 1 > MAX_COLS)
            throw new Error("The pieces would go past the last column.");
          if (into <= r.right && into + step.parts - 1 >= r.left)
            throw new Error(
              `The pieces would be written over ${step.range} itself. Put them in empty columns.`,
            );
          // Nothing is written over: the owner makes room, or names other
          // columns. Adding columns is its own proposal.
          for (let row = r.top; row <= r.bottom; row++)
            for (let col = into; col < into + step.parts; col++)
              if (m.getCellContent(sheet, row, col).trim())
                throw new Error(
                  `${cellRef(name, row, col)} already holds something. The pieces need ${step.parts} empty columns.`,
                );
          const cut = separatorOf(step.separator);
          for (let row = r.top; row <= r.bottom; row++) {
            const content = m.getCellContent(sheet, row, r.left);
            if (content.startsWith("=")) {
              formulas++;
              continue;
            }
            const value = tidy(bare(content));
            if (!value) continue;
            const pieces = value.split(cut).map((piece) => piece.trim());
            if (pieces.length < 2) continue;
            // The last column keeps whatever is left, so nothing is lost.
            const kept = pieces
              .slice(0, step.parts - 1)
              .concat(
                pieces
                  .slice(step.parts - 1)
                  .join(cut)
                  .trim(),
              )
              .filter((piece, i) => i < step.parts);
            kept.forEach((piece, i) => {
              if (piece) write(row, into + i, piece, "");
            });
            if (samples.length < SAMPLES)
              samples[samples.length - 1] = {
                cell: cellRef(name, row, r.left),
                before: value,
                after: kept.filter(Boolean).join(" | "),
              };
          }
          return {
            range: step.range,
            what: step.what,
            did: `split at ${cut === " " ? "each space" : `"${cut}"`} into ${columnName(into)} and the ${step.parts - 1} ${step.parts === 2 ? "column" : "columns"} after it`,
            changed,
            formulas,
            samples,
          };
        }
        if (step.what === "fill_down") {
          for (let col = r.left; col <= r.right; col++) {
            let above = "";
            for (let row = r.top; row <= r.bottom; row++) {
              const content = m.getCellContent(sheet, row, col);
              if (content.startsWith("=")) {
                formulas++;
                above = "";
                continue;
              }
              const value = content.trim();
              if (value) {
                above = value;
                continue;
              }
              // Only the blanks are filled, and only under something.
              if (above) write(row, col, above, "");
            }
          }
          return {
            range: step.range,
            what: step.what,
            did: "filled the blanks with the value above them",
            changed,
            formulas,
            samples,
          };
        }
        for (let row = r.top; row <= r.bottom; row++)
          for (let col = r.left; col <= r.right; col++) {
            const content = m.getCellContent(sheet, row, col);
            if (content.startsWith("=")) {
              formulas++;
              continue;
            }
            if (!content.trim()) continue;
            // Text kept as text carries a leading ' in the engine. It is a
            // mark, not part of the value: the value is tidied and the mark
            // put back, so a code like 00123 stays 00123 rather than 123.
            const marked = content.startsWith("'");
            const raw = bare(content);
            let next: string | null;
            if (step.what === "numbers") {
              const value = numberIn(content);
              // A cell the engine already holds as a number is left alone.
              next =
                value !== null && m.getCellType(sheet, row, col) !== 1
                  ? String(value)
                  : null;
            } else {
              const value = tidy(raw);
              const made =
                step.what === "trim"
                  ? value
                  : step.what === "upper"
                    ? value.toUpperCase()
                    : step.what === "lower"
                      ? value.toLowerCase()
                      : titled(value);
              next = made === raw ? null : marked ? `'${made}` : made;
            }
            if (next !== null) write(row, col, next, raw);
          }
        return {
          range: step.range,
          what: step.what,
          did:
            step.what === "numbers"
              ? "made the numbers kept as text into numbers"
              : step.what === "trim"
                ? "took the extra spaces out"
                : step.what === "upper"
                  ? "put the text in capitals"
                  : step.what === "lower"
                    ? "put the text in lower case"
                    : "capitalised each word",
          changed,
          formulas,
          samples,
        };
      }),
    );
    if (!steps.some((step) => step.changed))
      throw new Error(
        "Nothing in those cells needs tidying: they are already as asked for.",
      );
    return {
      title: plan.title.trim(),
      steps,
      changed: steps.reduce((sum, step) => sum + step.changed, 0),
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}
