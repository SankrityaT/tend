import { Model, cellRef, numeric } from "./calculation.js";
import { populated } from "./files.js";

/** Operation-specific check for buildCostWorkbook(previous): that function
 * preserves workbook structure and presentation, but can rewrite managed cells
 * and recalculate formulas. Never use byte equality as logical equality because
 * IronCalc may reorder equivalent shared-formula tables during serialization. */
export function recalculationDifference(
  input: Model,
  recalculated: Model,
): string | null {
  const sheets = input.getWorksheetsProperties(),
    otherSheets = recalculated.getWorksheetsProperties();
  if (JSON.stringify(sheets) !== JSON.stringify(otherSheets))
    return "worksheet structure";
  const inputNumbers = Model.from_bytes(input.toBytes(), input.getLanguage()),
    otherNumbers = Model.from_bytes(
      recalculated.toBytes(),
      recalculated.getLanguage(),
    );
  try {
    for (let sh = 0; sh < sheets.length; sh++) {
      const cells = populated(input, sh),
        other = populated(recalculated, sh);
      const coordinates = new Set(
        [...cells, ...other].map((c) => c.row + ":" + c.col),
      );
      for (const coordinate of coordinates) {
        const [row, col] = coordinate.split(":").map(Number),
          address = cellRef(sheets[sh].name, row, col),
          content = input.getCellContent(sh, row, col),
          type = input.getCellType(sh, row, col);
        if (
          content !== recalculated.getCellContent(sh, row, col) ||
          type !== recalculated.getCellType(sh, row, col) ||
          input.getFormattedCellValue(sh, row, col) !==
            recalculated.getFormattedCellValue(sh, row, col)
        )
          return address;
        if (
          type === 1 &&
          content.startsWith("=") &&
          numeric(input, sh, row, col, inputNumbers) !==
            numeric(recalculated, sh, row, col, otherNumbers)
        )
          return address;
      }
    }
    return null;
  } finally {
    inputNumbers.free();
    otherNumbers.free();
  }
}
