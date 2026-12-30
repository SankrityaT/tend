import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "../server/files.js";
import { auditWorkbook } from "../server/workbook-map.js";
import { inWords, wordsValue } from "../server/amount-words.js";
import { seenBefore } from "../server/seen-before.js";

// Fictional monthly commission bills, shaped like real ones kept by hand:
// annexure rows of invoices, a commission column headed with its rate, an
// invoice sheet with the total written out in words.
async function load(build: (wb: ExcelJS.Workbook) => void) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "fictional-bill.xlsx",
  );
  return model;
}

type Row = { po: string; invoice: string; value?: number; rate?: string };
function annexure(
  wb: ExcelJS.Workbook,
  rows: Row[],
  header = "Commission 1.6%",
) {
  const ws = wb.addWorksheet("Site");
  ws.getCell("A1").value = "Annexure";
  ["PO", "Invoice No", "Material value", header].forEach(
    (label, i) => (ws.getCell(3, i + 1).value = label),
  );
  rows.forEach((r, i) => {
    const row = i + 4;
    if (r.po) ws.getCell(row, 1).value = r.po;
    if (r.invoice) ws.getCell(row, 2).value = r.invoice;
    if (r.value !== undefined) ws.getCell(row, 3).value = r.value;
    ws.getCell(row, 4).value = { formula: `C${row}*${r.rate ?? "1.6"}%` };
  });
  const total = rows.length + 4;
  ws.getCell(total, 1).value = "Total";
  ws.getCell(total, 4).value = { formula: `ROUND(SUM(D4:D${total - 1}),0)` };
  return ws;
}

test("the rate a column's header states decides, even when most rows copied another", async () => {
  // Two filled rows at the stated 1.6%; five empty rows carry 0.6%, copied
  // in from another site's sheet. A majority vote would call the filled
  // rows wrong; the header says they are right.
  const m = await load((wb) =>
    annexure(wb, [
      { po: "PO-7", invoice: "INV-A0001", value: 100000 },
      { po: "", invoice: "", rate: "0.6" },
      { po: "PO-8", invoice: "INV-A0002", value: 50000 },
      { po: "", invoice: "", rate: "0.6" },
      { po: "", invoice: "", rate: "0.6" },
      { po: "", invoice: "", rate: "0.6" },
      { po: "", invoice: "", rate: "0.6" },
    ]),
  );
  try {
    const findings = auditWorkbook(m);
    assert.ok(
      !findings.some((f) => f.kind === "formula-outlier"),
      JSON.stringify(findings),
    );
    const idle = findings.filter((f) => f.kind === "blank-row-outlier");
    assert.equal(idle.length, 1, "one finding for the empty rows together");
    assert.deepEqual(
      idle[0].fixes?.map((f) => `${f.cell} ${f.content}`),
      [
        "Site!D5 =C5*1.6%",
        "Site!D7 =C7*1.6%",
        "Site!D8 =C8*1.6%",
        "Site!D9 =C9*1.6%",
        "Site!D10 =C10*1.6%",
      ],
    );
    assert.match(idle[0].detail, /headed "Commission 1\.6%"/);
    assert.match(idle[0].detail, /empty now/);
    assert.doesNotMatch(idle[0].detail, /[–—]/);
  } finally {
    m.free();
  }
});

test("a filled row at a rate the header does not state is a real outlier", async () => {
  const m = await load((wb) =>
    annexure(wb, [
      { po: "PO-1", invoice: "INV-B0001", value: 1000 },
      { po: "PO-2", invoice: "INV-B0002", value: 2000, rate: "0.6" },
      { po: "PO-3", invoice: "INV-B0003", value: 3000 },
    ]),
  );
  try {
    const odd = auditWorkbook(m).filter((f) => f.kind === "formula-outlier");
    assert.deepEqual(
      odd.map((f) => [f.cell, f.fix]),
      [["Site!D5", "=C5*1.6%"]],
    );
  } finally {
    m.free();
  }
});

