import type { Model } from "@ironcalc/wasm";
import { cellRef, columnName } from "./calculation.js";
import { populated } from "./files.js";
import { isCopy } from "./feeds.js";
import { feedIdColumn } from "./sync.js";
import type { Finding } from "./workbook-map.js";

/**
 * Entries that were already in another of the owner's workbooks, such as
 * last month's bill. A document number (an invoice, a receipt) should be
 * counted once; the same number with the same calculated amount in two
 * months is either a repeat or a coincidence the owner should confirm.
 *
 * Only columns of document numbers are compared: text that looks like a
 * reference (letters and at least four digits, no spaces), unique within
 * the column and mostly new this time. An order number that recurs every
 * month is mostly old, so its column is left alone; a part payment against
 * an old invoice has a different amount, so it is left alone too.
 */
export type OtherWorkbook = { name: string; model: Model };

type Place = {
  name: string;
  sheet: string;
  sh: number;
  row: number;
  col: number;
  model: Model;
};

const REFERENCE =
  /^(?=(?:\D*\d){4})(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9/_.-]{5,39}$/;
const DATE = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/;
const isReference = (text: string) => REFERENCE.test(text) && !DATE.test(text);

function amount(value: string) {
  const clean = value.replace(/[,\s₹$€£]/g, "");
  if (!clean || !/^-?\d*\.?\d+$/.test(clean)) return null;
  return Number(clean);
}

/**
 * The amounts on a row: what it contributes to totals. Its calculated
 * figures when it has any, else the numbers typed on it.
 */
function rowFigures(m: Model, sh: number, row: number) {
  const calculated: { col: number; value: number }[] = [],
    typed: { col: number; value: number }[] = [];
  for (const col of m.getColumnsWithData(sh, row)) {
    const content = m.getCellContent(sh, row, col);
    // Only the row's own amounts: a running balance or a figure from
    // another sheet differs even when the entry is the same.
    if (content.startsWith("=") && !ownRow(content, row)) continue;
    const value = amount(
      content.startsWith("=") ? m.getFormattedCellValue(sh, row, col) : content,
    );
    if (value)
      (content.startsWith("=") ? calculated : typed).push({ col, value });
  }
  return calculated.length ? calculated : typed;
}
/** Whether a formula reads only cells on its own row of its own sheet. */
function ownRow(formula: string, row: number) {
  if (formula.includes("!")) return false;
  const rows = [
    ...formula.matchAll(/(?<![A-Za-z0-9_.])\$?[A-Z]{1,3}\$?(\d+)(?![\w(])/g),
  ].map((m) => Number(m[1]));
  return rows.length > 0 && rows.every((r) => r === row);
}
const same = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1, Math.abs(a) * 0.001);

function headerAbove(m: Model, sh: number, row: number, col: number) {
  for (let r = row - 1; r >= 1; r--) {
    const text = m.getFormattedCellValue(sh, r, col).trim();
    if (text && amount(text) === null) return text;
  }
  return "";
}

export function seenBefore(m: Model, others: OtherWorkbook[]): Finding[] {
  if (!others.length) return [];
  // Every reference in the other workbooks, and where it sits. What was
  // typed is read, not the formatted value: a ledger has thousands.
  const index = new Map<string, Place>();
  for (const other of others)
    other.model.getWorksheetsProperties().forEach((p, sh) => {
      for (const c of populated(other.model, sh)) {
        const text = c.content.replace(/^'/, "").trim();
        if (!isReference(text) || index.has(text)) continue;
        index.set(text, {
          name: other.name,
          sheet: p.name,
          sh,
          row: c.row,
          col: c.col,
          model: other.model,
        });
      }
    });
  const fmt = (n: number) =>
    n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const findings: Finding[] = [];
  m.getWorksheetsProperties().forEach((p, sh) => {
    const byColumn = new Map<number, { row: number; text: string }[]>();
    const ids = feedIdColumn(m, sh);
    for (const c of populated(m, sh)) {
      const text = c.content.replace(/^'/, "").trim();
      if (!isReference(text)) continue;
      // An invoice out of QuickBooks is on every workbook QuickBooks fills.
      if (ids && isCopy(m.getCellContent(sh, c.row, ids))) continue;
      const list = byColumn.get(c.col) ?? [];
      list.push({ row: c.row, text });
      byColumn.set(c.col, list);
    }
    for (const [col, refs] of byColumn) {
      if (refs.length < 3) continue;
      const unique = new Set(refs.map((r) => r.text)).size;
      const old = refs.filter((r) => index.has(r.text));
      if (!old.length || unique / refs.length < 0.9) continue;
      if (old.length / refs.length > 1 / 3) continue;
      const repeats = old.flatMap((r) => {
        const there = index.get(r.text)!;
        const here = rowFigures(m, sh, r.row);
        const before = rowFigures(there.model, there.sh, there.row);
        // The row's amounts, each matched by one on the other row.
        if (
          !here.length ||
          !here.every((h) => before.some((b) => same(h.value, b.value)))
        )
          return [];
        const shown = here[0];
        return [
          {
            ...r,
            there,
            shown,
            then: before.find((b) => same(shown.value, b.value))!.value,
          },
        ];
      });
      if (!repeats.length) continue;
      const cellOf = (r: (typeof repeats)[number]) =>
        cellRef(p.name, r.row, col);
      const header = headerAbove(m, sh, repeats[0].row, repeats[0].shown.col);
      if (repeats.length <= 3) {
        for (const r of repeats)
          findings.push({
            kind: "seen-before",
            cell: cellOf(r),
            evidence: [cellOf(r), cellRef(p.name, r.row, r.shown.col)],
            detail: `${cellOf(r)} (${r.text}) is also in ${r.there.name}, at ${cellRef(r.there.sheet, r.there.row, r.there.col)}, with the same ${header ? `"${header}"` : "amount"}: ${fmt(r.shown.value)} here, ${fmt(r.then)} there. If it is the same entry, it is counted twice.`,
          });
        continue;
      }
      // Many in one column, as when last month's rows were pasted in again:
      // one finding, with every cell it is about.
      const names = [...new Set(repeats.map((r) => r.there.name))];
      const examples = repeats
        .slice(0, 3)
        .map(
          (r) =>
            `${cellOf(r).split("!")[1]} (${r.text}, ${fmt(r.shown.value)})`,
        );
      const total = repeats.reduce((sum, r) => sum + r.shown.value, 0);
      findings.push({
        kind: "seen-before",
        cell: cellOf(repeats[0]),
        cells: repeats.map(cellOf),
        evidence: repeats.slice(0, 24).map(cellOf),
        detail: `${repeats.length} entries in column ${columnName(col)} of ${p.name} are also in ${names.join(" and ")}, each with the same ${header ? `"${header}"` : "amount"}, ${fmt(total)} in all: ${examples.join(", ")} and ${repeats.length - 3} more. If they are the same entries, they are counted twice.`,
      });
    }
  });
  return findings.slice(0, 10);
}
