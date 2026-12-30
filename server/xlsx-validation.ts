import type ExcelJS from "exceljs";
import {
  ruleTextOf,
  type Rule,
  type Validation,
} from "./workbook-validation.js";

/**
 * Data validation as Excel writes it, both ways. Excel keeps a rule
 * against every cell it covers and squeezes them back into rectangles on
 * the way out; Tend keeps rectangles, so coming in they are gathered back
 * up. Rules neither side can express (a formula of one's own) are counted
 * rather than guessed at.
 */

type ExcelValidation = {
  type: string;
  operator?: string;
  formulae?: unknown[];
  allowBlank?: boolean;
  prompt?: string;
};

const MAX_RULES = 60;

const text = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value.trim();
  return "";
};
const number = (value: unknown) => {
  const parsed = Number(text(value).replace(/[,\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

/** The list options Excel writes inline: "Paid,Unpaid,Overdue". */
const inlineOptions = (formula: string) => {
  const quoted = /^"(.*)"$/.exec(formula.trim());
  if (!quoted) return null;
  return quoted[1]
    .split(",")
    .map((option) => option.trim())
    .filter(Boolean);
};

/** One of Excel's rules, as one of ours, or null when it is not one. */
export function ruleOf(dv: ExcelValidation): Rule | null {
  const first = dv.formulae?.[0],
    second = dv.formulae?.[1];
  const ends = (asText: boolean) => {
    const a = asText ? text(first) : number(first),
      b = asText ? text(second) : number(second);
    switch (dv.operator) {
      case "between":
        return { min: a, max: b };
      case "notBetween":
        return null;
      case "greaterThan":
      case "greaterThanOrEqual":
        return { min: a, max: asText ? "" : null };
      case "lessThan":
      case "lessThanOrEqual":
        return { min: asText ? "" : null, max: a };
      default:
        return null;
    }
  };
  switch (dv.type) {
    case "list": {
      const formula = text(first);
      if (!formula) return null;
      const options = inlineOptions(formula);
      if (options?.length) return { kind: "list", options };
      return { kind: "from", range: formula.replace(/^=/, "") };
    }
    case "whole":
    case "decimal": {
      const range = ends(false) as { min: number | null; max: number | null };
      return range && (range.min !== null || range.max !== null)
        ? { kind: dv.type, min: range.min, max: range.max }
        : null;
    }
    case "date": {
      const range = ends(true) as { min: string; max: string };
      return range && (range.min || range.max)
        ? { kind: "date", min: range.min, max: range.max }
        : null;
    }
    case "textLength": {
      const range = ends(false) as { min: number | null; max: number | null };
      // "More than none" is how Excel writes "this has to be filled in".
      if (range && range.min === 0 && range.max === null)
        return { kind: "notblank" };
      return range && (range.min !== null || range.max !== null)
        ? { kind: "length", min: range.min, max: range.max }
        : null;
    }
    default:
      return null;
  }
}

/** One of ours, as Excel writes it. */
export function excelRule(rule: Rule): ExcelValidation {
  const between = (min: unknown, max: unknown) =>
    min !== null && min !== "" && max !== null && max !== ""
      ? { operator: "between", formulae: [min, max] }
      : min !== null && min !== ""
        ? { operator: "greaterThanOrEqual", formulae: [min] }
        : { operator: "lessThanOrEqual", formulae: [max] };
  switch (rule.kind) {
    case "list":
      return {
        type: "list",
        allowBlank: true,
        formulae: [`"${rule.options.join(",")}"`],
      };
    case "from":
      return { type: "list", allowBlank: true, formulae: [rule.range] };
    case "whole":
    case "decimal":
      return {
        type: rule.kind,
        allowBlank: true,
        ...between(rule.min, rule.max),
      };
    case "date":
      return { type: "date", allowBlank: true, ...between(rule.min, rule.max) };
    case "length":
      return {
        type: "textLength",
        allowBlank: true,
        ...between(rule.min, rule.max),
      };
    default:
      return {
        type: "textLength",
        allowBlank: false,
        operator: "greaterThan",
        formulae: [0],
      };
  }
}

const address = (ref: string) => {
  const match = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(ref.trim().toUpperCase());
  if (!match) return null;
  return {
    row: Number(match[2]),
    col: [...match[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0),
  };
};

/**
 * Excel's per-cell rules gathered back into rectangles: the largest block
 * each rule covers, then the next, so a column of statuses is one rule
 * again rather than two hundred.
 */
export function readDataValidations(
  model: Record<string, ExcelValidation | undefined> | undefined,
  within: { rows: number; columns: number },
) {
  const byRule = new Map<string, { rule: Rule; cells: Set<string> }>();
  let dropped = 0;
  for (const [ref, dv] of Object.entries(model ?? {})) {
    if (!dv) continue;
    const at = address(ref);
    if (!at || at.row > within.rows || at.col > within.columns) continue;
    const rule = ruleOf(dv);
    if (!rule) {
      dropped++;
      continue;
    }
    const key = ruleTextOf(rule);
    const found = byRule.get(key) ?? { rule, cells: new Set<string>() };
    found.cells.add(`${at.row}:${at.col}`);
    byRule.set(key, found);
  }
  const out: Validation[] = [];
  for (const { rule, cells } of byRule.values()) {
    const left = [...cells]
      .map((key) => key.split(":").map(Number) as [number, number])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const taken = new Set<string>();
    for (const [row, col] of left) {
      if (taken.has(`${row}:${col}`)) continue;
      // Out to the right while the rule holds, then down while the whole
      // width holds: the block a person would have selected.
      let right = col;
      while (
        cells.has(`${row}:${right + 1}`) &&
        !taken.has(`${row}:${right + 1}`)
      )
        right++;
      let bottom = row;
      for (;;) {
        const next = bottom + 1;
        let whole = true;
        for (let c = col; c <= right && whole; c++)
          whole = cells.has(`${next}:${c}`) && !taken.has(`${next}:${c}`);
        if (!whole) break;
        bottom = next;
      }
      for (let r = row; r <= bottom; r++)
        for (let c = col; c <= right; c++) taken.add(`${r}:${c}`);
      out.push({ top: row, left: col, bottom, right, rule });
      if (out.length >= MAX_RULES) return { validations: out, dropped };
    }
  }
  return { validations: out, dropped };
}

/** Each of ours as one entry Excel's writer keeps as a range. */
export function writeDataValidations(
  sheet: ExcelJS.Worksheet,
  list: Validation[],
  letters: (column: number) => string,
) {
  const model = (
    sheet as unknown as {
      dataValidations: { model: Record<string, ExcelValidation> };
    }
  ).dataValidations.model;
  for (const v of list)
    model[`${letters(v.left)}${v.top}:${letters(v.right)}${v.bottom}`] =
      excelRule(v.rule);
}
