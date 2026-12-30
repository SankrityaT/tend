import type ExcelJS from "exceljs";
import type { CfRuleInput, Cfvo, Dxf } from "@ironcalc/wasm";
import type { Model } from "./calculation.js";
import { hexOf } from "./xlsx-style.js";

/**
 * Conditional formatting: the rules that colour a cell by what it holds,
 * rather than colouring it once and for all. People use them for overdue
 * dates, negative variances and duplicated references, so a workbook that
 * arrives with them should keep them, and one Tend adds them to should
 * still export.
 *
 * The engine keeps the same rule kinds Excel does and works out each
 * cell's look itself, so the grid draws them with nothing extra. The two
 * sides disagree on a few names, and Excel writes some rules as a type of
 * their own where the engine uses one rule with an operator; that is what
 * this file is for. Rules neither side can express are counted, never
 * guessed at.
 */

/** A rule as ExcelJS reads and writes one. Its own type only names the
 *  kinds its writer renders, while a real file holds more, so the shape is
 *  spelled out here and narrowed back on the way out. */
type ExcelRule = {
  type: string;
  priority?: number;
  style?: Partial<ExcelJS.Style>;
  text?: string;
  formulae?: unknown[];
  operator?: string;
  timePeriod?: string;
  rank?: number;
  percent?: boolean;
  bottom?: boolean;
  aboveAverage?: boolean;
  cfvo?: { type?: string; value?: number }[];
  color?: unknown;
  gradient?: boolean;
  showValue?: boolean;
};
type ExcelCf = { ref: string; rules: ExcelRule[] };

/** Excel's cellIs operators and the engine's, which differ only in case. */
const VALUE_OPS: Record<string, string> = {
  equal: "Equal",
  notEqual: "NotEqual",
  greaterThan: "GreaterThan",
  greaterThanOrEqual: "GreaterThanOrEqual",
  lessThan: "LessThan",
  lessThanOrEqual: "LessThanOrEqual",
  between: "Between",
  notBetween: "NotBetween",
};
const EXCEL_OPS: Record<string, string> = Object.fromEntries(
  Object.entries(VALUE_OPS).map(([excel, engine]) => [engine, excel]),
);
/** Excel writes "text contains" as its own rule type per operator. */
const TEXT_TYPES: Record<string, string> = {
  containsText: "Contains",
  notContainsText: "DoesNotContain",
  beginsWith: "BeginsWith",
  endsWith: "EndsWith",
};
/** The rules Excel writes as a containsText operator, which the engine
 *  keeps as rules of their own. */
const PLAIN_TYPES: Record<string, string> = {
  containsBlanks: "Blanks",
  notContainsBlanks: "NotBlanks",
  containsErrors: "Errors",
  notContainsErrors: "NoErrors",
};
const PLAIN_BACK: Record<string, string> = Object.fromEntries(
  Object.entries(PLAIN_TYPES).map(([excel, engine]) => [engine, excel]),
);
const PERIODS: Record<string, string> = {
  yesterday: "Yesterday",
  today: "Today",
  tomorrow: "Tomorrow",
  last7Days: "Last7Days",
  lastWeek: "LastWeek",
  thisWeek: "ThisWeek",
  nextWeek: "NextWeek",
  lastMonth: "LastMonth",
  thisMonth: "ThisMonth",
  nextMonth: "NextMonth",
};
const PERIODS_BACK: Record<string, string> = Object.fromEntries(
  Object.entries(PERIODS).map(([excel, engine]) => [engine, excel]),
);

const text = (value: unknown) =>
  typeof value === "string"
    ? value
    : typeof value === "number"
      ? String(value)
      : "";
/** Excel formulas in a rule come with or without their leading "=". */
const formula = (value: unknown) => text(value).replace(/^=/, "").trim();

