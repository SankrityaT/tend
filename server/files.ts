import ExcelJS from "exceljs";
import JSZip from "jszip";
import { Readable } from "node:stream";
import { CAME_ALONG, stayed } from "./came-along.js";
import { Model, cellRef } from "./calculation.js";
import { recordSchema, type CostRecord } from "./domain.js";
import { isMergeName, parseRange, readMerges, writeMerges } from "./merges.js";
import { fontDefinedName, isFontName, workbookFont } from "./workbook-font.js";
import {
  ROW_UNITS_PER_POINT,
  applyStyle,
  exportStyle,
  themePalette,
} from "./xlsx-style.js";
import { readConditional, writeConditional } from "./xlsx-conditional.js";
import { intakeDelimited, intakeOfx, isStatement } from "./intake.js";
import {
  readDataValidations,
  writeDataValidations,
} from "./xlsx-validation.js";
import {
  isValidationName,
  readValidations,
  writeValidations,
} from "./workbook-validation.js";
import {
  MAX_CELLS,
  MAX_COLS,
  MAX_EXPANDED_BYTES,
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_SHEETS,
  mb,
} from "./limits.js";
// Heavy workbooks are the point: a year of orders, a full payroll. The
// grid, the engine and the agents' query tools all work at this size.
export { MAX_CELLS, MAX_COLS, MAX_FILE_BYTES, MAX_ROWS };
export type Compatibility = {
  warnings: string[];
  errors: string[];
  cells: number;
};
export async function readWorkbook(
  data: Buffer,
  name: string,
): Promise<{ model: Model; report: Compatibility; statement: boolean }> {
  if (data.length > MAX_FILE_BYTES)
    throw new Error(`Files must be ${mb(MAX_FILE_BYTES)} or smaller.`);
  const ext = name.toLowerCase().split(".").pop();
  const report: Compatibility = { warnings: [], errors: [], cells: 0 };
  // Said back to the caller, because a bank's own download is not
  // somebody's workbook: it is a set of entries to put beside one.
  let statement = false;
  // A bank's own download, and the exports a till or a card processor
  // writes, are read as what they are: the columns are typed once for the
  // whole column, so the workbook can add them up without being tidied
  // first. What was decided is said rather than left to be discovered.
  if (ext === "ofx" || ext === "qfx" || ext === "qbo" || ext === "csv") {
    const text = data.toString("utf8");
    statement = isStatement(name, text);
    const landed = statement
      ? intakeOfx(text, name)
      : ext === "csv"
        ? intakeDelimited(text, name)
        : null;
    if (landed) {
      const { intake } = landed;
      report.warnings.push(
        intake.provider === "Unknown"
          ? `Read as ${intake.rows} rows. Its columns were read by their names; see what each was taken as.`
          : `Read as a ${intake.provider} ${intake.report.toLowerCase()}: ${intake.rows} ${intake.grain === "one row" ? "rows" : `rows, ${intake.grain} each`}.`,
      );
      for (const note of intake.notes) report.warnings.push(note);
      for (const column of intake.columns.filter(
        (column) => column.reading !== "text" && column.reading !== "empty",
      ))
        if (
          column.fits &&
          !column.fits.startsWith(column.fits.split(" of ")[1])
        )
          report.warnings.push(
            `${column.header}: ${column.fits} values read as ${column.reading}.`,
          );
      for (const row of intake.disagrees.slice(0, 5))
        report.errors.push(`Row ${row.row}: ${row.why}`);
      report.cells = intake.rows * Math.max(1, intake.columns.length);
      return { model: landed.model, report, statement };
    }
  }
  const wb = new ExcelJS.Workbook();
  let zip: JSZip | null = null;
  if (ext === "xlsx") {
    try {
      zip = await JSZip.loadAsync(data);
    } catch (cause) {
      throw new Error(
        "This file could not be read as an XLSX workbook. Try exporting a fresh copy.",
        { cause },
      );
    }
    const names = Object.keys(zip.files);
    const expanded = Object.values(zip.files).reduce(
      (sum, f) =>
        sum +
        ((f as unknown as { _data?: { uncompressedSize: number } })._data
          ?.uncompressedSize ?? 0),
      0,
    );
    if (expanded > MAX_EXPANDED_BYTES || names.length > 1500)
      throw new Error(
        `This workbook unpacks to more than ${mb(MAX_EXPANDED_BYTES)}, which is more than Tend can open. Splitting it into two files usually helps.`,
      );
    if (
      names.some((n) => /vbaProject|externalLinks|activeX|embeddings/i.test(n))
    )
      throw new Error(
        "Macros, external workbook links, embedded objects, and active content are not supported.",
      );
    for (const [pattern, note] of [
      [/xl\/charts\//, stayed("Charts")],
      [/xl\/drawings\//, stayed("Pictures and drawings")],
      [
        /xl\/tables\//,
        "Excel tables came as ordinary cells, without their names and filters.",
      ],
      [/xl\/pivot/, stayed("Pivot tables")],
      [/comments/i, stayed("Comments on cells")],
    ] as const)
      if (names.some((n) => pattern.test(n))) report.warnings.push(note);
    try {
      await wb.xlsx.load(data as never);
    } catch (cause) {
      throw new Error(
        "This file could not be read as an XLSX workbook. Try exporting a fresh copy.",
        { cause },
      );
    }
  } else if (ext === "csv") {
    await wb.csv.read(Readable.from(data), { map: (value: string) => value });
    report.warnings.push(
      "A CSV holds values only, so it had no formulas or colours to bring.",
    );
  } else
    throw new Error(
      "Only .xlsx, .csv and a bank's own .ofx, .qfx or .qbo download are supported.",
    );
  if (!wb.worksheets.length)
    throw new Error("There is no sheet in this workbook.");
  if (wb.worksheets.length > MAX_SHEETS)
    throw new Error(
      `This workbook has ${wb.worksheets.length} sheets, and Tend opens up to ${MAX_SHEETS}. Splitting it into two files usually helps.`,
    );
  const theme = await themePalette(zip);
  const m = new Model(name, "en", "UTC", "en");
  m.pauseEvaluation();
  // Each cell's typeface, to keep the workbook's main one once and the
  // cells in another font on their own (see workbook-font.ts).
  const fonts = new Map<string, number>();
  const fontCells: [number, number, number, string][] = [];
  try {
    wb.worksheets.forEach((sheet, sh) => {
      if (sh > 0) m.newSheet();
      m.renameSheet(sh, sheet.name);
      if (sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLS)
        throw new Error(
          `Sheet ${sheet.name} exceeds ${MAX_ROWS} rows or ${MAX_COLS} columns.`,
        );
      if (sheet.state !== "visible") {
        report.warnings.push(
          `The sheet ${sheet.name} was hidden in Excel, and can be seen here.`,
        );
      }
      sheet.eachRow({ includeEmpty: ext === "xlsx" }, (row, r) =>
        row.eachCell({ includeEmpty: true }, (cell, c) => {
          // Its look first: borders and fills often sit on empty cells.
          if (ext === "xlsx" && c <= MAX_COLS) {
            applyStyle(m, sh, r, c, cell.style, theme);
            const font = cell.style?.font?.name?.trim();
            if (font) {
              fonts.set(font, (fonts.get(font) ?? 0) + 1);
              fontCells.push([sh, r, c, font]);
            }
          }
          if (cell.value === null || cell.value === undefined) return;
          // In Excel only the top-left cell of a merge holds a value; the
          // reader repeats it across the rest. Copies would show twice and be
          // counted twice by any SUM that spans the merged columns.
          if (
            cell.isMerged &&
            cell.master &&
            cell.master.address !== cell.address
          )
            return;
          report.cells++;
          if (report.cells > MAX_CELLS)
            throw new Error(
              `Workbook exceeds ${MAX_CELLS.toLocaleString()} populated cells.`,
            );
          let value: string;
          if (ext === "xlsx" && cell.formula) value = "=" + cell.formula;
          else if (cell.value instanceof Date) {
            // A cell can carry a date format over something that is not a
            // date, and this reader hands back an unusable Date for it.
            // Asking such a thing for its ISO spelling throws, which
            // would fail the whole import over one odd cell.
            const at = cell.value.getTime();
            if (Number.isFinite(at)) {
              value = cell.value.toISOString().slice(0, 10);
              report.warnings.push(
                "Dates came as text, written year first, such as 2026-11-30.",
              );
            } else {
              const text = String(cell.text ?? "");
              value = text === "Invalid Date" ? "" : text;
              report.warnings.push(
                "A cell set to show a date does not hold one. It was kept as it reads.",
              );
            }
          } else if (typeof cell.value === "object" && cell.value !== null) {
            // A formula the reader could not express keeps its saved result
            // rather than turning into "[object Object]".
            const saved = (cell.value as { result?: unknown }).result;
            value =
              cell.text && cell.text !== "[object Object]"
                ? cell.text
                : saved !== undefined &&
                    saved !== null &&
                    typeof saved !== "object"
                  ? String(saved)
                  : "";
            report.warnings.push(
              "Links, and text in several styles, came as plain text.",
            );
          } else
            value =
              typeof cell.value === "string"
                ? "'" + cell.value
                : String(cell.value ?? "");
          if (value.length > 4000)
            throw new Error("A cell exceeds the 4,000-character limit.");
          if (ext === "csv" && /^[=+@-]/.test(value)) value = "'" + value;
          if (value.startsWith("=") && /\[[^\]]*\]/.test(value))
            report.errors.push(
              `${sheet.name}!${cell.address}: external or structured reference is unsupported.`,
            );
          m.setUserInput(sh, r, c, value);
          if (cell.numFmt && ext === "xlsx")
            m.updateRangeStyle(
              { sheet: sh, row: r, column: c, width: 1, height: 1 },
              "num_fmt",
              cell.numFmt,
            );
        }),
      );
      // A sheet with widths on only some of its columns comes back with
      // gaps in this array, and a gap is not a column.
      sheet.columns?.forEach((col, c) => {
        if (col?.width)
          m.setColumnsWidth(sh, c + 1, c + 1, Math.min(col.width * 7 + 5, 500));
      });
      if (ext === "xlsx") {
        sheet.eachRow({ includeEmpty: true }, (row, r) => {
          if (row.height && r <= MAX_ROWS)
            m.setRowsHeight(
              sh,
              r,
              r,
              Math.round(Math.min(row.height, 400) * ROW_UNITS_PER_POINT),
            );
        });
        const view = sheet.views?.[0] as
          { state?: string; xSplit?: number; ySplit?: number } | undefined;
        if (view?.state === "frozen") {
          if (view.ySplit) m.setFrozenRowsCount(sh, Math.min(view.ySplit, 10));
          if (view.xSplit)
            m.setFrozenColumnsCount(sh, Math.min(view.xSplit, 4));
        }
        const merges = ((sheet.model.merges ?? []) as string[])
          .map(parseRange)
          .filter((merge) => !!merge)
          .filter(
            (merge) => merge.bottom <= MAX_ROWS && merge.right <= MAX_COLS,
          );
        if (merges.length) writeMerges(m, sh, merges.slice(0, 500));
        // The rules that colour cells by what they hold: kept, so the
        // workbook still reads the way its owner set it up.
        const dropped = readConditional(
          m,
          sh,
          (
            sheet as unknown as {
              conditionalFormattings?: Parameters<typeof readConditional>[2];
            }
          ).conditionalFormattings,
          theme,
        );
        if (dropped)
          report.warnings.push(
            `${dropped} conditional formatting ${dropped === 1 ? "rule" : "rules"} on ${sheet.name} could not be kept.`,
          );
        // What a cell is allowed to hold: dropdowns and entry rules.
        const validations = readDataValidations(
          (
            sheet as unknown as {
              dataValidations?: { model?: Record<string, never> };
            }
          ).dataValidations?.model,
          { rows: MAX_ROWS, columns: MAX_COLS },
        );
        if (validations.validations.length)
          writeValidations(m, sh, validations.validations);
        if (validations.dropped)
          report.warnings.push(
            `${validations.dropped} entry ${validations.dropped === 1 ? "rule" : "rules"} on ${sheet.name} could not be kept.`,
          );
      }
    });
    // The typeface most cells use is the workbook's; cells in another one
    // (a heading, say) keep theirs, up to a bound that keeps imports quick.
    const main = [...fonts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (main) {
      const first = wb.worksheets[0].name.replaceAll("'", "''");
      m.newDefinedName(fontDefinedName(main), null, `'${first}'!$A$1`);
      let kept = 0;
      for (const [sh, r, c, font] of fontCells) {
        if (font === main) continue;
        if (++kept > 5000) break;
        const { style } = m.getCellStyle(sh, r, c);
        m.setSelectedSheet(sh);
        m.setSelectedCell(r, c);
        m.setSelectedRange(r, c, r, c);
        m.onPasteStyles([[{ ...style, font: { ...style.font, name: font } }]]);
      }
      m.setSelectedSheet(0);
      m.setSelectedCell(1, 1);
    }
    if (wb.definedNames.model.length)
      report.warnings.push(
        "Names given to cells did not come along. A formula that uses one may not work.",
      );
    report.warnings.push(CAME_ALONG);
    m.resumeEvaluation();
    m.evaluate();
    for (let sh = 0; sh < wb.worksheets.length; sh++)
      wb.worksheets[sh].eachRow((row, r) =>
        row.eachCell((cell, c) => {
          if (m.getCellType(sh, r, c) === 16)
            report.errors.push(
              `${wb.worksheets[sh].name}!${cell.address}: ${m.getFormattedCellValue(sh, r, c)}`,
            );
        }),
      );
    report.warnings = [...new Set(report.warnings)];
    return { model: m, report, statement };
  } catch (e) {
    m.free();
    throw e;
  }
}
// The published engine exposes sparse rows by column. Enumerate bounded coordinates.
/** A sheet name nothing else has taken, keeping the one it came with. */
function freeName(wanted: string, taken: Set<string>) {
  const base = wanted.slice(0, 27).trim() || "Sheet";
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n++) {
    const tried = `${base} ${n}`;
    if (!taken.has(tried.toLowerCase())) return tried;
  }
  return `${base} ${Date.now() % 10000}`;
}

/**
 * One workbook's sheets brought into another, beside what is already
 * there rather than over it.
 *
 * A bank's own download is not somebody's workbook. It is a set of
 * entries whose whole purpose is to sit next to the takings and be tied
 * to them, and replacing the workbook with it puts the takings in an
 * archive and the entries on their own, which is neither of the two
 * things anybody wanted.
 *
 * Cell contents come across as they were written, so a formula that
 * refers to its own sheet still does. Only what makes a column of
 * figures readable comes with them: the number format and the bold on
 * the headings. Anything pointing at another workbook's sheets would
 * not mean the same thing here and is not carried over.
 */
export function graftSheets(into: Model, from: Model, room = MAX_CELLS) {
  const taken = new Set(
    into.getWorksheetsProperties().map((p) => p.name.toLowerCase()),
  );
  const added: string[] = [];
  let cells = 0;
  from.getWorksheetsProperties().forEach((p, sh) => {
    const name = freeName(p.name, taken);
    into.newSheet();
    const target = into.getWorksheetsProperties().length - 1;
    into.renameSheet(target, name);
    taken.add(name.toLowerCase());
    for (const cell of populated(from, sh)) {
      if (++cells > room)
        throw new Error(
          `That file would take this workbook past ${MAX_CELLS.toLocaleString()} cells.`,
        );
      into.setUserInput(
        target,
        cell.row,
        cell.col,
        from.getCellContent(sh, cell.row, cell.col),
      );
      const style = from.getCellStyle(sh, cell.row, cell.col).style;
      const where = {
        sheet: target,
        row: cell.row,
        column: cell.col,
        width: 1,
        height: 1,
      };
      if (style.num_fmt && style.num_fmt !== "general")
        into.updateRangeStyle(where, "num_fmt", style.num_fmt);
      if (style.font?.b) into.updateRangeStyle(where, "font.b", "true");
    }
    into.setFrozenRowsCount(target, 1);
    added.push(name);
  });
  return added;
}

export function populated(m: Model, sh: number) {
  const cells: { row: number; col: number; content: string }[] = [];
  const seenRows = new Set<number>();
  for (let c = 1; c <= MAX_COLS; c++)
    for (const r of m.getRowsWithData(sh, c)) seenRows.add(r);
  for (const r of [...seenRows].sort((a, b) => a - b)) {
    if (r > MAX_ROWS) throw new Error("Workbook exceeds supported row limit.");
    for (const c of m.getColumnsWithData(sh, r)) {
      if (c > MAX_COLS)
        throw new Error("Workbook exceeds supported column limit.");
      cells.push({ row: r, col: c, content: m.getCellContent(sh, r, c) });
      if (cells.length > MAX_CELLS)
        throw new Error("Workbook exceeds supported cell limit.");
    }
  }
  return cells;
}
/** The one spelling of a day that means the same thing everywhere. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function exportWorkbook(
  m: Model,
  csvSheet?: number,
  /** Write what is there, mistakes and all. An ordinary export refuses a
   *  workbook with a formula that shows an error, because somebody is about
   *  to rely on it; a copy for safekeeping that leaves the whole workbook out
   *  over one cell is no copy. */
  asItIs = false,
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tend";
  wb.calcProperties.fullCalcOnLoad = true;
  const props = m.getWorksheetsProperties();
  const names = m.getDefinedNameList();
  // Tend's own: merged ranges and the workbook's typeface, written back as
  // merges and fonts rather than names.
  if (
    !asItIs &&
    names.some(
      (n) =>
        !isMergeName(n.name) &&
        !isFontName(n.name) &&
        !isValidationName(n.name),
    )
  )
    throw new Error(
      "Named expressions are not supported by this exporter. Remove them from a separate working copy or retain the original workbook.",
    );
  const font = workbookFont(names);
  // Conditional formatting colours a cell by what it holds, so the rules
  // are written as rules, and each cell's own look is read from a copy
  // with the rules taken off. Otherwise today's colours would be baked in.
  const conditional = props.map((_, sh) => writeConditional(m, sh));
  const plain = conditional.some((rules) => rules.length)
    ? Model.from_bytes(m.toBytes(), m.getLanguage())
    : null;
  if (plain)
    for (let sh = 0; sh < props.length; sh++)
      for (const rule of [...plain.getConditionalFormattingList(sh)].sort(
        (a, b) => b.index - a.index,
      ))
        plain.deleteConditionalFormatting(sh, rule.index);
  const look = plain ?? m;
  try {
    let count = 0;
    for (let sh = 0; sh < props.length; sh++) {
      if (csvSheet !== undefined && csvSheet !== sh) continue;
      const sheet = wb.addWorksheet(props[sh].name);
      if (props[sh].state === "hidden" || props[sh].state === "veryHidden")
        sheet.state = props[sh].state as "hidden" | "veryHidden";
      const frozenRows = m.getFrozenRowsCount(sh),
        frozenColumns = m.getFrozenColumnsCount(sh);
      if (frozenRows || frozenColumns)
        sheet.views = [
          { state: "frozen", xSplit: frozenColumns, ySplit: frozenRows },
        ];
      for (const { row, col, content } of populated(m, sh)) {
        if (++count > MAX_CELLS)
          throw new Error("Workbook exceeds the populated-cell limit.");
        const value = m.getFormattedCellValue(sh, row, col);
        if (
          !asItIs &&
          content.startsWith("=") &&
          (value.startsWith("#") || m.getCellType(sh, row, col) === 16)
        )
          throw new Error(
            `Cannot verify export: ${cellRef(props[sh].name, row, col)} has ${value}.`,
          );
        const cell = sheet.getCell(row, col);
        const numeric = m.getCellType(sh, row, col) === 1;
        const result = numeric ? Number(value.replace(/[,\s$%]/g, "")) : value;
        if (csvSheet !== undefined)
          cell.value = /^[=+@-]/.test(value) ? "'" + value : value;
        else if (content.startsWith("="))
          cell.value = { formula: content.slice(1) };
        else if (content.startsWith("'")) cell.value = content.slice(1);
        else if (numeric) {
          // A date is a number to this engine and its content is the day
          // as text, so asking for the number gives NaN. Written as NaN
          // under a date format it comes back from any reader as an
          // unusable date, which is the whole cell lost.
          const asNumber = Number(content);
          cell.value = Number.isFinite(asNumber)
            ? asNumber
            : ((ISO_DAY.test(content.trim())
                ? new Date(`${content.trim()}T00:00:00Z`)
                : null) ?? value);
        } else
          cell.value =
            m.getCellType(sh, row, col) === 4 ? value === "TRUE" : result;
        cell.numFmt = look.getCellStyle(sh, row, col).style.num_fmt;
        sheet.getColumn(col).width = m.getColumnWidth(sh, col) / 7;
      }
      if (csvSheet !== undefined) continue;
      // The look: every styled cell in the used area, empty ones included,
      // then row heights and merged cells.
      const merges = readMerges(m, sh);
      const cells = populated(m, sh);
      // Loops, not spreads: a sheet can hold hundreds of thousands of cells.
      let lastRow = 0,
        lastCol = 0;
      for (const c of cells) {
        if (c.row > lastRow) lastRow = c.row;
        if (c.col > lastCol) lastCol = c.col;
      }
      for (const g of merges) {
        if (g.bottom > lastRow) lastRow = g.bottom;
        if (g.right > lastCol) lastCol = g.right;
      }
      const bottom = Math.min(MAX_ROWS, lastRow + 2);
      const right = Math.min(MAX_COLS, lastCol + 1);
      for (let row = 1; row <= bottom; row++) {
        const height = m.getRowHeight(sh, row);
        if (height && Math.abs(height - 25) > 0.5)
          sheet.getRow(row).height = +(height / ROW_UNITS_PER_POINT).toFixed(2);
        for (let col = 1; col <= right; col++) {
          const style = exportStyle(look, sh, row, col, font);
          if (!style) continue;
          const cell = sheet.getCell(row, col);
          cell.style = { ...cell.style, ...style, numFmt: cell.numFmt };
        }
      }
      for (const merge of merges)
        try {
          sheet.mergeCells(merge.top, merge.left, merge.bottom, merge.right);
        } catch {
          // Overlapping merges: keep the first, as Excel would refuse both.
        }
      const entryRules = readValidations(m, sh);
      if (entryRules.length)
        writeDataValidations(sheet, entryRules, (column) => {
          let out = "";
          for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
            out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
          return out;
        });
      for (const cf of conditional[sh])
        sheet.addConditionalFormatting(
          cf as unknown as ExcelJS.ConditionalFormattingOptions,
        );
    }
    if (csvSheet !== undefined) return Buffer.from(await wb.csv.writeBuffer());
    return Buffer.from(await wb.xlsx.writeBuffer());
  } finally {
    plain?.free();
  }
}
export const RECORD_HEADERS = [
  "id",
  "revision",
  "project",
  "code",
  "vendor",
  "kind",
  "amount",
  "period",
  "reference",
  "approved",
  "attachment",
];
export async function recordsFromCsv(
  buffer: Buffer,
  name: string,
): Promise<CostRecord[]> {
  if (buffer.length > MAX_FILE_BYTES)
    throw new Error(`Records must be ${mb(MAX_FILE_BYTES)} or smaller.`);
  const wb = new ExcelJS.Workbook();
  const sheet = await wb.csv.read(Readable.from(buffer), {
    map: (v: string) => v,
  });
  if (sheet.rowCount > 5001)
    throw new Error("Import at most 5,000 records per batch.");
  const headers = (sheet.getRow(1).values as string[])
    .slice(1)
    .map((v) => String(v).trim());
  if (new Set(headers).size !== headers.length)
    throw new Error(
      "Each CSV column needs a distinct header. Repeated names make the record meanings ambiguous.",
    );
  if (RECORD_HEADERS.some((h) => !headers.includes(h)))
    throw new Error(
      `Use the downloadable cost-record CSV structure: ${RECORD_HEADERS.join(", ")}. No business mappings are assumed.`,
    );
  const records: CostRecord[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const get = (h: string) =>
      String(row.getCell(headers.indexOf(h) + 1).value ?? "").trim();
    const amt = get("amount");
    if (amt && !/^\d+(\.\d{1,2})?$/.test(amt))
      throw new Error(
        `Row ${n}: amount must be a nonnegative USD value with at most two decimal places.`,
      );
    if (!["true", "false"].includes(get("approved").toLowerCase()))
      throw new Error(`Row ${n}: approved must be true or false.`);
    records.push(
      recordSchema.parse({
        id: get("id"),
        revision: Number(get("revision")),
        project: get("project"),
        code: get("code"),
        vendor: get("vendor"),
        kind: get("kind"),
        amount: amt ? Math.round(Number(amt) * 100) : null,
        period: get("period"),
        reference: get("reference"),
        approved: get("approved").toLowerCase() === "true",
        attachment: get("attachment"),
        source: name,
      }),
    );
  });
  return records;
}
export function recordsCsv(records: CostRecord[]) {
  const escape = (v: unknown) =>
    '"' + String(v ?? "").replaceAll('"', '""') + '"';
  return [
    RECORD_HEADERS.join(","),
    ...records.map((r) =>
      RECORD_HEADERS.map((h) =>
        escape(
          h === "amount"
            ? r.amount === null
              ? ""
              : (r.amount / 100).toFixed(2)
            : r[h as keyof CostRecord],
        ),
      ).join(","),
    ),
  ].join("\r\n");
}
