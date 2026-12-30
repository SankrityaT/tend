import type { Model } from "@ironcalc/wasm";
import { cellLabel, normalizeSelection, type Cell } from "./grid-core";

export type FormulaContext = {
  acceptsReference: boolean;
  argument: { name: string; index: number } | null;
  functionPrefix: string | null;
};
export function formulaContext(
  model: Model,
  sheet: number,
  cell: Cell,
  value: string,
  caret: number,
): FormulaContext {
  const result: FormulaContext = {
    acceptsReference: false,
    argument: null,
    functionPrefix: null,
  };
  if (!/^[=+-]/.test(value)) return result;
  try {
    // Browser caret offsets are UTF-16; the Rust parser uses Unicode characters.
    const characters = [...value.slice(0, caret)].length;
    const context = model.getFormulaCompletion(
      sheet,
      cell.row,
      cell.column,
      value,
      characters,
    );
    for (const token of context.expecting) {
      if (token === "Range") result.acceptsReference = true;
      else if (typeof token === "object" && "Argument" in token)
        result.argument = { name: token.Argument[0], index: token.Argument[1] };
      else if (typeof token === "object" && "FunctionName" in token)
        result.functionPrefix = token.FunctionName;
    }
  } catch {
    /* Incomplete formulas remain editable even if the parser cannot classify them yet. */
  }
  return result;
}
export function referenceText(anchor: Cell, focus: Cell): string {
  const bounds = normalizeSelection({ anchor, focus });
  const first = cellLabel({ row: bounds.top, column: bounds.left });
  return bounds.top === bounds.bottom && bounds.left === bounds.right
    ? first
    : `${first}:${cellLabel({ row: bounds.bottom, column: bounds.right })}`;
}
export function insertReference(
  value: string,
  start: number,
  end: number,
  anchor: Cell,
  focus: Cell,
): { value: string; caret: number } {
  const ref = referenceText(anchor, focus);
  return {
    value: value.slice(0, start) + ref + value.slice(end),
    caret: start + ref.length,
  };
}
/** Translate DOM UTF-16 selections to the engine's character offsets and back. */
export function cycleReferenceAtCaret(
  model: Model,
  value: string,
  start: number,
  end: number,
): [string, number, number] {
  const [next, nextStart, nextEnd] = model.cycleReference(
    value,
    [...value.slice(0, start)].length,
    [...value.slice(0, end)].length,
  );
  const characters = [...next];
  return [
    next,
    characters.slice(0, nextStart).join("").length,
    characters.slice(0, nextEnd).join("").length,
  ];
}
