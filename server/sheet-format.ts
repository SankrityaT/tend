import { z } from "zod";
import type { BorderStyle, BorderType, CfRuleInput, Dxf } from "@ironcalc/wasm";
import { decode, encode, cellRef, columnName } from "./calculation.js";
import type { Model } from "./calculation.js";
import { parseCell } from "./evidence.js";
import { MAX_COLS } from "./files.js";

/**
 * The look of a range, proposed the way a change to its contents is: what
 * numbers wear (currency, percentages, dates), what stands out (bold,
 * colour), and the rules that colour a cell by what it holds. This is the
 * everyday half of a spreadsheet that has nothing to do with formulas, and
 * without it an agent can find a problem but never point at it.
 *
 * Colours are a named few rather than any hex the model invents, so a
 * workbook keeps looking like a workbook and the approval card can say
 * what a change does in words.
 */

/** The named looks, and the colours they carry. Excel's own highlight
 *  colours, which people already read as bad, watch and good. */
const PAINT = {
  red: { fill: "#FFC7CE", font: "#9C0006" },
  amber: { fill: "#FFEB9C", font: "#9C6500" },
  green: { fill: "#C6EFCE", font: "#006100" },
  grey: { fill: "#EDEDED", font: "#3F3F3F" },
  blue: { fill: "#DDEBF7", font: "#1F4E79" },
} as const;
type Paint = keyof typeof PAINT;
const COLORS = ["", ...Object.keys(PAINT), "black", "white"] as const;
const HEX: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(PAINT).map(([name, paint]) => [name, paint.font]),
  ),
  black: "#000000",
  white: "#FFFFFF",
};
const SWITCH = ["", "on", "off"] as const;

/** What a person calls an edge, and what the engine calls it. */
const EDGES: Record<string, BorderType> = {
  all: "All" as BorderType,
  outer: "Outer" as BorderType,
  inner: "Inner" as BorderType,
  top: "Top" as BorderType,
  bottom: "Bottom" as BorderType,
  left: "Left" as BorderType,
  right: "Right" as BorderType,
  none: "None" as BorderType,
};

export const formatSchema = z.object({
  title: z.string().min(1).max(80),
  looks: z
    .array(
      z.object({
        range: z.string().max(150),
        /** An Excel number format, "" to leave it alone. */
        number_format: z.string().max(40),
        bold: z.enum(SWITCH),
        italic: z.enum(SWITCH),
        underline: z.enum(SWITCH),
        strike: z.enum(SWITCH),
        text_color: z.enum(COLORS),
        fill_color: z.enum(COLORS),
        align: z.enum(["", "left", "center", "right"]),
        /** Where the text sits when the row is taller than one line. */
        vertical: z.enum(["", "top", "middle", "bottom"]),
        /** Long text shown on several lines inside its own cell rather
         *  than running under the cell beside it. */
        wrap: z.enum(SWITCH),
        /** Points. Zero leaves it alone. */
        font_size: z.number().min(0).max(72),
        /** Which edges get a line: the whole block, its outside, the
         *  lines between its cells, one side, or none at all. */
        border: z.enum([
          "",
          "all",
          "outer",
          "inner",
          "top",
          "bottom",
          "left",
          "right",
          "none",
        ]),
        /** How that line looks. Thin unless said otherwise. */
        border_style: z.enum([
          "",
          "thin",
          "medium",
          "thick",
          "double",
          "dotted",
        ]),
      }),
    )
    .max(20),
  rules: z
    .array(
      z.object({
        range: z.string().max(150),
        when: z.enum([
          "greater_than",
          "less_than",
          "equal_to",
          "not_equal_to",
          "between",
          "text_contains",
          "blank",
          "not_blank",
          "error",
          "duplicate",
          "top",
          "bottom",
          "above_average",
          "below_average",
        ]),
        /** The number, text or rank the rule turns on; "" where the rule
         *  needs none (blank, duplicate, above average). */
        value: z.string().max(60),
        /** The second number, for "between" only. */
        value2: z.string().max(60),
        look: z.enum(["red", "amber", "green", "grey", "blue"]),
      }),
    )
    .max(10),
});
export type FormatPlan = z.infer<typeof formatSchema>;

/** Number formats are written by hand, so they are checked rather than
 *  trusted: Excel's own vocabulary and nothing else. */
const FORMAT = /^[0#?.,;%\s"'$€£¥₹\-+()/\\@dmyhsAMP[\]*_:]+$/;
const MAX_CELLS = 100_000;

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
  const props = m.getWorksheetsProperties();
  const found = props.findIndex(
    (p) => p.name.toLowerCase() === name.toLowerCase(),
  );
  if (found < 0) throw new Error(`There is no sheet called ${name}.`);
  return found;
};

