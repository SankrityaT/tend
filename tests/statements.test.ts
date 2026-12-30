import { test } from "node:test";
import assert from "node:assert/strict";
import { ofxDate, readOfx, tiesOut } from "../server/statements.js";

/** OFX as banks actually write it: SGML, tags opened and never closed. */
const sgml = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS>
<DTSERVER>20260416120000<LANGUAGE>ENG
<FI><ORG>Meadow Bank<FID>1001</FI>
</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM><BANKID>121000248<ACCTID>****4412<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260401<DTEND>20260430
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260403120000.000[-5:EST]<TRNAMT>1452.30<FITID>2026040301<NAME>SQUARE INC DEPOSIT<MEMO>Square payout 3 Apr</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260405120000.000[-5:EST]<TRNAMT>-89.99<FITID>2026040502<NAME>FLOW SERVICES<MEMO>Invoice F221 &amp; supplies<CHECKNUM>1043</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260412120000.000[-5:EST]<TRNAMT>-1200.00<FITID>2026041203<NAME>RENT</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>5162.31<DTASOF>20260430120000</LEDGERBAL>
</STMTRS>
</STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

test("a bank's own OFX is read, tags unclosed and all", () => {
  const read = readOfx(sgml);
  assert.equal(read.format, "ofx-sgml");
  assert.equal(read.statements.length, 1);
  const statement = read.statements[0];
  assert.equal(statement.institution, "Meadow Bank");
  assert.equal(statement.account, "****4412");
  assert.equal(statement.accountType, "CHECKING");
  assert.equal(statement.currency, "USD");
  assert.equal(statement.from, "2026-04-01");
  assert.equal(statement.to, "2026-04-30");
  assert.equal(statement.balance, 5162.31);
  assert.equal(statement.balanceAt, "2026-04-30");
  assert.equal(statement.lines.length, 3);
  // Money in is positive and money out negative, as the bank wrote them.
  assert.deepEqual(
    statement.lines.map((line) => [line.posted, line.amount, line.description]),
    [
      ["2026-04-03", 1452.3, "SQUARE INC DEPOSIT"],
      ["2026-04-05", -89.99, "FLOW SERVICES"],
      ["2026-04-12", -1200, "RENT"],
    ],
  );
  // The id the bank gives each entry, which is what stops it being taken
  // in twice, and the escaped text put back as it was written.
  assert.equal(statement.lines[0].id, "2026040301");
  assert.equal(statement.lines[1].memo, "Invoice F221 & supplies");
  assert.equal(statement.lines[1].cheque, "1043");
  assert.equal(statement.lines[2].memo, "");
});

test("the newer XML form of the same file reads the same way", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="211"?>
<OFX>
  <BANKMSGSRSV1><STMTTRNRS><STMTRS>
    <CURDEF>GBP</CURDEF>
    <BANKACCTFROM><BANKID>203045</BANKID><ACCTID>12345678</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
    <BANKTRANLIST>
      <DTSTART>20260401</DTSTART><DTEND>20260430</DTEND>
      <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260409</DTPOSTED><TRNAMT>250.00</TRNAMT><FITID>x1</FITID><NAME>STRIPE PAYOUT</NAME></STMTTRN>
    </BANKTRANLIST>
    <LEDGERBAL><BALAMT>250.00</BALAMT><DTASOF>20260430</DTASOF></LEDGERBAL>
  </STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;
  const read = readOfx(xml);
  assert.equal(read.format, "ofx-xml");
  assert.equal(read.statements[0].currency, "GBP");
  assert.equal(read.statements[0].lines[0].amount, 250);
  assert.equal(read.statements[0].lines[0].description, "STRIPE PAYOUT");
});

test("a file holding two accounts keeps both, and says so", () => {
  const two = sgml.replace(
    "</STMTTRNRS></BANKMSGSRSV1>",
    `</STMTTRNRS><STMTTRNRS><STMTRS>
<CURDEF>USD
<BANKACCTFROM><ACCTID>****9987<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260401<DTEND>20260430
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260430<TRNAMT>10.01<FITID>s1<NAME>INTEREST</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>3010.01<DTASOF>20260430</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>`,
  );
  const read = readOfx(two);
  assert.equal(read.statements.length, 2);
  assert.deepEqual(
    read.statements.map((s) => s.account),
    ["****4412", "****9987"],
  );
  assert.equal(read.statements[1].lines[0].amount, 10.01);
  assert.ok(read.notes.some((note) => note.includes("2 accounts in one file")));
});

test("a statement is checked against the balance the bank states", () => {
  const statement = readOfx(sgml).statements[0];
  // 1452.30 - 89.99 - 1200.00 = 162.31, from an opening of 5000.
  const right = tiesOut(statement, 5000);
  assert.equal(right.ok, true);
  assert.match(right.says, /5000 to 5162\.31, which ties out/);
  const wrong = tiesOut(statement, 4900);
  assert.equal(wrong.ok, false);
  assert.match(wrong.says, /comes to 5062\.31.*out by 100/);
  // With nothing to compare against it says that, rather than guessing.
  const alone = tiesOut(statement, null);
  assert.equal(alone.ok, true);
  assert.match(alone.says, /previous closing balance/);
});

test("what is not an OFX file is refused, and dates that cannot be are empty", () => {
  assert.throws(
    () => readOfx("Date,Amount\n2026-04-01,100"),
    /not an OFX file/,
  );
  assert.throws(
    () => readOfx("<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>"),
    /holds no statement/,
  );
  assert.equal(ofxDate("20260415120000.000[-5:EST]"), "2026-04-15");
  assert.equal(ofxDate("20260415"), "2026-04-15");
  assert.equal(ofxDate("20261345"), "");
  assert.equal(ofxDate("not a date"), "");
});
