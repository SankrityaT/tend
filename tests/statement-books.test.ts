import test from "node:test";
import assert from "node:assert/strict";
import { intakeDelimited, intakeOfx } from "../server/intake.js";
import { decode, encode } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import {
  looksLikeBank,
  readFeedSheet,
  recordDecision,
  reconcile,
} from "../server/reconcile.js";
import { monthSummary } from "../server/month.js";
import { readyToClose } from "../server/closing.js";
import { planTieOut } from "../server/tie-out.js";
import type { Feedline } from "../server/feeds.js";

/**
 * A bank statement brought in as a file, which is the only way in for a
 * bank nobody can reach by API and the way most people will start.
 *
 * The reconciling used to look for the one heading the feeds write, so
 * the product's own statement importer produced sheets it could not see,
 * and told the owner there was nothing here that reads like a bank.
 */

const OFX = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>GBP
<BANKACCTFROM><BANKID>203045<ACCTID>12345678<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260813120000[0:GMT]<TRNAMT>1311.00<FITID>t1<NAME>STRIPE PAYMENTS</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260814120000[0:GMT]<TRNAMT>-800.00<FITID>t2<NAME>RENT ALDER COURT</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260822120000[0:GMT]<TRNAMT>240.00<FITID>t3<NAME>TRANSFER FROM J OKORO</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const deposit: Feedline = {
  lineId: "po_1",
  occurredAt: "",
  businessDate: "2026-08-12",
  reference: "",
  description: "Stripe payout",
  party: "",
  gross: 1311,
  fee: 0,
  net: 1311,
  tax: null,
  currency: "GBP",
  settlementId: "po_1",
  tender: "",
  status: "",
  rest: {},
};

/** The statement as a workbook, with a deposit that should tie to it. */
function books() {
  const landed = intakeOfx(OFX, "statement.ofx");
  const bytes = encode(landed.model);
  landed.model.free();
  const m = decode(bytes);
  mergeLines(m, "Stripe", [deposit]);
  return m;
}

test("a statement brought in as a file is a bank", () => {
  const m = books();
  const bank = looksLikeBank(m);
  assert.deepEqual(bank, ["CHECKING 12345678"]);
  const rows = readFeedSheet(m, bank[0]);
  assert.equal(rows.length, 3, "every entry on it");
  assert.equal(rows[0].date, "2026-08-13", "the day the bank posted it");
  assert.equal(rows[0].net, 1311, "what moved, as the bank signed it");
  assert.equal(rows[1].net, -800, "and money out is money out");
  assert.equal(
    rows[0].currency,
    "GBP",
    "the file said what money it was in, so the sheet does too",
  );
  m.free();
});

test("a deposit ties to a statement entry the same as to a feed", () => {
  const m = books();
  const bank = looksLikeBank(m);
  const out = reconcile(m, { bank, since: "2026-08-01", until: "2026-08-31" });
  assert.equal(out.ties.length, 1);
  assert.equal(out.ties[0].confidence, "certain");
  assert.equal(out.ties[0].bank?.description, "STRIPE PAYMENTS");
  assert.equal(
    out.arrivedUnexplained.length,
    1,
    "and the transfer nobody explained is still nobody's deposit",
  );
  m.free();
});

test("what arrived on a statement can be decided, and it sticks", () => {
  const m = books();
  const bank = looksLikeBank(m);
  const out = reconcile(m, { bank, since: "2026-08-01", until: "2026-08-31" });
  const row = out.arrivedUnexplained[0].row;
  recordDecision(m, bank[0], row, "J Okoro paying invoice 41 direct");
  const after = reconcile(m, {
    bank,
    since: "2026-08-01",
    until: "2026-08-31",
  });
  assert.equal(after.arrivedUnexplained.length, 0, "said once is enough");
  m.free();
});

test("a month over a statement adds up, with the unit on it", () => {
  const m = books();
  const bank = looksLikeBank(m);
  const came = monthSummary(m, "2026-08", { bank });
  assert.equal(came.currency, "GBP");
  assert.equal(came.bank!.net, 751, "1311 in, 800 out, 240 in");
  assert.match(came.says.join(" "), /took in £1551 and paid out £800/);
  m.free();
});

test("a month over a statement can be judged ready", () => {
  const m = books();
  const bank = looksLikeBank(m);
  const ready = readyToClose(m, "2026-08", { bank });
  assert.ok(Array.isArray(ready.outstanding), "it gets as far as an answer");
  assert.ok(
    !ready.said.join(" ").includes("nothing that reads like a bank"),
    "it is not turned away at the door",
  );
  m.free();
});