function cfvoOf(v: { type?: string; value?: number } | undefined): Cfvo | null {
  if (!v) return null;
  const number = typeof v.value === "number" ? v.value : 0;
  switch (v.type) {
    case "min":
    case "autoMin":
      return "Min";
    case "max":
    case "autoMax":
      return "Max";
    case "num":
      return { Number: number };
    case "percent":
      return { Percent: number };
    case "percentile":
      return { Percentile: number };
    case "formula":
      return { Formula: formula(v.value) };
    default:
      return null;
  }
}

function cfvoBack(v: Cfvo): { type: string; value?: number } {
  if (v === "Min") return { type: "min" };
  if (v === "Max") return { type: "max" };
  if ("Number" in v) return { type: "num", value: v.Number };
  if ("Percent" in v) return { type: "percent", value: v.Percent };
  if ("Percentile" in v) return { type: "percentile", value: v.Percentile };
  return { type: "formula", value: Number(v.Formula) };
}

/** An Excel rule's look, as the engine's Dxf. */
function dxfOf(
  style: Partial<ExcelJS.Style> | undefined,
  theme: string[],
): Dxf {
  const out: Dxf = {};
  const font = style?.font;
  if (font) {
    const color = hexOf(font.color as Parameters<typeof hexOf>[0], theme);
    const f = {
      ...(font.bold ? { b: true } : {}),
      ...(font.italic ? { i: true } : {}),
      ...(font.underline ? { u: true } : {}),
      ...(font.strike ? { strike: true } : {}),
      ...(color ? { color } : {}),
    };
    if (Object.keys(f).length) out.font = f;
  }
  const fill = style?.fill;
  if (fill && fill.type === "pattern" && fill.pattern !== "none") {
    const color = hexOf(
      (fill.pattern === "solid"
        ? fill.fgColor
        : (fill.bgColor ?? fill.fgColor)) as Parameters<typeof hexOf>[0],
      theme,
    );
    if (color) out.fill = { color };
  }
  if (style?.numFmt) out.num_fmt = { num_fmt_id: 0, format_code: style.numFmt };
  return out;
}

/** The engine's Dxf, as an Excel rule's look. */
function dxfBack(dxf: Dxf | null, m: Model): Partial<ExcelJS.Style> {
  const out: Partial<ExcelJS.Style> = {};
  if (!dxf) return out;
  const argb = (color: unknown) => {
    const hex = m.resolveColor(color as never);
    return hex && /^#[0-9A-Fa-f]{6}$/.test(hex)
      ? { argb: `FF${hex.slice(1).toUpperCase()}` }
      : undefined;
  };
  if (dxf.font) {
    const font: Partial<ExcelJS.Font> = {};
    if (dxf.font.b) font.bold = true;
    if (dxf.font.i) font.italic = true;
    if (dxf.font.u) font.underline = true;
    if (dxf.font.strike) font.strike = true;
    const color = argb(dxf.font.color);
    if (color) font.color = color;
    if (Object.keys(font).length) out.font = font;
  }
  const fill = argb(dxf.fill?.color);
  if (fill) out.fill = { type: "pattern", pattern: "solid", fgColor: fill };
  if (dxf.num_fmt?.format_code) out.numFmt = dxf.num_fmt.format_code;
  return out;
}

/** The first cell of a range, which Excel's text and date rules are
 *  written against. */
function topLeft(ref: string) {
  const first = ref.split(/[\s,]+/)[0] ?? "";
  return (first.split(":")[0] || "A1").replace(/\$/g, "");
}

