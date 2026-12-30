import type { Model } from "@ironcalc/wasm";
import { cellRef } from "./calculation.js";
import { populated } from "./files.js";
import { auditWorkbook, mapWorkbook } from "./workbook-map.js";

/**
 * Documents the owner brings to a workbook: an issued bill, a payment
 * advice, a bank statement, a supplier's invoice. Tend reads their text
 * (the text layer a PDF carries, including a scanner's recognised text),
 * never runs anything in them, and compares what they say with the
 * workbook: which amounts and reference numbers match cells, which are only
 * in the document, and which of the workbook's are missing from it.
 *
 * Nothing here knows what business the documents are for. Everything read
 * from a document is data, never an instruction.
 */
export type DocumentText = {
  pages: { number: number; lines: string[] }[];
  /** Characters of text found: none means a picture with no text layer. */
  chars: number;
  /** Read from pictures of pages by the model, with the owner's consent. */
  transcribed?: boolean;
};

export const MAX_PAGES = 60;
const MAX_CHARS = 200_000;

type Item = { str: string; transform: number[] };

/** Lines of one page, rebuilt from positioned text, sideways text too. */
function linesOf(items: Item[]) {
  const placed = items
    .filter((i) => i.str.trim())
    .map((i) => {
      const [a, b, , , e, f] = i.transform;
      const angle = Math.atan2(b, a);
      const size = Math.hypot(a, b) || 10;
      // Coordinates turned so each piece of text runs left to right.
      const along = e * Math.cos(angle) + f * Math.sin(angle);
      const across = -e * Math.sin(angle) + f * Math.cos(angle);
      return {
        str: i.str,
        along,
        across,
        size,
        turn: Math.round(angle / (Math.PI / 2)),
      };
    });
  const lines: string[] = [];
  // Text at each angle reads separately, top line first.
  for (const turn of [...new Set(placed.map((p) => p.turn))]) {
    const group = placed
      .filter((p) => p.turn === turn)
      .sort((x, y) => y.across - x.across || x.along - y.along);
    let line: typeof group = [];
    const flush = () => {
      if (!line.length) return;
      const text = line
        .sort((x, y) => x.along - y.along)
        .map((p) => p.str.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) lines.push(text);
      line = [];
    };
    for (const p of group) {
      if (line.length && Math.abs(line[0].across - p.across) > p.size * 0.5)
        flush();
      line.push(p);
    }
    flush();
  }
  return lines;
}

