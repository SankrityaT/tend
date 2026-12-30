import type { WorkspaceData } from "./types";
export function columnLetter(column: number) {
  let out = "";
  for (let c = column; c > 0; c = Math.floor((c - 1) / 26))
    out = String.fromCharCode(65 + ((c - 1) % 26)) + out;
  return out;
}
export function qualifiedCell(sheet: string, row: number, column: number) {
  return (
    (/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet)
      ? sheet
      : "'" + sheet.replaceAll("'", "''") + "'") +
    "!" +
    columnLetter(column) +
    row
  );
}
export function protectedCostCells(data: WorkspaceData) {
  const cells: Record<string, string> = {};
  for (const project of data.projects) {
    const binding = data.binding ?? {
      sheet: project.id,
      totalRow: 9,
      rows: project.lines.map((line, i) => ({ code: line.code, row: i + 5 })),
      columns: { code: 1, committed: 4, invoiced: 5, paid: 6 },
    };
    if (!data.binding) {
      for (const [row, column] of [
        [1, 1],
        [2, 1],
        [9, 2],
        ...Array.from({ length: 10 }, (_, i) => [4, i + 1]),
      ])
        cells[qualifiedCell(project.id, row, column)] =
          "Managed sample label. Open an independent workbook to define a different layout.";
    }
    for (const row of binding.rows) {
      cells[qualifiedCell(binding.sheet, row.row, binding.columns.code)] =
        "Stable cost code. Reconfirm workbook meanings to change the model structure.";
      for (const column of [
        binding.columns.committed,
        binding.columns.invoiced,
        binding.columns.paid,
      ])
        cells[qualifiedCell(binding.sheet, row.row, column)] =
          "Source-driven value. Correct its record in Monthly review.";
    }
    for (const column of [
      binding.columns.committed,
      binding.columns.invoiced,
      binding.columns.paid,
    ])
      cells[qualifiedCell(binding.sheet, binding.totalRow, column)] =
        "Source-driven total. Correct its records in Monthly review.";
  }
  return cells;
}
