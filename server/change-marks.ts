import type { Model } from "@ironcalc/wasm";
import type { Area, Group, Shift } from "./edit-marks.js";

/** What one thing asked of the engine is about. */
export type Mark = Pick<Group, "touches" | "shifts"> & {
  /** It can be taken in again on top of itself and nothing changes. */
  again: boolean;
};
/** One step of undo. */
export type Step = Mark & {
  /** The sheet it added, counted from the first. */
  made?: number;
  /** What would go with it altogether, and not only be as it was: the lines
   *  or the sheet it put in, or on doing it again, the lines it takes out. */
  puts?: Area[];
  takes?: Area[];
  /** Who has written in the same cells since. */
  since?: string;
};
type Range = { sheet: number; row: number; column: number } & {
  width: number;
  height: number;
};

const areaOf = (one: Range): Area => ({
  sheet: one.sheet,
  top: one.row,
  left: one.column,
  bottom: one.row + one.height - 1,
  right: one.column + one.width - 1,
});
const on = (...touches: Area[]): Mark => ({ touches, shifts: [], again: true });
const shift = (one: Shift): Mark => ({
  touches: [],
  shifts: [one],
  again: false,
});
const END = 1_000_000;
const lines =
  (axis: "row" | "column", sign: 1 | -1) =>
  (_: Model, sheet: number, at: number, count: number): Step => {
    const last = at + count - 1,
      them: Area =
        axis === "row"
          ? { sheet, top: at, bottom: last, left: 1, right: END }
          : { sheet, top: 1, bottom: END, left: at, right: last };
    return {
      ...shift({ sheet, axis, at, count: count * sign }),
      [sign > 0 ? "puts" : "takes"]: [them],
    };
  };
const rectangle = (
  _: Model,
  sheet: number,
  top: number,
  left: number,
  bottom: number,
  right: number,
) => on({ sheet, top, left, bottom, right });
const selected = (model: Model): Area => {
  const { sheet, range } = model.getSelectedView();
  return {
    sheet,
    top: Math.min(range[0], range[2]),
    left: Math.min(range[1], range[3]),
    bottom: Math.max(range[0], range[2]),
    right: Math.max(range[1], range[3]),
  };
};
const nothing = () => on();

/**
 * Everything the grid asks of the engine that changes the workbook, and what
 * cells that is about. One that is not here is taken to change anything.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CHANGES: Record<string, (model: Model, ...args: any[]) => Step> = {
  setUserInput: (_, sheet: number, row: number, column: number) =>
    on({ sheet, top: row, left: column, bottom: row, right: column }),
  rangeClearContents: rectangle,
  rangeClearFormatting: rectangle,
  rangeClearAll: rectangle,
  updateRangeStyle: (_, area: Range) => on(areaOf(area)),
  setAreaWithBorder: (_, area: Range) => on(areaOf(area)),
  autoFillRows: (_, area: Range, to: number) => {
    const from = areaOf(area);
    return on({
      ...from,
      top: Math.min(from.top, to),
      bottom: Math.max(from.bottom, to),
    });
  },
  autoFillColumns: (_, area: Range, to: number) => {
    const from = areaOf(area);
    return on({
      ...from,
      left: Math.min(from.left, to),
      right: Math.max(from.right, to),
    });
  },
  pasteCsvText: (_, area: Range) => on(areaOf(area)),
  pasteFromClipboard: (model, _sheet: number, from: number[]) => {
    const to = selected(model);
    return on({
      ...to,
      bottom: Math.max(to.bottom, to.top + from[2] - from[0]),
      right: Math.max(to.right, to.left + from[3] - from[1]),
    });
  },
  onPasteStyles: (model) => on(selected(model)),
  setColumnsWidth: nothing,
  setRowsHeight: nothing,
  setFrozenRowsCount: nothing,
  setFrozenColumnsCount: nothing,
  renameSheet: nothing,
  newDefinedName: nothing,
  updateDefinedName: nothing,
  deleteDefinedName: nothing,
  newSheet: (model) => ({
    touches: [],
    shifts: [],
    again: false,
    made: model.getWorksheetsProperties().length,
    puts: [
      {
        sheet: model.getWorksheetsProperties().length,
        top: 1,
        left: 1,
        bottom: END,
        right: END,
      },
    ],
  }),
  insertRows: lines("row", 1),
  deleteRows: lines("row", -1),
  insertColumns: lines("column", 1),
  deleteColumns: lines("column", -1),
};
/** The rest of what the engine can change. */
export const OTHERS = [
  "addConditionalFormatting",
  "createNamedStyle",
  "deleteConditionalFormatting",
  "deleteNamedStyle",
  "deleteSheet",
  "duplicateSheet",
  "hideSheet",
  "lowerConditionalFormattingPriority",
  "moveColumns",
  "moveRows",
  "moveSheet",
  "onApplyNamedStyle",
  "raiseConditionalFormattingPriority",
  "setColumnsHidden",
  "setRowsHidden",
  "setSheetColor",
  "setShowGridLines",
  "setUserArrayFormula",
  "unhideSheet",
  "updateConditionalFormatting",
  "updateNamedStyle",
];
export const ANYTHING: Mark = {
  touches: null,
  shifts: [{ sheets: true }],
  again: false,
};

/** More areas than this are not told one by one. */
const MOST_AREAS = 200;
/** Cells side by side said as one area, and rows of them under each other. */
export function areasTogether(areas: Area[]): Area[] {
  if (areas.length < 2) return areas;
  const by =
    (...keys: (keyof Area)[]) =>
    (a: Area, b: Area) => {
      for (const key of keys) if (a[key] !== b[key]) return a[key] - b[key];
      return 0;
    };
  const join = (
    all: Area[],
    same: [keyof Area, keyof Area],
    from: "top" | "left",
    to: "bottom" | "right",
  ) => {
    const out: Area[] = [];
    for (const one of all.toSorted(by("sheet", ...same, from))) {
      const last = out.at(-1);
      if (
        last &&
        last.sheet === one.sheet &&
        last[same[0]] === one[same[0]] &&
        last[same[1]] === one[same[1]] &&
        one[from] <= last[to] + 1
      )
        last[to] = Math.max(last[to], one[to]);
      else out.push({ ...one });
    }
    return out;
  };
  return join(
    join(areas, ["top", "bottom"], "left", "right"),
    ["left", "right"],
    "top",
    "bottom",
  );
}
/** Everything one change was about. With nothing said of it, it is taken to
 *  be about anything. */
export function sumOf(marks: Mark[]): Mark {
  if (!marks.length) return ANYTHING;
  const touches = marks.some((one) => !one.touches)
      ? null
      : areasTogether(marks.flatMap((one) => one.touches!)),
    shifts = marks.flatMap((one) => one.shifts);
  return {
    touches: touches && touches.length > MOST_AREAS ? null : touches,
    shifts: shifts.length > MOST_AREAS ? ANYTHING.shifts : shifts,
    again: marks.every((one) => one.again),
  };
}

/** Puts changes on a copy, with the recalculation held until all of them are
 *  in. The engine does it after every cell otherwise. */
export function applyAll(model: Model, diffs: Uint8Array[]) {
  model.pauseEvaluation();
  try {
    for (const one of diffs) model.applyExternalDiffs(one);
  } finally {
    model.resumeEvaluation();
  }
  model.evaluate();
}
