import { z } from "zod";
import { decode, encode, cellRef, columnName } from "./calculation.js";
import type { Model } from "./calculation.js";
import { parseCell } from "./evidence.js";
import {
  readValidations,
  ruleAt,
  saysWhat,
  whyNot,
  writeValidations,
  type Rule,
  type Validation,
} from "./workbook-validation.js";
import { MAX_COLS } from "./files.js";

/**
 * Entry rules proposed for a range: a list to pick from, a number or date
 * between two ends, a length, or simply not empty. Excel calls this data
 * validation, and it is how a column of statuses stays a column of
 * statuses instead of drifting into "pd", "PAID?" and "done".
 *
 * A rule is proposed with what already breaks it, because that is the
 * useful part: setting the rule is easy, knowing the eleven rows that
 * disagree with it is the work.
 */

export const validationSchema = z.object({
  title: z.string().min(1).max(80),
  rules: z
    .array(
      z.object({
        range: z.string().max(150),
        kind: z.enum([
          "list",
          "from",
          "whole",
          "decimal",
          "date",
          "length",
          "notblank",
        ]),
        /** The values to pick from, for a list. */
        options: z.array(z.string().max(60)).max(40),
        /** The cells the values come from, for a list too long to write. */
        from_range: z.string().max(150),
        /** The ends, as text: numbers, or dates as 2026-04-01. "" for none. */
        min: z.string().max(40),
        max: z.string().max(40),
      }),
    )
    .min(1)
    .max(10),
});
export type ValidationPlan = z.infer<typeof validationSchema>;

const MAX_BREAKS = 12;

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

const number = (text: string, what: string) => {
  if (!text.trim()) return null;
  const value = Number(text.replace(/[,\s]/g, ""));
  if (!Number.isFinite(value)) throw new Error(`${what} needs a number.`);
  return value;
};

/** One asked-for rule, checked for the parts it cannot do without. */
function ruleOf(ask: ValidationPlan["rules"][number]): Rule {
  switch (ask.kind) {
    case "list": {
      const options = [
        ...new Set(ask.options.map((o) => o.trim()).filter(Boolean)),
      ];
      if (options.length < 2)
        throw new Error(
          `${ask.range} needs at least two values to pick from, or a range to take them from.`,
        );
      return { kind: "list", options };
    }
    case "from": {
      if (!ask.from_range.trim())
        throw new Error(`${ask.range} needs the cells its values come from.`);
      // Named so the grid can read it back, and Excel after that.
      const from = rangeOf(ask.from_range);
      return {
        kind: "from",
        range: `${from.sheet}!${columnName(from.left)}${from.top}:${columnName(from.right)}${from.bottom}`,
      };
    }
    case "whole":
    case "decimal":
    case "length": {
      const min = number(ask.min, `The rule for ${ask.range}`),
        max = number(ask.max, `The rule for ${ask.range}`);
      if (min === null && max === null)
        throw new Error(`${ask.range} needs a smallest or largest value.`);
      if (min !== null && max !== null && min > max)
        throw new Error(`${ask.range} has its ends the wrong way round.`);
      return { kind: ask.kind, min, max };
    }
    case "date": {
      const when = (text: string, what: string) => {
        const value = text.trim();
        if (!value) return "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
          throw new Error(`${what} needs a date written as 2026-04-01.`);
        return value;
      };
      const min = when(ask.min, `The rule for ${ask.range}`),
        max = when(ask.max, `The rule for ${ask.range}`);
      if (!min && !max)
        throw new Error(`${ask.range} needs an earliest or latest date.`);
      return { kind: "date", min, max };
    }
    default:
      return { kind: "notblank" };
  }
}

/**
 * The rules set on a copy of the workbook, with what each one covers, how
 * it reads, and the cells that already disagree with it.
 */
