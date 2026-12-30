import { test } from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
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
  selectInModel,
  sheetExtent,
} from "../src/sheet/grid-core.js";
import {
  cycleReferenceAtCaret,
  formulaContext,
  insertReference,
} from "../src/sheet/formula-context.js";

test("sheet addresses and bounded rectangular selections retain real workbook coordinates", () => {
  assert.equal(columnLabel(60), "BH");
  assert.equal(cellLabel({ row: 20000, column: 60 }), "BH20000");
  assert.deepEqual(parseAddress("$AA$205"), { row: 205, column: 27 });
  for (const invalid of ["A0", "A20001", "BI1", "A1<script>", "0A1", "XFD1"])
    assert.equal(parseAddress(invalid), null);
  assert.deepEqual(parseQualifiedAddress("'Owner''s costs'!AA205"), {
    sheet: "Owner's costs",
    cell: { row: 205, column: 27 },
  });
  assert.deepEqual(
    normalizeSelection({
      anchor: { row: 8, column: 6 },
      focus: { row: 4, column: 2 },
    }),
    { top: 4, left: 2, bottom: 8, right: 6 },
  );
});

test("clipboard text preserves multiline literals and rejects unsupported executable formulas before mutation", () => {
  const rows = [
    ["Batch\tA", 'A"B', "two\nlines"],
    ["0012", "=SUM(A2:B2)", ""],
  ];
  assert.deepEqual(parseClipboardText(clipboardText(rows)), rows);
  assert.deepEqual(parseClipboardText("1\t2\r\n3\t4\r\n"), [
    ["1", "2"],
    ["3", "4"],
  ]);
  assert.throws(() => parseClipboardText('"unfinished'), /unfinished/);
  assert.throws(
    () => parseClipboardText(Array(10001).fill("1").join("\t")),
    /10,000/,
  );
  for (const formula of [
    '=WEBSERVICE("https://example.com")',
    "=[other.xlsx]A1",
    '=HYPERLINK("https://example.com")',
    '+WEBSERVICE("https://example.com")',
    '-HYPERLINK("https://example.com")',
    '=cmd|"/C run"!A0',
  ])
    assert.throws(() => assertSupportedInput(formula), /not supported/);
  assert.doesNotThrow(() => assertSupportedInput("See [contract] attachment"));
  assert.doesNotThrow(() => assertSupportedInput("=MAX(D5,E5)+G5"));
});

test("the custom sheet uses IronCalc for atomic paste, recalculation, undo, and formula-relative internal copy", () => {
  const model = new Model("Test", "en", "UTC", "en");
  try {
    const selection = pasteText(
      model,
      0,
      { row: 3, column: 1 },
      "12\t=A3*2\n24\t=A4*2",
    );
    assert.equal(model.getFormattedCellValue(0, 3, 2), "24");
    assert.equal(model.getFormattedCellValue(0, 4, 2), "48");
    assert.deepEqual(selection.focus, { row: 4, column: 2 });
    model.undo();
    assert.equal(model.getCellContent(0, 3, 1), "");
    assert.equal(model.getCellContent(0, 4, 2), "");
    model.redo();
    assert.equal(model.getFormattedCellValue(0, 4, 2), "48");
    selectInModel(model, selection);
    const clipboard = model.copyToClipboard();
    model.setSelectedCell(7, 1);
    model.pasteFromClipboard(0, clipboard.range, clipboard.data, false);
    assert.equal(model.getCellContent(0, 7, 2), "=A7*2");
    assert.equal(model.getFormattedCellValue(0, 8, 2), "48");
    assert.throws(
      () => pasteText(model, 0, { row: 20000, column: 1 }, "1\n2"),
      /extends beyond/,
    );
    assert.equal(model.getCellContent(0, 3000, 1), "");
    assert.throws(
      () =>
        pasteText(model, 0, { row: 3, column: 1 }, '123\t=WEBSERVICE("bad")'),
      /not supported/,
    );
    assert.equal(model.getCellContent(0, 3, 1), "12");
  } finally {
    model.free();
  }
});

