import type ExcelJS from "exceljs";
import type JSZip from "jszip";
import type { Model } from "./calculation.js";
import { cellFont } from "./workbook-font.js";

/**
 * A workbook's look: fonts, fills, alignment, borders and row heights,
 * brought in from Excel and written back on export. Excel colours come as
 * RGB, theme slots with a tint, or the legacy indexed palette; all become
 * plain hex here so the grid and the engine only ever see "#RRGGBB".
 */

/** Excel's theme slots in index order: lt1, dk1, lt2, dk2, accents, links. */
const THEME_ORDER = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
];
const OFFICE_THEME = [
  "FFFFFF",
  "000000",
  "E7E6E6",
  "44546A",
  "4472C4",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "5B9BD5",
  "70AD47",
  "0563C1",
  "954F72",
];
/** The legacy 64-colour palette from index 8 (0 to 7 repeat 8 to 15). */
const INDEXED = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");

export async function themePalette(zip: JSZip | null): Promise<string[]> {
  const xml = await zip?.file("xl/theme/theme1.xml")?.async("string");
  if (!xml) return OFFICE_THEME;
  // Each slot is <a:dk1><a:sysClr lastClr="000000"/></a:dk1> or <a:srgbClr val="…"/>.
  return THEME_ORDER.map((slot, i) => {
    const block = new RegExp(`<a:${slot}>([\\s\\S]*?)</a:${slot}>`).exec(
      xml,
    )?.[1];
    const hex =
      block &&
      (/lastClr="([0-9A-Fa-f]{6})"/.exec(block)?.[1] ??
        /srgbClr val="([0-9A-Fa-f]{6})"/.exec(block)?.[1]);
    return (hex ?? OFFICE_THEME[i]).toUpperCase();
  });
}

