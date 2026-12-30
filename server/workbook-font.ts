/**
 * A workbook's typeface. Most workbooks set one font everywhere (a bill in
 * Times New Roman, a ledger in Arial); a few cells differ (a heading). The
 * engine keeps a font name per cell but starts every cell in its own
 * default, so the workbook's main font is kept once, as a hidden defined
 * name, the way merged ranges are: `_TendFont_` and the name's characters
 * in hexadecimal, pointing at the first sheet's A1. Cells in another font
 * carry it themselves.
 *
 * No imports: the grid reads the same name.
 */
export const FONT_PREFIX = "_TendFont_";
/** The engine's own default, which means "the workbook's font". */
export const ENGINE_FONT = "Inter";

export const isFontName = (name: string) => name.startsWith(FONT_PREFIX);

export function fontDefinedName(font: string) {
  const hex = [...new TextEncoder().encode(font.slice(0, 60))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return FONT_PREFIX + hex;
}

/** The workbook's main font, from its defined names, or null. */
export function workbookFont(names: { name: string }[]) {
  const found = names.find((n) => isFontName(n.name));
  if (!found) return null;
  const hex = found.name.slice(FONT_PREFIX.length);
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return null;
  const bytes = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  const font = new TextDecoder().decode(bytes).trim();
  return font || null;
}

/** The font a cell shows in: its own, else the workbook's. */
export function cellFont(name: string | undefined, fallback: string | null) {
  return name && name !== ENGINE_FONT ? name : fallback;
}

// Office fonts and the freely available fonts drawn to the same measures,
// so a workbook looks right where the original is not installed.
const STACKS: Record<string, string> = {
  "times new roman":
    "'Times New Roman', Tinos, 'Liberation Serif', Times, serif",
  calibri: "Calibri, Carlito, 'Segoe UI', sans-serif",
  cambria: "Cambria, Caladea, Georgia, serif",
  arial: "Arial, 'Liberation Sans', Arimo, Helvetica, sans-serif",
  "courier new": "'Courier New', Cousine, 'Liberation Mono', monospace",
  georgia: "Georgia, 'Times New Roman', serif",
  verdana: "Verdana, 'DejaVu Sans', sans-serif",
  tahoma: "Tahoma, Verdana, sans-serif",
};

/** A CSS font-family for a workbook font name. */
export function fontStack(font: string) {
  const known = STACKS[font.toLowerCase()];
  if (known) return known;
  const generic =
    /times|roman|georgia|garamond|cambria|book|serif|palatino|baskerville|century/i.test(
      font,
    )
      ? "serif"
      : /courier|mono|consol/i.test(font)
        ? "monospace"
        : "sans-serif";
  return `"${font.replace(/["\\]/g, "")}", ${generic}`;
}