export function planValidation(bytes: string, plan: ValidationPlan) {
  const m = decode(bytes);
  try {
    const bySheet = new Map<number, Validation[]>();
    const rules = plan.rules.map((ask) => {
      const r = rangeOf(ask.range);
      const sheet = sheetIndex(m, r.sheet);
      const name = m.getWorksheetsProperties()[sheet].name;
      const rule = ruleOf(ask);
      const choices =
        rule.kind === "from"
          ? optionsIn(m, rule.range, sheet)
          : rule.kind === "list"
            ? rule.options
            : undefined;
      if (rule.kind === "from" && !choices?.length)
        throw new Error(`${ask.from_range} holds nothing to pick from.`);
      // What the rule would already be broken by. The point of the card.
      const breaks: { cell: string; value: string; why: string }[] = [];
      let broken = 0;
      for (let row = r.top; row <= r.bottom; row++)
        for (let col = r.left; col <= r.right; col++) {
          const value = m.getFormattedCellValue(sheet, row, col);
          const why = whyNot(rule, value, choices);
          if (!why) continue;
          broken++;
          if (breaks.length < MAX_BREAKS)
            breaks.push({ cell: cellRef(name, row, col), value, why });
        }
      const at = bySheet.get(sheet) ?? readValidations(m, sheet);
      const covers = {
        top: r.top,
        left: r.left,
        bottom: r.bottom,
        right: r.right,
      };
      bySheet.set(sheet, [
        // One rule per range: asking again about the same cells replaces it.
        ...at.filter(
          (v) =>
            v.top !== covers.top ||
            v.left !== covers.left ||
            v.bottom !== covers.bottom ||
            v.right !== covers.right,
        ),
        { ...covers, rule },
      ]);
      return {
        range: `${cellRef(name, r.top, r.left)}:${columnName(r.right)}${r.bottom}`,
        takes: saysWhat(rule, choices),
        cells: (r.bottom - r.top + 1) * (r.right - r.left + 1),
        broken,
        breaks,
      };
    });
    for (const [sheet, list] of bySheet) writeValidations(m, sheet, list);
    return { title: plan.title.trim(), rules, preview: encode(m) };
  } finally {
    m.free();
  }
}

/** What the cells a "from" rule points at hold. */
function optionsIn(m: Model, range: string, fallback: number) {
  const at = range.lastIndexOf("!");
  const where = at < 0 ? range : range.slice(at + 1);
  const named = at < 0 ? null : range.slice(0, at);
  const sheet = named ? sheetIndex(m, named) : fallback;
  const parsed = rangeOf(`${m.getWorksheetsProperties()[sheet].name}!${where}`);
  const out: string[] = [];
  for (let row = parsed.top; row <= parsed.bottom && out.length < 200; row++)
    for (let col = parsed.left; col <= parsed.right; col++) {
      const value = m.getFormattedCellValue(sheet, row, col).trim();
      if (value && !out.includes(value)) out.push(value);
    }
  return out;
}

/**
 * Why a change would break the workbook's own entry rules, or nothing.
 * Every proposal that writes a cell asks this first, so a rule the owner
 * approved is not walked over by the next piece of work.
 */
export function breaksRules(
  m: Model,
  sheet: number,
  row: number,
  column: number,
  value: string,
  cache = new Map<number, Validation[]>(),
) {
  let list = cache.get(sheet);
  if (!list) {
    list = readValidations(m, sheet);
    cache.set(sheet, list);
  }
  if (!list.length) return null;
  const found = ruleAt(list, row, column);
  if (!found) return null;
  const choices =
    found.rule.kind === "from"
      ? optionsIn(m, found.rule.range, sheet)
      : found.rule.kind === "list"
        ? found.rule.options
        : undefined;
  const why = whyNot(found.rule, value, choices);
  if (!why) return null;
  const name = m.getWorksheetsProperties()[sheet].name;
  return `${cellRef(name, row, column)} takes ${saysWhat(found.rule, choices)}. ${why}`;
}