test("a header with two rates accepts both", async () => {
  const m = await load((wb) =>
    annexure(
      wb,
      [
        { po: "PO-1", invoice: "INV-C0001", value: 1000, rate: "0.6" },
        { po: "PO-2", invoice: "INV-C0002", value: 2000, rate: "0.8" },
        { po: "PO-3", invoice: "INV-C0003", value: 3000, rate: "0.6" },
        { po: "", invoice: "", rate: "0.6" },
      ],
      "Commission 0.6/0.8%",
    ),
  );
  try {
    assert.deepEqual(
      auditWorkbook(m).filter((f) => /outlier/.test(f.kind)),
      [],
    );
  } finally {
    m.free();
  }
});

test("amounts in words read back to numbers and are written in the original's style", () => {
  assert.equal(
    wordsValue(
      "Rupees Three Lacs Twenty Five Thousand Eight Hundred Seventy Eight Only",
    ),
    325878,
  );
  assert.equal(
    wordsValue("Rupees One Crore Two Lakh Five Thousand and Fifty Paise Only"),
    10205000.5,
  );
  assert.equal(
    wordsValue("USD Twelve Thousand Three Hundred Forty-Five Only"),
    12345,
  );
  // Labels are not amounts.
  assert.equal(wordsValue("Three Months"), null);
  assert.equal(wordsValue("Total Invoice amount in words"), null);
  assert.equal(
    inWords(
      358953,
      "Rupees Three Lacs Twenty Five Thousand Eight Hundred Seventy Eight Only",
    ),
    "Rupees Three Lacs Fifty Eight Thousand Nine Hundred Fifty Three Only",
  );
  assert.equal(
    inWords(1012345, "USD Twelve Thousand Three Hundred Forty-Five Only"),
    "USD One Million Twelve Thousand Three Hundred Forty Five Only",
  );
  assert.equal(
    inWords(
      10205000,
      "Rupees One Crore Two Lakh Five Thousand and Fifty Paise Only",
    ),
    "Rupees One Crore Two Lakh Five Thousand Only",
  );
  // An amount in words needs a hundred or more; "Seven" alone is a label.
  for (const n of [100, 119, 1005, 99999, 100000, 2345678, 98765432])
    assert.equal(wordsValue(inWords(n, "Rupees One Lakh Only")), n);
});

function invoice(wb: ExcelJS.Workbook, words: string) {
  const ws = wb.addWorksheet("Invoice");
  ws.getCell("A3").value = "Site";
  ws.getCell("H3").value = 276168;
  ws.getCell("A4").value = "Total";
  ws.getCell("H4").value = { formula: "H3" };
  ws.getCell("J5").value = "Add: IGST@ 18%";
  ws.getCell("N5").value = { formula: "ROUND(H4*18%,0)" };
  ws.getCell("A6").value = words;
  ws.getCell("J6").value = "Total Amount after Tax:";
  ws.getCell("N6").value = { formula: "H4+N5" };
}

test("words left from an earlier total are found, with the words for this one", async () => {
  const stale = await load((wb) =>
    invoice(
      wb,
      "Rupees Three Lacs Fifty Eight Thousand Nine Hundred Fifty three only",
    ),
  );
  const right = await load((wb) =>
    invoice(
      wb,
      "Rupees Three Lacs Twenty Five Thousand Eight Hundred Seventy Eight Only",
    ),
  );
  try {
    const found = auditWorkbook(stale).filter(
      (f) => f.kind === "words-mismatch",
    );
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.equal(found[0].cell, "Invoice!A6");
    assert.equal(
      found[0].fix,
      "Rupees Three Lacs Twenty Five Thousand Eight Hundred Seventy Eight only",
    );
    assert.match(found[0].detail, /3,58,953/);
    assert.match(
      found[0].detail,
      /Total Amount after Tax \(Invoice!N6\) is 3,25,878/,
    );
    assert.deepEqual(
      auditWorkbook(right).filter((f) => f.kind === "words-mismatch"),
      [],
    );
  } finally {
    stale.free();
    right.free();
  }
});

