import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ClipboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type {
  Area,
  BorderStyle,
  BorderType,
  Clipboard,
  Model,
  Color,
} from "@ironcalc/wasm";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  DollarSign,
  Grid2x2,
  PaintBucket,
  Paintbrush,
  Percent,
  Sigma,
  TableCellsMerge,
  WrapText,
  ArrowDownAZ,
  ArrowUpAZ,
  Bold,
  Check,
  ChevronDown,
  Printer,
  Target,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Filter,
  FunctionSquare,
  Info,
  Italic,
  Strikethrough,
  Underline,
  LockKeyhole,
  Pencil,
  Plus,
  Redo2,
  Search,
  Table2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  assertSupportedInput,
  cellLabel,
  clipboardText,
  columnLabel,
  normalizeSelection,
  parseAddress,
  parseClipboardText,
  parseQualifiedAddress,
  pasteText,
  projectRows,
  protectionReason,
  rangeArea,
  selectInModel,
  sheetExtent,
  SHEET_LIMITS,
  type Cell,
  type Selection,
  type GridRange,
} from "./grid-core";
import "./spreadsheet.css";
import { CellFormatMenu, CELL_FORMATS } from "./CellFormatMenu";
import { SIZES } from "./CellLookMenu";
import { ColourMenu, decimals, MenuBar, type SheetMenu } from "./SheetMenus";
import type { MenuItem } from "../ui/Menu";
import { SheetBoundary } from "./SheetBoundary";
import { expandSource, type PresenceMarker } from "../fin/presence";
import type { OthersSource } from "../live";
import type { FromOthers } from "../useLiveBook";
import { moved } from "../../server/edit-marks";
import { JustLanded, Others } from "./Others";
import type { SheetPlan } from "./others-plan";
import {
  cycleReferenceAtCaret,
  formulaContext,
  insertReference,
  referenceText,
} from "./formula-context";
import { AgentAvatar, AgentFace } from "../ui/AgentAvatar";
import {
  rangeText,
  readMerges,
  shiftMerges,
  writeMerges,
  type Merge,
} from "../../server/merges";
import { cellFont, fontStack, workbookFont } from "../../server/workbook-font";
import { removeLines } from "../../server/sheet-lines";
import { PrintSetup, PrintSheet, type PrintOptions } from "./PrintSheet";
import { edgeOf, fillOf, HEADING, inkOf, WRONG, colourOf } from "./paint";
import { solveFor } from "../../server/goal-seek";
import {
  readValidations,
  ruleAt,
  saysWhat,
  whyNot,
  type Validation,
} from "../../server/workbook-validation";
import {
  ContextMenu,
  menuPosition,
  type ContextMenuState,
} from "../ui/ContextMenu";

export type SpreadsheetProps = {
  model: Model;
  canEdit: boolean;
  readOnlyReason?: string;
  protectedCells?: Record<string, string>;
  onSheetChange?: (name: string, index: number) => void;
  onSaveRequest?: () => void;
  onEditingChange?: (hasUnappliedDraft: boolean) => void;
  sheetRequest?: { index: number; nonce: number };
  /** A sheet change asked for elsewhere (the sidebar): run once per nonce,
   *  through the same undoable path as the tabs. */
  sheetAction?: SheetAction;
  /** Cells to show, asked for elsewhere (a chip in the chat): switch to
   *  their sheet, select them and scroll them into view, once per nonce. */
  reveal?: {
    sheet: string;
    top: number;
    left: number;
    bottom: number;
    right: number;
    nonce: number;
  };
  toolbarTarget?: HTMLElement | null;
  /** Where File, Edit, View and the rest go, when that is not over the tools. */
  menuTarget?: HTMLElement | null;
  /** What is done with the whole workbook, for the File menu. */
  fileItems?: MenuItem[];
  /** Asks for a chart of what is selected. */
  onChart?: (range: string) => void;
  /** When printing was asked for from outside the sheet, in ms. */
  printAsked?: number;
  onSelectionChange?: (selection: { sheet: string; range: string }) => void;
  /** The selection to come back to when the grid is rebuilt (a newer copy
   *  of the workbook loaded after an answer), on the same sheet. */
  restoreSelection?: { sheet: string; range: string } | null;
  /** Where somebody was in this workbook, kept while a newer copy of it takes
   *  the place of the one they were in. */
  keep?: RefObject<SheetKeep>;
  /** Which workbook that is about. */
  keepFor?: string;
  onChange?: () => void;
  /* Agent presence from recorded tool events, newest first. */
  presence?: PresenceMarker[];
  /** Everybody else who has it open, and what this workbook is to them. */
  others?: { source: OthersSource; book: string } | null;
  /** Tells when one of them changed something in it. */
  typing?: FromOthers;
};
export type SheetPlace = {
  of: string;
  sheet: string;
  selection: Selection;
  scroll: { top: number; left: number; width: number; height: number };
  sort: Sort;
  filter: FilterState;
  showFormulas: boolean;
  find: { open: boolean; query: string; replace: boolean; by: string };
  /** The keyboard was in the cells. */
  focused: boolean;
};
export type SheetKeep = {
  place: SheetPlace | null;
  /** The last cells it was asked to show, which is done once. */
  revealed: number;
  /** Something is open or being dragged that a newer copy would take away. */
  busy: () => boolean;
};
export const newKeep = (): SheetKeep => ({
  place: null,
  revealed: 0,
  busy: () => false,
});
type Edit = { cell: Cell; value: string; origin: "cell" | "formula" };
export type SheetAction = {
  action: "rename" | "add" | "delete";
  index: number;
  /** For a rename made elsewhere; without it the tab opens for renaming. */
  name?: string;
  nonce: number;
};
type Sort = Parameters<typeof projectRows>[3];
type FilterState = Parameters<typeof projectRows>[4];
type Menu =
  | "text"
  | "fill"
  | "size"
  | "borders"
  | "align"
  | "sum"
  | "format"
  | "sort"
  | "filter"
  | "view"
  | "help"
  | null;
type ContextMenu = {
  x: number;
  y: number;
  kind: "cell" | "row" | "column";
  row: number;
  column: number;
} | null;
const BORDERS = [
  ["All", "All borders"],
  ["Outer", "Around the outside"],
  ["Inner", "Between the cells"],
  ["Top", "Top"],
  ["Bottom", "Bottom"],
  ["Left", "Left"],
  ["Right", "Right"],
  ["None", "No borders"],
] as const;
const FUNCTIONS = [
  ["SUM", "add up"],
  ["AVERAGE", "average"],
  ["COUNT", "how many"],
  ["MIN", "smallest"],
  ["MAX", "largest"],
] as const;
const GUTTER = 44;
function initialSelection(model: Model): Selection {
  const view = model.getSelectedView();
  return {
    anchor: { row: view.row, column: view.column },
    focus: {
      row: view.row === view.range[0] ? view.range[2] : view.range[0],
      column: view.column === view.range[1] ? view.range[3] : view.range[1],
    },
  };
}
/** The last selection on this sheet, when the grid is rebuilt. */
function restored(
  model: Model,
  keep: { sheet: string; range: string } | null | undefined,
): Selection | null {
  if (!keep) return null;
  const name = model.getWorksheetsProperties()[model.getSelectedSheet()]?.name;
  if (name !== keep.sheet) return null;
  const [start, end = start] = keep.range.split(":");
  const anchor = parseAddress(start),
    focus = parseAddress(end);
  return anchor && focus ? { anchor, focus } : null;
}
function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "That change could not be applied. Your workbook is still open.";
}

export default function Spreadsheet(props: SpreadsheetProps) {
  return (
    <SheetBoundary>
      <SpreadsheetSurface {...props} />
    </SheetBoundary>
  );
}

