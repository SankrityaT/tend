/**
 * The look of a cell, set by hand.
 *
 * Fin could already do all of this and the person sitting in front of the
 * sheet could not: colour, a size, text that wraps instead of running
 * under its neighbour. An assistant that formats your workbook better
 * than you can is a strange thing to be handed, and the gap showed up the
 * moment anyone tried to tidy a heading themselves.
 *
 * The colours are the five Fin uses, which are Excel's own highlight
 * colours, so a sheet marked by hand and a sheet marked by the agent look
 * like one workbook rather than two. Every change goes through the engine
 * the same way the agent's does, so undo, history and export do not know
 * the difference.
 */

/** The same five, and their two hexes, as server/sheet-format.ts. Kept in
 *  step by the test that reads both. */
export const PAINT = {
  red: { fill: "#FFC7CE", font: "#9C0006", label: "Red" },
  amber: { fill: "#FFEB9C", font: "#9C6500", label: "Amber" },
  green: { fill: "#C6EFCE", font: "#006100", label: "Green" },
  grey: { fill: "#EDEDED", font: "#3F3F3F", label: "Grey" },
  blue: { fill: "#DDEBF7", font: "#1F4E79", label: "Blue" },
} as const;

export const SIZES = [9, 10, 11, 12, 14, 18, 24] as const;