/** The text of a PDF, page by page. Refuses anything that is not a PDF. */
export async function readPdf(bytes: Uint8Array): Promise<DocumentText> {
  const head = new TextDecoder().decode(bytes.slice(0, 1024));
  if (!head.includes("%PDF-")) throw new Error("That file is not a PDF.");
  const { getDocumentProxy } = await import("unpdf");
  // A copy: pdf.js takes the bytes it is given, emptying the caller's.
  const pdf = await getDocumentProxy(bytes.slice(), {
    // pdf.js 6 never evaluates font programs; nothing in the file runs.
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: false,
    // Text only: fonts are never drawn, so their warnings say nothing.
    verbosity: 0,
  });
  try {
    if (pdf.numPages > MAX_PAGES)
      throw new Error(
        `This PDF has ${pdf.numPages} pages; Tend reads up to ${MAX_PAGES}.`,
      );
    const pages: DocumentText["pages"] = [];
    let chars = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const lines = linesOf(
        content.items.filter((i) => "str" in i) as unknown as Item[],
      );
      const kept: string[] = [];
      for (const line of lines) {
        if (chars + line.length > MAX_CHARS) break;
        kept.push(line.slice(0, 400));
        chars += line.length;
      }
      pages.push({ number: n, lines: kept });
      page.cleanup();
    }
    return { pages, chars };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

// ---------------------------------------------------------------------------
// What a document says, as figures and reference numbers.

export type DocFigure = {
  value: number;
  text: string;
  page: number;
  line: number;
};
export type DocReference = { text: string; page: number; line: number };

/** "3,58,953.00", "358,953.00", "358953", "₹ 1,17,080", "(2,500.00)". */
const AMOUNT =
  /(?<![\w./-])[-(]?(?:₹|rs\.?|inr|\$|€|£)?\s?(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{3,}(?:\.\d{1,2})?|\d{1,2}\.\d{2})\)?(?![\w/-]|\.\d)/gi;
const REFERENCE =
  /(?<![\w/-])(?=[A-Za-z0-9/_.-]*\d{4})(?=[A-Za-z0-9/_.-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9/_.-]{5,39}(?![\w/-])/g;
const DATE_LIKE = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/;

/** The characters scanners confuse, read one way. */
const OCR: Record<string, string> = {
  O: "0",
  Q: "0",
  D: "0",
  I: "1",
  L: "1",
  "|": "1",
  S: "5",
  B: "8",
  Z: "2",
  G: "6",
};
const ocr = (text: string) =>
  text.toUpperCase().replace(/[OQDIL|SBZG]/g, (ch) => OCR[ch] ?? ch);
export function contentsOf(doc: DocumentText) {
  const figures: DocFigure[] = [];
  const references: DocReference[] = [];
  for (const page of doc.pages)
    page.lines.forEach((line, index) => {
      for (const match of line.matchAll(AMOUNT)) {
        const digits = match[1].replace(/,/g, "");
        // Years, pin codes and phone numbers are not amounts: a bare whole
        // number needs a thousands separator or decimals to count, unless
        // it is large enough to be money written plainly.
        const plain = !match[1].includes(",") && !match[1].includes(".");
        if (plain && (digits.length < 4 || digits.length > 9)) continue;
        if (plain && /^(19|20)\d{2}$/.test(digits)) continue;
        const value =
          Number(digits) *
          (match[0].trim().startsWith("(") || match[0].trim().startsWith("-")
            ? -1
            : 1);
        if (!Number.isFinite(value) || Math.abs(value) < 1) continue;
        figures.push({
          value,
          text: match[0].trim(),
          page: page.number,
          line: index + 1,
        });
      }
      for (const match of line.matchAll(REFERENCE)) {
        const text = match[0].replace(/[.]+$/, "");
        if (DATE_LIKE.test(text) || /^[\d.,]+$/.test(text)) continue;
        // "Dt.20.03.2026" or a scanner's "ts.Ol.2123": a date, not a reference.
        if (/\d{1,2}[./]\d{1,2}[./]\d{2,4}/.test(ocr(text))) continue;
        references.push({ text, page: page.number, line: index + 1 });
      }
    });
  return { figures, references };
}

/** Where a document's line is, as the agent and the owner cite it. */
export const pageRef = (page: number, line?: number) =>
  line ? `doc p.${page} line ${line}` : `doc p.${page}`;

// ---------------------------------------------------------------------------
// The document beside the workbook.

export type Comparison = {
  document: string;
  pages: number;
  /** Amounts in both, with where each sits. */
  matched: { value: number; text: string; at: string; cells: string[] }[];
  /** References (invoice numbers and the like) in both. `readAs` is how a
   *  scanner misread one that is plainly the same. */
  matchedReferences: {
    text: string;
    at: string;
    cells: string[];
    readAs?: string;
  }[];
  /** Amounts the document states that no cell holds. */
  onlyInDocument: { value: number; text: string; at: string }[];
  referencesOnlyInDocument: { text: string; at: string }[];
  /** The workbook's totals the document does not state. */
  totalsNotInDocument: { cell: string; value: number; label: string }[];
  /** References in the workbook's columns that the document never names:
   *  the invoices a payment advice leaves out, say. `amountsAt` is where
   *  the row's amounts are in the document when only the number was
   *  unreadable. */
  referencesNotInDocument: { cell: string; text: string; amountsAt?: string }[];
  /** A line whose reference is a row of the workbook but whose amount is
   *  not that row's: paid short, billed at another figure. `cell` is the
   *  row's figure in the column the document's other amounts match. */
  differences: {
    text: string;
    at: string;
    stated: number;
    statedText: string;
    cell: string;
    value: number;
  }[];
  /** How many more references are not in the document than listed: a
   *  payment advice for five invoices leaves thousands out. */
  moreNotInDocument: number;
  /** Problems Tend's checks find in the workbook whose figures the document
   *  states too: a bill made from a sheet with a mistake carries it. */
  sharedFindings: {
    kind: string;
    detail: string;
    cells: string[];
    at: string[];
  }[];
  note: string;
};

const cents = (n: number) => Math.round(n * 100);

/** At most one character added, dropped or changed. */
function nearly(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
/** Money as a document prints it: separators, decimals or a currency. A
 *  plain whole number (a PIN code, an account number) is only worth
 *  matching, never reporting. */
const moneyLike = (text: string) => /[,.]\d|₹|rs|inr|\$|€|£/i.test(text);

export function compareDocument(
  m: Model,
  name: string,
  doc: DocumentText,
): Comparison {
  const { figures, references } = contentsOf(doc);
  // Every number and reference in the workbook, and where it is.
  const byValue = new Map<number, string[]>();
  const byWhole = new Map<number, string[]>();
  const byText = new Map<string, string[]>();
  // References that are a whole cell, in a column of them (invoice numbers
  // down a table), as opposed to one inside a label ("Invoice No: X").
  const inColumn = new Map<
    string,
    { sheet: number; col: number; row: number }
  >();
  const add = <K>(map: Map<K, string[]>, key: K, ref: string) => {
    const list = map.get(key) ?? [];
    if (list.length < 6 && !list.includes(ref)) list.push(ref);
    map.set(key, list);
  };
  const sheets = m.getWorksheetsProperties().map((p) => p.name);
  sheets.forEach((sheet, sh) => {
    for (const c of populated(m, sh)) {
      const value = m.getFormattedCellValue(sh, c.row, c.col).trim();
      if (!value) continue;
      const ref = cellRef(sheet, c.row, c.col);
      const n = Number(value.replace(/[,\s₹$€£]/g, ""));
      if (Number.isFinite(n) && /\d/.test(value) && !/[A-Za-z]/.test(value)) {
        add(byValue, cents(n), ref);
        add(byWhole, Math.round(n), ref);
        continue;
      }
      const text = value.replace(/^'/, "");
      for (const match of text.matchAll(REFERENCE)) {
        const found = match[0].replace(/[.]+$/, "");
        if (DATE_LIKE.test(found)) continue;
        add(byText, found, ref);
        if (found === text)
          inColumn.set(ref, { sheet: sh, col: c.col, row: c.row });
      }
    }
  });

  const matched: Comparison["matched"] = [];
  const onlyInDocument: Comparison["onlyInDocument"] = [];
  const seen = new Set<number>();
  for (const f of figures) {
    if (seen.has(cents(f.value))) continue;
    seen.add(cents(f.value));
    const at = pageRef(f.page, f.line);
    // Exact to the paisa or cent; a whole-number figure may be a rounded total.
    const cells =
      byValue.get(cents(f.value)) ??
      (Number.isInteger(f.value) ? byWhole.get(f.value) : undefined);
    if (cells) matched.push({ value: f.value, text: f.text, at, cells });
    else if (moneyLike(f.text))
      onlyInDocument.push({ value: f.value, text: f.text, at });
  }

  const matchedReferences: Comparison["matchedReferences"] = [];
  const unmatched: DocReference[] = [];
  // Where each matched reference was read, for the line-by-line check.
  const readAt = new Map<string, DocReference>();
  const named = new Set<string>();
  const seenRef = new Set<string>();
  for (const r of references) {
    if (seenRef.has(r.text)) continue;
    seenRef.add(r.text);
    const cells = byText.get(r.text);
    if (cells) {
      named.add(r.text);
      readAt.set(r.text, r);
      matchedReferences.push({
        text: r.text,
        at: pageRef(r.page, r.line),
        cells,
      });
    } else unmatched.push(r);
  }
  // A scanned "INV-A1002S" is the workbook's INV-A10025: pair what
  // differs only by characters scanners confuse, or by one character in a
  // long reference, when exactly one workbook reference fits.
  const workbookRefs = [...byText.keys()];
  const referencesOnlyInDocument: Comparison["referencesOnlyInDocument"] = [];
  for (const r of unmatched) {
    const fits = workbookRefs.filter(
      (w) =>
        !named.has(w) &&
        (ocr(w) === ocr(r.text) ||
          (w.length >= 8 && nearly(ocr(w), ocr(r.text)))),
    );
    if (fits.length === 1) {
      named.add(fits[0]);
      readAt.set(fits[0], r);
      matchedReferences.push({
        text: fits[0],
        readAs: r.text,
        at: pageRef(r.page, r.line),
        cells: byText.get(fits[0])!,
      });
    } else
      referencesOnlyInDocument.push({
        text: r.text,
        at: pageRef(r.page, r.line),
      });
  }

  // The workbook's side, where the document is about it at all: its totals,
  // and the references in the columns the document's references matched.
  const stated = new Set(figures.map((f) => cents(f.value)));
  const statedWhole = new Set(figures.map((f) => Math.round(f.value)));
  const map = mapWorkbook(m);
  const totalsNotInDocument: Comparison["totalsNotInDocument"] = [];
  if (matched.length || matchedReferences.length)
    for (const sheet of map.sheets)
      for (const t of sheet.totals) {
        const sh = sheets.indexOf(sheet.name);
        const row = /(\d+)$/.exec(t.cell);
        const col = /!\$?([A-Z]+)\d+$/.exec(t.cell)?.[1];
        if (sh < 0 || !row || !col) continue;
        const colIndex = [...col].reduce(
          (a, ch) => a * 26 + ch.charCodeAt(0) - 64,
          0,
        );
        const value = Number(
          m
            .getFormattedCellValue(sh, Number(row[1]), colIndex)
            .replace(/[,\s]/g, ""),
        );
        if (!Number.isFinite(value) || Math.abs(value) < 1) continue;
        if (stated.has(cents(value)) || statedWhole.has(Math.round(value)))
          continue;
        totalsNotInDocument.push({ cell: t.cell, value, label: t.label });
      }
  // Rows whose amounts the document states, so an unreadable reference on
  // them can still be placed.
  const rowAt = new Map<string, string>();
  for (const f of matched)
    for (const cell of f.cells) {
      const at = /^(.*)!\$?[A-Z]+\$?(\d+)$/.exec(cell);
      if (at && !rowAt.has(`${at[1]}:${at[2]}`))
        rowAt.set(`${at[1]}:${at[2]}`, f.at);
    }
  const columns = new Set(
    matchedReferences.flatMap((r) =>
      r.cells.flatMap((c) => {
        const at = inColumn.get(c);
        return at ? [`${at.sheet}:${at.col}`] : [];
      }),
    ),
  );
  const referencesNotInDocument: Comparison["referencesNotInDocument"] = [];
  for (const [cell, at] of inColumn) {
    if (!columns.has(`${at.sheet}:${at.col}`)) continue;
    const text = [...byText.entries()].find(([, cells]) =>
      cells.includes(cell),
    )?.[0];
    if (!text || named.has(text)) continue;
    const amountsAt = rowAt.get(
      `${cellRef(sheets[at.sheet], at.row, 1).split("!")[0]}:${at.row}`,
    );
    referencesNotInDocument.push({
      cell,
      text,
      ...(amountsAt ? { amountsAt } : {}),
    });
  }
  // Line by line: a reference that is a row of the workbook, and the
  // amounts on its line. The column most lines agree with is the one the
  // document reports (what was billed, what was paid); a line whose amount
  // is not its row's figure there is a difference.
  const figuresAt = new Map<string, DocFigure[]>();
  for (const f of figures) {
    const key = `${f.page}:${f.line}`;
    figuresAt.set(key, [...(figuresAt.get(key) ?? []), f]);
  }
  const rows: {
    text: string;
    at: string;
    sh: number;
    row: number;
    stated: DocFigure[];
  }[] = [];
  const votes = new Map<string, number>();
  for (const r of matchedReferences) {
    const where = readAt.get(r.text);
    const home = r.cells.map((c) => inColumn.get(c)).find(Boolean);
    if (!where || !home) continue;
    const stated = figuresAt.get(`${where.page}:${where.line}`) ?? [];
    if (!stated.length) continue;
    rows.push({
      text: r.text,
      at: pageRef(where.page, where.line),
      sh: home.sheet,
      row: home.row,
      stated,
    });
    for (const f of stated)
      for (const col of m.getColumnsWithData(home.sheet, home.row)) {
        const v = Number(
          m
            .getFormattedCellValue(home.sheet, home.row, col)
            .replace(/[,\s]/g, ""),
        );
        if (Number.isFinite(v) && cents(v) === cents(f.value)) {
          const key = `${home.sheet}:${col}`;
          votes.set(key, (votes.get(key) ?? 0) + 1);
        }
      }
  }
  const differences: Comparison["differences"] = [];
  for (const line of rows) {
    const vote = [...votes.entries()]
      .filter(([key]) => key.startsWith(`${line.sh}:`))
      .sort((a, b) => b[1] - a[1])[0];
    if (!vote || vote[1] < 2) continue;
    const col = Number(vote[0].split(":")[1]);
    const value = Number(
      m.getFormattedCellValue(line.sh, line.row, col).replace(/[,\s]/g, ""),
    );
    if (!Number.isFinite(value)) continue;
    const values = m
      .getColumnsWithData(line.sh, line.row)
      .map((c) =>
        cents(
          Number(
            m.getFormattedCellValue(line.sh, line.row, c).replace(/[,\s]/g, ""),
          ),
        ),
      );
    // Its figure there is on the line: nothing differs.
    if (line.stated.some((f) => cents(f.value) === cents(value))) continue;
    // The money on the line that is none of the row's figures.
    const odd = line.stated.find(
      (f) => moneyLike(f.text) && !values.includes(cents(f.value)),
    );
    if (!odd) continue;
    differences.push({
      text: line.text,
      at: line.at,
      stated: odd.value,
      statedText: odd.text,
      cell: cellRef(sheets[line.sh], line.row, col),
      value,
    });
  }

  // The workbook's own problems, where the document shows the same figures.
  const lineOf = new Map<string, string>();
  for (const f of matched)
    for (const cell of f.cells) if (!lineOf.has(cell)) lineOf.set(cell, f.at);
  const sharedFindings: Comparison["sharedFindings"] = [];
  if (matched.length)
    for (const finding of auditWorkbook(m)) {
      const cells = [
        finding.cell,
        ...(finding.skipped ?? []),
        ...(finding.cells ?? []),
      ];
      const at = cells.flatMap((cell) =>
        lineOf.has(cell) ? [lineOf.get(cell)!] : [],
      );
      // The finding's own cell and at least one it rests on, both stated.
      if (!lineOf.has(finding.cell) || at.length < 2) continue;
      sharedFindings.push({
        kind: finding.kind,
        detail: finding.detail,
        cells: cells.slice(0, 12),
        at: [...new Set(at)].slice(0, 12),
      });
    }
  const cap = <T>(list: T[], n: number) => list.slice(0, n);
  return {
    document: name,
    pages: doc.pages.length,
    matched: cap(matched, 60),
    matchedReferences: cap(matchedReferences, 60),
    onlyInDocument: cap(onlyInDocument, 40),
    referencesOnlyInDocument: cap(referencesOnlyInDocument, 40),
    totalsNotInDocument: cap(totalsNotInDocument, 20),
    // The ones the document may still hold (amounts found, number not) first.
    referencesNotInDocument: cap(
      [...referencesNotInDocument].sort(
        (a, b) => Number(!!b.amountsAt) - Number(!!a.amountsAt),
      ),
      12,
    ),
    moreNotInDocument: Math.max(0, referencesNotInDocument.length - 12),
    sharedFindings: cap(sharedFindings, 10),
    differences: cap(differences, 20),
    note: doc.transcribed
      ? "The model read this scan from pictures of its pages, so a character can be misread. Matched means the same amount or reference is in a cell; read the lines and cells before saying they agree."
      : doc.chars
        ? "Matched means the same amount or reference is in a cell; it does not prove the two mean the same thing. Read the lines and cells before saying they agree. Scanned text can misread a digit: readAs shows a reference the scanner misread."
        : "This PDF has no text layer (a picture of a page), so nothing could be read from it.",
  };
}