/** "B2:D40" for the card, with the sheet named only when it must be. */
const rangeText = (
  sheet: string,
  r: { top: number; bottom: number; left: number; right: number },
) =>
  `${cellRef(sheet, r.top, r.left)}${
    r.top === r.bottom && r.left === r.right
      ? ""
      : `:${columnName(r.right)}${r.bottom}`
  }`;

/** What one look does, in the owner's words. */
function looksLike(look: FormatPlan["looks"][number]) {
  const said: string[] = [];
  if (look.number_format) said.push(`shown as ${look.number_format}`);
  if (look.bold) said.push(look.bold === "on" ? "bold" : "not bold");
  if (look.italic) said.push(look.italic === "on" ? "italic" : "not italic");
  if (look.underline)
    said.push(look.underline === "on" ? "underlined" : "not underlined");
  if (look.strike)
    said.push(look.strike === "on" ? "struck through" : "not struck through");
  if (look.text_color) said.push(`${look.text_color} text`);
  if (look.fill_color) said.push(`${look.fill_color} background`);
  if (look.align) said.push(`aligned ${look.align}`);
  if (look.vertical) said.push(`sitting at the ${look.vertical}`);
  if (look.wrap)
    said.push(
      look.wrap === "on" ? "wrapped onto several lines" : "on one line",
    );
  if (look.font_size) said.push(`${look.font_size}pt`);
  if (look.border)
    said.push(
      look.border === "none"
        ? "no lines"
        : `${look.border_style || "thin"} ${
            look.border === "all"
              ? "lines all through"
              : look.border === "outer"
                ? "line around it"
                : look.border === "inner"
                  ? "lines between the cells"
                  : `line on the ${look.border}`
          }`,
    );
  return said.join(", ");
}

/** What one rule does, in the owner's words. */
function ruleText(rule: FormatPlan["rules"][number]) {
  const what =
    rule.when === "greater_than"
      ? `over ${rule.value}`
      : rule.when === "less_than"
        ? `under ${rule.value}`
        : rule.when === "equal_to"
          ? `equal to ${rule.value}`
          : rule.when === "not_equal_to"
            ? `not equal to ${rule.value}`
            : rule.when === "between"
              ? `between ${rule.value} and ${rule.value2}`
              : rule.when === "text_contains"
                ? `containing “${rule.value}”`
                : rule.when === "blank"
                  ? "left empty"
                  : rule.when === "not_blank"
                    ? "filled in"
                    : rule.when === "error"
                      ? "holding an error"
                      : rule.when === "duplicate"
                        ? "repeated in the range"
                        : rule.when === "top"
                          ? `in the top ${rule.value || 10}`
                          : rule.when === "bottom"
                            ? `in the bottom ${rule.value || 10}`
                            : rule.when === "above_average"
                              ? "above the average"
                              : "below the average";
  return `cells ${what} turn ${rule.look}`;
}

function cfRule(rule: FormatPlan["rules"][number]): CfRuleInput {
  const paint = PAINT[rule.look as Paint];
  const format: Dxf = {
    font: { b: true, color: paint.font },
    fill: { color: paint.fill },
  };
  const stop_if_true = false;
  const number = (text: string, what: string) => {
    const value = Number(text.replace(/[,\s]/g, ""));
    if (!Number.isFinite(value)) throw new Error(`${what} needs a number.`);
    return String(value);
  };
  switch (rule.when) {
    case "greater_than":
    case "less_than":
    case "equal_to":
    case "not_equal_to":
      return {
        type: "CellIs",
        operator: (
          {
            greater_than: "GreaterThan",
            less_than: "LessThan",
            equal_to: "Equal",
            not_equal_to: "NotEqual",
          } as const
        )[rule.when] as never,
        formula: number(rule.value, "That rule"),
        formula2: null,
        format,
        stop_if_true,
      };
    case "between":
      return {
        type: "CellIs",
        operator: "Between",
        formula: number(rule.value, "A range rule"),
        formula2: number(rule.value2, "A range rule"),
        format,
        stop_if_true,
      };
    case "text_contains":
      if (!rule.value.trim()) throw new Error("Say what text to look for.");
      return {
        type: "Text",
        operator: "Contains",
        value: rule.value,
        format,
        stop_if_true,
      };
    case "blank":
      return { type: "Blanks", format, stop_if_true };
    case "not_blank":
      return { type: "NotBlanks", format, stop_if_true };
    case "error":
      return { type: "Errors", format, stop_if_true };
    case "duplicate":
      return { type: "DuplicateValues", format, stop_if_true };
    case "top":
    case "bottom":
      return {
        type: rule.when === "top" ? "Top10" : "Bottom10",
        rank: Math.max(1, Math.min(1000, Math.round(Number(rule.value) || 10))),
        percent: false,
        format,
        stop_if_true,
      };
    case "above_average":
      return { type: "AboveAverage", format, stop_if_true };
    default:
      return { type: "BelowAverage", format, stop_if_true };
  }
}