test("view-only sorting and filtering keep entire rows, formulas, and workbook bytes intact", () => {
  const model = new Model("Test", "en", "UTC", "en");
  try {
    pasteText(
      model,
      0,
      { row: 1, column: 1 },
      "Code\tAmount\tForecast\nFRAME\t200\t=B2+5\nGROUND\t100\t=B3+5\nPLUMB\t300\t=B4+5\nTotal\t=SUM(B2:B4)\t=SUM(C2:C4)",
    );
    const before = model.toBytes();
    assert.deepEqual(
      projectRows(
        model,
        0,
        5,
        { column: 2, direction: "asc", firstRow: 2, lastRow: 4 },
        null,
      ),
      [1, 3, 2, 4, 5],
    );
    assert.deepEqual(
      projectRows(model, 0, 5, null, {
        column: 1,
        query: "ground",
        firstRow: 2,
        lastRow: 4,
      }),
      [1, 3, 5],
    );
    assert.equal(model.getCellContent(0, 2, 3), "=B2+5");
    assert.deepEqual(model.toBytes(), before);
    assert.deepEqual(sheetExtent(model, 0), {
      rows: 5,
      columns: 3,
      populated: 15,
    });
  } finally {
    model.free();
  }
});

test("column resizing and supported presentation formatting are persisted by the engine", () => {
  const model = new Model("Test", "en", "UTC", "en");
  try {
    model.setUserInput(0, 2, 3, "1234.5");
    model.setColumnsWidth(0, 3, 3, 184);
    model.updateRangeStyle(
      { sheet: 0, row: 2, column: 3, width: 1, height: 1 },
      "num_fmt",
      '"$"#,##0.00',
    );
    model.updateRangeStyle(
      { sheet: 0, row: 2, column: 3, width: 1, height: 1 },
      "font.b",
      "true",
    );
    assert.equal(model.getFormattedCellValue(0, 2, 3), "$1,234.50");
    const copy = Model.from_bytes(model.toBytes(), "en");
    try {
      assert.equal(copy.getColumnWidth(0, 3), 184);
      assert.equal(copy.getCellStyle(0, 2, 3).style.font.b, true);
      assert.equal(copy.getFormattedCellValue(0, 2, 3), "$1,234.50");
    } finally {
      copy.free();
    }
  } finally {
    model.free();
  }
});

test("presentation sort uses engine values rather than parsing date or accounting display strings", () => {
  const model = new Model("Sorting formats", "en", "UTC", "en");
  try {
    pasteText(
      model,
      0,
      { row: 1, column: 1 },
      "Date\tAmount\n46000\t-100\n45000\t200\n45500\t-300",
    );
    model.updateRangeStyle(
      { sheet: 0, row: 2, column: 1, width: 1, height: 3 },
      "num_fmt",
      "mmm d, yyyy",
    );
    model.updateRangeStyle(
      { sheet: 0, row: 2, column: 2, width: 1, height: 3 },
      "num_fmt",
      "#,##0.00;(#,##0.00)",
    );
    const before = model.toBytes();
    assert.deepEqual(
      projectRows(
        model,
        0,
        4,
        { column: 1, direction: "asc", firstRow: 2, lastRow: 4 },
        null,
      ),
      [1, 3, 4, 2],
    );
    assert.deepEqual(
      projectRows(
        model,
        0,
        4,
        { column: 2, direction: "asc", firstRow: 2, lastRow: 4 },
        null,
      ),
      [1, 4, 2, 3],
    );
    assert.deepEqual(model.toBytes(), before);
  } finally {
    model.free();
  }
});

test("reference insertion preserves caret text and uses actual engine argument context", () => {
  const model = new Model("Formula context", "en", "UTC", "en");
  try {
    assert.deepEqual(
      formulaContext(model, 0, { row: 10, column: 1 }, "=SUM(", 5),
      {
        acceptsReference: true,
        argument: { name: "SUM", index: 1 },
        functionPrefix: null,
      },
    );
    assert.equal(
      formulaContext(model, 0, { row: 10, column: 1 }, '=IF(A1="😀",', 12)
        .argument?.index,
      2,
    );
    assert.equal(
      formulaContext(model, 0, { row: 10, column: 1 }, '="literal"', 9)
        .acceptsReference,
      false,
    );
    assert.deepEqual(
      insertReference(
        "=C2*2",
        1,
        3,
        { row: 5, column: 4 },
        { row: 3, column: 3 },
      ),
      { value: "=C3:D5*2", caret: 6 },
    );
    assert.equal(
      protectionReason(
        { "'Owner''s costs'!AA5": "Confirmed source input" },
        "Owner's costs",
        { row: 5, column: 27 },
      ),
      "Confirmed source input",
    );
    const unicodeFormula = '=IF(A1="😀",B2,C3)',
      referenceStart = unicodeFormula.indexOf("B2");
    assert.deepEqual(
      cycleReferenceAtCaret(
        model,
        unicodeFormula,
        referenceStart,
        referenceStart + 2,
      ),
      ['=IF(A1="😀",$B$2,C3)', 12, 16],
    );
  } finally {
    model.free();
  }
});