test("an invoice already billed in another month with the same commission is found; part payments and recurring orders are not", async () => {
  const may = await load((wb) =>
    annexure(wb, [
      { po: "PO-100", invoice: "INV-M0001", value: 100000 },
      { po: "PO-100", invoice: "INV-M0002", value: 200000 },
      { po: "PO-200", invoice: "INV-M0003", value: 981461 },
      { po: "PO-300", invoice: "INV-M0004", value: 50000 },
    ]),
  );
  const july = await load((wb) =>
    annexure(wb, [
      // Billed in May too, for the same amount: counted twice?
      { po: "PO-200", invoice: "INV-M0003", value: 981461.88 },
      // A second part of an invoice paid in May: a different amount.
      { po: "PO-300", invoice: "INV-M0004", value: 12000 },
      { po: "PO-100", invoice: "INV-J0001", value: 300000 },
      { po: "PO-100", invoice: "INV-J0002", value: 400000 },
      { po: "PO-200", invoice: "INV-J0003", value: 500000 },
      { po: "PO-300", invoice: "INV-J0004", value: 600000 },
      { po: "PO-300", invoice: "INV-J0005", value: 700000 },
    ]),
  );
  try {
    const found = seenBefore(july, [{ name: "Bill for May", model: may }]);
    assert.deepEqual(
      found.map((f) => f.cell),
      ["Site!B4"],
      JSON.stringify(found),
    );
    assert.match(found[0].detail, /INV-M0003/);
    assert.match(found[0].detail, /Bill for May, at Site!B6/);
    assert.match(found[0].detail, /"Commission 1\.6%"/);
    // Nothing to compare with, nothing to say.
    assert.deepEqual(seenBefore(july, []), []);
  } finally {
    may.free();
    july.free();
  }
});

// Two months of a fictional bill: the same template, different entries.
function month(
  wb: ExcelJS.Workbook,
  m: {
    label: string;
    date: string;
    paid: string;
    number: string;
    words: string;
    rows: [string, number][];
  },
) {
  const site = wb.addWorksheet("Site");
  site.getCell("A1").value = "Annexure";
  site.getCell("D1").value = m.label;
  site.getCell("A2").value = "Order 4500012, Date: 12.12.2024";
  ["Invoice No", "Date", "Material value", "Commission 1.6%"].forEach(
    (label, i) => (site.getCell(3, i + 1).value = label),
  );
  m.rows.forEach(([invoice, value], i) => {
    site.getCell(4 + i, 1).value = invoice;
    site.getCell(4 + i, 2).value = m.paid;
    site.getCell(4 + i, 3).value = value;
  });
  for (let row = 4; row <= 8; row++)
    site.getCell(row, 4).value = { formula: `C${row}*1.6%` };
  site.getCell("A9").value = "Total";
  site.getCell("D9").value = { formula: "ROUND(SUM(D4:D8),0)" };
  const bill = wb.addWorksheet("Invoice");
  bill.getCell("A1").value = m.number;
  bill.getCell("A2").value = m.date;
  bill.getCell("A3").value = "Terms: payment within 15 days";
  bill.getCell("A5").value = m.words;
  bill.getCell("N5").value = { formula: "Site!D9" };
}

test("the next period's labels, entries and questions come from the workbook and last month's", async () => {
  const { nextPeriod } = await import("../server/next-period.js");
  const { mapWorkbook } = await import("../server/workbook-map.js");
  const june = await load((wb) =>
    month(wb, {
      label: "MONTH: JUNE'2026",
      date: "Invoice date: 01.07.26",
      paid: "23.06.26",
      number: "Invoice No: X-0007",
      words: "Rupees One Thousand Only",
      rows: [
        ["INV-J0001", 40000],
        ["INV-J0002", 22500],
      ],
    }),
  );
  const july = await load((wb) =>
    month(wb, {
      label: "MONTH: JULY'2026",
      date: "Invoice date: 01.08.26",
      paid: "23.07.26",
      number: "Invoice No: X-0010",
      words: "Rupees One Thousand Six Hundred Only",
      rows: [
        ["INV-K0001", 60000],
        ["INV-K0002", 40000],
      ],
    }),
  );
  try {
    const next = nextPeriod(july, mapWorkbook(july), {
      name: "June bill",
      model: june,
    });
    assert.deepEqual(
      next.labels.map((l) => [l.cell, l.next]),
      [
        ["Site!D1", "MONTH: AUGUST'2026"],
        ["Invoice!A2", "Invoice date: 01.09.26"],
      ],
    );
    // The order's date never moved, so it is not a period label.
    assert.ok(!next.labels.some((l) => l.cell === "Site!A2"));
    // Invoice numbers, dates and values change; the formulas in D stay.
    assert.deepEqual(next.entries, [{ range: "Site!A4:C8", typed: 6 }]);
    assert.deepEqual(
      next.changedLastTime.map((c) => [c.cell, !!c.amountInWords]),
      [
        ["Invoice!A1", false],
        ["Invoice!A5", true],
      ],
    );
    // Without last month, only month names are sure to be period labels.
    const alone = nextPeriod(july, mapWorkbook(july));
    assert.deepEqual(
      alone.labels.map((l) => l.cell),
      ["Site!D1"],
    );
    assert.deepEqual(alone.entries, []);
  } finally {
    june.free();
    july.free();
  }
});