/**
 * The look applied to a copy of the workbook. Nothing about a cell's
 * contents changes, so the card shows the ranges, what each one now wears
 * and how the first few cells read once it is on.
 */
export function planFormat(bytes: string, plan: FormatPlan) {
  if (!plan.looks.length && !plan.rules.length)
    throw new Error("Say what to format.");
  const m = decode(bytes);
  try {
    let cells = 0;
    const looks = plan.looks.map((look) => {
      if (!looksLike(look))
        throw new Error(`Say what ${look.range} should look like.`);
      const r = rangeOf(look.range);
      const sheet = sheetIndex(m, r.sheet);
      const width = r.right - r.left + 1,
        height = r.bottom - r.top + 1;
      cells += width * height;
      if (cells > MAX_CELLS)
        throw new Error(
          `Format at most ${MAX_CELLS.toLocaleString()} cells at a time.`,
        );
      const area = { sheet, row: r.top, column: r.left, width, height };
      const before = samples(m, sheet, r);
      const set = (path: string, value: string) => {
        try {
          m.updateRangeStyle(area, path, value);
        } catch (cause) {
          throw new Error(`${look.range} cannot be formatted that way.`, {
            cause,
          });
        }
      };
      if (look.number_format) {
        const format = look.number_format.trim();
        if (format !== "general" && !FORMAT.test(format))
          throw new Error(`${format} is not a number format.`);
        set("num_fmt", format);
      }
      if (look.bold) set("font.b", look.bold === "on" ? "true" : "false");
      if (look.italic) set("font.i", look.italic === "on" ? "true" : "false");
      if (look.text_color) set("font.color", HEX[look.text_color]);
      if (look.fill_color)
        set(
          "fill.color",
          look.fill_color in PAINT
            ? PAINT[look.fill_color as Paint].fill
            : HEX[look.fill_color],
        );
      if (look.underline)
        set("font.u", look.underline === "on" ? "true" : "false");
      if (look.strike)
        set("font.strike", look.strike === "on" ? "true" : "false");
      if (look.align) set("alignment.horizontal", look.align);
      // The engine writes "center" where a person says middle.
      if (look.vertical)
        set(
          "alignment.vertical",
          look.vertical === "middle" ? "center" : look.vertical,
        );
      if (look.wrap)
        set("alignment.wrap_text", look.wrap === "on" ? "true" : "false");
      if (look.font_size) set("font.size", String(look.font_size));
      // Lines are their own thing in the engine rather than a style
      // path, because which edges they land on depends on the shape of
      // what is selected.
      if (look.border)
        try {
          m.setAreaWithBorder(area, {
            item: {
              style: (look.border_style || "thin") as BorderStyle,
              color: "#B0B0B0",
            },
            type: EDGES[look.border],
          });
        } catch (cause) {
          throw new Error(`${look.range} cannot be formatted that way.`, {
            cause,
          });
        }
      return {
        range: rangeText(m.getWorksheetsProperties()[sheet].name, r),
        change: looksLike(look),
        cells: width * height,
        samples: before.map((cell, i) => ({
          ...cell,
          after: m.getFormattedCellValue(sheet, cell.row, cell.column),
          key: i,
        })),
      };
    });
    const rules = plan.rules.map((rule) => {
      const r = rangeOf(rule.range);
      const sheet = sheetIndex(m, r.sheet);
      const name = m.getWorksheetsProperties()[sheet].name;
      const range = `${columnName(r.left)}${r.top}:${columnName(r.right)}${r.bottom}`;
      // The rule is built first, so a rule that asks for something it
      // cannot have says so in its own words.
      const made = cfRule(rule);
      try {
        m.addConditionalFormatting(sheet, range, made);
      } catch (cause) {
        throw new Error(`${rule.range} cannot take that rule.`, { cause });
      }
      return { range: rangeText(name, r), change: ruleText(rule) };
    });
    m.evaluate();
    return {
      title: plan.title.trim(),
      looks,
      rules,
      cells,
      preview: encode(m),
    };
  } finally {
    m.free();
  }
}

/** The first few filled cells of a range, as they read now. */
function samples(
  m: Model,
  sheet: number,
  r: { top: number; bottom: number; left: number; right: number },
) {
  const out: { row: number; column: number; cell: string; before: string }[] =
    [];
  const name = m.getWorksheetsProperties()[sheet].name;
  for (let row = r.top; row <= r.bottom && out.length < 3; row++)
    for (let column = r.left; column <= r.right && out.length < 3; column++) {
      const value = m.getFormattedCellValue(sheet, row, column);
      if (!value) continue;
      out.push({
        row,
        column,
        cell: cellRef(name, row, column),
        before: value,
      });
    }
  return out;
}