/** Excel's tint: lighten toward white or darken toward black in HLS. */
function tinted(hex: string, tint: number) {
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  let h = 0,
    s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h =
      max === r
        ? (g - b) / d + (g < b ? 6 : 0)
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s,
    p = 2 * l - q;
  const out =
    s === 0
      ? [l, l, l]
      : [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
  return out
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

type ExcelColor = Partial<{
  argb: string;
  theme: number;
  tint: number;
  indexed: number;
}>;

export function hexOf(color: ExcelColor | undefined, theme: string[]) {
  if (!color) return undefined;
  let hex: string | undefined;
  if (typeof color.argb === "string" && /^[0-9A-Fa-f]{6,8}$/.test(color.argb))
    hex = color.argb.slice(-6).toUpperCase();
  else if (typeof color.theme === "number") hex = theme[color.theme];
  else if (typeof color.indexed === "number")
    hex =
      color.indexed === 64
        ? "000000"
        : color.indexed === 65
          ? "FFFFFF"
          : INDEXED[
              (color.indexed < 8 ? color.indexed + 8 : color.indexed) - 8
            ];
  if (!hex) return undefined;
  if (typeof color.tint === "number" && color.tint)
    hex = tinted(hex, color.tint);
  return `#${hex}`;
}

const BORDER: Record<string, string> = {
  thin: "thin",
  hair: "thin",
  dotted: "dotted",
  dashed: "mediumdashed",
  medium: "medium",
  mediumDashed: "mediumdashed",
  dashDot: "mediumdashdot",
  mediumDashDot: "mediumdashdot",
  dashDotDot: "mediumdashdotdot",
  mediumDashDotDot: "mediumdashdotdot",
  slantDashDot: "slantdashdot",
  thick: "thick",
  double: "double",
};
const VERTICAL: Record<string, string> = {
  top: "top",
  middle: "center",
  bottom: "bottom",
  distributed: "distributed",
  justify: "justify",
};
const HORIZONTAL = new Set([
  "left",
  "center",
  "right",
  "fill",
  "justify",
  "centerContinuous",
  "distributed",
]);

/** Excel row heights are points; the engine's default row (25) is 15pt. */
export const ROW_UNITS_PER_POINT = 25 / 15;
/** Excel's default text is 11pt; the engine's is 12, drawn at 13px. */
export const FONT_UNITS_PER_POINT = 12 / 11;

/** Apply one Excel cell's look to the same cell in the engine. Defaults are
 *  skipped: black text and no fill are how every cell starts. */
export function applyStyle(
  m: Model,
  sheet: number,
  row: number,
  column: number,
  style: Partial<ExcelJS.Style> | undefined,
  theme: string[],
) {
  if (!style) return;
  const area = { sheet, row, column, width: 1, height: 1 };
  const set = (path: string, value: string) =>
    m.updateRangeStyle(area, path, value);
  const { font, fill, alignment, border } = style;
  if (font) {
    if (font.bold) set("font.b", "true");
    if (font.italic) set("font.i", "true");
    if (font.underline) set("font.u", "true");
    if (font.strike) set("font.strike", "true");
    if (font.size && font.size !== 11 && font.size >= 6 && font.size <= 72)
      set("font.size", String(Math.round(font.size * FONT_UNITS_PER_POINT)));
    const color = hexOf(font.color as ExcelColor, theme);
    if (color && color !== "#000000") set("font.color", color);
  }
  if (fill?.type === "pattern" && fill.pattern !== "none") {
    const color = hexOf(
      (fill.pattern === "solid"
        ? fill.fgColor
        : (fill.bgColor ?? fill.fgColor)) as ExcelColor,
      theme,
    );
    if (color && color !== "#FFFFFF") set("fill.color", color);
  }
  if (alignment) {
    if (alignment.horizontal && HORIZONTAL.has(alignment.horizontal))
      set("alignment.horizontal", alignment.horizontal);
    if (alignment.vertical && VERTICAL[alignment.vertical])
      set("alignment.vertical", VERTICAL[alignment.vertical]);
    if (alignment.wrapText) set("alignment.wrap_text", "true");
  }
  if (border)
    for (const [side, type] of [
      ["top", "Top"],
      ["right", "Right"],
      ["bottom", "Bottom"],
      ["left", "Left"],
    ] as const) {
      const edge = border[side];
      const kind = edge?.style && BORDER[edge.style];
      if (!kind) continue;
      m.setAreaWithBorder(area, {
        item: {
          style: kind as never,
          color: hexOf(edge.color as ExcelColor, theme) ?? "#000000",
        },
        type: type as never,
      });
    }
}

const EXPORT_BORDER: Record<string, ExcelJS.BorderStyle> = {
  thin: "thin",
  medium: "medium",
  thick: "thick",
  double: "double",
  dotted: "dotted",
  mediumdashed: "mediumDashed",
  mediumdashdot: "mediumDashDot",
  mediumdashdotdot: "mediumDashDotDot",
  slantdashdot: "slantDashDot",
};
const argb = (hex: string | undefined) =>
  hex && /^#[0-9A-Fa-f]{6}$/.test(hex)
    ? { argb: `FF${hex.slice(1).toUpperCase()}` }
    : undefined;

/** The Excel style for one cell of the engine's workbook, or null when the
 *  cell looks like any other. */
export function exportStyle(
  m: Model,
  sheet: number,
  row: number,
  column: number,
  /** The workbook's typeface, for cells that do not have their own. */
  typeface: string | null = null,
) {
  const { style } = m.getCellStyle(sheet, row, column);
  const out: Partial<ExcelJS.Style> = {};
  const font: Partial<ExcelJS.Font> = {};
  const name = cellFont(style.font.name, typeface);
  if (name) font.name = name;
  if (style.font.b) font.bold = true;
  if (style.font.i) font.italic = true;
  if (style.font.u) font.underline = true;
  if (style.font.strike) font.strike = true;
  if (style.font.sz && style.font.sz !== 12)
    font.size = Math.round((style.font.sz / FONT_UNITS_PER_POINT) * 2) / 2;
  const color = argb(m.resolveColor(style.font.color));
  if (color && color.argb !== "FF000000") font.color = color;
  if (Object.keys(font).length) out.font = font;
  const fill = argb(m.resolveColor(style.fill.color));
  if (fill) out.fill = { type: "pattern", pattern: "solid", fgColor: fill };
  const a = style.alignment;
  if (
    a &&
    (a.horizontal !== "general" || a.vertical !== "bottom" || a.wrap_text)
  ) {
    const alignment: Partial<ExcelJS.Alignment> = {};
    if (a.horizontal && a.horizontal !== "general")
      alignment.horizontal = a.horizontal as ExcelJS.Alignment["horizontal"];
    if (a.vertical && a.vertical !== "bottom")
      alignment.vertical = (
        a.vertical === "center" ? "middle" : a.vertical
      ) as ExcelJS.Alignment["vertical"];
    if (a.wrap_text) alignment.wrapText = true;
    if (Object.keys(alignment).length) out.alignment = alignment;
  }
  const border: Partial<ExcelJS.Borders> = {};
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const edge = style.border[side];
    const kind = edge?.style && EXPORT_BORDER[edge.style];
    if (kind)
      border[side] = {
        style: kind,
        color: argb(m.resolveColor(edge.color)) ?? { argb: "FF000000" },
      };
  }
  if (Object.keys(border).length) out.border = border;
  return Object.keys(out).length ? out : null;
}
