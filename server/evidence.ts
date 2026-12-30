import { getTokens } from "@ironcalc/wasm";
import { cellRef, layout, Model } from "./calculation.js";
import { key, type State, type CostRecord } from "./domain.js";
export function parseCell(address: string) {
  const match = address.match(
    /^(?:'((?:[^']|'')+)'|([^!]+))!([A-Z]{1,2})([1-9]\d{0,4})$/,
  );
  if (!match) return null;
  let col = 0;
  for (const ch of match[3]) col = col * 26 + ch.charCodeAt(0) - 64;
  return {
    sheet: match[1]?.replaceAll("''", "'") ?? match[2],
    row: Number(match[4]),
    col,
  };
}
export function trace(
  s: State,
  m: Model,
  records: CostRecord[],
  address: string,
) {
  const parsed = parseCell(address),
    props = m.getWorksheetsProperties();
  if (!parsed) {
    const r =
      records.find((r) => key(r) === address) ??
      s.pending.find((r) => key(r) === address);
    if (!r) throw new Error("Source is not in this workspace snapshot.");
    return { cells: [], records: [r] };
  }
  const sheetIndex = props.findIndex((p) => p.name === parsed.sheet);
  if (sheetIndex < 0 || parsed.row > 20000 || parsed.col > 60)
    throw new Error("Cell is outside the supported workbook.");
  const visited = new Set<string>(),
    sourceKeys = new Set<string>(),
    cells: { address: string; formula: string; value: string }[] = [];
  function visit(sh: number, row: number, col: number) {
    if (visited.size >= 250)
      throw new Error(
        "Dependency trace exceeds 250 cells. Narrow the request.",
      );
    const id = cellRef(props[sh].name, row, col);
    if (visited.has(id)) return;
    visited.add(id);
    const formula = m.getCellContent(sh, row, col);
    cells.push({
      address: id,
      formula,
      value: m.getFormattedCellValue(sh, row, col),
    });
    if (formula.startsWith("="))
      for (const t of getTokens(formula.slice(1))) {
        if (typeof t.token !== "object") continue;
        if ("Reference" in t.token) {
          const r = t.token.Reference,
            target = r.sheet ? props.findIndex((p) => p.name === r.sheet) : sh;
          if (target < 0)
            throw new Error("Dependency refers to an unavailable sheet.");
          visit(target, r.row, r.column);
        }
        if ("Range" in t.token) {
          const r = t.token.Range,
            target = r.sheet ? props.findIndex((p) => p.name === r.sheet) : sh;
          if (target < 0)
            throw new Error("Dependency refers to an unavailable sheet.");
          if (
            (r.right.row - r.left.row + 1) *
              (r.right.column - r.left.column + 1) >
            250
          )
            throw new Error("Dependency range exceeds 250 cells.");
          for (let row = r.left.row; row <= r.right.row; row++)
            for (let col = r.left.column; col <= r.right.column; col++)
              visit(target, row, col);
        }
      }
    else {
      s.projects.forEach((p, i) => {
        const b = layout(s, i);
        if (b.sheetIndex !== sh) return;
        const code = b.rows.find((r) => r.row === row)?.code;
        if (!code) return;
        const kind =
          col === b.columns.budget
            ? "budget_change"
            : col === b.columns.committed
              ? "commitment"
              : col === b.columns.invoiced
                ? "invoice"
                : col === b.columns.paid
                  ? "payment"
                  : null;
        for (const r of records)
          if (r.project === p.id && r.code === code && r.kind === kind)
            sourceKeys.add(key(r));
      });
    }
  }
  visit(sheetIndex, parsed.row, parsed.col);
  return { cells, records: records.filter((r) => sourceKeys.has(key(r))) };
}