test("period labels move on in their own style", async () => {
  const { advance } = await import("../server/next-period.js");
  assert.equal(advance("MONTH: DECEMBER'2026"), "MONTH: JANUARY'2027");
  assert.equal(advance("Invoice Period: Dec-26"), "Invoice Period: Jan-27");
  assert.equal(advance("Payroll for Sept 2026"), "Payroll for Oct 2026");
  assert.equal(advance("Invoice date: 31.01.2026"), "Invoice date: 28.02.2026");
  assert.equal(advance("Due 12/31/2026"), "Due 01/31/2027");
  assert.equal(advance("01.08.26"), null);
  assert.equal(advance("Maybe later"), null);
});

test("dates move the way the workbook writes them", async () => {
  const { advance, dateOrder } = await import("../server/next-period.js");
  // A date that can only be read one way decides.
  assert.equal(dateOrder(["Paid 03/28/2026", "Due 04/05/2026"]), "month-first");
  assert.equal(dateOrder(["Paid 28/03/2026", "Due 05/04/2026"]), "day-first");
  // Otherwise the part that moved since last period is the month.
  assert.equal(
    dateOrder(
      ["Invoice date: 04/01/2026"],
      [["Invoice date: 04/01/2026", "03/01/2026"]],
    ),
    "month-first",
  );
  assert.equal(
    advance("Invoice date: 04/01/2026", "month-first"),
    "Invoice date: 05/01/2026",
  );
  assert.equal(
    advance("Invoice date: 04/01/2026", "day-first"),
    "Invoice date: 04/02/2026",
  );
  assert.equal(advance("Report for Q4 2026"), "Report for Q1 2027");
});

// A payroll and a sales ledger, each beside last month's.
async function pair(build: (wb: ExcelJS.Workbook, month: 0 | 1) => void) {
  return [await load((wb) => build(wb, 0)), await load((wb) => build(wb, 1))];
}