test("a list that happens to have an Id column is not money", () => {
  const m = books();
  // A sheet somebody made for something else entirely.
  m.newSheet();
  const sheet = m.getWorksheetsProperties().length - 1;
  m.renameSheet(sheet, "Staff");
  ["Id", "Name", "Role"].forEach((h, i) => m.setUserInput(sheet, 1, i + 1, h));
  ["p1", "Sam Okafor", "Front"].forEach((v, i) =>
    m.setUserInput(sheet, 2, i + 1, v),
  );
  assert.ok(
    !looksLikeBank(m).includes("Staff"),
    "a day and an amount are what make a sheet money",
  );
  assert.deepEqual(readFeedSheet(m, "Staff"), []);
  m.free();
});

/* --------------------- a bank's own CSV download ---------------------- */

const csvBooks = (csv: string) => {
  const landed = intakeDelimited(csv, "bank.csv");
  const bytes = encode(landed.model);
  landed.model.free();
  return decode(bytes);
};

test("a bank CSV is a bank, whatever that bank calls its id column", () => {
  for (const [what, csv] of [
    [
      "a transaction id",
      `Date,Description,Amount,Balance,Transaction ID
13/08/2026,STRIPE PAYMENTS,1311.00,1511.00,t1
14/08/2026,RENT ALDER COURT,-800.00,711.00,t2`,
    ],
    [
      "a reference",
      `Date,Description,Amount,Reference
13/08/2026,STRIPE PAYMENTS,1311.00,BGC1234
14/08/2026,RENT ALDER COURT,-800.00,DD5678`,
    ],
  ] as const) {
    const m = csvBooks(csv);
    const bank = looksLikeBank(m);
    assert.equal(bank.length, 1, `${what} is read as a bank`);
    const rows = readFeedSheet(m, bank[0]);
    assert.equal(rows.length, 2, what);
    assert.equal(rows[0].date, "2026-08-13", "read as the day it says");
    assert.equal(rows[0].net, 1311);
    m.free();
  }
});

test("a sheet with no way to tell one line from another is left alone", () => {
  const m = csvBooks(`Date,Description,Amount,Balance
13/08/2026,STRIPE PAYMENTS,1311.00,1511.00
14/08/2026,RENT ALDER COURT,-800.00,711.00`);
  assert.deepEqual(
    looksLikeBank(m),
    [],
    "said once is enough needs somewhere to say it about",
  );
  m.free();
});

test("being turned away says what would let it in", () => {
  const m = csvBooks(`Date,Description,Amount
13/08/2026,STRIPE PAYMENTS,1311.00`);
  assert.throws(
    () => readyToClose(m, "2026-08", { bank: [] }),
    /a column telling one line from another/,
  );
  m.free();
});

test("a month of nothing but money coming in is still a bank", () => {
  // Two credits and no debits, on a sheet named after the account, which
  // is what a statement file states and what the importer uses.
  const landed = intakeOfx(
    OFX.replace(
      "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260814120000[0:GMT]<TRNAMT>-800.00<FITID>t2<NAME>RENT ALDER COURT</STMTTRN>\n",
      "",
    ),
    "statement.ofx",
  );
  const bytes = encode(landed.model);
  landed.model.free();
  const m = decode(bytes);
  assert.deepEqual(
    looksLikeBank(m),
    ["CHECKING 12345678"],
    "money only ever arriving is an ordinary month",
  );
  m.free();
});

test("the filed sheet points at a statement sheet whose name has a space", () => {
  const m = books();
  const bank = looksLikeBank(m);
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "",
    bank,
    from: [],
    place: "Tie out 2026-08",
    period: "2026-08",
    by: "Morgan Reyes",
    on: "2026-09-02",
  });
  const out = decode(made.preview);
  const sheet = out
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Tie out 2026-08");
  const formula = out.getCellContent(sheet, 5, 6);
  assert.equal(
    formula,
    "='CHECKING 12345678'!F2",
    "a name with a space in it has to be quoted or it is not a reference",
  );
  assert.equal(
    out.getFormattedCellValue(sheet, 5, 6),
    "1,311.00",
    "and it has to actually come to something",
  );
  out.free();
});

test("a file carrying two accounts gives two banks, each in its own money", () => {
  const two = `OFXHEADER:100
<OFX><BANKMSGSRSV1>
<STMTTRNRS><STMTRS>
<CURDEF>GBP
<BANKACCTFROM><BANKID>203045<ACCTID>12345678<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260813120000[0:GMT]<TRNAMT>1311.00<FITID>a1<NAME>STRIPE PAYMENTS</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS>
<STMTTRNRS><STMTRS>
<CURDEF>EUR
<BANKACCTFROM><BANKID>203045<ACCTID>99887766<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260815120000[0:GMT]<TRNAMT>260.00<FITID>b1<NAME>INTEREST</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS>
</BANKMSGSRSV1></OFX>`;
  const landed = intakeOfx(two, "statement.ofx");
  const bytes = encode(landed.model);
  landed.model.free();
  const m = decode(bytes);
  const bank = looksLikeBank(m);
  assert.deepEqual(bank.sort(), ["CHECKING 12345678", "SAVINGS 99887766"]);
  assert.equal(readFeedSheet(m, "CHECKING 12345678")[0].currency, "GBP");
  assert.equal(
    readFeedSheet(m, "SAVINGS 99887766")[0].currency,
    "EUR",
    "each account says what money it is in, not the first one's",
  );
  // And the two are not added together.
  const came = monthSummary(m, "2026-08", { bank });
  assert.equal(came.currency, "GBP");
  assert.equal(came.bank!.in.total, 1311);
  assert.equal(came.alongside.length, 1);
  assert.equal(came.alongside[0].currency, "EUR");
  assert.equal(came.alongside[0].bank!.in.total, 260);
  m.free();
});