function SpreadsheetSurface({
  model,
  canEdit,
  readOnlyReason,
  protectedCells,
  onSheetChange,
  onSaveRequest,
  onEditingChange,
  sheetRequest,
  sheetAction,
  reveal,
  toolbarTarget,
  menuTarget,
  fileItems = [],
  onChart,
  printAsked = 0,
  onSelectionChange,
  onChange,
  presence = [],
  others,
  typing,
  restoreSelection,
  keep,
  keepFor = "",
}: SpreadsheetProps) {
  // Where they were, if this is the same workbook and it still has the sheet.
  const [kept] = useState(() => {
    const place = keep?.current.place;
    if (!place || place.of !== keepFor) return null;
    const index = model
      .getWorksheetsProperties()
      .findIndex(
        (one) =>
          one.name === place.sheet && one.state.toLowerCase() === "visible",
      );
    if (index < 0) return null;
    model.setSelectedSheet(index);
    selectInModel(model, place.selection);
    return place;
  });
  const [sheet, setSheet] = useState(() => model.getSelectedSheet());
  const readOnlyMessage =
    readOnlyReason ??
    "This workbook is read-only. Open an editable working copy to make changes.";
  const [selection, setSelection] = useState<Selection>(
    () =>
      kept?.selection ??
      restored(model, restoreSelection) ??
      initialSelection(model),
  );
  const [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [caret, setCaret] = useState(0);
  const [referenceRange, setReferenceRange] = useState<Selection | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [menu, setMenu] = useState<Menu>(null);
  const [context, setContext] = useState<ContextMenu>(null);
  const [renamingSheet, setRenamingSheet] = useState<number | null>(null);
  const [fillPreview, setFillPreview] = useState<Selection | null>(null);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [scroll, setScroll] = useState(
    () => kept?.scroll ?? { top: 0, left: 0, width: 900, height: 450 },
  );
  const [widthOverrides, setWidthOverrides] = useState<Record<number, number>>(
    {},
  );
  const [sort, setSort] = useState<Sort>(kept?.sort ?? null);
  const [filter, setFilter] = useState<FilterState>(kept?.filter ?? null);
  const [filterQuery, setFilterQuery] = useState("");
  const [findOpen, setFindOpen] = useState(kept?.find.open ?? false);
  const [findQuery, setFindQuery] = useState(kept?.find.query ?? "");
  const [picking, setPicking] = useState(false);
  // Printing: the options first, then the sheet as a page.
  const [printing, setPrinting] = useState<PrintOptions | null>(null);
  const [printSetup, setPrintSetup] = useState(false);
  useEffect(() => {
    // Asked just now, not before this sheet was on the page.
    if (printAsked && Date.now() - printAsked < 5000) setPrintSetup(true);
  }, [printAsked]);
  // Working backwards: the goal asked for, and the answer found.
  const [seeking, setSeeking] = useState<{
    goal: string;
    by: string;
    answer: string;
    value: number | null;
    cell: Cell | null;
  } | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(kept?.find.replace ?? false);
  const [replaceValue, setReplaceValue] = useState(kept?.find.by ?? "");
  const [matchIndex, setMatchIndex] = useState(0);
  const [showFormulas, setShowFormulas] = useState(kept?.showFormulas ?? false);
  const [savedFrozenRows, setFrozenRows] = useState(() =>
    Math.min(10, model.getFrozenRowsCount(model.getSelectedSheet())),
  );
  const [savedFrozenColumns, setFrozenColumns] = useState(() =>
    Math.min(4, model.getFrozenColumnsCount(model.getSelectedSheet())),
  );
  const viewport = useRef<HTMLDivElement>(null);
  const formulaInput = useRef<HTMLInputElement>(null);
  const cellInput = useRef<HTMLTextAreaElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const menuRoot = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const fill = useRef<{ range: GridRange; target: Selection | null } | null>(
    null,
  );
  const contextRoot = useRef<HTMLDivElement>(null);
  const editRef = useRef<Edit | null>(null);
  const editingListener = useRef(onEditingChange);
  editingListener.current = onEditingChange;
  const selectionListener = useRef(onSelectionChange);
  selectionListener.current = onSelectionChange;
  const handledSheetRequests = useRef(new Set<number>());
  const handledSheetActions = useRef(new Set<number>());
  const [tabMenu, setTabMenu] = useState<ContextMenuState>(null);
  const lastReportedDraft = useRef(false);
  const composing = useRef(false);
  const pointing = useRef<{
    source: Edit;
    start: number;
    end: number;
    anchor: Cell;
    focus: Cell;
    active: boolean;
  } | null>(null);
  const copied = useRef<{
    data: Clipboard;
    sheet: number;
    token: string;
  } | null>(null);
  const resize = useRef<{
    column: number;
    x: number;
    width: number;
    next: number;
  } | null>(null);
  const range = normalizeSelection(selection);
  const worksheets = model.getWorksheetsProperties();
  const ROW = 28,
    HEADER = 28;
  const projected = Boolean(sort || filter);
  const extent = useMemo(
    () => sheetExtent(model, sheet),
    [model, sheet, version],
  );
  // A fixed working extent keeps the scrollbar steady: 1,000 rows and 40
  // columns, growing in steps only when data or the selection goes past it.
  const rowCount = Math.min(
    SHEET_LIMITS.rows,
    Math.max(
      1000,
      extent.rows + 25,
      Math.ceil((selection.focus.row + 15) / 250) * 250,
    ),
  );
  const columnCount = Math.min(
    SHEET_LIMITS.columns,
    Math.max(
      40,
      extent.columns + 3,
      Math.ceil((selection.focus.column + 2) / 10) * 10,
    ),
  );
  const workbookRows = useMemo(
    () => projectRows(model, sheet, rowCount, sort, filter),
    [model, sheet, rowCount, sort, filter, version],
  );
  const rows = workbookRows;
  // Rows keep the heights they had in Excel: the engine's default row (25
  // units) is the grid's 28px, and others scale from it.
  const layout = useMemo(() => {
    const heights = rows.map((row) => {
      const units = model.getRowHeight(sheet, row);
      return Math.abs(units - 25) < 0.5
        ? ROW
        : Math.max(18, Math.min(560, Math.round((units * ROW) / 25)));
    });
    const tops = [0];
    for (const height of heights) tops.push(tops[tops.length - 1] + height);
    return { heights, tops, index: new Map(rows.map((row, i) => [row, i])) };
  }, [model, sheet, rows, version]);
  const rowTop = (index: number) =>
    layout.tops[Math.max(0, Math.min(index, rows.length))];
  const rowHeight = (index: number) => layout.heights[index] ?? ROW;
  /** The row index at a vertical offset. */
  const indexAt = (y: number) => {
    let lo = 0,
      hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (layout.tops[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // Merged cells: the top-left cell spans the range and the rest step
  // aside. A sorted or filtered view shows plain cells.
  const merged = useMemo(() => {
    const masters = new Map<string, Merge>(),
      covered = new Map<string, Merge>();
    const list = projected ? [] : readMerges(model, sheet);
    for (const m of list) {
      masters.set(`${m.top}:${m.left}`, m);
      for (let r = m.top; r <= m.bottom; r++)
        for (let c = m.left; c <= m.right; c++)
          if (r !== m.top || c !== m.left) covered.set(`${r}:${c}`, m);
    }
    return { list, masters, covered };
  }, [model, sheet, projected, version]);
  // The workbook's own typeface (a bill in Times New Roman stays serif);
  // cells in another font carry it themselves. Tend's own font otherwise.
  const typeface = useMemo(
    () => workbookFont(model.getDefinedNameList()),
    [model, version],
  );
  const displayColumns = Array.from({ length: columnCount }, (_, i) => i + 1);
  const anchorIndex = rows.indexOf(selection.anchor.row),
    focusIndex = rows.indexOf(selection.focus.row);
  const selectedRows = projected
    ? rows.slice(
        Math.max(0, Math.min(anchorIndex, focusIndex)),
        Math.max(anchorIndex, focusIndex) + 1,
      )
    : rows.filter((row) => row >= range.top && row <= range.bottom);
  const selectedRowSet = new Set(selectedRows);
  const selectedColumns = displayColumns.filter(
    (column) => column >= range.left && column <= range.right,
  );
  const selectedColumnSet = new Set(selectedColumns);
  const widths = Array.from(
    { length: columnCount },
    (_, i) =>
      widthOverrides[i + 1] ??
      Math.max(48, Math.min(600, model.getColumnWidth(sheet, i + 1))),
  );
  const columnLeft: Record<number, number> = {},
    columnRight: Record<number, number> = {};
  let canvasWidth = 0;
  for (const column of displayColumns) {
    columnLeft[column] = canvasWidth;
    canvasWidth += widths[column - 1];
    columnRight[column] = canvasWidth;
  }
  const frozenRows = Math.min(
    savedFrozenRows,
    Math.max(1, Math.floor((scroll.height * 0.4) / ROW)),
  );
  let frozenColumns = savedFrozenColumns;
  while (frozenColumns > 0 && columnRight[frozenColumns] > scroll.width * 0.45)
    frozenColumns--;
  const frozenWidth = columnRight[frozenColumns] ?? 0;
  const frozenHeight = rowTop(Math.min(frozenRows, rows.length));
  const firstRow = Math.max(frozenRows, indexAt(scroll.top) - 3);
  const lastRow = Math.min(
    rows.length,
    indexAt(scroll.top + scroll.height) + 4,
  );
  const visibleRows = [
    ...Array.from({ length: Math.min(frozenRows, rows.length) }, (_, i) => i),
    ...Array.from(
      { length: Math.max(0, lastRow - firstRow) },
      (_, i) => firstRow + i,
    ),
  ];
  // A merge that starts above the window still shows: its first row renders.
  for (const m of merged.list) {
    const top = layout.index.get(m.top),
      bottom = layout.index.get(m.bottom);
    if (
      top !== undefined &&
      bottom !== undefined &&
      top < firstRow &&
      top >= frozenRows &&
      bottom >= firstRow &&
      !visibleRows.includes(top)
    )
      visibleRows.push(top);
  }
  const visibleColumns = displayColumns.filter(
    (column) =>
      column <= frozenColumns ||
      (columnRight[column] >= scroll.left + frozenWidth - 180 &&
        columnLeft[column] <= scroll.left + scroll.width + 180),
  );
  const selectedStyle = model.getCellStyle(
    sheet,
    selection.anchor.row,
    selection.anchor.column,
  ).style;
  const selectedContent = model.getCellContent(
    sheet,
    selection.anchor.row,
    selection.anchor.column,
  );
  const selectedValue = model.getFormattedCellValue(
    sheet,
    selection.anchor.row,
    selection.anchor.column,
  );
  const selectedType = model.getCellType(
    sheet,
    selection.anchor.row,
    selection.anchor.column,
  );
  const selectedAddress = cellLabel(selection.anchor);
  const selectedProtection = protectionReason(
    protectedCells,
    worksheets[sheet]?.name ?? "",
    selection.anchor,
  );
  const inputReadOnly = !canEdit || Boolean(selectedProtection);
  const inputReadOnlyMessage = !canEdit ? readOnlyMessage : selectedProtection;
  const formula = edit
    ? formulaContext(model, sheet, edit.cell, edit.value, caret)
    : null;
  const selectedRange =
    projected && selectedRows.length > 1
      ? `${selectedRows.length} rows`
      : range.top === range.bottom && range.left === range.right
        ? selectedAddress
        : `${cellLabel({ row: range.top, column: range.left })}:${cellLabel({ row: range.bottom, column: range.right })}`;
  const currentFormat =
    CELL_FORMATS.find(
      (format) =>
        format.value.toLowerCase() === selectedStyle.num_fmt?.toLowerCase(),
    )?.label ?? "Custom format";
  // Somebody else's change is in the workbook already. One stays on the cells
  // one was on, wherever rows and columns put in above have moved them.
  useEffect(
    () =>
      typing?.subscribe((shifts) => {
        const at = model.getSelectedSheet();
        setVersion((value) => value + 1);
        setWidthOverrides({});
        setFrozenRows(Math.min(10, model.getFrozenRowsCount(at)));
        setFrozenColumns(Math.min(4, model.getFrozenColumnsCount(at)));
        if (!shifts.length) return;
        setSelection((was) => {
          const anchor = moved({ sheet: at, ...was.anchor }, shifts),
            focus = moved({ sheet: at, ...was.focus }, shifts);
          if (!anchor || !focus) return was;
          const next = {
            anchor: { row: anchor.row, column: anchor.column },
            focus: { row: focus.row, column: focus.column },
          };
          selectInModel(model, next);
          return next;
        });
      }),
    [typing, model],
  );
  // Presence per cell on this sheet: the newest marker wins a cell, and the
  // newest cell per agent carries the label.
  const sheetName = worksheets[sheet]?.name ?? "";
  const presenceMap = useMemo(() => {
    const map = new Map<
      string,
      {
        agent: PresenceMarker["agent"];
        face?: PresenceMarker["face"];
        color?: string;
        name: string;
        verb: string;
        live: boolean;
        latest: boolean;
      }
    >();
    const labelled = new Set<string>();
    for (const marker of presence) {
      let first = true;
      for (const source of marker.cells) {
        const expanded = expandSource(source);
        if (!expanded || expanded.sheet !== sheetName) continue;
        for (const cell of expanded.cells) {
          const id = `${cell.row}:${cell.column}`;
          if (map.has(id)) continue;
          const who = marker.agentId ?? marker.agent;
          const latest = first && !labelled.has(who);
          if (latest) labelled.add(who);
          first = false;
          map.set(id, {
            agent: marker.agent,
            face: marker.face,
            color: marker.color,
            name: marker.name,
            verb: marker.verb,
            live: marker.live,
            latest,
          });
        }
      }
    }
    return map;
  }, [presence, sheetName]);
  const liveTarget = presence.find((marker) => marker.live)?.cells[0] ?? null;
  // What the cells of this sheet are allowed to hold. Read once: the
  // rules live in the workbook's names, not in a cell.
  const entryRules = useMemo(
    () => readValidations(model, sheet),
    [model, sheet, version],
  );
  /** The options a rule offers, from the rule or from the cells it names. */
  const choicesFor = (found: Validation | null) => {
    if (!found) return null;
    if (found.rule.kind === "list") return found.rule.options;
    if (found.rule.kind !== "from") return null;
    // "Lists!A1:A20", or a range on this sheet. What those cells hold is
    // what the dropdown offers.
    const text = found.rule.range.replace(/\$/g, "");
    const at = text.lastIndexOf("!");
    const where = at < 0 ? text : text.slice(at + 1);
    const named =
      at < 0
        ? null
        : text.slice(0, at).replace(/^'|'$/g, "").replaceAll("''", "'");
    const on = named
      ? worksheets.findIndex(
          (w) => w.name.toLowerCase() === named.toLowerCase(),
        )
      : sheet;
    const [from, to = from] = where
      .split(":")
      .map((part) => parseAddress(part));
    if (on < 0 || !from || !to) return [];
    const out: string[] = [];
    for (
      let row = Math.min(from.row, to.row);
      row <= Math.max(from.row, to.row) && out.length < 200;
      row++
    )
      for (
        let col = Math.min(from.column, to.column);
        col <= Math.max(from.column, to.column);
        col++
      ) {
        const value = model.getFormattedCellValue(on, row, col).trim();
        if (value && !out.includes(value)) out.push(value);
      }
    return out;
  };
  /** Why a value cannot go in a cell, or nothing. */
  const refuses = (cell: Cell, value: string) => {
    const found = ruleAt(entryRules, cell.row, cell.column);
    if (!found) return null;
    const why = whyNot(found.rule, value, choicesFor(found) ?? undefined);
    return why
      ? `${cellLabel(cell)} takes ${saysWhat(found.rule, choicesFor(found) ?? undefined)}. ${why}`
      : null;
  };
  const anchorRule = ruleAt(
    entryRules,
    selection.anchor.row,
    selection.anchor.column,
  );
  const anchorChoices = anchorRule ? choicesFor(anchorRule) : null;
  const matches = useMemo(() => {
    if (!findQuery.trim()) return [];
    const found: Cell[] = [],
      query = findQuery.toLocaleLowerCase();
    // What a cell shows and what it holds both count: 250,000.00 is found
    // by the number under it, and a formula by its result.
    for (let c = 1; c <= extent.columns; c++)
      for (const r of model.getRowsWithData(sheet, c))
        if (
          model
            .getFormattedCellValue(sheet, r, c)
            .toLocaleLowerCase()
            .includes(query) ||
          model.getCellContent(sheet, r, c).toLocaleLowerCase().includes(query)
        )
          found.push({ row: r, column: c });
    return found
      .sort((a, b) => a.row - b.row || a.column - b.column)
      .slice(0, 5000);
  }, [findQuery, model, sheet, version, extent.columns]);

  function redraw(changed = false) {
    setVersion((value) => value + 1);
    if (changed) onChange?.();
  }
  function mutate(action: () => void, message = "") {
    if (!canEdit) {
      setError(readOnlyMessage);
      return false;
    }
    try {
      action();
      model.evaluate();
      redraw(true);
      setError("");
      if (message) setAnnouncement(message);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      redraw();
      return false;
    }
  }
  function focusGrid() {
    viewport.current?.focus({ preventScroll: true });
  }
  function ensureVisible(cell: Cell) {
    const el = viewport.current;
    if (!el) return;
    const index = rows.indexOf(cell.row);
    if (index < 0) return;
    let top = el.scrollTop,
      left = el.scrollLeft;
    if (index >= frozenRows) {
      if (rowTop(index) < top + frozenHeight)
        top = Math.max(0, rowTop(index) - frozenHeight);
      else if (rowTop(index + 1) > top + el.clientHeight - HEADER)
        top = rowTop(index + 1) - el.clientHeight + HEADER;
    }
    if (cell.column > frozenColumns) {
      const start = columnLeft[cell.column] ?? (cell.column - 1) * 128;
      const end = columnRight[cell.column] ?? start + 128;
      if (start < left + frozenWidth) left = Math.max(0, start - frozenWidth);
      else if (end > left + el.clientWidth - GUTTER)
        left = end - el.clientWidth + GUTTER;
    }
    el.scrollTo({ top, left, behavior: "instant" });
  }
  function select(cell: Cell, extend = false, focus = true) {
    const safe = {
      row: Math.max(1, Math.min(SHEET_LIMITS.rows, cell.row)),
      column: Math.max(1, Math.min(SHEET_LIMITS.columns, cell.column)),
    };
    const next = { anchor: extend ? selection.anchor : safe, focus: safe };
    if (filter && !rows.includes(safe.row)) {
      setFilter(null);
      setAnnouncement("Filter cleared to reveal the selected cell.");
    }
    selectInModel(model, next);
    setSelection(next);
    ensureVisible(safe);
    if (focus) focusGrid();
  }
  function setEditing(value: Edit | null) {
    editRef.current = value;
    setEdit(value);
    const hasDraft = Boolean(
      value &&
      value.value !==
        model.getCellContent(sheet, value.cell.row, value.cell.column),
    );
    if (hasDraft !== lastReportedDraft.current) {
      lastReportedDraft.current = hasDraft;
      editingListener.current?.(hasDraft);
    }
    if (!value) {
      pointing.current = null;
      setReferenceRange(null);
    }
  }
  function updateDraft(value: Edit, position = value.value.length) {
    pointing.current = null;
    setReferenceRange(null);
    setCaret(position);
    setEditing(value);
  }
  function assertWritableRange(first: Cell, last = first) {
    if (!protectedCells || !Object.keys(protectedCells).length) return;
    for (
      let row = Math.min(first.row, last.row);
      row <= Math.max(first.row, last.row);
      row++
    )
      for (
        let column = Math.min(first.column, last.column);
        column <= Math.max(first.column, last.column);
        column++
      ) {
        const reason = protectionReason(
          protectedCells,
          worksheets[sheet]?.name ?? "",
          { row, column },
        );
        if (reason) throw new Error(`${cellLabel({ row, column })}: ${reason}`);
      }
  }
  function beginEdit(value = selectedContent, origin: Edit["origin"] = "cell") {
    if (!canEdit) {
      setError(readOnlyMessage);
      return;
    }
    if (selectedProtection) {
      setError(selectedProtection);
      return;
    }
    updateDraft({ cell: selection.anchor, value, origin });
  }
  function commitEdit(
    move?: { rows: number; columns: number },
    focus = true,
  ): boolean {
    const current = editRef.current;
    if (!current) return true;
    if (composing.current || pointing.current?.active) return false;
    if (!canEdit) {
      setError(`${readOnlyMessage} Your draft text has not been applied.`);
      return false;
    }
    if (
      current.value !==
      model.getCellContent(sheet, current.cell.row, current.cell.column)
    ) {
      const refused = refuses(current.cell, current.value);
      if (refused) {
        setError(refused);
        return false;
      }
      try {
        assertWritableRange(current.cell);
        assertSupportedInput(current.value);
      } catch (e) {
        setError(errorMessage(e));
        return false;
      }
      if (
        !mutate(
          () =>
            model.setUserInput(
              sheet,
              current.cell.row,
              current.cell.column,
              current.value,
            ),
          `${cellLabel(current.cell)} updated`,
        )
      )
        return false;
    }
    setEditing(null);
    if (move)
      select({
        row: current.cell.row + move.rows,
        column: current.cell.column + move.columns,
      });
    else if (focus) focusGrid();
    return true;
  }
  /** One of the values a cell is allowed to hold, chosen rather than typed. */
  function pickValue(option: string) {
    const cell = selection.anchor;
    setPicking(false);
    mutate(
      () => {
        assertWritableRange(cell);
        model.setUserInput(sheet, cell.row, cell.column, option);
      },
      `${cellLabel(cell)} set to ${option}`,
    );
    focusGrid();
  }
  /** What a cell would have to hold for the selected formula to come out
   *  at a given number. Nothing changes until it is put in. */
  function solve(goal: string, by: string) {
    const wanted = Number(goal.replace(/[,\s]/g, ""));
    if (!Number.isFinite(wanted)) {
      setSeeking(
        (s) =>
          s && {
            ...s,
            answer: `${goal} is not a number.`,
            value: null,
            cell: null,
          },
      );
      return;
    }
    const where = parseAddress(by.trim().toUpperCase());
    if (!where) {
      setSeeking(
        (s) =>
          s && {
            ...s,
            answer: `${by} is not a cell on this sheet.`,
            value: null,
            cell: null,
          },
      );
      return;
    }
    const answer = solveFor(
      model,
      { sheet, row: selection.anchor.row, column: selection.anchor.column },
      wanted,
      { sheet, row: where.row, column: where.column },
    );
    redraw();
    setSeeking(
      (s) =>
        s && {
          ...s,
          ...(answer.found
            ? {
                value: answer.value,
                cell: where,
                answer: `${cellLabel(where)} would have to be ${answer.value}, which gives ${answer.result.toLocaleString()}${
                  answer.rounded
                    ? `. Or ${answer.rounded.value}, which gives ${answer.rounded.result.toLocaleString()}`
                    : ""
                }.`,
              }
            : { value: null, cell: null, answer: answer.why }),
        },
    );
  }
  /** The sheet as a page: put together, then handed to the browser. */
  function print(options: PrintOptions) {
    setPrintSetup(false);
    setPrinting(options);
  }
  useEffect(() => {
    if (!printing) return;
    // One frame for the page to be drawn before the browser takes it.
    const frame = requestAnimationFrame(() => {
      window.print();
      setPrinting(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [printing]);
  function switchSheet(next: number) {
    if (!commitEdit(undefined, false)) return false;
    model.setSelectedSheet(next);
    setSheet(next);
    setSelection(initialSelection(model));
    setSort(null);
    setFilter(null);
    setWidthOverrides({});
    setError("");
    setFrozenRows(Math.min(10, model.getFrozenRowsCount(next)));
    setFrozenColumns(Math.min(4, model.getFrozenColumnsCount(next)));
    setContext(null);
    setRenamingSheet(null);
    viewport.current?.scrollTo({ left: 0, top: 0 });
    focusGrid();
    return true;
  }
  function activateSheet(next: number) {
    if (switchSheet(next)) onSheetChange?.(worksheets[next].name, next);
  }
  function writePointedReference(anchor: Cell, focus: Cell) {
    const state = pointing.current;
    if (!state) return;
    state.anchor = anchor;
    state.focus = focus;
    const result = insertReference(
      state.source.value,
      state.start,
      state.end,
      anchor,
      focus,
    );
    setEditing({ ...state.source, value: result.value, origin: "formula" });
    setCaret(result.caret);
    setReferenceRange({ anchor, focus });
    requestAnimationFrame(() => {
      formulaInput.current?.focus({ preventScroll: true });
      formulaInput.current?.setSelectionRange(result.caret, result.caret);
    });
  }
  function pointFormulaReference(target: Cell): boolean {
    const current = editRef.current;
    if (!current || !canEdit || !/^[=+-]/.test(current.value)) return false;
    if (composing.current) return true;
    const input =
      current.origin === "cell" ? cellInput.current : formulaInput.current;
    const start = input?.selectionStart ?? current.value.length,
      end = input?.selectionEnd ?? start;
    const previous = pointing.current;
    const previousLength = previous
      ? referenceText(previous.anchor, previous.focus).length
      : 0;
    if (
      previous &&
      start >= previous.start &&
      start <= previous.start + previousLength &&
      end <= previous.start + previousLength
    ) {
      previous.active = true;
    } else {
      const context = formulaContext(
        model,
        sheet,
        current.cell,
        current.value,
        start,
      );
      if (!context.acceptsReference && start === end) return false;
      pointing.current = {
        source: { ...current, origin: "formula" },
        start,
        end,
        anchor: target,
        focus: target,
        active: true,
      };
    }
    drag.current = false;
    writePointedReference(target, target);
    return true;
  }
  function style(path: string, value: string) {
    if (!commitEdit(undefined, false)) return;
    if (projected && selectedRows.length > 1) {
      setError(
        "Clear the sorted or filtered view before formatting a range. Individual visible cells can still be formatted.",
      );
      setMenu(null);
      return;
    }
    mutate(
      () => model.updateRangeStyle(rangeArea(sheet, selection), path, value),
      "Cell formatting updated",
    );
    setMenu(null);
    focusGrid();
  }
  function borders(
    type:
      "All" | "Outer" | "Inner" | "Top" | "Bottom" | "Left" | "Right" | "None",
  ) {
    if (!commitEdit(undefined, false)) return;
    mutate(
      () =>
        model.setAreaWithBorder(rangeArea(sheet, selection), {
          item: { style: "thin" as BorderStyle, color: "#808080" },
          type: type as BorderType,
        }),
      "Borders updated",
    );
    setMenu(null);
    focusGrid();
  }
  const mergedHere = merged.list.find(
    (one) =>
      one.top <= range.top &&
      one.left <= range.left &&
      one.bottom >= range.bottom &&
      one.right >= range.right,
  );
  /** One cell out of many, or many again out of one. */
  function merge() {
    if (!commitEdit(undefined, false) || !structureEditable()) return;
    if (!mergedHere && range.top === range.bottom && range.left === range.right)
      return setError("Select more than one cell to merge them.");
    if (!mergedHere)
      for (let r = range.top; r <= range.bottom; r++)
        for (let c = range.left; c <= range.right; c++)
          if (
            (r !== range.top || c !== range.left) &&
            model.getCellContent(sheet, r, c)
          )
            return setError(
              "Only the first of these cells can hold something, or merging them would hide the rest. Empty the others first.",
            );
    const others = merged.list.filter(
      (one) =>
        one.bottom < range.top ||
        one.top > range.bottom ||
        one.right < range.left ||
        one.left > range.right,
    );
    mutate(
      () =>
        writeMerges(
          model,
          sheet,
          mergedHere ? others : [...others, { ...range }],
        ),
      mergedHere ? "Cells unmerged" : "Cells merged",
    );
    focusGrid();
  }
  /** Adds up what is selected, under it or beside it, or starts a formula. */
  function total(name: string) {
    setMenu(null);
    if (!commitEdit(undefined, false)) return;
    const down = range.bottom > range.top,
      across = range.right > range.left;
    const at = down
      ? { row: range.bottom + 1, column: range.left }
      : { row: range.top, column: range.right + 1 };
    if (
      (!down && !across) ||
      (down && across) ||
      model.getCellContent(sheet, at.row, at.column)
    )
      return beginEdit(`=${name}(`);
    if (
      mutate(
        () => {
          assertWritableRange(at);
          model.setUserInput(
            sheet,
            at.row,
            at.column,
            `=${name}(${selectedRange})`,
          );
        },
        `${name} written to ${cellLabel(at)}`,
      )
    )
      select(at);
  }
  // The look of one cell, carried to the next ones that are selected.
  const [brush, setBrush] = useState<
    ReturnType<Model["getCellStyle"]>["style"] | null
  >(null);
  useEffect(() => {
    if (!brush) return;
    const paint = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.(".tend-sheet-cell"))
        return;
      // After the grid has taken the same press as its selection.
      requestAnimationFrame(() => {
        const [top, left, bottom, right] = model.getSelectedView().range;
        setBrush(null);
        mutate(
          () =>
            model.onPasteStyles(
              Array.from({ length: bottom - top + 1 }, () =>
                Array.from({ length: right - left + 1 }, () => brush),
              ),
            ),
          "Format painted",
        );
      });
    };
    const stop = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setBrush(null);
    };
    addEventListener("pointerup", paint);
    addEventListener("keydown", stop);
    return () => {
      removeEventListener("pointerup", paint);
      removeEventListener("keydown", stop);
    };
  }, [brush]);
  function history(direction: "undo" | "redo") {
    if (!commitEdit(undefined, false)) return;
    mutate(
      () => model[direction](),
      direction === "undo" ? "Change undone" : "Change restored",
    );
    const restored = initialSelection(model);
    setSelection(restored);
    setWidthOverrides({});
    setFrozenRows(
      Math.min(10, model.getFrozenRowsCount(model.getSelectedSheet())),
    );
    setFrozenColumns(
      Math.min(4, model.getFrozenColumnsCount(model.getSelectedSheet())),
    );
    focusGrid();
  }
  function goTo(value: string) {
    const parts = value.split(":");
    const qualified = parseQualifiedAddress(parts[0]);
    const anchor = qualified?.cell ?? parseAddress(parts[0]),
      focus = parts[1] ? parseAddress(parts[1]) : anchor;
    if (!anchor || !focus || parts.length > 2) {
      setError(
        "Enter a cell or range, such as C5 or C5:H9. This release supports A1:BH3000.",
      );
      return;
    }
    if (!commitEdit()) return;
    if (qualified) {
      const target = worksheets.findIndex(
        (worksheet) => worksheet.name === qualified.sheet,
      );
      if (target < 0) {
        setError("That worksheet was not found in this workbook.");
        return;
      }
      switchSheet(target);
    }
    if (filter) setFilter(null);
    const next = { anchor, focus };
    selectInModel(model, next);
    setSelection(next);
    setError("");
    focusGrid();
    requestAnimationFrame(() => ensureVisible(anchor));
  }
  function searchNext(direction: number) {
    if (!matches.length) return;
    const next = (matchIndex + direction + matches.length) % matches.length;
    setMatchIndex(next);
    select(matches[next], false, false);
  }
  /** A cell whose own content holds the text: a formula's result reads
   *  like a match but belongs to the formula, so it is left alone. */
  function replaceable(cell: Cell) {
    const content = model.getCellContent(sheet, cell.row, cell.column);
    if (content.startsWith("=")) return null;
    const at = content
      .toLocaleLowerCase()
      .indexOf(findQuery.toLocaleLowerCase());
    return at < 0
      ? null
      : content.slice(0, at) +
          replaceValue +
          content.slice(at + findQuery.length);
  }
  function replaceOne() {
    const cell = matches[matchIndex];
    if (!cell || !findQuery) return;
    const next = replaceable(cell);
    if (next === null) {
      setError(
        `${cellLabel(cell)} shows that text rather than holding it: it is a formula's result, or the number format. Change what it holds instead.`,
      );
      searchNext(1);
      return;
    }
    if (
      mutate(
        () => {
          assertWritableRange(cell);
          model.setUserInput(sheet, cell.row, cell.column, next);
        },
        `${cellLabel(cell)} replaced`,
      )
    )
      setMatchIndex((index) => (matches.length > 1 ? index : 0));
  }
  function replaceEvery() {
    if (!findQuery || !matches.length) return;
    let replaced = 0,
      // Cells that show the text but do not hold it: a formula's result,
      // or a number the format writes differently.
      formulas = 0;
    const changes: { cell: Cell; next: string }[] = [];
    for (const cell of matches) {
      const next = replaceable(cell);
      if (next === null) formulas++;
      else changes.push({ cell, next });
    }
    if (
      mutate(() => {
        // Every cell is checked before any is written, so a protected one
        // stops the whole replacement instead of half of it.
        for (const change of changes) assertWritableRange(change.cell);
        // The workbook is recalculated once at the end rather than after
        // every cell, which on a sheet of formulas is the difference
        // between replacing in a moment and waiting minutes.
        model.pauseEvaluation();
        try {
          for (const change of changes) {
            model.setUserInput(
              sheet,
              change.cell.row,
              change.cell.column,
              change.next,
            );
            replaced++;
          }
        } finally {
          model.resumeEvaluation();
        }
      })
    ) {
      setMatchIndex(0);
      setAnnouncement(
        `${replaced} ${replaced === 1 ? "cell" : "cells"} replaced` +
          (formulas
            ? `. ${formulas} ${formulas === 1 ? "cell shows" : "cells show"} it rather than holding it and stayed as ${formulas === 1 ? "it is" : "they are"}.`
            : "."),
      );
    }
  }
  function editorKey(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setEditing(null);
      setError("");
      focusGrid();
    } else if (
      (event.key === "Enter" && !event.altKey) ||
      event.key === "Tab"
    ) {
      event.preventDefault();
      commitEdit(
        event.metaKey || event.ctrlKey
          ? undefined
          : event.key === "Tab"
            ? { rows: 0, columns: event.shiftKey ? -1 : 1 }
            : { rows: event.shiftKey ? -1 : 1, columns: 0 },
      );
    } else if (event.key === "F4" && editRef.current?.value.startsWith("=")) {
      event.preventDefault();
      const current = editRef.current;
      const target = event.currentTarget;
      const [value, start, end] = cycleReferenceAtCaret(
        model,
        current.value,
        target.selectionStart ?? current.value.length,
        target.selectionEnd ?? current.value.length,
      );
      updateDraft({ ...current, value }, end);
      requestAnimationFrame(() => target.setSelectionRange(start, end));
    }
  }
  function saveShortcut(event: KeyboardEvent<HTMLElement>) {
    if (
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== "s"
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (event.nativeEvent.isComposing || composing.current) {
      setAnnouncement("Finish composing the cell before saving.");
      return;
    }
    if (!canEdit) {
      setError(readOnlyMessage);
      return;
    }
    if (!commitEdit()) return;
    setMenu(null);
    if (onSaveRequest) onSaveRequest();
    else
      setAnnouncement(
        "Use your workspace’s Save control to save this workbook.",
      );
  }
  function gridKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing)
      return;
    const command = event.metaKey || event.ctrlKey;
    if (command && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setFindOpen(true);
      return;
    }
    if (event.altKey && event.key === "ArrowDown" && anchorChoices?.length) {
      event.preventDefault();
      setPicking(true);
      return;
    }
    // Excel's own shortcut for find and replace, which people arrive with.
    if (command && event.key.toLowerCase() === "h") {
      event.preventDefault();
      setFindOpen(true);
      setReplaceOpen(true);
      return;
    }
    if (command && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (canEdit) history(event.shiftKey ? "redo" : "undo");
      return;
    }
    if (command && event.key.toLowerCase() === "y") {
      event.preventDefault();
      if (canEdit) history("redo");
      return;
    }
    if (command && event.key.toLowerCase() === "b") {
      event.preventDefault();
      if (canEdit) style("font.b", String(!selectedStyle.font.b));
      return;
    }
    if (command && event.key.toLowerCase() === "i") {
      event.preventDefault();
      if (canEdit) style("font.i", String(!selectedStyle.font.i));
      return;
    }
    if (command && event.key.toLowerCase() === "a") {
      event.preventDefault();
      const next = {
        anchor: { row: 1, column: 1 },
        focus: { row: extent.rows, column: extent.columns },
      };
      selectInModel(model, next);
      setSelection(next);
      return;
    }
    if (event.key === "Escape") {
      setMenu(null);
      setFindOpen(false);
      const next = { anchor: selection.anchor, focus: selection.anchor };
      selectInModel(model, next);
      setSelection(next);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      clearSelection();
      return;
    }
    if (event.key === "F2" || event.key === "Enter") {
      event.preventDefault();
      beginEdit();
      return;
    }
    const current = selection.focus;
    const index = rows.indexOf(current.row);
    let next: Cell | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      next = {
        row:
          rows[Math.max(0, Math.min(rows.length - 1, index + step))] ??
          current.row,
        column: current.column,
      };
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft")
      next = {
        row: current.row,
        column: current.column + (event.key === "ArrowRight" ? 1 : -1),
      };
    else if (event.key === "Tab")
      next = {
        row: current.row,
        column: current.column + (event.shiftKey ? -1 : 1),
      };
    else if (event.key === "Home")
      next = {
        row: command ? 1 : current.row,
        column: 1,
      };
    else if (event.key === "End")
      next = {
        row: command ? extent.rows : current.row,
        column: extent.columns,
      };
    else if (event.key === "PageDown" || event.key === "PageUp") {
      const step =
        Math.max(1, Math.floor((scroll.height - HEADER - frozenHeight) / ROW)) *
        (event.key === "PageDown" ? 1 : -1);
      next = {
        row:
          rows[Math.max(0, Math.min(rows.length - 1, index + step))] ??
          current.row,
        column: current.column,
      };
    }
    if (next) {
      event.preventDefault();
      if (command && event.key.startsWith("Arrow") && !projected) {
        model.setSelectedCell(current.row, current.column);
        model.onNavigateToEdgeInDirection(event.key);
        const view = model.getSelectedView();
        next = { row: view.row, column: view.column };
      }
      select(next, event.shiftKey && event.key !== "Tab");
      return;
    }
    if (!command && !event.altKey && event.key.length === 1) {
      event.preventDefault();
      beginEdit(event.key);
    }
  }
  function copy(event: ClipboardEvent<HTMLDivElement>) {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    event.preventDefault();
    const result = copySelection();
    if (!result) return;
    event.clipboardData.setData("text/plain", result.text);
    if (result.token)
      event.clipboardData.setData("application/x-tend-range", result.token);
  }
  /** Copy the selection into the internal clipboard; returns the plain text. */
  function copySelection(): { text: string; token: string } | null {
    try {
      if (
        (range.bottom - range.top + 1) * (range.right - range.left + 1) >
        SHEET_LIMITS.pasteCells
      )
        throw new Error(
          "Copy up to 10,000 cells at a time. Export the workbook for larger ranges.",
        );
      if (projected && range.top !== range.bottom) {
        copied.current = null;
        setAnnouncement(
          "Visible rows copied as values. Workbook order is unchanged.",
        );
        return {
          text: clipboardText(
            selectedRows.map((row) =>
              selectedColumns.map((column) =>
                model.getFormattedCellValue(sheet, row, column),
              ),
            ),
          ),
          token: "",
        };
      }
      selectInModel(model, selection);
      const data = model.copyToClipboard(),
        token = crypto.randomUUID();
      copied.current = { data, sheet, token };
      setAnnouncement(`${selectedRange} copied`);
      return { text: data.csv, token };
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }
  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    event.preventDefault();
    if (!canEdit) {
      setError(readOnlyMessage);
      return;
    }
    if (projected) {
      setError(
        "Clear the sorted or filtered view before pasting. This keeps every record on its original row.",
      );
      return;
    }
    applyPaste(
      event.clipboardData.getData("text/plain"),
      event.clipboardData.getData("application/x-tend-range"),
    );
  }
  function applyPaste(text: string, token: string) {
    const internal = copied.current;
    if (!text && !token) {
      setError(
        "The clipboard has no supported plain-text cells. Copy a cell range, then paste again.",
      );
      return;
    }
    mutate(() => {
      if (internal && token === internal.token) {
        const [top, left, bottom, right] = internal.data.range;
        const height = bottom - top + 1,
          width = right - left + 1;
        if (
          selection.anchor.row + height - 1 > SHEET_LIMITS.rows ||
          selection.anchor.column + width - 1 > SHEET_LIMITS.columns
        )
          throw new Error(
            "This paste extends beyond the supported worksheet size.",
          );
        assertWritableRange(selection.anchor, {
          row: selection.anchor.row + height - 1,
          column: selection.anchor.column + width - 1,
        });
        model.setSelectedCell(selection.anchor.row, selection.anchor.column);
        model.pasteFromClipboard(
          internal.sheet,
          internal.data.range,
          internal.data.data,
          false,
        );
        setSelection({
          anchor: selection.anchor,
          focus: {
            row: selection.anchor.row + height - 1,
            column: selection.anchor.column + width - 1,
          },
        });
      } else {
        const values = parseClipboardText(text);
        assertWritableRange(selection.anchor, {
          row: selection.anchor.row + values.length - 1,
          column: selection.anchor.column + values[0].length - 1,
        });
        setSelection(pasteText(model, sheet, selection.anchor, text));
      }
    }, "Range pasted. Formulas recalculated.");
  }

  const place = useRef<Omit<SheetPlace, "scroll" | "focused"> | null>(null);
  place.current = {
    of: keepFor,
    sheet: worksheets[sheet]?.name ?? "",
    selection,
    sort,
    filter,
    showFormulas,
    find: {
      open: findOpen,
      query: findQuery,
      replace: replaceOpen,
      by: replaceValue,
    },
  };
  const occupied = useRef<() => boolean>(() => false);
  occupied.current = () =>
    !!(
      editRef.current ||
      drag.current ||
      fill.current ||
      resize.current ||
      menu ||
      context ||
      tabMenu ||
      brush ||
      // The box for a cell's address, for finding, for a formula.
      (document.activeElement instanceof HTMLInputElement &&
        document.activeElement.closest(".tend-sheet")) ||
      picking ||
      printing ||
      printSetup ||
      seeking ||
      renamingSheet !== null
    );
  useLayoutEffect(() => {
    const element = viewport.current,
      mine = keep?.current;
    if (!element || !mine) return;
    if (kept) {
      element.scrollTop = kept.scroll.top;
      element.scrollLeft = kept.scroll.left;
      if (kept.focused) element.focus({ preventScroll: true });
    }
    const busy = () => occupied.current();
    mine.busy = busy;
    return () => {
      if (mine.busy === busy) mine.busy = () => false;
      mine.place = {
        ...place.current!,
        scroll: {
          top: element.scrollTop,
          left: element.scrollLeft,
          width: element.clientWidth,
          height: element.clientHeight,
        },
        focused: element.contains(document.activeElement),
      };
    };
  }, []);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const update = () =>
      setScroll({
        top: element.scrollTop,
        left: element.scrollLeft,
        width: element.clientWidth,
        height: element.clientHeight,
      });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, []);
  useEffect(
    () => () => {
      if (lastReportedDraft.current) editingListener.current?.(false);
      lastReportedDraft.current = false;
    },
    [],
  );
  useEffect(() => {
    setNameValue(selectedRange);
  }, [selectedRange]);
  useEffect(() => {
    if (
      !sheetRequest ||
      !Number.isFinite(sheetRequest.nonce) ||
      handledSheetRequests.current.has(sheetRequest.nonce)
    )
      return;
    handledSheetRequests.current.add(sheetRequest.nonce);
    const requested = Number.isInteger(sheetRequest.index)
      ? model.getWorksheetsProperties()[sheetRequest.index]
      : undefined;
    if (!requested || requested.state.toLowerCase() !== "visible") return;
    activateSheet(sheetRequest.index);
  }, [sheetRequest?.index, sheetRequest?.nonce, model]);
  useEffect(() => {
    if (!sheetAction || handledSheetActions.current.has(sheetAction.nonce))
      return;
    handledSheetActions.current.add(sheetAction.nonce);
    const { action, index, name } = sheetAction;
    if (action === "add") return addSheet();
    if (!model.getWorksheetsProperties()[index]) return;
    if (action === "delete") return deleteSheet(index);
    if (name !== undefined) commitSheetName(index, name);
    else if (canEdit && commitEdit(undefined, false)) setRenamingSheet(index);
    // Once per nonce; the handlers read the current model.
  }, [sheetAction?.nonce, model]);
  // Scrolling waits for the next render, when the rows are the new sheet's.
  const scrollTo = useRef<Cell | null>(null);
  const handledReveals = useRef(new Set<number>());
  useEffect(() => {
    if (!reveal || handledReveals.current.has(reveal.nonce)) return;
    handledReveals.current.add(reveal.nonce);
    if (keep) {
      if (keep.current.revealed === reveal.nonce) return;
      keep.current.revealed = reveal.nonce;
    }
    const index = model
      .getWorksheetsProperties()
      .findIndex((s) => s.name === reveal.sheet);
    if (index < 0) return;
    if (index !== sheet) {
      if (!switchSheet(index)) return;
      onSheetChange?.(reveal.sheet, index);
    }
    const next = {
      anchor: { row: reveal.top, column: reveal.left },
      focus: { row: reveal.bottom, column: reveal.right },
    };
    selectInModel(model, next);
    setSelection(next);
    scrollTo.current = next.anchor;
    // Once per nonce; the handlers read the current model.
  }, [reveal?.nonce, model]);
  useEffect(() => {
    if (!scrollTo.current) return;
    const cell = scrollTo.current;
    scrollTo.current = null;
    requestAnimationFrame(() => ensureVisible(cell));
  });
  const selectionSheetName = worksheets[sheet]?.name ?? "";
  const selectionCoordinates =
    range.top === range.bottom && range.left === range.right
      ? cellLabel({ row: range.top, column: range.left })
      : `${cellLabel({ row: range.top, column: range.left })}:${cellLabel({ row: range.bottom, column: range.right })}`;
  useLayoutEffect(() => {
    selectionListener.current?.({
      sheet: selectionSheetName,
      range: selectionCoordinates,
    });
  }, [selectionSheetName, selectionCoordinates, model]);
  // Put back where they were, they stay there until they move.
  const resting = useRef(kept && { sheet, focus: selection.focus });
  useLayoutEffect(() => {
    const still = resting.current;
    if (
      still?.sheet === sheet &&
      still.focus.row === selection.focus.row &&
      still.focus.column === selection.focus.column
    )
      return;
    resting.current = null;
    ensureVisible(selection.focus);
  }, [
    selection.focus.row,
    selection.focus.column,
    sheet,
    rowCount,
    columnCount,
    scroll.width,
    scroll.height,
    frozenRows,
    frozenColumns,
  ]);
  useEffect(() => {
    if (edit?.origin === "cell") {
      cellInput.current?.focus();
      cellInput.current?.setSelectionRange(
        edit.value.length,
        edit.value.length,
      );
    }
  }, [edit?.origin, edit?.cell.row, edit?.cell.column]);
  // What was open before is open again, and that is not opening it.
  const reopened = useRef(!!kept?.find.open);
  useEffect(() => {
    if (findOpen && !reopened.current) findInput.current?.focus();
  }, [findOpen]);
  // A list belongs to the cell it was opened on.
  useEffect(() => {
    setPicking(false);
  }, [selection.anchor.row, selection.anchor.column, sheet]);
  useEffect(() => {
    if (reopened.current) {
      reopened.current = false;
      return;
    }
    if (matches.length) {
      setMatchIndex(0);
      select(matches[0], false, false);
    } else setMatchIndex(0);
  }, [findQuery, sheet]);
  useEffect(() => {
    if (!menu) return;
    const opened =
      menuRoot.current?.querySelector<HTMLElement>(".tend-sheet-menu");
    const first = opened?.querySelector<HTMLElement>(
      'input, button[aria-checked="true"], button:not(:disabled)',
    );
    first?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!menuRoot.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        const trigger = menuRoot.current?.querySelector<HTMLButtonElement>(
          'button[aria-expanded="true"]',
        );
        setMenu(null);
        if (trigger)
          requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
        else focusGrid();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  useLayoutEffect(() => {
    const element = contextRoot.current;
    if (!context || !element) return;
    // Keep the menu inside the window, then focus its first action.
    const bounds = element.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(context.x, window.innerWidth - bounds.width - 8),
    );
    const top = Math.max(
      8,
      Math.min(context.y, window.innerHeight - bounds.height - 8),
    );
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element
      .querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ?.focus();
    const dismiss = (event: Event) => {
      if (!element.contains(event.target as Node)) setContext(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setContext(null);
        focusGrid();
      }
    };
    // Wheel rather than scroll: selecting a row or column can scroll the
    // grid programmatically while the menu opens, which must not close it.
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    document.addEventListener("wheel", dismiss, { passive: true });
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("wheel", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [context]);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const active = resize.current;
      if (!active) return;
      active.next = Math.max(
        48,
        Math.min(600, active.width + event.clientX - active.x),
      );
      setWidthOverrides((values) => ({
        ...values,
        [active.column]: active.next,
      }));
    };
    const end = () => {
      drag.current = false;
      finishFillRef.current();
      if (pointing.current) pointing.current.active = false;
      const active = resize.current;
      if (active) {
        resize.current = null;
        mutate(
          () =>
            model.setColumnsWidth(
              sheet,
              active.column,
              active.column,
              active.next,
            ),
          `Column ${columnLabel(active.column)} resized`,
        );
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [model, sheet, canEdit]);
  useEffect(() => {
    // Keep a live agent in view on this sheet without moving the selection.
    if (!liveTarget) return;
    const expanded = expandSource(liveTarget);
    if (!expanded || expanded.sheet !== sheetName || !expanded.cells.length)
      return;
    ensureVisible(expanded.cells[0]);
  }, [liveTarget]);

  // One render reads each cell's style once, though edges also look at
  // the neighbours.
  const styleCache = new Map<string, ReturnType<Model["getCellStyle"]>>();
  const lookAt = (row: number, column: number) => {
    const key = `${row}:${column}`;
    let look = styleCache.get(key);
    if (!look) {
      look = model.getCellStyle(sheet, row, column);
      styleCache.set(key, look);
    }
    return look;
  };
  const styleAt = (row: number, column: number) => lookAt(row, column).style;
  type Edge = { style: string; color?: Color };
  const edgeWidth = (edge?: Edge) =>
    !edge?.style
      ? 0
      : edge.style === "thick" || edge.style === "double"
        ? 3
        : edge.style.startsWith("medium")
          ? 2
          : 1;
  /** The stronger of two edges that meet: a cell's own right and its
   *  neighbour's left are one line, drawn once. */
  const stronger = (a?: Edge, b?: Edge) =>
    edgeWidth(b) > edgeWidth(a) ? b : a;
  function cellStyles(
    row: number,
    column: number,
    index: number,
    overflowing = false,
  ): CSSProperties {
    const value = styleAt(row, column);
    const color = colourOf(model, value.font.color),
      fill = colourOf(model, value.fill.color);
    const type = model.getCellType(sheet, row, column);
    const merge = merged.masters.get(`${row}:${column}`);
    const lastRow = merge?.bottom ?? row,
      lastColumn = merge?.right ?? column;
    const next = rows[(layout.index.get(lastRow) ?? index) + 1];
    const right = stronger(
      styleAt(row, lastColumn).border.right as Edge | undefined,
      styleAt(row, lastColumn + 1).border.left as Edge | undefined,
    );
    const bottom = stronger(
      styleAt(lastRow, column).border.bottom as Edge | undefined,
      next ? (styleAt(next, column).border.top as Edge | undefined) : undefined,
    );
    // Top and left edges only where no neighbour draws them.
    const top =
      index === 0 ? (value.border.top as Edge | undefined) : undefined;
    const left =
      column === 1 ? (value.border.left as Edge | undefined) : undefined;
    const edgeColor = (edge?: Edge) =>
      edgeOf(edge && colourOf(model, edge.color));
    const lines = [
      top && {
        image: `linear-gradient(${edgeColor(top)},${edgeColor(top)})`,
        size: `100% ${edgeWidth(top)}px`,
        position: "top",
      },
      left && {
        image: `linear-gradient(${edgeColor(left)},${edgeColor(left)})`,
        size: `${edgeWidth(left)}px 100%`,
        position: "left",
      },
      // A data bar is drawn behind the number, so it goes last: the first
      // background layer is the one on top.
      (() => {
        const bar = lookAt(row, column).data_bar;
        if (!bar) return undefined;
        const across = Math.max(0, Math.min(1, bar.value)) * 100;
        const paint =
          colourOf(
            model,
            (bar.value < 0 ? bar.negative_color : bar.positive_color) as never,
          ) || "#638EC6";
        return {
          image: `linear-gradient(to right, color-mix(in srgb, ${paint} 45%, transparent) 0 ${across}%, transparent ${across}%)`,
          size: "100% 100%",
          position: "left",
        };
      })(),
    ].filter((line) => !!line);
    const height = merge
      ? rowTop((layout.index.get(merge.bottom) ?? index) + 1) - rowTop(index)
      : rowHeight(index);
    let width = widths[column - 1];
    if (merge)
      for (let c = column + 1; c <= merge.right; c++) width += widths[c - 1];
    const vertical = value.alignment?.vertical;
    // A tall, wrapped or merged cell lays its text out like Excel: wrapped
    // where asked, and at the bottom unless set otherwise.
    const block =
      !!merge ||
      !!value.alignment?.wrap_text ||
      (!!vertical && vertical !== "bottom") ||
      height !== ROW;
    const bordered = !!(right || bottom || top || left);
    return {
      // Frozen columns stick inside their row; frozen rows live in the sticky
      // head, so nothing here depends on the scroll position.
      left: column <= frozenColumns ? GUTTER + columnLeft[column] : undefined,
      width,
      // A merge paints across its columns without taking their places in
      // the row: the cells it covers keep them.
      marginRight: merge ? widths[column - 1] - width : undefined,
      height,
      zIndex:
        (column <= frozenColumns ? 3 : 1) + (overflowing || merge ? 1 : 0),
      fontFamily: (() => {
        const font = cellFont(value.font.name, typeface);
        return font ? fontStack(font) : undefined;
      })(),
      fontWeight: value.font.b ? 600 : 400,
      fontStyle: value.font.i ? "italic" : "normal",
      fontSize:
        value.font.sz && value.font.sz !== 12
          ? Math.round((value.font.sz * 13) / 12)
          : undefined,
      textDecoration: [
        value.font.u ? "underline" : "",
        value.font.strike ? "line-through" : "",
      ].join(" "),
      color: type === 16 ? WRONG : inkOf(color),
      // Bold template headers get a quiet tint; a workbook with its own
      // borders and fills keeps exactly its own look.
      backgroundColor:
        fillOf(fill) ?? (value.font.b && !bordered ? HEADING : undefined),
      ...(lines.length
        ? {
            backgroundImage: lines.map((line) => line.image).join(", "),
            backgroundSize: lines.map((line) => line.size).join(", "),
            backgroundPosition: lines.map((line) => line.position).join(", "),
            backgroundRepeat: "no-repeat",
          }
        : {}),
      textAlign:
        value.alignment?.horizontal === "center" ||
        value.alignment?.horizontal === "centerContinuous"
          ? "center"
          : value.alignment?.horizontal === "right" ||
              (value.alignment?.horizontal !== "left" && type === 1)
            ? "right"
            : "left",
      ...(block
        ? {
            display: "flex",
            flexDirection: "column",
            justifyContent:
              vertical === "top"
                ? "flex-start"
                : vertical === "center"
                  ? "center"
                  : "flex-end",
            lineHeight: 1.3,
            paddingBlock: 3,
            whiteSpace: value.alignment?.wrap_text ? "normal" : "nowrap",
          }
        : {}),
      borderRightColor: right ? edgeColor(right) : undefined,
      borderRightWidth: right ? edgeWidth(right) : undefined,
      borderBottomColor: bottom ? edgeColor(bottom) : undefined,
      borderBottomWidth: bottom ? edgeWidth(bottom) : undefined,
    };
  }
  function textOverflowWidth(
    row: number,
    column: number,
    value: string,
  ): number | null {
    if (
      merged.masters.has(`${row}:${column}`) ||
      model.getCellType(sheet, row, column) !== 2 ||
      value.length * 7.5 < widths[column - 1] - 22
    )
      return null;
    const cellStyle = model.getCellStyle(sheet, row, column).style;
    if (
      cellStyle.alignment?.wrap_text ||
      (cellStyle.alignment?.horizontal &&
        !["general", "left"].includes(cellStyle.alignment.horizontal))
    )
      return null;
    let width = widths[column - 1];
    for (
      let next = column + 1;
      next <= columnCount && width < value.length * 7.5 + 24;
      next++
    ) {
      if (
        model.getCellContent(sheet, row, next) ||
        colourOf(
          model,
          model.getCellStyle(sheet, row, next).style.fill.color,
        ) ||
        (selection.anchor.row === row && selection.anchor.column === next)
      )
        break;
      width += widths[next - 1];
    }
    return width > widths[column - 1] ? width - 22 : null;
  }
  const changeMenu = (value: Menu) => {
    if (commitEdit(undefined, false)) setMenu(menu === value ? null : value);
  };
  const sortRows = (direction: "asc" | "desc") => {
    if (range.top === range.bottom && !sort) {
      setError(
        "Select the data rows you want to sort first, for example A5:J7. Titles and totals stay in place.",
      );
      setMenu(null);
      return;
    }
    setSort(
      sort
        ? { ...sort, direction }
        : {
            column: selection.anchor.column,
            direction,
            firstRow: range.top,
            lastRow: range.bottom,
          },
    );
    setMenu(null);
    setError("");
    setAnnouncement(
      "Rows sorted in this view. Workbook coordinates are unchanged.",
    );
    focusGrid();
  };
  const selectionCount = selectedRows.length * selectedColumns.length;

  function applyFilter() {
    const base = filter ?? {
      column: selection.anchor.column,
      firstRow: range.top,
      lastRow: range.bottom,
    };
    if (base.firstRow === base.lastRow) {
      setError(
        "Select the data rows to filter first. Titles and totals are kept outside the filter.",
      );
      return;
    }
    const next = filterQuery.trim()
      ? { ...base, query: filterQuery.trim() }
      : null;
    const allVisible = projectRows(model, sheet, rowCount, sort, next);
    const visible = allVisible;
    setFilter(next);
    setMenu(null);
    setError("");
    const row =
      visible.find(
        (candidate) => candidate >= base.firstRow && candidate <= base.lastRow,
      ) ??
      visible[0] ??
      1;
    const cell = { row, column: base.column },
      nextSelection = { anchor: cell, focus: cell };
    selectInModel(model, nextSelection);
    setSelection(nextSelection);
    focusGrid();
    setAnnouncement(
      next
        ? "Filtered view applied. Original workbook rows are unchanged."
        : "Filter cleared.",
    );
  }

  function menuKey(event: KeyboardEvent<HTMLDivElement>) {
    const panel = (event.target as HTMLElement).closest(".tend-sheet-menu");
    if (
      !panel ||
      event.target instanceof HTMLInputElement ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
    )
      return;
    const buttons = [
      ...panel.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    ];
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length;
    buttons[next].focus();
  }

  const frozenShown = Math.min(frozenRows, rows.length);
  const frozenVisible = visibleColumns.filter(
    (column) => column <= frozenColumns,
  );
  const scrolledVisible = visibleColumns.filter(
    (column) => column > frozenColumns,
  );
  const plan: SheetPlan | null = others
    ? {
        gutter: GUTTER,
        header: HEADER,
        rowCount: rows.length,
        columnCount,
        frozenRows: frozenShown,
        frozenColumns,
        scrollTop: scroll.top,
        projected,
        indexOf: (row) => layout.index.get(row),
        top: rowTop,
        left: (column) => columnLeft[column],
        right: (column) => columnRight[column] ?? 0,
        merges: merged.list,
      }
    : null;
  const elsewhere = (head: boolean) =>
    others &&
    plan && (
      <>
        <Others
          source={others.source}
          book={others.book}
          sheet={sheetName}
          head={head}
          plan={plan}
        />
        {typing && (
          <JustLanded source={typing} sheet={sheet} head={head} plan={plan} />
        )}
      </>
    );
  const spacerWidth = scrolledVisible.length
    ? columnLeft[scrolledVisible[0]] - frozenWidth
    : 0;
  const spacer =
    spacerWidth > 0 ? (
      <div
        className="tend-sheet-spacer"
        aria-hidden="true"
        style={{ width: spacerWidth }}
      />
    ) : null;
  function clearSelection() {
    if (projected && range.top !== range.bottom) {
      setError(
        "Clear the sorted or filtered view before editing a range. This keeps hidden records unchanged.",
      );
      return;
    }
    mutate(() => {
      assertWritableRange(
        { row: range.top, column: range.left },
        { row: range.bottom, column: range.right },
      );
      model.rangeClearContents(
        sheet,
        range.top,
        range.left,
        range.bottom,
        range.right,
      );
    }, `${selectedRange} cleared`);
  }
  /** Rows and columns can only move when nothing depends on their position. */
  function structureEditable() {
    if (!canEdit) {
      setError(readOnlyMessage);
      return false;
    }
    if (projected) {
      setError(
        "Clear the sorted or filtered view before inserting or deleting rows or columns.",
      );
      return false;
    }
    if (protectedCells && Object.keys(protectedCells).length) {
      setError(
        "This workbook has source-linked cells. Inserting or deleting rows or columns would move them.",
      );
      return false;
    }
    return true;
  }
  // The engine does not move merges with rows and columns; they move here.
  function moveMerges(axis: "row" | "column", at: number, count: number) {
    const list = readMerges(model, sheet);
    if (list.length)
      writeMerges(model, sheet, shiftMerges(list, axis, at, count));
  }
  function insertRows(at: number, count: number) {
    if (!structureEditable()) return;
    if (extent.rows + count > SHEET_LIMITS.rows) {
      setError("This would extend beyond the supported worksheet size.");
      return;
    }
    if (
      mutate(
        () => {
          model.insertRows(sheet, at, count);
          moveMerges("row", at, count);
        },
        `${count} ${count === 1 ? "row" : "rows"} inserted at row ${at}`,
      )
    )
      select({ row: at, column: range.left });
  }
  function deleteRows(top: number, bottom: number) {
    if (!structureEditable()) return;
    if (
      mutate(
        () => {
          removeLines(model, sheet, "row", top, bottom - top + 1);
          moveMerges("row", top, -(bottom - top + 1));
        },
        top === bottom
          ? `Row ${top} deleted`
          : `Rows ${top} to ${bottom} deleted`,
      )
    )
      select({ row: top, column: range.left });
  }
  function insertColumns(at: number, count: number) {
    if (!structureEditable()) return;
    if (extent.columns + count > SHEET_LIMITS.columns) {
      setError("This would extend beyond the supported worksheet size.");
      return;
    }
    if (
      mutate(
        () => {
          model.insertColumns(sheet, at, count);
          moveMerges("column", at, count);
        },
        `${count} ${count === 1 ? "column" : "columns"} inserted at ${columnLabel(at)}`,
      )
    )
      select({ row: range.top, column: at });
  }
  function deleteColumns(left: number, right: number) {
    if (!structureEditable()) return;
    if (
      mutate(
        () => {
          removeLines(model, sheet, "column", left, right - left + 1);
          moveMerges("column", left, -(right - left + 1));
        },
        left === right
          ? `Column ${columnLabel(left)} deleted`
          : `Columns ${columnLabel(left)} to ${columnLabel(right)} deleted`,
      )
    )
      select({ row: range.top, column: left });
  }
  function freezePanes(rowsAbove: number, columnsLeft: number) {
    if (rowsAbove > 10) {
      setError("Freeze up to 10 heading rows in this view.");
      return;
    }
    if (columnsLeft > 4) {
      setError("Freeze up to 4 columns so the working grid stays visible.");
      return;
    }
    if (
      mutate(
        () => {
          model.setFrozenRowsCount(sheet, rowsAbove);
          model.setFrozenColumnsCount(sheet, columnsLeft);
        },
        rowsAbove || columnsLeft ? "Panes frozen" : "Panes unfrozen",
      )
    ) {
      setFrozenRows(rowsAbove);
      setFrozenColumns(columnsLeft);
    }
  }
  function closeContext(refocus = true) {
    setContext(null);
    if (refocus) focusGrid();
  }
  async function pasteFromMenu() {
    closeContext();
    if (!canEdit) {
      setError(readOnlyMessage);
      return;
    }
    if (projected) {
      setError(
        "Clear the sorted or filtered view before pasting. This keeps every record on its original row.",
      );
      return;
    }
    const internal = copied.current;
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!internal) {
        setError(
          "The browser did not allow reading the clipboard from a menu. Use Ctrl+V or ⌘V to paste.",
        );
        return;
      }
    }
    if (internal && (!text || text === internal.data.csv))
      applyPaste(internal.data.csv, internal.token);
    else applyPaste(text, "");
  }
  function openContext(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea")) return;
    const cell = target.closest<HTMLElement>('[id^="tend-cell-"]');
    const rowHead = target.closest<HTMLElement>("[data-row]");
    const columnHead = target.closest<HTMLElement>("[data-column]");
    let at: Cell | null = null;
    let kind: NonNullable<ContextMenu>["kind"] = "cell";
    if (cell) {
      const [, , , row, column] = cell.id.split("-");
      at = { row: Number(row), column: Number(column) };
    } else if (rowHead) {
      at = { row: Number(rowHead.dataset.row), column: range.left };
      kind = "row";
    } else if (columnHead) {
      at = { row: range.top, column: Number(columnHead.dataset.column) };
      kind = "column";
    }
    if (!at || !Number.isFinite(at.row) || !Number.isFinite(at.column)) return;
    event.preventDefault();
    if (!commitEdit()) return;
    const inside =
      at.row >= range.top &&
      at.row <= range.bottom &&
      at.column >= range.left &&
      at.column <= range.right;
    if (!inside || kind !== "cell") {
      const next =
        kind === "row"
          ? {
              anchor: { row: at.row, column: 1 },
              focus: { row: at.row, column: Math.max(1, extent.columns) },
            }
          : kind === "column"
            ? {
                anchor: { row: 1, column: at.column },
                focus: { row: Math.max(1, extent.rows), column: at.column },
              }
            : { anchor: at, focus: at };
      if (!(inside && kind !== "cell")) {
        selectInModel(model, next);
        setSelection(next);
      }
    }
    setMenu(null);
    setContext({ x: event.clientX, y: event.clientY, kind, ...at });
  }
  function contextKey(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ),
    );
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeContext();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
        items.length;
      items[next]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      event.preventDefault();
      closeContext();
    }
  }
  function beginFill(event: ReactPointerEvent<HTMLSpanElement>) {
    event.stopPropagation();
    event.preventDefault();
    if (!canEdit || !commitEdit()) return;
    fill.current = { range, target: null };
    setFillPreview(null);
  }
  function extendFill(cell: Cell) {
    const state = fill.current;
    if (!state) return;
    const r = state.range;
    const down = cell.row - r.bottom,
      up = r.top - cell.row,
      right = cell.column - r.right,
      left = r.left - cell.column;
    const vertical = Math.max(down, up),
      horizontal = Math.max(right, left);
    let target: Selection | null = null;
    if (vertical > 0 && vertical >= horizontal)
      target =
        down > 0
          ? {
              anchor: { row: r.top, column: r.left },
              focus: { row: cell.row, column: r.right },
            }
          : {
              anchor: { row: cell.row, column: r.left },
              focus: { row: r.bottom, column: r.right },
            };
    else if (horizontal > 0)
      target =
        right > 0
          ? {
              anchor: { row: r.top, column: r.left },
              focus: { row: r.bottom, column: cell.column },
            }
          : {
              anchor: { row: r.top, column: cell.column },
              focus: { row: r.bottom, column: r.right },
            };
    const previous = state.target;
    const same =
      previous === target ||
      (previous &&
        target &&
        previous.anchor.row === target.anchor.row &&
        previous.anchor.column === target.anchor.column &&
        previous.focus.row === target.focus.row &&
        previous.focus.column === target.focus.column);
    if (same) return;
    state.target = target;
    setFillPreview(target);
  }
  function finishFill() {
    const state = fill.current;
    if (!state) return;
    fill.current = null;
    setFillPreview(null);
    if (!state.target) return;
    const r = state.range,
      t = normalizeSelection(state.target);
    if (projected) {
      setError("Clear the sorted or filtered view before filling a range.");
      return;
    }
    const area: Area = {
      sheet,
      row: r.top,
      column: r.left,
      width: r.right - r.left + 1,
      height: r.bottom - r.top + 1,
    };
    const ok = mutate(
      () => {
        assertWritableRange(
          { row: t.top, column: t.left },
          { row: t.bottom, column: t.right },
        );
        if (t.bottom > r.bottom) model.autoFillRows(area, t.bottom);
        else if (t.top < r.top) model.autoFillRows(area, t.top);
        else if (t.right > r.right) model.autoFillColumns(area, t.right);
        else model.autoFillColumns(area, t.left);
      },
      `Filled ${cellLabel({ row: t.top, column: t.left })}:${cellLabel({ row: t.bottom, column: t.right })}`,
    );
    if (!ok) return;
    const next = {
      anchor: { row: t.top, column: t.left },
      focus: { row: t.bottom, column: t.right },
    };
    selectInModel(model, next);
    setSelection(next);
  }
  const finishFillRef = useRef(finishFill);
  finishFillRef.current = finishFill;
  function commitSheetName(index: number, value: string) {
    setRenamingSheet(null);
    const name = value.trim();
    const current = model.getWorksheetsProperties()[index]?.name;
    if (!name || name === current) return;
    if (
      mutate(() => model.renameSheet(index, name), `Sheet renamed to ${name}`)
    )
      if (index === sheet) onSheetChange?.(name, index);
  }
  function deleteSheet(index: number) {
    const visible = worksheets.filter(
      (worksheet) => worksheet.state.toLowerCase() === "visible",
    );
    if (visible.length <= 1) {
      setError("A workbook keeps at least one sheet.");
      return;
    }
    const name = worksheets[index]?.name ?? "The sheet";
    if (!commitEdit(undefined, false)) return;
    if (
      !mutate(
        () => model.deleteSheet(index),
        typing
          ? `${name} deleted. You can get it back from Earlier versions.`
          : `${name} deleted. Undo brings it back.`,
      )
    )
      return;
    const properties = model.getWorksheetsProperties();
    const next = Math.max(
      0,
      properties.findIndex(
        (worksheet, i) =>
          i >= Math.min(index, properties.length - 1) &&
          worksheet.state.toLowerCase() === "visible",
      ),
    );
    if (switchSheet(next)) onSheetChange?.(properties[next].name, next);
  }
  function openTabMenu(
    index: number,
    event: { clientX: number; clientY: number; currentTarget: Element },
  ) {
    const visible = worksheets.filter(
      (worksheet) => worksheet.state.toLowerCase() === "visible",
    ).length;
    const name = worksheets[index]?.name ?? "Sheet";
    setTabMenu({
      ...menuPosition(event),
      label: `${name} actions`,
      returnFocus: event.currentTarget as HTMLElement,
      items: [
        {
          label: "Rename",
          icon: <Pencil size={14} />,
          disabled: !canEdit,
          onSelect: () => {
            if (commitEdit(undefined, false)) setRenamingSheet(index);
          },
        },
        {
          label: "Add a sheet",
          icon: <Plus size={14} />,
          disabled: !canEdit,
          onSelect: addSheet,
        },
        "separator",
        {
          label: "Delete sheet",
          icon: <Trash2 size={14} />,
          danger: true,
          disabled: !canEdit || visible <= 1,
          onSelect: () => deleteSheet(index),
        },
      ],
    });
  }
  function addSheet() {
    if (!mutate(() => model.newSheet(), "Sheet added")) return;
    const properties = model.getWorksheetsProperties();
    const next = properties.length - 1;
    if (switchSheet(next)) onSheetChange?.(properties[next].name, next);
    setRenamingSheet(next);
  }
  const renderColumnHeader = (column: number) => (
    <div
      key={column}
      role="columnheader"
      aria-label={columnLabel(column)}
      aria-colindex={displayColumns.indexOf(column) + 2}
      title={columnLabel(column)}
      data-column={column}
      className={`tend-sheet-column-header${selectedColumnSet.has(column) ? " is-selected" : ""}${column <= frozenColumns ? " is-frozen" : ""}`}
      style={{
        left: column <= frozenColumns ? GUTTER + columnLeft[column] : undefined,
        width: widths[column - 1],
        height: HEADER,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (!commitEdit()) return;
        const next = {
          anchor: { row: 1, column },
          focus: { row: extent.rows, column },
        };
        selectInModel(model, next);
        setSelection(next);
        focusGrid();
      }}
    >
      <span>{columnLabel(column)}</span>
      <span
        className="tend-sheet-column-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize column ${columnLabel(column)}`}
        aria-valuemin={48}
        aria-valuemax={600}
        aria-valuenow={Math.round(widths[column - 1])}
        tabIndex={canEdit ? 0 : -1}
        onPointerDown={(event) => {
          event.stopPropagation();
          event.preventDefault();
          if (!canEdit) return;
          resize.current = {
            column,
            x: event.clientX,
            width: widths[column - 1],
            next: widths[column - 1],
          };
        }}
        onKeyDown={(event) => {
          if (!canEdit || !["ArrowLeft", "ArrowRight"].includes(event.key))
            return;
          event.preventDefault();
          const width = Math.max(
            48,
            Math.min(
              600,
              widths[column - 1] + (event.key === "ArrowRight" ? 16 : -16),
            ),
          );
          if (mutate(() => model.setColumnsWidth(sheet, column, column, width)))
            setWidthOverrides((values) => ({
              ...values,
              [column]: width,
            }));
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          if (!canEdit) return;
          let length = 5;
          for (const row of model.getRowsWithData(sheet, column).slice(0, 600))
            length = Math.max(
              length,
              model.getFormattedCellValue(sheet, row, column).length,
            );
          const width = Math.max(72, Math.min(360, length * 7.3 + 26));
          if (mutate(() => model.setColumnsWidth(sheet, column, column, width)))
            setWidthOverrides((values) => ({
              ...values,
              [column]: width,
            }));
        }}
      />
    </div>
  );
  const renderCell = (row: number, column: number, index: number) => {
    // Part of a merge: it keeps its place in the row, and the merge's first
    // cell paints over it.
    const cover = merged.covered.get(`${row}:${column}`);
    if (cover)
      return (
        <div
          key={column}
          role="gridcell"
          aria-colindex={displayColumns.indexOf(column) + 2}
          aria-label={`${cellLabel({ row, column })}, part of merged ${rangeText(cover)}`}
          className={`tend-sheet-cell is-merged-cover${column <= frozenColumns ? " is-frozen-column" : ""}`}
          style={{
            left:
              column <= frozenColumns ? GUTTER + columnLeft[column] : undefined,
            width: widths[column - 1],
            height: rowHeight(index),
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            if (!commitEdit()) return;
            select({ row: cover.top, column: cover.left }, event.shiftKey);
          }}
        />
      );
    const active =
      selection.anchor.row === row && selection.anchor.column === column;
    const inRange = selectedRowSet.has(row) && selectedColumnSet.has(column);
    const content = model.getCellContent(sheet, row, column),
      value =
        showFormulas && content.startsWith("=")
          ? content
          : model.getFormattedCellValue(sheet, row, column);
    const searching =
      findOpen &&
      !!findQuery &&
      (value.toLocaleLowerCase().includes(findQuery.toLocaleLowerCase()) ||
        content.toLocaleLowerCase().includes(findQuery.toLocaleLowerCase()));
    const mark = presenceMap.get(`${row}:${column}`);
    const editingHere =
      edit?.origin === "cell" &&
      edit.cell.row === row &&
      edit.cell.column === column;
    const overflowWidth = editingHere
      ? null
      : textOverflowWidth(row, column, value);
    const filling =
      fillPreview !== null &&
      !inRange &&
      row >= Math.min(fillPreview.anchor.row, fillPreview.focus.row) &&
      row <= Math.max(fillPreview.anchor.row, fillPreview.focus.row) &&
      column >= Math.min(fillPreview.anchor.column, fillPreview.focus.column) &&
      column <= Math.max(fillPreview.anchor.column, fillPreview.focus.column);
    const fillCorner = row === range.bottom && column === range.right;
    const referenced =
      referenceRange &&
      row >= Math.min(referenceRange.anchor.row, referenceRange.focus.row) &&
      row <= Math.max(referenceRange.anchor.row, referenceRange.focus.row) &&
      column >=
        Math.min(referenceRange.anchor.column, referenceRange.focus.column) &&
      column <=
        Math.max(referenceRange.anchor.column, referenceRange.focus.column);
    return (
      <div
        id={`tend-cell-${sheet}-${row}-${column}`}
        key={column}
        role="gridcell"
        aria-colindex={displayColumns.indexOf(column) + 2}
        aria-selected={inRange}
        aria-label={`${cellLabel({ row, column })}${content.startsWith("=") ? `, formula ${content}` : ""}${value ? `, ${value}` : ", empty"}${mark ? `, ${mark.name} ${mark.verb}` : ""}`}
        title={content.startsWith("=") ? `${content}\n${value}` : value}
        className={`tend-sheet-cell${active ? " is-active" : ""}${inRange ? " is-in-range" : ""}${searching ? " is-match" : ""}${column === frozenColumns ? " is-frozen-edge" : ""}${index === frozenRows - 1 ? " is-frozen-bottom" : ""}${mark ? ` is-agent-${mark.agent}${mark.latest ? " is-agent-latest" : ""}` : ""}${referenced ? " is-reference" : ""}${filling ? " is-fill-target" : ""}${active && picking ? " is-picking" : ""}${column <= frozenColumns ? " is-frozen-column" : ""}`}
        style={
          mark?.color
            ? ({
                ...cellStyles(row, column, index, Boolean(overflowWidth)),
                "--agent-tag": mark.color,
              } as CSSProperties)
            : cellStyles(row, column, index, Boolean(overflowWidth))
        }
        onPointerDown={(event) => {
          if (event.button !== 0 || editingHere) return;
          event.preventDefault();
          if (pointFormulaReference({ row, column })) return;
          if (!commitEdit()) return;
          drag.current = true;
          select({ row, column }, event.shiftKey);
        }}
        onPointerEnter={() => {
          if (fill.current) {
            extendFill({ row, column });
            return;
          }
          if (pointing.current?.active) {
            if (projected && pointing.current.anchor.row !== row) {
              setError(
                "Clear the sorted or filtered view before selecting a formula range. Single-cell references are still available.",
              );
              return;
            }
            writePointedReference(pointing.current.anchor, {
              row,
              column,
            });
            return;
          }
          if (drag.current && !resize.current && !editRef.current)
            select({ row, column }, true);
        }}
        onDoubleClick={() => {
          if (canEdit && !editRef.current)
            beginEdit(model.getCellContent(sheet, row, column));
        }}
      >
        <span
          className={`tend-sheet-cell-text${overflowWidth ? " is-overflow" : ""}`}
          style={
            overflowWidth
              ? ({
                  maxWidth: overflowWidth,
                  "--tend-own": `${widths[column - 1] - 11}px`,
                } as CSSProperties)
              : undefined
          }
        >
          {value}
        </span>
        {active && canEdit && !edit && !!anchorChoices?.length && (
          <>
            <button
              type="button"
              className="tend-sheet-pick"
              aria-label={`Choose a value for ${cellLabel({ row, column })}`}
              aria-expanded={picking}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => setPicking(!picking)}
            >
              <ChevronDown size={12} />
            </button>
            {picking && (
              <div
                className="tend-sheet-menu tend-sheet-pick-menu"
                role="listbox"
                aria-label={`Values for ${cellLabel({ row, column })}`}
              >
                {anchorChoices.map((option) => (
                  <button
                    type="button"
                    role="option"
                    key={option}
                    aria-selected={option === value}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => pickValue(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {fillCorner && canEdit && !edit && (
          <span
            className="tend-sheet-selection-dot"
            title="Drag to fill"
            aria-hidden="true"
            onPointerDown={beginFill}
          />
        )}
        {mark?.latest && (
          <span
            className={`tend-sheet-agent-label is-${mark.agent}${mark.live ? " is-live" : ""}${index === 0 || index === frozenShown ? " is-below" : ""}`}
            style={
              mark.color
                ? ({ "--agent-tag": mark.color } as CSSProperties)
                : undefined
            }
            aria-hidden="true"
          >
            <i>
              {mark.face ? (
                <AgentFace
                  def={mark.face}
                  size={15}
                  state={mark.live ? "working" : "idle"}
                />
              ) : (
                <AgentAvatar
                  agent={mark.agent}
                  size={15}
                  state={mark.live ? "working" : "idle"}
                />
              )}
            </i>
            {mark.name} {mark.verb}
          </span>
        )}
        {editingHere && (
          <textarea
            ref={cellInput}
            aria-label={`Edit ${cellLabel(edit.cell)}`}
            className="tend-sheet-cell-editor"
            readOnly={inputReadOnly}
            spellCheck={false}
            value={edit.value}
            onChange={(event) =>
              updateDraft(
                { ...edit, value: event.target.value },
                event.target.selectionStart ?? event.target.value.length,
              )
            }
            onKeyDown={editorKey}
            onSelect={(event) =>
              setCaret(event.currentTarget.selectionStart ?? 0)
            }
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onBlur={() => commitEdit(undefined, false)}
            onPointerDown={(event) => event.stopPropagation()}
          />
        )}
      </div>
    );
  };
  const renderRow = (index: number) => {
    const row = rows[index];
    return (
      <div
        role="row"
        aria-rowindex={index + 2}
        key={row}
        className={`tend-sheet-row${index < frozenShown ? " is-frozen" : ""}`}
        style={{
          height: rowHeight(index),
          width: GUTTER + canvasWidth,
          top:
            index < frozenShown
              ? undefined
              : rowTop(index) - rowTop(frozenShown),
          // A row carrying an agent tag paints over its neighbours so the
          // tag is not hidden by the next row's cells, and a row with an
          // open list of values paints over everything under it.
          zIndex:
            picking && row === selection.anchor.row
              ? 4
              : visibleColumns.some(
                    (column) => presenceMap.get(`${row}:${column}`)?.latest,
                  )
                ? 2
                : undefined,
        }}
      >
        <div
          className={`tend-sheet-row-header${selectedRowSet.has(row) ? " is-selected" : ""}`}
          role="rowheader"
          data-row={row}
          style={{ height: rowHeight(index), width: GUTTER }}
          onPointerDown={(event) => {
            // Cancelling a right-button pointerdown suppresses contextmenu.
            if (event.button !== 0) return;
            event.preventDefault();
            if (!commitEdit()) return;
            const next = {
              anchor: { row, column: 1 },
              focus: { row, column: extent.columns },
            };
            selectInModel(model, next);
            setSelection(next);
            focusGrid();
          }}
        >
          {row}
        </div>
        {frozenVisible.map((column) => renderCell(row, column, index))}
        {spacer}
        {scrolledVisible.map((column) => renderCell(row, column, index))}
      </div>
    );
  };
  const contextMenu =
    context &&
    createPortal(
      <div
        ref={contextRoot}
        className="tend-sheet-menu tend-sheet-context"
        role="menu"
        aria-label={
          context.kind === "row"
            ? "Row actions"
            : context.kind === "column"
              ? "Column actions"
              : "Cell actions"
        }
        style={{ top: context.y, left: context.x }}
        onKeyDown={contextKey}
      >
        <div className="tend-sheet-menu-heading">{selectedRange}</div>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            closeContext();
            const result = copySelection();
            if (result)
              navigator.clipboard?.writeText(result.text).catch(() => {});
          }}
        >
          Copy<small>⌘C</small>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canEdit}
          onClick={() => void pasteFromMenu()}
        >
          Paste<small>⌘V</small>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canEdit}
          onClick={() => {
            closeContext();
            clearSelection();
          }}
        >
          Clear contents<small>Del</small>
        </button>
        {context.kind !== "column" && (
          <>
            <hr />
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                insertRows(range.top, range.bottom - range.top + 1);
              }}
            >
              Insert{" "}
              {range.bottom - range.top + 1 > 1
                ? `${range.bottom - range.top + 1} rows`
                : "row"}{" "}
              above
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                insertRows(range.bottom + 1, range.bottom - range.top + 1);
              }}
            >
              Insert{" "}
              {range.bottom - range.top + 1 > 1
                ? `${range.bottom - range.top + 1} rows`
                : "row"}{" "}
              below
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                deleteRows(range.top, range.bottom);
              }}
            >
              Delete{" "}
              {range.top === range.bottom
                ? `row ${range.top}`
                : `rows ${range.top} to ${range.bottom}`}
            </button>
          </>
        )}
        {context.kind !== "row" && (
          <>
            <hr />
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                insertColumns(range.left, range.right - range.left + 1);
              }}
            >
              Insert{" "}
              {range.right - range.left + 1 > 1
                ? `${range.right - range.left + 1} columns`
                : "column"}{" "}
              left
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                insertColumns(range.right + 1, range.right - range.left + 1);
              }}
            >
              Insert{" "}
              {range.right - range.left + 1 > 1
                ? `${range.right - range.left + 1} columns`
                : "column"}{" "}
              right
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!canEdit}
              onClick={() => {
                closeContext();
                deleteColumns(range.left, range.right);
              }}
            >
              Delete{" "}
              {range.left === range.right
                ? `column ${columnLabel(range.left)}`
                : `columns ${columnLabel(range.left)} to ${columnLabel(range.right)}`}
            </button>
          </>
        )}
        <hr />
        {frozenRows || frozenColumns ? (
          <button
            type="button"
            role="menuitem"
            disabled={!canEdit}
            onClick={() => {
              closeContext();
              freezePanes(0, 0);
            }}
          >
            Unfreeze panes
          </button>
        ) : (
          <button
            type="button"
            role="menuitem"
            disabled={
              !canEdit ||
              (context.kind === "cell" &&
                context.row === 1 &&
                context.column === 1)
            }
            onClick={() => {
              closeContext();
              if (context.kind === "row") freezePanes(context.row, 0);
              else if (context.kind === "column")
                freezePanes(0, context.column);
              else freezePanes(context.row - 1, context.column - 1);
            }}
          >
            {context.kind === "row"
              ? `Freeze through row ${context.row}`
              : context.kind === "column"
                ? `Freeze through column ${columnLabel(context.column)}`
                : "Freeze panes above and left"}
          </button>
        )}
      </div>,
      document.body,
    );

  const rowsPicked = range.bottom - range.top + 1,
    columnsPicked = range.right - range.left + 1;
  const off = !canEdit;
  const menus: SheetMenu[] = [
    { name: "File", items: fileItems },
    {
      name: "Edit",
      items: [
        {
          label: "Undo",
          icon: "undo",
          keys: "mod+Z",
          disabled: off || !model.canUndo(),
          onSelect: () => history("undo"),
        },
        {
          label: "Redo",
          keys: "mod+Y",
          disabled: off || !model.canRedo(),
          onSelect: () => history("redo"),
        },
        {
          label: "Copy",
          icon: "copy",
          keys: "mod+C",
          parts: true,
          onSelect: () => {
            const got = copySelection();
            if (got) navigator.clipboard?.writeText(got.text).catch(() => {});
          },
        },
        {
          label: "Paste",
          keys: "mod+V",
          disabled: off,
          onSelect: () => void pasteFromMenu(),
        },
        { label: "Clear cells", disabled: off, onSelect: clearSelection },
        {
          label: "Find and replace",
          icon: "search",
          keys: "mod+F",
          parts: true,
          onSelect: () => setFindOpen(true),
        },
      ],
    },
    {
      name: "View",
      items: [
        {
          label: "Show formulas",
          on: showFormulas,
          onSelect: () => setShowFormulas(!showFormulas),
        },
        frozenRows || frozenColumns
          ? {
              label: "Unfreeze",
              disabled: off,
              onSelect: () => freezePanes(0, 0),
            }
          : {
              label: `Freeze down to row ${selection.anchor.row}`,
              disabled: off,
              onSelect: () => freezePanes(selection.anchor.row, 0),
            },
        {
          label: `Freeze up to column ${columnLabel(selection.anchor.column)}`,
          disabled: off,
          onSelect: () => freezePanes(0, selection.anchor.column),
        },
        {
          label: "Keyboard shortcuts",
          parts: true,
          onSelect: () => setMenu("help"),
        },
      ],
    },
    {
      name: "Insert",
      items: [
        {
          label: rowsPicked > 1 ? `${rowsPicked} rows above` : "Row above",
          disabled: off,
          onSelect: () => insertRows(range.top, rowsPicked),
        },
        {
          label: rowsPicked > 1 ? `${rowsPicked} rows below` : "Row below",
          disabled: off,
          onSelect: () => insertRows(range.bottom + 1, rowsPicked),
        },
        {
          label:
            columnsPicked > 1 ? `${columnsPicked} columns left` : "Column left",
          parts: true,
          disabled: off,
          onSelect: () => insertColumns(range.left, columnsPicked),
        },
        {
          label:
            columnsPicked > 1
              ? `${columnsPicked} columns right`
              : "Column right",
          disabled: off,
          onSelect: () => insertColumns(range.right + 1, columnsPicked),
        },
        ...(onChart
          ? [
              {
                label: "Chart",
                description: "Of what is selected",
                icon: "chart" as const,
                parts: true,
                onSelect: () => onChart(`${sheetName}!${selectedRange}`),
              },
            ]
          : []),
        ...FUNCTIONS.slice(0, 3).map(([name, says], i) => ({
          label: `${name}, ${says}`,
          disabled: off,
          parts: !i,
          onSelect: () => total(name),
        })),
        {
          label: "New sheet",
          icon: "sheet",
          parts: true,
          disabled: off,
          onSelect: addSheet,
        },
      ],
    },
    {
      name: "Format",
      items: [
        {
          label: "Number",
          items: CELL_FORMATS.map((one) => ({
            label: one.label,
            description: one.preview,
            on: currentFormat === one.label,
            disabled: off,
            onSelect: () => style("num_fmt", one.value),
          })),
        },
        {
          label: "Align",
          items: (["left", "center", "right"] as const).map((side) => ({
            label: side[0].toUpperCase() + side.slice(1),
            on: selectedStyle.alignment?.horizontal === side,
            disabled: off,
            onSelect: () => style("alignment.horizontal", side),
          })),
        },
        {
          label: "Text size",
          items: SIZES.map((point) => ({
            label: String(point),
            on: Number(selectedStyle.font.sz ?? 11) === point,
            disabled: off,
            onSelect: () => style("font.size", String(point)),
          })),
        },
        {
          label: "Borders",
          items: BORDERS.map(([type, label]) => ({
            label,
            disabled: off,
            onSelect: () => borders(type),
          })),
        },
        {
          label: "Bold",
          keys: "mod+B",
          parts: true,
          on: !!selectedStyle.font.b,
          disabled: off,
          onSelect: () => style("font.b", String(!selectedStyle.font.b)),
        },
        {
          label: "Italic",
          keys: "mod+I",
          on: !!selectedStyle.font.i,
          disabled: off,
          onSelect: () => style("font.i", String(!selectedStyle.font.i)),
        },
        {
          label: "Underline",
          on: !!selectedStyle.font.u,
          disabled: off,
          onSelect: () => style("font.u", String(!selectedStyle.font.u)),
        },
        {
          label: "Struck through",
          on: !!selectedStyle.font.strike,
          disabled: off,
          onSelect: () =>
            style("font.strike", String(!selectedStyle.font.strike)),
        },
        {
          label: "Wrap text",
          on: !!selectedStyle.alignment?.wrap_text,
          disabled: off,
          onSelect: () =>
            style(
              "alignment.wrap_text",
              String(!selectedStyle.alignment?.wrap_text),
            ),
        },
        {
          label: mergedHere ? "Unmerge cells" : "Merge cells",
          parts: true,
          disabled: off,
          onSelect: merge,
        },
      ],
    },
    {
      name: "Data",
      items: [
        { label: "Sort A to Z", icon: "sort", onSelect: () => sortRows("asc") },
        { label: "Sort Z to A", onSelect: () => sortRows("desc") },
        { label: "Filter…", icon: "filter", onSelect: () => setMenu("filter") },
        ...(sort || filter
          ? [
              {
                label: "Clear sort and filter",
                onSelect: () => {
                  setSort(null);
                  setFilter(null);
                  setFilterQuery("");
                },
              },
            ]
          : []),
        {
          label:
            rowsPicked > 1
              ? `Delete ${rowsPicked} rows`
              : `Delete row ${range.top}`,
          icon: "bin",
          parts: true,
          disabled: off,
          onSelect: () => deleteRows(range.top, range.bottom),
        },
        {
          label:
            columnsPicked > 1
              ? `Delete ${columnsPicked} columns`
              : `Delete column ${columnLabel(range.left)}`,
          disabled: off,
          onSelect: () => deleteColumns(range.left, range.right),
        },
      ],
    },
  ];
  // What every other spreadsheet says about a selection, at the bottom right.
  const sums = (() => {
    if (rowsPicked * columnsPicked < 2 || rowsPicked * columnsPicked > 20_000)
      return null;
    let sum = 0,
      n = 0;
    for (let r = range.top; r <= Math.min(range.bottom, extent.rows); r++)
      for (
        let c = range.left;
        c <= Math.min(range.right, extent.columns);
        c++
      ) {
        if (model.getCellType(sheet, r, c) !== 1) continue;
        const raw = model.getFormattedCellValue(sheet, r, c);
        const value = Number(raw.replace(/[^0-9.eE-]/g, ""));
        if (!raw || !Number.isFinite(value) || /\d-\d/.test(raw)) continue;
        sum += raw.includes("%") ? value / 100 : value;
        n++;
      }
    const say = (value: number) =>
      value.toLocaleString("en", { maximumFractionDigits: 2 });
    return n > 1
      ? `Sum ${say(sum)} · Average ${say(sum / n)} · Count ${n}`
      : null;
  })();
  const toolbar = (
    <div
      className={`tend-sheet-toolbar tend-sheet-workbench-tools${toolbarTarget ? " is-portaled" : ""}`}
      ref={menuRoot}
      onKeyDown={menuKey}
      role="toolbar"
      aria-label="Spreadsheet tools"
    >
      <div
        className="tend-sheet-tool-group"
        role="group"
        aria-label="Change history"
      >
        <button
          className="tend-sheet-icon-button"
          type="button"
          title="Undo (⌘Z / Ctrl+Z)"
          aria-label="Undo spreadsheet change"
          disabled={!canEdit || !model.canUndo()}
          onClick={() => history("undo")}
        >
          <Undo2 size={15} />
        </button>
        <button
          className="tend-sheet-icon-button"
          type="button"
          title="Redo (⌘⇧Z / Ctrl+Y)"
          aria-label="Redo spreadsheet change"
          disabled={!canEdit || !model.canRedo()}
          onClick={() => history("redo")}
        >
          <Redo2 size={15} />
        </button>
        <button
          className="tend-sheet-icon-button is-extra"
          type="button"
          title="Paint format: copies this look to what you select next"
          aria-label="Paint format"
          aria-pressed={!!brush}
          disabled={!canEdit}
          onClick={() => setBrush(brush ? null : selectedStyle)}
        >
          <Paintbrush size={14} />
        </button>
      </div>
      <div
        className="tend-sheet-tool-group is-extra"
        role="group"
        aria-label="Numbers"
      >
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Show as money"
          aria-label="Show as money"
          disabled={!canEdit}
          onClick={() => style("num_fmt", '"$"#,##0.00')}
        >
          <DollarSign size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Show as percent"
          aria-label="Show as percent"
          disabled={!canEdit}
          onClick={() => style("num_fmt", "0.00%")}
        >
          <Percent size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Fewer decimals"
          aria-label="Fewer decimals"
          disabled={!canEdit}
          onClick={() => style("num_fmt", decimals(selectedStyle.num_fmt, -1))}
        >
          <DecimalsArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="More decimals"
          aria-label="More decimals"
          disabled={!canEdit}
          onClick={() => style("num_fmt", decimals(selectedStyle.num_fmt, 1))}
        >
          <DecimalsArrowRight size={15} />
        </button>
      </div>
      <div
        className="tend-sheet-tool-group"
        role="group"
        aria-label="Cell appearance"
      >
        <div className="tend-sheet-control is-roomy">
          <button
            type="button"
            className="tend-sheet-format-button"
            disabled={!canEdit}
            aria-expanded={menu === "format"}
            aria-haspopup="menu"
            onClick={() => changeMenu("format")}
          >
            <span>{currentFormat}</span>
            <ChevronDown size={12} />
          </button>
          {menu === "format" && (
            <CellFormatMenu
              currentFormat={currentFormat}
              cellAddress={selectedRange}
              bold={Boolean(selectedStyle.font.b)}
              italic={Boolean(selectedStyle.font.i)}
              alignment={selectedStyle.alignment?.horizontal}
              onApply={style}
            />
          )}
        </div>
        <span className="tend-sheet-group-divider" />
        <div className="tend-sheet-control is-roomy">
          <button
            type="button"
            className="tend-sheet-size-button"
            title="Font size"
            aria-label="Font size"
            aria-expanded={menu === "size"}
            aria-haspopup="menu"
            disabled={!canEdit}
            onClick={() => changeMenu("size")}
          >
            {Number(selectedStyle.font.sz ?? 11)}
            <ChevronDown size={12} />
          </button>
          {menu === "size" && (
            <div
              className="tend-sheet-menu tend-sheet-size-menu"
              role="menu"
              aria-label="Font size"
            >
              {SIZES.map((point) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={Number(selectedStyle.font.sz ?? 11) === point}
                  key={point}
                  onClick={() => style("font.size", String(point))}
                >
                  {point}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Bold (⌘B / Ctrl+B)"
          aria-label="Bold"
          aria-pressed={Boolean(selectedStyle.font.b)}
          disabled={!canEdit}
          onClick={() => style("font.b", String(!selectedStyle.font.b))}
        >
          <Bold size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button is-roomy"
          title="Italic (⌘I / Ctrl+I)"
          aria-label="Italic"
          aria-pressed={Boolean(selectedStyle.font.i)}
          disabled={!canEdit}
          onClick={() => style("font.i", String(!selectedStyle.font.i))}
        >
          <Italic size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button is-roomy"
          title="Underline"
          aria-label="Underline"
          aria-pressed={Boolean(selectedStyle.font.u)}
          disabled={!canEdit}
          onClick={() => style("font.u", String(!selectedStyle.font.u))}
        >
          <Underline size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button is-roomy"
          title="Struck through"
          aria-label="Struck through"
          aria-pressed={Boolean(selectedStyle.font.strike)}
          disabled={!canEdit}
          onClick={() =>
            style("font.strike", String(!selectedStyle.font.strike))
          }
        >
          <Strikethrough size={14} />
        </button>
        {(["text", "fill"] as const).map((of) => (
          <div className="tend-sheet-control" key={of}>
            <button
              type="button"
              className="tend-sheet-icon-button"
              title={of === "text" ? "Text colour" : "Fill colour"}
              aria-label={of === "text" ? "Text colour" : "Fill colour"}
              aria-expanded={menu === of}
              aria-haspopup="menu"
              disabled={!canEdit}
              onClick={() => changeMenu(of)}
            >
              {of === "text" ? (
                <Baseline size={15} />
              ) : (
                <PaintBucket size={14} />
              )}
            </button>
            {menu === of && <ColourMenu of={of} onApply={style} />}
          </div>
        ))}
        <div className="tend-sheet-control is-extra">
          <button
            type="button"
            className="tend-sheet-icon-button"
            title="Borders"
            aria-label="Borders"
            aria-expanded={menu === "borders"}
            aria-haspopup="menu"
            disabled={!canEdit}
            onClick={() => changeMenu("borders")}
          >
            <Grid2x2 size={14} />
          </button>
          {menu === "borders" && (
            <div className="tend-sheet-menu" role="menu" aria-label="Borders">
              {BORDERS.map(([type, name]) => (
                <button
                  type="button"
                  role="menuitem"
                  key={type}
                  onClick={() => borders(type)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="tend-sheet-icon-button is-extra"
          title={mergedHere ? "Unmerge cells" : "Merge cells"}
          aria-label="Merge cells"
          aria-pressed={!!mergedHere}
          disabled={!canEdit}
          onClick={merge}
        >
          <TableCellsMerge size={15} />
        </button>
      </div>
      <div
        className="tend-sheet-tool-group tend-sheet-alignment"
        role="group"
        aria-label="Cell alignment"
      >
        <button
          type="button"
          className="tend-sheet-icon-button"
          aria-label="Align left"
          disabled={!canEdit}
          onClick={() => style("alignment.horizontal", "left")}
        >
          <AlignLeft size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          aria-label="Align center"
          disabled={!canEdit}
          onClick={() => style("alignment.horizontal", "center")}
        >
          <AlignCenter size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          aria-label="Align right"
          disabled={!canEdit}
          onClick={() => style("alignment.horizontal", "right")}
        >
          <AlignRight size={14} />
        </button>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Wrap text"
          aria-label="Wrap text"
          aria-pressed={Boolean(selectedStyle.alignment?.wrap_text)}
          disabled={!canEdit}
          onClick={() =>
            style(
              "alignment.wrap_text",
              String(!selectedStyle.alignment?.wrap_text),
            )
          }
        >
          <WrapText size={14} />
        </button>
        <div className="tend-sheet-control">
          <button
            type="button"
            className="tend-sheet-icon-button"
            title="Functions"
            aria-label="Functions"
            aria-expanded={menu === "sum"}
            aria-haspopup="menu"
            disabled={!canEdit}
            onClick={() => changeMenu("sum")}
          >
            <Sigma size={15} />
          </button>
          {menu === "sum" && (
            <div className="tend-sheet-menu" role="menu" aria-label="Functions">
              {FUNCTIONS.map(([name, says]) => (
                <button
                  type="button"
                  role="menuitem"
                  key={name}
                  onClick={() => total(name)}
                >
                  {name}
                  <span className="tend-sheet-menu-hint">{says}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="tend-sheet-toolbar-spacer" />
      <div
        className="tend-sheet-tool-group"
        role="group"
        aria-label="Filter and sort"
      >
        <div className="tend-sheet-control">
          <button
            type="button"
            className="tend-sheet-text-button"
            aria-expanded={menu === "filter"}
            aria-pressed={Boolean(filter)}
            onClick={() => changeMenu("filter")}
          >
            <Filter size={14} />
            <span>Filter</span>
          </button>
          {menu === "filter" && (
            <div className="tend-sheet-menu tend-sheet-popover tend-sheet-menu-right">
              <div className="tend-sheet-menu-heading">
                Filter selected rows
              </div>
              <p>
                Show rows where column {columnLabel(selection.anchor.column)}{" "}
                contains a value. Source records stay intact.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  applyFilter();
                }}
              >
                <label>
                  Contains
                  <input
                    autoFocus
                    value={filterQuery}
                    onChange={(event) => setFilterQuery(event.target.value)}
                    placeholder="e.g. Groundwork"
                  />
                </label>
                <button type="submit" className="tend-sheet-primary-button">
                  Apply filter
                </button>
              </form>
              {filter && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter(null);
                    setFilterQuery("");
                    setMenu(null);
                  }}
                >
                  Clear filter
                </button>
              )}
            </div>
          )}
        </div>
        <div className="tend-sheet-control">
          <button
            type="button"
            className="tend-sheet-text-button"
            aria-expanded={menu === "sort"}
            aria-pressed={Boolean(sort)}
            onClick={() => changeMenu("sort")}
          >
            <ArrowDownAZ size={15} />
            <span>Sort</span>
          </button>
          {menu === "sort" && (
            <div
              className="tend-sheet-menu tend-sheet-menu-right"
              role="menu"
              aria-label="Sort selected rows"
            >
              <div className="tend-sheet-menu-heading">
                Sort by column {columnLabel(selection.anchor.column)}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => sortRows("asc")}
              >
                <ArrowDownAZ size={16} />
                Ascending<span className="tend-sheet-menu-hint">A to Z</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => sortRows("desc")}
              >
                <ArrowUpAZ size={16} />
                Descending<span className="tend-sheet-menu-hint">Z to A</span>
              </button>
              {sort && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSort(null);
                    setMenu(null);
                  }}
                >
                  Restore workbook order
                </button>
              )}
              <p>
                View only. Whole rows move together; formulas and saved
                coordinates do not change.
              </p>
            </div>
          )}
        </div>
      </div>
      <div
        className="tend-sheet-tool-group"
        role="group"
        aria-label="View and find"
      >
        <div className="tend-sheet-control">
          <button
            type="button"
            className="tend-sheet-icon-button"
            title="View settings"
            aria-label="Spreadsheet view settings"
            aria-expanded={menu === "view"}
            onClick={() => changeMenu("view")}
          >
            <Columns3 size={15} />
          </button>
          {menu === "view" && (
            <div
              className="tend-sheet-menu tend-sheet-menu-right"
              role="menu"
              aria-label="View settings"
            >
              <div className="tend-sheet-menu-heading">Spreadsheet view</div>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={showFormulas}
                onClick={() => setShowFormulas(!showFormulas)}
              >
                <FunctionSquare size={15} />
                Show formulas{showFormulas && <Check size={14} />}
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={frozenRows > 0}
                disabled={!canEdit}
                onClick={() => {
                  const value = frozenRows ? 0 : selection.anchor.row;
                  if (value > 10) {
                    setError("Freeze up to 10 heading rows in this view.");
                    return;
                  }
                  if (mutate(() => model.setFrozenRowsCount(sheet, value)))
                    setFrozenRows(value);
                  setMenu(null);
                }}
              >
                {frozenRows
                  ? `Unfreeze ${frozenRows} rows`
                  : `Freeze through row ${selection.anchor.row}`}
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={frozenColumns > 0}
                disabled={!canEdit}
                onClick={() => {
                  const value = frozenColumns ? 0 : selection.anchor.column;
                  if (value > 4) {
                    setError(
                      "Freeze up to 4 columns so the working grid stays visible.",
                    );
                    return;
                  }
                  if (mutate(() => model.setFrozenColumnsCount(sheet, value)))
                    setFrozenColumns(value);
                  setMenu(null);
                }}
              >
                {frozenColumns
                  ? `Unfreeze ${frozenColumns} columns`
                  : `Freeze through ${columnLabel(selection.anchor.column)}`}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={
                  !model
                    .getCellContent(
                      sheet,
                      selection.anchor.row,
                      selection.anchor.column,
                    )
                    .startsWith("=")
                }
                onClick={() => {
                  setMenu(null);
                  setSeeking({
                    goal: "",
                    by: "",
                    answer: "",
                    value: null,
                    cell: null,
                  });
                }}
              >
                <Target size={15} />
                Work back from {selectedAddress}…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  setPrintSetup(true);
                }}
              >
                <Printer size={15} />
                Print this sheet…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu("help");
                }}
              >
                <Info size={15} />
                Keyboard shortcuts
              </button>
            </div>
          )}
          {seeking && (
            <div
              className="tend-sheet-menu tend-sheet-menu-right tend-sheet-print-setup"
              role="dialog"
              aria-label={`Work back from ${selectedAddress}`}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.stopPropagation();
                setSeeking(null);
                viewport.current?.focus();
              }}
            >
              <div className="tend-sheet-menu-heading">
                Work back from {selectedAddress}
              </div>
              <label>
                Bring it to
                <input
                  autoFocus
                  aria-label="The number to reach"
                  value={seeking.goal}
                  onChange={(event) =>
                    setSeeking({ ...seeking, goal: event.target.value })
                  }
                />
              </label>
              <label>
                by changing
                <input
                  aria-label="The cell to change"
                  placeholder="B1"
                  value={seeking.by}
                  onChange={(event) =>
                    setSeeking({ ...seeking, by: event.target.value })
                  }
                />
              </label>
              {seeking.answer && (
                <p className="tend-sheet-seek-answer" role="status">
                  {seeking.answer}
                </p>
              )}
              <div className="tend-sheet-print-actions">
                <button
                  type="button"
                  className="tend-sheet-text-button"
                  onClick={() => setSeeking(null)}
                >
                  Close
                </button>
                {seeking.value !== null && seeking.cell ? (
                  <button
                    type="button"
                    className="tend-sheet-text-button is-primary"
                    disabled={!canEdit}
                    onClick={() => {
                      const { cell, value } = seeking;
                      if (!cell || value === null) return;
                      if (
                        mutate(
                          () => {
                            assertWritableRange(cell);
                            model.setUserInput(
                              sheet,
                              cell.row,
                              cell.column,
                              String(value),
                            );
                          },
                          `${cellLabel(cell)} set to ${value}`,
                        )
                      )
                        setSeeking(null);
                    }}
                  >
                    Put it in
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tend-sheet-text-button is-primary"
                    onClick={() => solve(seeking.goal, seeking.by)}
                  >
                    Work it out
                  </button>
                )}
              </div>
            </div>
          )}
          {printSetup && (
            <PrintSetup
              sheetName={worksheets[sheet]?.name ?? "Sheet"}
              selection={range}
              extent={extent}
              headingRows={frozenRows}
              onCancel={() => {
                setPrintSetup(false);
                viewport.current?.focus();
              }}
              onPrint={print}
            />
          )}
        </div>
        <button
          type="button"
          className="tend-sheet-icon-button"
          title="Find in sheet (⌘F / Ctrl+F)"
          aria-label="Find in sheet"
          aria-pressed={findOpen}
          onClick={() => setFindOpen(!findOpen)}
        >
          <Search size={15} />
        </button>
      </div>
      {menu === "help" && (
        <div className="tend-sheet-menu tend-sheet-shortcuts">
          <div className="tend-sheet-menu-heading">
            Make yourself at home
            <button
              type="button"
              aria-label="Close shortcuts"
              onClick={() => setMenu(null)}
            >
              <X size={14} />
            </button>
          </div>
          {[
            ["Move between cells", "Arrow keys"],
            ["Select a range", "Shift + arrows"],
            ["Edit selected cell", "Enter / F2"],
            ["Save cell and move", "Enter / Tab"],
            ...(onSaveRequest ? [["Save workbook", "⌘S"]] : []),
            ["Cancel cell edit", "Esc"],
            ["Copy / paste range", "⌘C / ⌘V"],
            ["Undo / redo", "⌘Z / ⌘⇧Z"],
            ["Find in this sheet", "⌘F"],
            ["Find and replace", "⌘H"],
            ["Toggle absolute reference", "F4 while editing"],
          ].map(([label, key]) => (
            <div key={label}>
              <span>{label}</span>
              <kbd>{key}</kbd>
            </div>
          ))}
          <p>
            Use Ctrl in place of ⌘ on Windows. Copy from sorted or filtered
            ranges includes visible values only.
          </p>
        </div>
      )}
    </div>
  );
  return (
    <section
      className="tend-sheet tend-sheet-workbook-view"
      aria-label="Spreadsheet workspace"
      onKeyDownCapture={saveShortcut}
      aria-keyshortcuts="Meta+S Control+S"
    >
      {menuTarget ? (
        createPortal(<MenuBar menus={menus} />, menuTarget)
      ) : (
        <MenuBar menus={menus} />
      )}
      {toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div className="tend-sheet-formula-bar">
        <input
          aria-label="Cell or range address"
          className="tend-sheet-name"
          value={nameValue}
          spellCheck={false}
          onChange={(event) => setNameValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              goTo(nameValue);
            }
            if (event.key === "Escape") {
              setNameValue(selectedRange);
              focusGrid();
            }
          }}
          onBlur={() => setNameValue(selectedRange)}
        />
        <span className="tend-sheet-fx" aria-hidden="true">
          ƒx
        </span>
        <input
          ref={formulaInput}
          aria-label="Formula or cell value"
          className="tend-sheet-formula-input"
          spellCheck={false}
          readOnly={inputReadOnly}
          value={edit?.value ?? selectedContent}
          placeholder={
            canEdit
              ? "Enter a value or formula"
              : "Select a cell to inspect its value"
          }
          onFocus={() => {
            if (!inputReadOnly && !editRef.current)
              beginEdit(selectedContent, "formula");
          }}
          onChange={(event) =>
            updateDraft(
              {
                cell: selection.anchor,
                value: event.target.value,
                origin: "formula",
              },
              event.target.selectionStart ?? event.target.value.length,
            )
          }
          onKeyDown={editorKey}
          onSelect={(event) =>
            setCaret(event.currentTarget.selectionStart ?? 0)
          }
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onBlur={() => commitEdit(undefined, false)}
        />
        {edit ? (
          <div className="tend-sheet-edit-actions">
            <button
              type="button"
              className="tend-sheet-icon-button"
              aria-label="Cancel cell edit"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                setEditing(null);
                focusGrid();
              }}
            >
              <X size={14} />
            </button>
            <button
              type="button"
              className="tend-sheet-icon-button"
              aria-label="Apply cell edit"
              disabled={inputReadOnly}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => commitEdit()}
            >
              <Check size={15} />
            </button>
          </div>
        ) : (
          inputReadOnly && (
            <span
              className="tend-sheet-readonly"
              title={inputReadOnlyMessage ?? undefined}
              aria-label={inputReadOnlyMessage ?? undefined}
            >
              <LockKeyhole size={12} />
              {!canEdit ? "Read-only" : "Source-linked"}
            </span>
          )
        )}
      </div>
      {edit && /^[=+-]/.test(edit.value) && (
        <div className="tend-sheet-formula-help" aria-live="polite">
          <FunctionSquare size={13} />
          <span>
            {formula?.argument
              ? `${formula.argument.name} · Argument ${formula.argument.index}`
              : formula?.functionPrefix
                ? "Function name"
                : "Formula"}
          </span>
          <span>
            {formula?.acceptsReference || referenceRange
              ? "Click a cell or drag a range to reference it"
              : "Enter to apply · Esc to cancel"}
          </span>
        </div>
      )}
      {findOpen && (
        <div className="tend-sheet-findbar">
          <Search size={14} />
          <input
            ref={findInput}
            aria-label="Find text in sheet"
            value={findQuery}
            placeholder="Find in this sheet"
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                searchNext(event.shiftKey ? -1 : 1);
              }
              if (event.key === "Escape") {
                setFindOpen(false);
                focusGrid();
              }
            }}
          />
          {replaceOpen && (
            <input
              aria-label="Replace with"
              value={replaceValue}
              placeholder="Replace with"
              onChange={(event) => setReplaceValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (event.shiftKey) replaceEvery();
                  else replaceOne();
                }
                if (event.key === "Escape") {
                  setFindOpen(false);
                  focusGrid();
                }
              }}
            />
          )}
          <span>
            {findQuery
              ? matches.length
                ? `${matchIndex + 1} of ${matches.length}`
                : "No matches"
              : ""}
          </span>
          <button
            type="button"
            className="tend-sheet-icon-button"
            aria-label="Previous match"
            disabled={!matches.length}
            onClick={() => searchNext(-1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className="tend-sheet-icon-button"
            aria-label="Next match"
            disabled={!matches.length}
            onClick={() => searchNext(1)}
          >
            <ChevronRight size={15} />
          </button>
          {replaceOpen ? (
            <>
              <button
                type="button"
                className="tend-sheet-text-button"
                disabled={!canEdit || !matches.length}
                onClick={replaceOne}
              >
                Replace
              </button>
              <button
                type="button"
                className="tend-sheet-text-button"
                disabled={!canEdit || !matches.length}
                onClick={replaceEvery}
              >
                Replace all
              </button>
            </>
          ) : (
            <button
              type="button"
              className="tend-sheet-text-button"
              onClick={() => setReplaceOpen(true)}
            >
              Replace
            </button>
          )}
          <button
            type="button"
            className="tend-sheet-icon-button"
            aria-label="Close find"
            onClick={() => {
              setFindOpen(false);
              focusGrid();
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {(sort || filter) && (
        <div className="tend-sheet-projection">
          <Filter size={12} />
          <span>
            {sort && "Sorted view"}
            {sort && filter && " · "}
            {filter && `Filtered by “${filter.query}”`}. Original row numbers
            are retained.
          </span>
          <button
            type="button"
            onClick={() => {
              setSort(null);
              setFilter(null);
            }}
          >
            Clear view
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="tend-sheet-error">
          <Info size={14} />
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss spreadsheet message"
            onClick={() => setError("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div
        ref={viewport}
        className="tend-sheet-viewport"
        role="grid"
        aria-label={`${worksheets[sheet]?.name ?? "Workbook"} spreadsheet`}
        aria-rowcount={rows.length + 1}
        aria-colcount={displayColumns.length + 1}
        aria-readonly={!canEdit}
        aria-multiselectable="true"
        aria-activedescendant={`tend-cell-${sheet}-${selection.anchor.row}-${selection.anchor.column}`}
        tabIndex={0}
        onKeyDown={gridKey}
        onContextMenu={openContext}
        onCopy={copy}
        onPaste={paste}
        onCut={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault();
            setError(
              "Cells can’t be cut, because other formulas may point at them. Copy them, check the copy, then clear the old ones.",
            );
          }
        }}
        onScroll={(event) => {
          const el = event.currentTarget;
          setScroll({
            top: el.scrollTop,
            left: el.scrollLeft,
            width: el.clientWidth,
            height: el.clientHeight,
          });
        }}
      >
        <div
          className="tend-sheet-canvas"
          style={{
            width: GUTTER + canvasWidth,
            height: HEADER + rowTop(rows.length),
          }}
        >
          <div
            className="tend-sheet-head"
            style={{
              width: GUTTER + canvasWidth,
              height: HEADER + rowTop(frozenShown),
            }}
          >
            {elsewhere(true)}
            <div
              role="row"
              aria-rowindex={1}
              className="tend-sheet-header-row"
              style={{ height: HEADER, width: GUTTER + canvasWidth }}
            >
              <div
                className="tend-sheet-corner"
                style={{ width: GUTTER, height: HEADER }}
                role="columnheader"
                aria-label="Select populated range"
                onPointerDown={(event) => {
                  event.preventDefault();
                  const next = {
                    anchor: { row: 1, column: 1 },
                    focus: { row: extent.rows, column: extent.columns },
                  };
                  selectInModel(model, next);
                  setSelection(next);
                  focusGrid();
                }}
              >
                <Table2 size={13} />
              </div>
              {frozenVisible.map(renderColumnHeader)}
              {spacer}
              {scrolledVisible.map(renderColumnHeader)}
            </div>
            {visibleRows.filter((index) => index < frozenShown).map(renderRow)}
          </div>
          <div
            className="tend-sheet-body"
            style={{
              width: GUTTER + canvasWidth,
              height: Math.max(0, rowTop(rows.length) - rowTop(frozenShown)),
            }}
          >
            {elsewhere(false)}
            {visibleRows.filter((index) => index >= frozenShown).map(renderRow)}
          </div>
        </div>
      </div>
      {contextMenu}
      <ContextMenu menu={tabMenu} onClose={() => setTabMenu(null)} />
      <footer className="tend-sheet-footer">
        {
          <div
            className="tend-sheet-tabs"
            role="tablist"
            aria-label="Worksheets"
          >
            {worksheets
              .filter(
                (worksheet) =>
                  worksheet.state === "visible" ||
                  worksheet.state === "Visible",
              )
              .map((worksheet) => {
                const index = worksheets.findIndex(
                  (candidate) => candidate.sheet_id === worksheet.sheet_id,
                );
                if (renamingSheet === index)
                  return (
                    <input
                      key={worksheet.sheet_id}
                      className="tend-sheet-tab-rename"
                      aria-label={`Rename sheet ${worksheet.name}`}
                      defaultValue={worksheet.name}
                      maxLength={31}
                      autoFocus
                      onFocus={(event) => event.currentTarget.select()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitSheetName(index, event.currentTarget.value);
                          focusGrid();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingSheet(null);
                          focusGrid();
                        }
                      }}
                      onBlur={(event) =>
                        commitSheetName(index, event.currentTarget.value)
                      }
                    />
                  );
                return (
                  <button
                    type="button"
                    role="tab"
                    key={worksheet.sheet_id}
                    aria-selected={sheet === index}
                    tabIndex={sheet === index ? 0 : -1}
                    title={canEdit ? "Double-click to rename" : undefined}
                    onClick={() => activateSheet(index)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openTabMenu(index, event);
                    }}
                    onDoubleClick={() => {
                      if (canEdit && commitEdit(undefined, false))
                        setRenamingSheet(index);
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ArrowRight" ||
                        event.key === "ArrowLeft" ||
                        event.key === "Home" ||
                        event.key === "End"
                      ) {
                        event.preventDefault();
                        const visible = worksheets
                          .map((value, i) => ({ value, i }))
                          .filter(
                            ({ value }) =>
                              value.state.toLowerCase() === "visible",
                          );
                        const current = visible.findIndex(
                          ({ i }) => i === index,
                        );
                        const next =
                          event.key === "Home"
                            ? visible[0]
                            : event.key === "End"
                              ? visible[visible.length - 1]
                              : visible[
                                  (current +
                                    (event.key === "ArrowRight" ? 1 : -1) +
                                    visible.length) %
                                    visible.length
                                ];
                        activateSheet(next.i);
                        const tabs = event.currentTarget.parentElement;
                        requestAnimationFrame(() =>
                          tabs
                            ?.querySelector<HTMLButtonElement>(
                              '[role="tab"][aria-selected="true"]',
                            )
                            ?.focus(),
                        );
                      }
                    }}
                  >
                    <Table2 size={13} />
                    <span>{worksheet.name}</span>
                  </button>
                );
              })}
            {canEdit && (
              <button
                type="button"
                className="tend-sheet-add-sheet"
                aria-label="Add sheet"
                title="Add sheet"
                onClick={addSheet}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        }
        <div className="tend-sheet-status">
          {selectedType === 16 ? (
            <span className="tend-sheet-status-error">
              Calculation needs attention
            </span>
          ) : selectionCount > 1 ? (
            <span>
              {sums ?? `${selectionCount.toLocaleString()} cells selected`}
            </span>
          ) : selectedContent.startsWith("=") ? (
            <span className="tend-sheet-formula-status">
              <FunctionSquare size={12} />
              {selectedValue}
            </span>
          ) : (
            <span className="tend-sheet-populated">
              {extent.populated.toLocaleString()} cells filled in
            </span>
          )}
          <span className="tend-sheet-footer-separator" />
          <button
            type="button"
            aria-label="Spreadsheet keyboard shortcuts"
            onClick={() => setMenu(menu === "help" ? null : "help")}
          >
            <Info size={13} />
          </button>
        </div>
      </footer>
      {printing && (
        <PrintSheet
          model={model}
          sheet={sheet}
          options={printing}
          typeface={typeface}
        />
      )}
      <div className="tend-sheet-sr-only" aria-live="polite">
        {announcement}
      </div>
    </section>
  );
}
