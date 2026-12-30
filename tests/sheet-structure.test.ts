import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { decode, encode } from "../server/calculation.js";
import { planStructure } from "../server/sheet-structure.js";
import { readMerges, rangeText } from "../server/merges.js";

/** A small billing sheet: a heading, a merged title, and a total that
 *  adds the rows above it. */
async function bill() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Bill");
  ws.getCell("A1").value = "Annexure";
  ws.mergeCells("A1:C1");
  ["Reference", "Description", "Amount"].forEach(
    (h, i) => (ws.getCell(2, i + 1).value = h),
  );
  [
    ["INV-1001", "Line rental", 15703],
    ["INV-1002", "Installation", 400],
    ["INV-1001", "Line rental", 15703],
    ["INV-1003", "Support", 900],
  ].forEach(([ref, what, amount], i) => {
    const row = i + 3;
    ws.getCell(row, 1).value = ref as string;
    ws.getCell(row, 2).value = what as string;
    ws.getCell(row, 3).value = amount as number;
  });
  ws.getCell("C7").value = { formula: "SUM(C3:C6)" };
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "bill.xlsx",
  );
  return model;
}

const plan = {
  title: "Tidy the bill",
  inserts: [],
  deletes: [],
  remove_duplicates: [],
};

test("a column can be added and the total keeps adding the right cells", async () => {
  const m = await bill();
  try {
    const done = planStructure(encode(m), {
      ...plan,
      title: "Room for GST",
      inserts: [{ sheet: "Bill", what: "columns", at: "C", count: 1 }],
    });
    assert.deepEqual(
      done.steps.map((s) => s.what),
      ["column C added, empty"],
    );
    const after = decode(done.preview);
    try {
      // The amounts moved a column right, and the total moved with them.
      assert.equal(after.getCellContent(0, 3, 4), "15703");
      assert.equal(after.getCellContent(0, 7, 4), "=SUM(D3:D6)");
      assert.equal(after.getFormattedCellValue(0, 7, 4), "32706");
      assert.equal(after.getCellContent(0, 3, 3), "");
      // The merged title stretches over the new column.
      assert.deepEqual(readMerges(after, 0).map(rangeText), ["A1:D1"]);
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("repeated rows go, the first of each stays, and the total follows", async () => {
  const m = await bill();
  try {
    const done = planStructure(encode(m), {
      ...plan,
      title: "One line per invoice",
      remove_duplicates: [{ range: "Bill!A3:C6", columns: ["A"] }],
    });
    assert.equal(done.removedRows, 1);
    assert.deepEqual(done.duplicates[0].rows, [
      { row: 5, first: 3, holds: "INV-1001" },
    ]);
    const after = decode(done.preview);
    try {
      // Row 5 was the repeat; the first INV-1001 is still on row 3.
      assert.equal(after.getFormattedCellValue(0, 3, 1), "INV-1001");
      assert.equal(after.getFormattedCellValue(0, 5, 1), "INV-1003");
      assert.equal(after.getFormattedCellValue(0, 6, 3), "17003");
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("rows are removed from the bottom up, so the numbers given still mean what they meant", async () => {
  const m = await bill();
  try {
    const done = planStructure(encode(m), {
      ...plan,
      title: "Drop two lines",
      deletes: [
        { sheet: "Bill", what: "rows", at: "4", count: 1 },
        { sheet: "Bill", what: "rows", at: "6", count: 1 },
      ],
    });
    // Both were named against the workbook as it was, and both are gone.
    assert.equal(done.removedRows, 0);
    assert.deepEqual(done.deletes.map((d) => d.where).sort(), [
      "row 4",
      "row 6",
    ]);
    const after = decode(done.preview);
    try {
      assert.deepEqual(
        [3, 4, 5].map((row) => after.getFormattedCellValue(0, row, 1)),
        ["INV-1001", "INV-1001", ""],
      );
      assert.equal(after.getFormattedCellValue(0, 5, 3), "31406");
    } finally {
      after.free();
    }
  } finally {
    m.free();
  }
});

test("nothing outside the range is thrown away without saying so", async () => {
  const m = await bill();
  try {
    const bytes = encode(m);
    assert.throws(
      () =>
        planStructure(bytes, {
          ...plan,
          remove_duplicates: [{ range: "Bill!A3:B6", columns: ["A"] }],
        }),
      /outside Bill!A3:B6/,
    );
    assert.throws(
      () =>
        planStructure(bytes, {
          ...plan,
          deletes: [{ sheet: "Ledger", what: "rows", at: "3", count: 1 }],
        }),
      /no sheet called Ledger/,
    );
    assert.throws(
      () =>
        planStructure(bytes, {
          ...plan,
          inserts: [{ sheet: "Bill", what: "columns", at: "3", count: 1 }],
        }),
      /not a column letter/,
    );
    assert.throws(
      () => planStructure(bytes, plan),
      /Say what to add or remove/,
    );
  } finally {
    m.free();
  }
});

test("repeats and rows named by hand are not removed in the same breath", async () => {
  const m = await bill();
  try {
    assert.throws(
      () =>
        planStructure(encode(m), {
          ...plan,
          deletes: [{ sheet: "Bill", what: "rows", at: "6", count: 1 }],
          remove_duplicates: [{ range: "Bill!A3:C6", columns: ["A"] }],
        }),
      /taking repeats out moves the rows under them/,
    );
  } finally {
    m.free();
  }
});

test("a deletion names a cell on every line it takes, so nothing goes unread", async () => {
  const m = await bill();
  try {
    const done = planStructure(encode(m), {
      ...plan,
      deletes: [{ sheet: "Bill", what: "rows", at: "4", count: 2 }],
    });
    assert.deepEqual(done.lost, ["Bill!A4", "Bill!A5"]);
    const columns = planStructure(encode(m), {
      ...plan,
      deletes: [{ sheet: "Bill", what: "columns", at: "B", count: 2 }],
    });
    // The title row is one merged cell that only A1 holds, so the first
    // thing each column holds of its own is on row 2.
    assert.deepEqual(columns.lost, ["Bill!B2", "Bill!C2"]);
  } finally {
    m.free();
  }
});