test("a roster keeps its people and clears only what changed; a ledger clears every row", async () => {
  const { nextPeriod } = await import("../server/next-period.js");
  const { mapWorkbook } = await import("../server/workbook-map.js");
  const [june, july] = await pair((wb, month) => {
    const ws = wb.addWorksheet("Pay");
    ["Emp ID", "Name", "Basic", "Days", "HRA", "Total"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    for (let i = 0; i < 20; i++) {
      const row = i + 2;
      ws.getCell(row, 1).value = `E${1000 + i}`;
      ws.getCell(row, 2).value = `Person ${i}`;
      ws.getCell(row, 3).value = 30000 + i * 500;
      // Days worked change; one person's basic changed too.
      ws.getCell(row, 4).value = month ? 26 - (i % 3) : 22 + (i % 4);
      if (month && i === 5) ws.getCell(row, 3).value = 45000;
      ws.getCell(row, 5).value = { formula: `C${row}*40%` };
      // A row total, not the table's total.
      ws.getCell(row, 6).value = { formula: `SUM(C${row}:E${row})` };
    }
  });
  const [may, jun] = await pair((wb, month) => {
    const ws = wb.addWorksheet("Sales");
    ["Date", "Invoice", "Paid", "Amount"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    for (let i = 0; i < 30; i++) {
      ws.getCell(i + 2, 1).value = `2026-0${5 + month}-${10 + (i % 18)}`;
      ws.getCell(i + 2, 2).value = `S-${month}${1000 + i}`;
      ws.getCell(i + 2, 3).value = (i + month) % 7 ? "Yes" : "No";
      ws.getCell(i + 2, 4).value = 100 + i * (month + 1);
    }
  });
  try {
    const pay = nextPeriod(july, mapWorkbook(july), {
      name: "June",
      model: june,
    });
    // Days worked are entries; IDs, names and basic pay (one change in 20) stay.
    assert.deepEqual(pay.entries, [{ range: "Pay!D2:D21", typed: 20 }]);
    const sales = nextPeriod(jun, mapWorkbook(jun), {
      name: "May",
      model: may,
    });
    // New transactions: every typed column goes, Paid included, although
    // most of its Yes and No land on the same value as last month.
    assert.deepEqual(sales.entries, [{ range: "Sales!A2:D31", typed: 120 }]);
  } finally {
    for (const m of [june, july, may, jun]) m.free();
  }
});

test("rows pasted in again are found beside a running balance, many as one finding", async () => {
  const [april, may] = await pair((wb, month) => {
    const ws = wb.addWorksheet("Ledger");
    ["Voucher", "Amount", "Balance"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    for (let i = 0; i < 40; i++) {
      const row = i + 2;
      // Rows 2 to 6 of May are April's rows 2 to 6 again.
      const again = month === 1 && i < 5;
      ws.getCell(row, 1).value = again
        ? `JV-${5000 + i}`
        : `JV-${5000 + month * 100 + i}`;
      ws.getCell(row, 2).value = again ? 100 + i : 100 + i + month * 7;
      ws.getCell(row, 3).value = {
        formula: row === 2 ? "B2" : `C${row - 1}+B${row}`,
      };
    }
  });
  try {
    const found = seenBefore(may, [{ name: "April", model: april }]);
    assert.equal(found.length, 1);
    assert.equal(found[0].cells?.length, 5);
    assert.match(
      found[0].detail,
      /^5 entries in column A of Ledger are also in April/,
    );
  } finally {
    april.free();
    may.free();
  }
});

test("a list with one number column still has a header and a table", async () => {
  const { mapWorkbook } = await import("../server/workbook-map.js");
  const m = await load((wb) => {
    const ws = wb.addWorksheet("Visits");
    ["Date", "Doctor", "Fee", "Paid"].forEach(
      (h, i) => (ws.getCell(1, i + 1).value = h),
    );
    for (let r = 2; r <= 10; r++) {
      ws.getCell(r, 1).value = `2026-03-${r + 10}`;
      ws.getCell(r, 2).value = "Dr Rao";
      ws.getCell(r, 3).value = 500;
      ws.getCell(r, 4).value = "Yes";
    }
  });
  try {
    assert.equal(mapWorkbook(m).sheets[0].headerRow, 1);
  } finally {
    m.free();
  }
});

test("next month never offers to clear what a connected account brought", async () => {
  const { Model } = await import("../server/calculation.js");
  const { mergeLines } = await import("../server/sync.js");
  const { nextPeriod } = await import("../server/next-period.js");
  const { mapWorkbook } = await import("../server/workbook-map.js");
  type Line = Parameters<typeof mergeLines>[2][number];
  const at = (lineId: string, gross: number, day: string): Line => ({
    lineId,
    occurredAt: "",
    businessDate: day,
    reference: "",
    description: "Card payment",
    party: "",
    gross,
    fee: 0.3,
    net: gross - 0.3,
    tax: null,
    currency: "GBP",
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  });
  // One sheet a feed writes into, one the owner types themselves.
  const build = (lines: Line[], typed: string[][]) => {
    const m = new Model("w", "en", "UTC", "en");
    mergeLines(m, "Square", lines);
    m.newSheet();
    const sh = m.getWorksheetsProperties().length - 1;
    m.renameSheet(sh, "Expenses");
    ["Date", "Supplier", "Amount"].forEach((h, i) =>
      m.setUserInput(sh, 1, i + 1, h),
    );
    typed.forEach((row, r) =>
      row.forEach((v, c) => m.setUserInput(sh, r + 2, c + 1, v)),
    );
    return m;
  };
  const july = build(
    [at("p1", 10, "2026-07-02")],
    [
      ["02/07/2026", "Alder Supplies", "40"],
      ["09/07/2026", "Beck Print", "22"],
    ],
  );
  const august = build(
    [at("p1", 10, "2026-07-02"), at("p3", 14, "2026-08-02")],
    [
      ["03/08/2026", "Alder Supplies", "55"],
      ["11/08/2026", "Canal Paper", "31"],
    ],
  );

  const next = nextPeriod(august, mapWorkbook(august), {
    name: "July",
    model: july,
  });
  const ranges = next.entries.map((one) => one.range);
  // The feed has moved past those rows and will never send them again, so
  // clearing them would take them out of the books for good.
  assert.ok(
    !ranges.some((one) => one.startsWith("Square!")),
    `offered to clear a connected account's sheet: ${ranges.join(", ")}`,
  );
  // And the sheet the owner keeps by hand is still this period's entries,
  // which is the whole point of the feature.
  assert.deepEqual(ranges, ["Expenses!A2:C3"]);
  july.free();
  august.free();
});

test("a new version refuses to clear a connected account's lines", async () => {
  const { Model, encode } = await import("../server/calculation.js");
  const { mergeLines } = await import("../server/sync.js");
  const { planCopy } = await import("../server/workbook-copy.js");
  type Line = Parameters<typeof mergeLines>[2][number];
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [
    {
      lineId: "p1",
      occurredAt: "",
      businessDate: "2026-08-02",
      reference: "",
      description: "Card payment",
      party: "",
      gross: 14,
      fee: 0.3,
      net: 13.7,
      tax: null,
      currency: "GBP",
      settlementId: "",
      tender: "",
      status: "",
      rest: {},
    } satisfies Line,
  ]);
  m.newSheet();
  const sh = m.getWorksheetsProperties().length - 1;
  m.renameSheet(sh, "Expenses");
  ["Date", "Supplier", "Amount"].forEach((h, i) =>
    m.setUserInput(sh, 1, i + 1, h),
  );
  m.setUserInput(sh, 2, 1, "03/08/2026");
  m.setUserInput(sh, 2, 2, "Alder Supplies");
  m.setUserInput(sh, 2, 3, "55");
  const bytes = encode(m);
  m.free();

  assert.throws(
    () =>
      planCopy(bytes, {
        name: "September",
        changes: [],
        clear: ["Square!A2:N9"],
      }),
    /filled by a connected account/,
  );
  // The sheets the owner keeps by hand still clear exactly as before.
  const made = planCopy(bytes, {
    name: "September",
    changes: [],
    clear: ["Expenses!A2:C9"],
  });
  assert.equal(made.cleared, 3);
});

/** A workbook with one sheet a feed fills and one the owner keeps. */
async function fedAndTyped() {
  const { Model, encode } = await import("../server/calculation.js");
  const { mergeLines, feedIdColumn } = await import("../server/sync.js");
  type Line = Parameters<typeof mergeLines>[2][number];
  const at = (lineId: string, gross: number, day: string): Line => ({
    lineId,
    occurredAt: "",
    businessDate: day,
    reference: "",
    description: "  card payment  ",
    party: "",
    gross,
    fee: 0.3,
    net: gross - 0.3,
    tax: null,
    currency: "GBP",
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  });
  const m = new Model("w", "en", "UTC", "en");
  // The same amount twice in an afternoon, which is ordinary in a shop.
  mergeLines(m, "Square", [
    at("pay_ABC1", 14, "2026-08-02"),
    at("pay_ABC2", 14, "2026-08-02"),
  ]);
  m.newSheet();
  const sh = m.getWorksheetsProperties().length - 1;
  m.renameSheet(sh, "Expenses");
  ["Date", "Supplier", "Amount"].forEach((h, i) =>
    m.setUserInput(sh, 1, i + 1, h),
  );
  m.setUserInput(sh, 2, 1, "03/08/2026");
  m.setUserInput(sh, 2, 2, "  Alder Supplies  ");
  m.setUserInput(sh, 2, 3, "55");
  const square = m
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Square");
  const { columnName } = await import("../server/calculation.js");
  const idLetter = columnName(feedIdColumn(m, square));
  const bytes = encode(m);
  m.free();
  return { bytes, idLetter };
}

test("tidying leaves a feed's own ids exactly as the provider wrote them", async () => {
  const { planCleanup } = await import("../server/sheet-cleanup.js");
  const { bytes, idLetter } = await fedAndTyped();
  const step = (range: string) => ({
    title: "Tidy",
    steps: [
      { range, what: "lower" as const, separator: "", into: "", parts: 2 },
    ],
  });
  // Recasing an id means the next run recognises none of them and brings
  // every line it has ever sent again, as new.
  assert.throws(
    () => planCleanup(bytes, step(`Square!${idLetter}2:${idLetter}9`)),
    /have to stay exactly as it wrote them/,
  );
  // Other columns on the same sheet, and other sheets, tidy as before.
  assert.ok(planCleanup(bytes, step("Square!D2:D9")).steps.length);
  assert.ok(planCleanup(bytes, step("Expenses!B2:B9")).steps.length);
});

test("rows a feed brought are not a proposal's to take away", async () => {
  const { planStructure } = await import("../server/sheet-structure.js");
  const { bytes, idLetter } = await fedAndTyped();
  const plan = (over: Record<string, unknown>) => ({
    title: "Tidy",
    inserts: [],
    deletes: [],
    remove_duplicates: [],
    ...over,
  });
  assert.throws(
    () =>
      planStructure(
        bytes,
        plan({
          deletes: [{ sheet: "Square", what: "rows", at: "2", count: 2 }],
        }),
      ),
    /will not send them again/,
  );
  assert.throws(
    () =>
      planStructure(
        bytes,
        plan({
          deletes: [
            { sheet: "Square", what: "columns", at: idLetter, count: 1 },
          ],
        }),
      ),
    /cannot tell a line already here from a new one/,
  );
  // Two takings of the same amount on the same day are two takings.
  assert.throws(
    () =>
      planStructure(
        bytes,
        plan({
          remove_duplicates: [{ range: "Square!A2:N9", columns: [] }],
        }),
      ),
    /two things that happened/,
  );
  // And the owner's own sheet is untouched by any of this.
  assert.ok(
    planStructure(
      bytes,
      plan({
        deletes: [{ sheet: "Expenses", what: "rows", at: "2", count: 1 }],
      }),
    ).preview,
  );
});

test("an edit or a fill cannot be written over a feed's own ids", async () => {
  const { planEdits } = await import("../server/sheet-tools.js");
  const { bytes, idLetter } = await fedAndTyped();
  assert.throws(
    () =>
      planEdits(bytes, {
        title: "Fix",
        changes: [{ cell: `Square!${idLetter}2`, content: "pay_abc1" }],
        fills: [],
        new_sheets: [],
      }),
    /every line it has ever sent again, as new/,
  );
  assert.throws(
    () =>
      planEdits(bytes, {
        title: "Fix",
        changes: [],
        fills: [
          {
            range: `Square!${idLetter}2:${idLetter}9`,
            formula: "=LOWER(A2)",
          },
        ],
        new_sheets: [],
      }),
    /every line it has ever sent again, as new/,
  );
  // Any other cell on that sheet still edits, and so does another sheet.
  assert.ok(
    planEdits(bytes, {
      title: "Fix",
      changes: [{ cell: "Square!E2", content: "Card payment" }],
      fills: [],
      new_sheets: [],
    }).preview,
  );
  assert.ok(
    planEdits(bytes, {
      title: "Fix",
      changes: [{ cell: "Expenses!B2", content: "Alder Supplies" }],
      fills: [],
      new_sheets: [],
    }).preview,
  );
});
