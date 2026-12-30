import type { Area } from "../../server/edit-marks";
import { parseAddress } from "./grid-core";

/** A row that was just written, as one strip. The cells in between that had
 *  nothing to say are part of it, where there are only a few. */
export function strips(areas: Area[]): Area[] {
  const out: Area[] = [];
  for (const one of areas.toSorted(
    (a, b) => a.top - b.top || a.left - b.left,
  )) {
    const last = out.at(-1);
    if (
      last &&
      last.sheet === one.sheet &&
      last.top === one.top &&
      last.bottom === one.bottom &&
      one.left <= last.right + 3
    )
      last.right = Math.max(last.right, one.right);
    else out.push({ ...one });
  }
  return out;
}

/** What of the grid somebody else's place in it is worked out from. */
export type SheetPlan = {
  gutter: number;
  header: number;
  rowCount: number;
  columnCount: number;
  frozenRows: number;
  frozenColumns: number;
  scrollTop: number;
  /** A row can be out of the view, or somewhere else in it. */
  projected: boolean;
  indexOf: (row: number) => number | undefined;
  /** Pixels above the row at an index, and beside a column. */
  top: (index: number) => number;
  left: (column: number) => number;
  right: (column: number) => number;
  merges: { top: number; left: number; bottom: number; right: number }[];
};
export type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Which edges are the selection's own, and not where the pane ends. */
  edges: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  /** The corner the name hangs from is in this pane. */
  named: boolean;
  below: boolean;
};
type Pane = { head: boolean; frozen: boolean };

/**
 * The part of somebody's selection that is in one of the four panes frozen
 * rows and columns make. Each pane scrolls by itself, so each draws its own
 * part and the browser keeps it on its cells.
 */
export function boxIn(plan: SheetPlan, range: string, pane: Pane): Box | null {
  const [from, to = from] = range.split(":"),
    a = parseAddress(from),
    b = parseAddress(to);
  if (!a || !b) return null;
  let top = Math.min(a.row, b.row),
    bottom = Math.max(a.row, b.row),
    left = Math.min(a.column, b.column),
    right = Math.max(a.column, b.column);
  // In a sorted or filtered view the rows between two rows are other rows.
  if (plan.projected) {
    bottom = top;
    right = left;
  }
  for (const m of plan.merges)
    if (
      m.top <= bottom &&
      m.bottom >= top &&
      m.left <= right &&
      m.right >= left
    ) {
      top = Math.min(top, m.top);
      left = Math.min(left, m.left);
      bottom = Math.max(bottom, m.bottom);
      right = Math.max(right, m.right);
    }
  const first = plan.indexOf(top);
  if (first === undefined || left > plan.columnCount) return null;
  const last = plan.indexOf(bottom) ?? plan.rowCount - 1;
  right = Math.min(right, plan.columnCount);

  const rowFrom = pane.head ? first : Math.max(first, plan.frozenRows),
    rowTo = pane.head ? Math.min(last, plan.frozenRows - 1) : last,
    columnFrom = pane.frozen ? left : Math.max(left, plan.frozenColumns + 1),
    columnTo = pane.frozen ? Math.min(right, plan.frozenColumns) : right;
  if (rowFrom > rowTo || columnFrom > columnTo) return null;
  const y = pane.head
    ? plan.header + plan.top(rowFrom)
    : plan.top(rowFrom) - plan.top(plan.frozenRows);
  return {
    x: plan.gutter + plan.left(columnFrom),
    y,
    width: plan.right(columnTo) - plan.left(columnFrom),
    height: plan.top(rowTo + 1) - plan.top(rowFrom),
    edges: {
      top: rowFrom === first,
      bottom: rowTo === last,
      left: columnFrom === left,
      right: columnTo === right,
    },
    named: rowFrom === first && columnFrom === left,
    // There is no room above the first row, or above the one just under
    // the head.
    below: pane.head ? first === 0 : y - plan.scrollTop < 22,
  };
}
