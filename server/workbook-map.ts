import type { Model } from "@ironcalc/wasm";
import { cellRef, columnName } from "./calculation.js";
import { populated } from "./files.js";
import { inWords, wordsValue } from "./amount-words.js";

/**
 * Understanding a workbook without assuming what business it is for.
 *
 * The map says what the workbook itself says: its sheets, header labels,
 * totals and which sheets feed which. The checks find mistakes any workbook
 * can have: a total that stops short of rows under it, a formula that breaks
 * its column's pattern, a number typed where the column has formulas. None
 * of it knows about budgets, bills or stock; that knowledge belongs to the
 * owner and to skills, not to the code.
 */

type Cell = { row: number; col: number; content: string; value: string };

export type SheetMap = {
  name: string;
  rows: number;
  columns: number;
  headerRow: number | null;
  headers: string[];
  totals: { cell: string; label: string; formula: string }[];
  links: { cell: string; to: string }[];
};
export type WorkbookMap = { sheets: SheetMap[] };

export type Finding = {
  kind:
    | "total-skips-rows"
    | "formula-outlier"
    | "blank-row-outlier"
    | "typed-over-formulas"
    | "number-as-text"
    | "words-mismatch"
    | "seen-before";
  cell: string;
  detail: string;
  range?: string;
  skipped?: string[];
  skippedTotal?: number;
  /** The corrected content for `cell`, when the pattern makes it clear. */
  fix?: string;
  /** Every cell a finding about many cells is about. */
  cells?: string[];
  /** For a finding about several cells: each cell and its corrected content. */
  fixes?: { cell: string; content: string }[];
  /** Every cell the finding rests on, so an agent may cite any of them. */
  evidence?: string[];
};

const AGGREGATE =
  /\b(SUM|SUBTOTAL|AVERAGE|COUNT|COUNTA|MAX|MIN)\(\s*(?:\d+\s*,\s*)?\$?([A-Z]{1,3})\$?(\d+)\s*:\s*\$?([A-Z]{1,3})\$?(\d+)\s*\)/gi;