test("a statement joins the workbook that is open rather than replacing it", async () => {
  const { graftSheets } = await import("../server/files.js");
  const { Model } = await import("../server/calculation.js");
  const { mergeLines } = await import("../server/sync.js");

  // What the owner already has: a till feeding a sheet.
  const mine = new Model("Books", "en", "UTC", "en");
  mergeLines(mine, "Square", [
    {
      lineId: "po_1",
      occurredAt: "",
      businessDate: "2026-08-12",
      reference: "",
      description: "Stripe payout",
      party: "",
      gross: 1311,
      fee: 0,
      net: 1311,
      tax: null,
      currency: "GBP",
      settlementId: "po_1",
      tender: "",
      status: "",
      rest: {},
    },
  ]);
  // And the statement they have just brought in.
  const landed = intakeOfx(OFX, "statement.ofx");

  const added = graftSheets(mine, landed.model);
  landed.model.free();
  assert.deepEqual(added, ["CHECKING 12345678"]);

  // Both are there, and the two can now be tied to each other, which is
  // the only reason anybody brought the statement in.
  const names = mine.getWorksheetsProperties().map((one) => one.name);
  assert.ok(names.includes("Square"), `sheets were ${names.join(", ")}`);
  assert.ok(names.includes("CHECKING 12345678"));
  const bank = looksLikeBank(mine);
  assert.deepEqual(bank, ["CHECKING 12345678"]);
  const out = reconcile(mine, {
    bank,
    since: "2026-08-01",
    until: "2026-08-31",
  });
  assert.equal(out.ties.length, 1);
  assert.equal(out.ties[0].confidence, "certain");
  // And the figures on it read as money, not as text.
  const rows = readFeedSheet(mine, bank[0]);
  assert.equal(rows[0].net, 1311);
  assert.equal(rows[0].currency, "GBP");
  mine.free();
});

test("a second statement does not land on top of the first", async () => {
  const { graftSheets } = await import("../server/files.js");
  const { Model } = await import("../server/calculation.js");
  const mine = new Model("Books", "en", "UTC", "en");
  const once = intakeOfx(OFX, "august.ofx");
  assert.deepEqual(graftSheets(mine, once.model), ["CHECKING 12345678"]);
  once.model.free();
  const twice = intakeOfx(OFX, "september.ofx");
  assert.deepEqual(graftSheets(mine, twice.model), ["CHECKING 12345678 2"]);
  twice.model.free();
  assert.equal(
    mine
      .getWorksheetsProperties()
      .filter((one) => one.name.includes("CHECKING")).length,
    2,
    "the first month is still there",
  );
  mine.free();
});

test("a statement landing in a signed month is drift with a name on it", async () => {
  const { newState } = await import("../server/domain.js");
  const { graftSheets } = await import("../server/files.js");
  const { Model } = await import("../server/calculation.js");
  const { mergeLines } = await import("../server/sync.js");
  const { closeOn, notingDrift, signOff } =
    await import("../server/closing.js");

  const s = newState();
  const m = new Model("Books", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    {
      lineId: "b0",
      occurredAt: "",
      businessDate: "2026-08-05",
      reference: "",
      description: "OPENING",
      party: "",
      gross: 100,
      fee: null,
      net: 100,
      tax: null,
      currency: "GBP",
      settlementId: "",
      tender: "",
      status: "",
      rest: {},
    },
  ]);
  s.importedWorkbook = encode(m);
  m.free();
  signOff(s, "2026-08", { bank: ["Bank"] }, "Morgan Reyes", "2026-09-02");
  assert.ok(closeOn(s, "2026-08"), "August is signed");

  // The statement arrives afterwards, covering the month that was signed.
  const landed = intakeOfx(OFX, "august.ofx");
  notingDrift(s, "brought in august.ofx", "Sam Okafor", "2026-09-03", () => {
    const into = decode(s.importedWorkbook!);
    graftSheets(into, landed.model);
    s.importedWorkbook = encode(into);
    into.free();
  });
  landed.model.free();

  const close = closeOn(s, "2026-08")!;
  assert.equal(close.touches?.length, 1, "the month is marked as moved");
  assert.equal(close.touches![0].by, "Sam Okafor");
  assert.match(close.touches![0].what, /brought in august\.ofx/);
});