function ruleOf(
  rule: ExcelRule,
  ref: string,
  theme: string[],
): CfRuleInput | null {
  const format = dxfOf(rule.style, theme);
  const stop_if_true = false;
  const first = formula(rule.formulae?.[0]);
  const second = rule.formulae?.[1] ? formula(rule.formulae[1]) : null;
  switch (rule.type) {
    case "cellIs": {
      const operator = VALUE_OPS[rule.operator ?? ""];
      if (!operator || !first) return null;
      return {
        type: "CellIs",
        operator: operator as never,
        formula: first,
        formula2: second,
        format,
        stop_if_true,
      };
    }
    case "expression":
      return first
        ? { type: "Formula", formula: first, format, stop_if_true }
        : null;
    case "containsText": {
      const plain = PLAIN_TYPES[rule.operator ?? ""];
      if (plain)
        return { type: plain as never, format, stop_if_true } as CfRuleInput;
      const operator = TEXT_TYPES[rule.operator ?? "containsText"];
      if (!operator) return null;
      return {
        type: "Text",
        operator: operator as never,
        value: text(rule.text),
        format,
        stop_if_true,
      };
    }
    case "beginsWith":
    case "endsWith":
    case "notContainsText":
      return {
        type: "Text",
        operator: TEXT_TYPES[rule.type] as never,
        value: text(rule.text),
        format,
        stop_if_true,
      };
    case "duplicateValues":
      return { type: "DuplicateValues", format, stop_if_true };
    case "uniqueValues":
      return { type: "UniqueValues", format, stop_if_true };
    case "aboveAverage":
      return {
        type: rule.aboveAverage === false ? "BelowAverage" : "AboveAverage",
        format,
        stop_if_true,
      };
    case "top10":
      return {
        type: rule.bottom ? "Bottom10" : "Top10",
        rank: Math.max(1, Math.round(rule.rank ?? 10)),
        percent: rule.percent === true,
        format,
        stop_if_true,
      };
    case "timePeriod": {
      const period = PERIODS[rule.timePeriod ?? ""];
      if (!period) return null;
      return {
        type: "TimePeriod",
        time_period: period as never,
        date1: null,
        date2: null,
        format,
        stop_if_true,
      };
    }
    case "colorScale": {
      const colors = (rule.color ?? []) as unknown[];
      const thresholds = (rule.cfvo ?? [])
        .map((v, i) => {
          const cfvo = cfvoOf(v);
          const color = hexOf(colors[i] as Parameters<typeof hexOf>[0], theme);
          return cfvo && color ? { cfvo, color } : null;
        })
        .filter((t): t is { cfvo: Cfvo; color: string } => t !== null);
      return thresholds.length >= 2 ? { type: "ColorScale", thresholds } : null;
    }
    case "dataBar":
      return {
        type: "DataBar",
        min: cfvoOf(rule.cfvo?.[0]),
        max: cfvoOf(rule.cfvo?.[1]),
        positive_color:
          hexOf(rule.color as Parameters<typeof hexOf>[0], theme) ?? "#638EC6",
        negative_color: "#FF0000",
        is_gradient: rule.gradient !== false,
        show_value: rule.showValue !== false,
      };
    default:
      // Icon sets and anything newer: counted, not guessed at.
      return null;
  }
}

/**
 * Excel's rules for one sheet, added to the engine. Returns how many were
 * left behind, for the compatibility report.
 */