const LINK = /(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!\$?([A-Z]{1,3})\$?(\d+)/g;

function letters(col: string) {
  return col
    .toUpperCase()
    .split("")
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
}
function number(value: string): number | null {
  const cleaned = value.replace(/[,\s]/g, "");
  if (!cleaned || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i.test(cleaned))
    return null;
  const n = Number(cleaned.replace(/%$/, ""));
  return Number.isFinite(n) ? n : null;
}
const isFormula = (c: Cell) => c.content.startsWith("=");
const isText = (c: Cell) =>
  !isFormula(c) && number(c.value) === null && c.value.trim() !== "";

function cells(m: Model, sh: number): Cell[] {
  return populated(m, sh).map((c) => ({
    ...c,
    value: m.getFormattedCellValue(sh, c.row, c.col),
  }));
}

/** A shape from `shape()` written back as a formula for one row. */
function formulaFor(exact: string, row: number) {
  return exact.replace(/⟨([mp])(\d+)⟩/g, (_, sign: string, n: string) =>
    String(row + (sign === "m" ? -Number(n) : Number(n))),
  );
}

/**
 * A formula's shape relative to its own row, so "=E7*1.6%" in row 7 and
 * "=E8*1.6%" in row 8 read the same. `generic` also blanks the constants,
 * so a changed rate shows up as the same generic shape with a new constant.
 */
function shape(formula: string, row: number) {
  const exact = formula.replace(
    /(?<![A-Za-z0-9_])(\$?[A-Z]{1,3})(\$?)(\d+)(?![\w(])/g,
    (_, col: string, abs: string, r: string) => {
      if (abs) return `${col}$${r}`;
      const offset = Number(r) - row;
      return `${col}⟨${offset < 0 ? "m" + -offset : "p" + offset}⟩`;
    },
  );
  return {
    exact,
    generic: exact.replace(/(?<![⟨\w.])\d+(?:\.\d+)?/g, "#"),
  };
}

/** The same-sheet cells a formula reads, as [row, column] pairs. */
function refsIn(formula: string) {
  const out: [number, number][] = [];
  for (const match of formula.matchAll(
    /(?<![A-Za-z0-9_!'.])\$?([A-Z]{1,3})\$?(\d+)(?![\w(!])/g,
  ))
    out.push([Number(match[2]), letters(match[1])]);
  return out;
}
/** Percentages a formula uses, like 1.6 in =G4*1.6%. */
const ratesIn = (formula: string) =>
  [...formula.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
/** Percentages a label states: "Commission 1.6%" or "0.6/0.8%". */
function statedRates(label: string) {
  const rates: number[] = [];
  for (const match of label.matchAll(
    /(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)*)\s*%/g,
  ))
    for (const part of match[1].split("/")) rates.push(Number(part.trim()));
  return rates;
}
/** The label heading a column: the nearest words above a row. */
function headerAbove(at: Map<string, Cell>, row: number, col: number) {
  for (let r = row - 1; r >= 1 && r >= row - 6; r--) {
    const c = at.get(`${r}:${col}`);
    if (c && isText(c)) return c.value;
  }
  return "";
}
/** "ISP!H5, H7 and H8": the sheet named once. */
function listCells(refs: string[]) {
  const [first, ...rest] = refs;
  const short = rest.map((r) => r.split("!").pop()!);
  const shown = short.slice(0, 8);
  const more = short.length - shown.length;
  const tail = more ? [...shown, `${more} more`] : shown;
  return tail.length
    ? `${[first, ...tail.slice(0, -1)].join(", ")} and ${tail.at(-1)}`
    : first;
}

export function mapWorkbook(m: Model): WorkbookMap {
  return {
    sheets: m.getWorksheetsProperties().map((sheet, sh) => {
      const all = cells(m, sh);
      const byRow = new Map<number, Cell[]>();
      for (const c of all) {
        const list = byRow.get(c.row);
        if (list) list.push(c);
        else byRow.set(c.row, [c]);
      }
      const rows = [...byRow.keys()].sort((a, b) => a - b);
      // The header row: of the label rows just above the first row of
      // figures, the fullest one (a title or "SITE:" line has fewer labels).
      const figures = (r: number) =>
        (byRow.get(r) ?? []).filter(
          (c) => isFormula(c) || number(c.value) !== null,
        ).length;
      // Usually two or more figures a row; a list with one number column
      // (fees, marks, stock) still has its data where the figures start.
      const most = rows.reduce((max, r) => Math.max(max, figures(r)), 0);
      const firstData = rows.find(
        (r) => figures(r) >= Math.min(2, most) && most > 0,
      );
      const labelRows =
        firstData === undefined
          ? []
          : rows.filter(
              (r) =>
                r < firstData &&
                r >= firstData - 4 &&
                (byRow.get(r) ?? []).filter(isText).length >= 2,
            );
      const headerRow =
        labelRows.sort(
          (a, b) =>
            (byRow.get(b) ?? []).filter(isText).length -
              (byRow.get(a) ?? []).filter(isText).length || b - a,
        )[0] ?? null;
      const headers =
        headerRow === null
          ? []
          : (byRow.get(headerRow) ?? [])
              .filter(isText)
              .sort((a, b) => a.col - b.col)
              .map((c) => c.value.trim().slice(0, 60))
              .slice(0, 20);
      const labelFor = (c: Cell) =>
        (byRow.get(c.row) ?? [])
          .filter((x) => isText(x) && x.col < c.col)
          .sort((a, b) => a.col - b.col)[0]
          ?.value.trim()
          .slice(0, 60) ?? "";
      const totals = all
        .filter(
          (c) =>
            isFormula(c) && new RegExp(AGGREGATE.source, "i").test(c.content),
        )
        .slice(0, 20)
        .map((c) => ({
          cell: cellRef(sheet.name, c.row, c.col),
          label: labelFor(c),
          formula: c.content.slice(0, 200),
        }));
      const links = all
        .filter(isFormula)
        .flatMap((c) => {
          const found = [...c.content.matchAll(LINK)][0];
          if (!found) return [];
          const target = found[1]?.replaceAll("''", "'") ?? found[2];
          return [
            {
              cell: cellRef(sheet.name, c.row, c.col),
              to: cellRef(target, Number(found[4]), letters(found[3])),
            },
          ];
        })
        .slice(0, 30);
      return {
        name: sheet.name,
        rows: rows.at(-1) ?? 0,
        columns: all.reduce((max, c) => (c.col > max ? c.col : max), 0),
        headerRow,
        headers,
        totals,
        links,
      };
    }),
  };
}

export function auditWorkbook(m: Model): Finding[] {
  const findings: Finding[] = [];
  m.getWorksheetsProperties().forEach((sheet, sh) => {
    const all = cells(m, sh);
    const at = new Map(all.map((c) => [`${c.row}:${c.col}`, c]));
    const ref = (row: number, col: number) => cellRef(sheet.name, row, col);

    // 1. A total that stops short of figures in the rows under its range.
    for (const c of all.filter(isFormula))
      for (const match of c.content.matchAll(AGGREGATE)) {
        const from = letters(match[2]),
          to = letters(match[4]),
          top = Number(match[3]),
          bottom = Number(match[5]);
        if (from !== to || from !== c.col || c.row <= bottom) continue;
        const skipped: Cell[] = [];
        for (let row = bottom + 1; row < c.row; row++) {
          const below = at.get(`${row}:${from}`);
          const value = below ? number(below.value) : null;
          if (below && value !== null && value !== 0) skipped.push(below);
        }
        if (!skipped.length) continue;
        const skippedTotal = skipped.reduce(
          (sum, s) => sum + (number(s.value) ?? 0),
          0,
        );
        const range = `${ref(top, from)}:${columnName(from)}${bottom}`;
        // The same total, reaching the last row with a figure.
        const last = skipped.at(-1)!.row;
        const call = match[0];
        const extended = call.replace(
          new RegExp(`(\\$?)${bottom}(\\s*\\))$`),
          `$1${last}$2`,
        );
        findings.push({
          kind: "total-skips-rows",
          cell: ref(c.row, c.col),
          range,
          skipped: skipped.map((s) => ref(s.row, s.col)),
          skippedTotal,
          fix:
            extended !== call ? c.content.replace(call, extended) : undefined,
          evidence: [
            ref(c.row, c.col),
            ...Array.from({ length: Math.min(bottom - top + 1, 400) }, (_, i) =>
              ref(top + i, from),
            ),
            ...skipped.map((cell) => ref(cell.row, cell.col)),
          ],
          detail: `${ref(c.row, c.col)} (${c.content}) adds ${range}, but ${skipped
            .map((s) => ref(s.row, s.col))
            .join(
              ", ",
            )} under that range also ${skipped.length === 1 ? "has a figure" : "have figures"} (${skipped
            .map((s) => s.value)
            .join(", ")}) that the total leaves out.`,
        });
      }

    // 2 and 3. Column patterns: an odd formula, or a number typed among them.
    // Pushed, not copied: a column can hold tens of thousands of cells.
    const byColumn = new Map<number, Cell[]>();
    for (const c of all) {
      const list = byColumn.get(c.col);
      if (list) list.push(c);
      else byColumn.set(c.col, [c]);
    }
    for (const [col, column] of byColumn) {
      const formulas = column
        .filter(isFormula)
        .map((c) => ({ c, ...shape(c.content, c.row) }));
      const groups = new Map<string, typeof formulas>();
      for (const f of formulas) {
        const list = groups.get(f.generic);
        if (list) list.push(f);
        else groups.set(f.generic, [f]);
      }
      // A rare shape among a column of one: the same functions reaching a
      // different range, like SUM(D5:H5) where every other row adds D to I.
      const functions = (content: string) =>
        (content.match(/[A-Z][A-Z0-9.]*\(/g) ?? []).join(",");
      const ranked = [...groups.values()].sort((a, b) => b.length - a.length);
      const main = ranked[0];
      if (main && main.length >= 10 && main.length / formulas.length >= 0.9) {
        const counts = new Map<string, number>();
        for (const f of main)
          counts.set(f.exact, (counts.get(f.exact) ?? 0) + 1);
        const [usual] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        const example = main.find((f) => f.exact === usual)!.c;
        for (const odd of ranked.slice(1))
          if (
            odd.length <= Math.max(5, formulas.length * 0.05) &&
            functions(odd[0].c.content) === functions(example.content)
          )
            for (const f of odd)
              findings.push({
                kind: "formula-outlier",
                cell: ref(f.c.row, f.c.col),
                fix: formulaFor(usual, f.c.row),
                evidence: [
                  ref(f.c.row, f.c.col),
                  ref(example.row, example.col),
                ],
                detail: `${ref(f.c.row, f.c.col)} is ${f.c.content}, while ${main.length} other formulas in column ${columnName(col)} follow ${example.content} (${ref(example.row, example.col)}).`,
              });
      }
      // A number stored as text among numbers: it looks right, but totals
      // and formulas that use the column leave it out.
      const numbers = column.filter(
        (c) =>
          !isFormula(c) &&
          !c.content.startsWith("'") &&
          number(c.value) !== null,
      ).length;
      const texts = column.filter(
        (c) => c.content.startsWith("'") && number(c.value) !== null,
      );
      if (
        texts.length &&
        texts.length <= 5 &&
        numbers >= 10 &&
        numbers / (numbers + texts.length) >= 0.9
      )
        for (const c of texts)
          findings.push({
            kind: "number-as-text",
            cell: ref(c.row, c.col),
            fix: String(number(c.value)),
            evidence: [ref(c.row, c.col)],
            detail: `${ref(c.row, c.col)} holds "${c.value}" as text among ${numbers} numbers in column ${columnName(col)}, so totals and formulas that use the column leave it out.`,
          });
      for (const group of groups.values()) {
        if (group.length < 3) continue;
        // A row whose formula reads only empty cells has no figure yet; it
        // should not outvote the rows that do.
        const live = (f: (typeof group)[number]) =>
          refsIn(f.c.content).some(
            ([row, c]) => (at.get(`${row}:${c}`)?.value.trim() ?? "") !== "",
          );
        const filled = group.filter(live);
        const voters = filled.length >= 2 ? filled : group;
        // A header that states the rate ("Commission 1.6%") says which
        // formulas are right, however many rows copied a different one.
        const top = group.reduce(
          (a, g) => (g.c.row < a ? g.c.row : a),
          Infinity,
        );
        const header = headerAbove(at, top, col);
        const stated = statedRates(header);
        const fits = (f: (typeof group)[number]) => {
          const rates = ratesIn(f.c.content);
          return rates.length > 0 && rates.every((r) => stated.includes(r));
        };
        const byHeader = stated.length > 0 && group.some(fits);
        const pool = byHeader
          ? voters.filter(fits).length
            ? voters.filter(fits)
            : group.filter(fits)
          : voters;
        const counts = new Map<string, number>();
        for (const f of pool)
          counts.set(f.exact, (counts.get(f.exact) ?? 0) + 1);
        const [usual, times] = [...counts.entries()].sort(
          (a, b) => b[1] - a[1],
        )[0];
        if (!byHeader && (times < 2 || times / voters.length < 0.6)) continue;
        const example = (pool.find((f) => f.exact === usual && live(f)) ??
          pool.find((f) => f.exact === usual))!.c;
        // With a stated rate, every formula using it is right, even when
        // the header allows two ("0.6/0.8%").
        const odd = group.filter((g) =>
          byHeader
            ? !fits(g) && ratesIn(g.c.content).length > 0
            : g.exact !== usual,
        );
        const why = byHeader
          ? `column ${columnName(col)} is headed "${header.trim()}" and ${example.content} (${ref(example.row, example.col)}) follows it`
          : `${times} other formulas in column ${columnName(col)} follow ${example.content} (${ref(example.row, example.col)})`;
        for (const f of odd.filter(live))
          findings.push({
            kind: "formula-outlier",
            cell: ref(f.c.row, f.c.col),
            fix: formulaFor(usual, f.c.row),
            evidence: [
              ref(f.c.row, f.c.col),
              ...group.slice(0, 24).map((g) => ref(g.c.row, g.c.col)),
            ],
            detail: `${ref(f.c.row, f.c.col)} is ${f.c.content}, while ${why}.`,
          });
        // The same odd formula on rows still empty: nothing is off yet, but
        // a figure entered there would be worked out differently. One
        // finding for the lot, since they are fixed together.
        const idle = odd.filter((f) => !live(f));
        if (idle.length) {
          const cells = idle.map((f) => ref(f.c.row, f.c.col));
          findings.push({
            kind: "blank-row-outlier",
            cell: cells[0],
            fix: formulaFor(usual, idle[0].c.row),
            fixes: idle.map((f) => ({
              cell: ref(f.c.row, f.c.col),
              content: formulaFor(usual, f.c.row),
            })),
            evidence: [...cells.slice(0, 23), ref(example.row, example.col)],
            detail: `${listCells(cells)} ${idle.length === 1 ? `is ${idle[0].c.content}` : `use formulas like ${idle[0].c.content}`}, while ${why}. ${idle.length === 1 ? "That row is" : "Those rows are"} empty now, so nothing is off yet, but a figure entered there would be worked out differently from the rest of the column.`,
          });
        }
        const rows = group.filter((g) => g.exact === usual).map((g) => g.c.row);
        // Loops, not spreads: a column can hold tens of thousands of rows.
        const first = rows.reduce((a, b) => (b < a ? b : a), Infinity),
          last = rows.reduce((a, b) => (b > a ? b : a), -Infinity);
        for (const c of column)
          if (
            !isFormula(c) &&
            c.row > first &&
            c.row < last &&
            number(c.value) !== null
          )
            findings.push({
              kind: "typed-over-formulas",
              cell: ref(c.row, c.col),
              fix: formulaFor(usual, c.row),
              evidence: [
                ref(c.row, c.col),
                ...group.slice(0, 24).map((g) => ref(g.c.row, g.c.col)),
              ],
              detail: `${ref(c.row, c.col)} holds a typed number (${c.value}) where the rest of column ${columnName(col)} is calculated by ${example.content} (${ref(example.row, example.col)}).`,
            });
      }
    }

    // 4. An amount in words that no figure on the sheet matches: words
    // typed for an earlier total, left behind when the figures changed.
    const amount = (c: Cell) => number(c.value.replace(/[₹$€£]/g, ""));
    const figures = all.filter(
      (c) => !c.content.startsWith("'") && amount(c) !== null,
    );
    for (const c of all) {
      if (
        isFormula(c) ||
        !isText(c) ||
        !/hundred|thousand|lakh|lac|crore|million|billion/i.test(c.value)
      )
        continue;
      const stated = wordsValue(c.value);
      if (stated === null || stated < 1) continue;
      if (figures.some((f) => Math.abs(amount(f)! - stated) < 1)) continue;
      // What the words most likely describe: the largest calculated figure
      // on the sheet, the one nearest the words when several tie.
      let target: Cell | null = null;
      for (const f of figures) {
        if (!isFormula(f)) continue;
        const better =
          !target ||
          amount(f)! > amount(target)! ||
          (amount(f) === amount(target) &&
            Math.abs(f.row - c.row) < Math.abs(target.row - c.row));
        if (better) target = f;
      }
      if (!target || !amount(target)) continue;
      const total = amount(target)!;
      const indian = /rupee|\brs\b|inr|lakh|lac|crore|paise/i.test(c.value);
      const shown = (n: number) =>
        new Intl.NumberFormat(indian ? "en-IN" : "en-US", {
          maximumFractionDigits: 2,
        }).format(n);
      const label = all
        .filter(
          (x) => x.row === target!.row && x.col < target!.col && isText(x),
        )
        .sort((a, b) => b.col - a.col)[0]
        ?.value.trim()
        .replace(/[:\s]+$/, "");
      const words = c.value.trim();
      findings.push({
        kind: "words-mismatch",
        cell: ref(c.row, c.col),
        fix: inWords(total, words),
        evidence: [ref(c.row, c.col), ref(target.row, target.col)],
        detail: `${ref(c.row, c.col)} says "${words.length > 90 ? `${words.slice(0, 87)}...` : words}", which is ${shown(stated)}, but no figure on the sheet is ${shown(stated)}. ${label ? `The ${label}` : "The largest figure"} (${ref(target.row, target.col)}) is ${shown(total)}.`,
      });
    }
  });
  return findings.slice(0, 30);
}
