import { test } from "node:test";
import assert from "node:assert/strict";
import {
  intakeDelimited,
  intakeOfx,
  isStatement,
  readDelimited,
} from "../server/intake.js";

test("a delimited file is read as its format, quotes and all", () => {
  const rows = readDelimited(
    'name;amount;note\n"Smith, John";1.234,56;"said ""yes"" twice"\n"Multi\nline";10,00;plain\n',
  );
  assert.deepEqual(rows[0], ["name", "amount", "note"]);
  assert.deepEqual(rows[1], ["Smith, John", "1.234,56", 'said "yes" twice']);
  // A newline inside quotes belongs to the field, not the file.
  assert.equal(rows[2][0], "Multi\nline");
  assert.equal(rows.length, 3);
});

test("a Square export lands as a workbook that can add itself up", () => {
  const csv = [
    "Date,Time,Gross Sales,Tax,Tip,Fees,Net Total,Transaction ID,Card Brand,Deposit ID,Loyalty Tier",
    '15/04/2026,09:12:00,"$1,200.00",$60.00,$100.00,-$37.80,"$1,322.20",sq-1,Visa,dep-9,gold',
    "16/04/2026,13:40:00,$80.00,$4.00,$0.00,-$2.62,$81.38,sq-2,Amex,dep-9,silver",
    "17/04/2026,18:05:00,$50.00,$2.50,$5.00,-$1.75,$55.75,sq-3,Visa,dep-9,gold",
  ].join("\n");
  const { model, intake } = intakeDelimited(csv, "transactions-2026-04.csv");
  try {
    assert.equal(intake.provider, "Square");
    assert.equal(intake.report, "Transactions");
    assert.equal(intake.rows, 3);
    assert.equal(intake.sheet, "Square Transactions");
    // The dates are real dates, which this engine only accepts one way.
    assert.equal(model.getCellType(0, 2, 1), 1);
    assert.equal(model.getFormattedCellValue(0, 2, 1), "2026-04-15");
    // The money is numbers, so the workbook can total it: 1200 + 80 + 50.
    model.setUserInput(0, 6, 3, "=SUM(C2:C4)");
    model.setUserInput(0, 7, 3, "=SUM(F2:F4)");
    model.evaluate();
    assert.equal(model.getFormattedCellValue(0, 6, 3), "1,330.00");
    // Fees keep the sign Square gave them.
    assert.equal(model.getFormattedCellValue(0, 7, 3), "-42.17");
    // The column no profile claimed is still there, as it came.
    assert.equal(model.getFormattedCellValue(0, 1, 11), "Loyalty Tier");
    assert.equal(model.getFormattedCellValue(0, 2, 11), "gold");
    assert.deepEqual(intake.unclaimed, ["Loyalty Tier"]);
  } finally {
    model.free();
  }
});

test("European numbers and codes with leading zeros survive the landing", () => {
  const csv = [
    "Buchungstag;Beschreibung;Betrag;Konto",
    "03.04.2026;Miete;-1.234,56;00456",
    "15.04.2026;Einnahme;119,90;00456",
  ].join("\n");
  const { model, intake } = intakeDelimited(csv, "umsatz.csv");
  try {
    // Nothing claims German headers, so it says so rather than guessing.
    assert.equal(intake.provider, "Unknown");
    assert.ok(intake.notes.some((note) => note.includes("No profile matched")));
    // 1.234,56 is a thousand two hundred, not one point two.
    model.setUserInput(0, 5, 3, "=SUM(C2:C3)");
    model.evaluate();
    // No currency sign in this column, so it lands as plain numbers.
    assert.equal(model.getFormattedCellValue(0, 5, 3), "-1114.66");
    // The account code keeps its zeros instead of becoming 456.
    assert.equal(model.getFormattedCellValue(0, 2, 4), "00456");
    assert.equal(model.getCellType(0, 2, 4), 2);
    // 03.04.2026 is April the third: the 15th in the column settles it.
    assert.equal(model.getFormattedCellValue(0, 2, 1), "2026-04-03");
  } finally {
    model.free();
  }
});

test("a value that looks like a formula is landed as text, not run", () => {
  const csv = "Name,Note\nAlpha,=1+1\nBeta,+SUM(A1)\n";
  const { model } = intakeDelimited(csv, "notes.csv");
  try {
    assert.equal(model.getCellContent(0, 2, 2), "'=1+1");
    assert.equal(model.getFormattedCellValue(0, 2, 2), "=1+1");
    assert.equal(model.getFormattedCellValue(0, 3, 2), "+SUM(A1)");
  } finally {
    model.free();
  }
});

test("a bank statement lands with a sheet per account and its own total", () => {
  const ofx = `OFXHEADER:100
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>Meadow Bank</FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><ACCTID>****4412<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260401<DTEND>20260430
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260403<TRNAMT>1452.30<FITID>a1<NAME>SQUARE INC DEPOSIT</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260405<TRNAMT>-89.99<FITID>a2<NAME>FLOW SERVICES<CHECKNUM>1043</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>5162.31<DTASOF>20260430</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  assert.equal(isStatement("export.qfx", ""), true);
  assert.equal(isStatement("export.csv", ofx), true);
  assert.equal(isStatement("export.csv", "a,b\n1,2"), false);
  const { model, intake } = intakeOfx(ofx, "statement.qfx");
  try {
    assert.equal(intake.provider, "Meadow Bank");
    // A sheet name cannot hold an asterisk, so the mask loses its stars.
    assert.equal(intake.sheet, "CHECKING 4412");
    assert.equal(intake.rows, 2);
    assert.equal(model.getFormattedCellValue(0, 2, 1), "2026-04-03");
    assert.equal(model.getFormattedCellValue(0, 2, 2), "SQUARE INC DEPOSIT");
    assert.equal(model.getFormattedCellValue(0, 3, 5), "1043");
    // The sheet totals itself, so the statement can be tied to the books.
    assert.equal(model.getCellContent(0, 4, 6), "=SUM(F2:F3)");
    assert.equal(model.getFormattedCellValue(0, 4, 6), "1,362.31");
    assert.equal(model.getFormattedCellValue(0, 5, 6), "5,162.31");
    assert.ok(
      intake.notes.some((note) => note.includes("2026-04-01 to 2026-04-30")),
    );
  } finally {
    model.free();
  }
});