export function readConditional(
  m: Model,
  sheet: number,
  formattings: ExcelCf[] | undefined,
  theme: string[],
) {
  let dropped = 0;
  for (const cf of formattings ?? []) {
    // Excel allows several ranges in one rule, space separated.
    const ranges = String(cf.ref ?? "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .slice(0, 8);
    if (!ranges.length) continue;
    for (const rule of cf.rules ?? []) {
      const made = ruleOf(rule, cf.ref, theme);
      if (!made) {
        dropped++;
        continue;
      }
      for (const range of ranges)
        try {
          m.addConditionalFormatting(sheet, range.replace(/\$/g, ""), made);
        } catch {
          dropped++;
        }
    }
  }
  return dropped;
}

/**
 * The engine's rules for one sheet, as Excel writes them. Rules whose kind
 * Excel's writer does not render are expressed as the formula they stand
 * for, the way Excel itself expands a text rule.
 */
export function writeConditional(m: Model, sheet: number) {
  const out: { ref: string; rules: ExcelRule[] }[] = [];
  const list = m.getConditionalFormattingList(sheet);
  for (const view of list) {
    const dxf = m.getDxfForConditionalFormatting(sheet, view.index);
    const style = dxfBack(dxf, m);
    const rule = view.cf_rule;
    const priority = view.priority;
    const cell = topLeft(view.range);
    const quoted = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const expression = (text: string): ExcelRule =>
      ({
        type: "expression",
        priority,
        style,
        formulae: [text],
      }) as ExcelRule;
    let made: ExcelRule | null = null;
    switch (rule.type) {
      case "CellIs":
        made = {
          type: "cellIs",
          priority,
          style,
          operator: EXCEL_OPS[rule.operator] as never,
          formulae: [rule.formula, ...(rule.formula2 ? [rule.formula2] : [])],
        } as ExcelRule;
        break;
      case "Formula":
        made = expression(rule.formula);
        break;
      case "Text":
        made =
          rule.operator === "Contains"
            ? ({
                type: "containsText",
                priority,
                style,
                operator: "containsText",
                text: rule.value,
              } as ExcelRule)
            : expression(
                rule.operator === "DoesNotContain"
                  ? `ISERROR(SEARCH(${quoted(rule.value)},${cell}))`
                  : rule.operator === "BeginsWith"
                    ? `LEFT(${cell},${rule.value.length})=${quoted(rule.value)}`
                    : rule.operator === "EndsWith"
                      ? `RIGHT(${cell},${rule.value.length})=${quoted(rule.value)}`
                      : `EXACT(${cell},${quoted(rule.value)})`,
              );
        break;
      case "Blanks":
      case "NotBlanks":
      case "Errors":
      case "NoErrors":
        made = {
          type: "containsText",
          priority,
          style,
          operator: PLAIN_BACK[rule.type] as never,
        } as ExcelRule;
        break;
      case "DuplicateValues":
      case "UniqueValues": {
        const absolute = view.range
          .split(":")
          .map((part) => part.replace(/([A-Z]+)(\d+)/, "$$$1$$$2"))
          .join(":");
        made = expression(
          `COUNTIF(${absolute},${cell})${rule.type === "DuplicateValues" ? ">1" : "=1"}`,
        );
        break;
      }
      case "AboveAverage":
      case "BelowAverage":
        made = {
          type: "aboveAverage",
          priority,
          style,
          aboveAverage: rule.type === "AboveAverage",
        } as ExcelRule;
        break;
      case "Top10":
      case "Bottom10":
        made = {
          type: "top10",
          priority,
          style,
          rank: rule.rank,
          percent: rule.percent,
          bottom: rule.type === "Bottom10",
        } as ExcelRule;
        break;
      case "TimePeriod": {
        const period = PERIODS_BACK[rule.time_period];
        if (period)
          made = {
            type: "timePeriod",
            priority,
            style,
            timePeriod: period,
          } as ExcelRule;
        break;
      }
      case "ColorScale":
        made = {
          type: "colorScale",
          priority,
          cfvo: rule.thresholds.map((t) => cfvoBack(t.cfvo)),
          color: rule.thresholds.map((t) => ({
            argb: `FF${(m.resolveColor(t.color as never) ?? "#FFFFFF").slice(1).toUpperCase()}`,
          })),
        } as ExcelRule;
        break;
      case "DataBar":
        made = {
          type: "dataBar",
          priority,
          cfvo: [cfvoBack(rule.min ?? "Min"), cfvoBack(rule.max ?? "Max")],
          color: {
            argb: `FF${(m.resolveColor(rule.positive_color as never) ?? "#638EC6").slice(1).toUpperCase()}`,
          },
          gradient: rule.is_gradient,
          showValue: rule.show_value,
        } as ExcelRule;
        break;
      default:
        made = null;
    }
    if (!made) continue;
    const already = out.find((cf) => cf.ref === view.range);
    if (already) already.rules.push(made);
    else out.push({ ref: view.range, rules: [made] });
  }
  return out;
}
