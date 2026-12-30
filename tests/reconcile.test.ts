import test from "node:test";
import assert from "node:assert/strict";
import { Model, decode, encode } from "../server/calculation.js";
import { ID_HEADING, mergeLines } from "../server/sync.js";
import {
  aboutWhen,
  readFeedSheet,
  recordDecision,
  reconcile,
} from "../server/reconcile.js";
import { planTieOut } from "../server/tie-out.js";
import type { Feedline } from "../server/feeds.js";

/**
 * A wrong match is worse than no match, because it silently explains away
 * the very discrepancy that was trying to tell somebody something. So
 * most of what is checked here is not that matches are found, but that
 * they are graded honestly and that nothing is asserted which is only
 * guessed.
 */

const line = (over: Partial<Feedline> & { lineId: string }): Feedline => ({
  occurredAt: "",
  businessDate: "",
  reference: "",
  description: "",
  party: "",
  gross: null,
  fee: null,
  net: null,
  tax: null,
  currency: "GBP",
  settlementId: "",
  tender: "",
  status: "",
  rest: {},
  ...over,
});

/** A sale the processor later says went out in a given deposit. */
const sale = (id: string, amount: number, date: string, into = "") =>
  line({
    lineId: id,
    businessDate: date,
    description: "Card payment",
    gross: amount,
    net: amount,
    settlementId: into,
  });

/** A deposit: it names itself as what it settles into. */
const deposit = (id: string, amount: number, date: string) =>
  line({
    lineId: id,
    businessDate: date,
    description: "Square deposit",
    gross: amount,
    net: amount,
    settlementId: id,
  });

/** A line as the bank posted it. */
const bank = (id: string, amount: number, date: string, what = "SQUARE INC") =>
  line({
    lineId: id,
    businessDate: date,
    description: what,
    gross: amount,
    net: amount,
  });

/** A workbook with a bank sheet and a takings sheet. */
function books(bankLines: Feedline[], ourLines: Feedline[]) {
  const m = new Model("w", "en", "UTC", "en");
  if (bankLines.length) mergeLines(m, "Bank", bankLines);
  if (ourLines.length) mergeLines(m, "Square", ourLines);
  return m;
}

test("a sheet of feed lines reads back as the lines that went in", () => {
  const m = books([], [deposit("po_1", 1359, "2026-04-17")]);
  const rows = readFeedSheet(m, "Square");
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { id: rows[0].id, date: rows[0].date, net: rows[0].net },
    { id: "po_1", date: "2026-04-17", net: 1359 },
  );
  assert.equal(rows[0].settlesInto, "po_1");
  m.free();
});

test("a sheet that is not one of ours is not read as one", () => {
  const m = new Model("w", "en", "UTC", "en");
  m.setUserInput(0, 1, 1, "Date");
  m.setUserInput(0, 1, 2, "Amount");
  m.setUserInput(0, 2, 1, "2026-04-17");
  m.evaluate();
  assert.deepEqual(
    readFeedSheet(m, m.getWorksheetsProperties()[0].name),
    [],
    "without the id column there is nothing to reconcile by",
  );
  m.free();
});

test("a deposit with one possible bank line ties, and the sales behind it are counted", () => {
  const m = books(
    [bank("b1", 1359, "2026-04-17"), bank("b2", -220, "2026-04-17", "RENT")],
    [
      deposit("po_7", 1359, "2026-04-16"),
      sale("pay_1", 900, "2026-04-15", "po_7"),
      sale("pay_2", 459, "2026-04-15", "po_7"),
    ],
  );
  const out = reconcile(m, { bank: ["Bank"] });
  assert.equal(out.ties.length, 1);
  const [tie] = out.ties;
  assert.equal(tie.confidence, "certain");
  assert.equal(tie.bank?.id, "b1");
  assert.equal(tie.difference, 0);
  assert.equal(tie.covers.count, 2);
  assert.equal(tie.covers.net, 1359);
  assert.equal(tie.shortBy, 0, "the sales add up to the deposit");
  // Rent going out is not a mystery and is not reported as one.
  assert.deepEqual(out.arrivedUnexplained, []);
  assert.equal(out.otherBankEntries, 1);
  assert.match(out.said[0], /1 of 1 deposit ties/);
  m.free();
});

test("two bank lines for the same amount are offered, never asserted", () => {
  const m = books(
    [bank("b1", 500, "2026-04-16"), bank("b2", 500, "2026-04-20")],
    [deposit("po_7", 500, "2026-04-17")],
  );
  const [tie] = reconcile(m, { bank: ["Bank"] }).ties;
  assert.equal(
    tie.confidence,
    "likely",
    "a shop taking similar money daily makes this ordinary, not certain",
  );
  assert.equal(tie.bank?.id, "b1", "the nearest in time is the one offered");
  assert.deepEqual(
    tie.alsoCouldBe.map((row) => row.id),
    ["b2"],
    "the other is named so the owner can say it is that one instead",
  );
  m.free();
});

test("a bank line short by a charge is matched and the gap is stated", () => {
  const m = books(
    [bank("b1", 1354, "2026-04-17")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const [tie] = reconcile(m, { bank: ["Bank"] }).ties;
  assert.equal(tie.confidence, "likely");
  assert.equal(tie.difference, -5);
  assert.match(tie.why, /less by 5/);
  m.free();
});

test("a difference too large to be a charge is not called a match", () => {
  const m = books(
    [bank("b1", 900, "2026-04-17")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const [tie] = reconcile(m, { bank: ["Bank"] }).ties;
  assert.equal(tie.confidence, "none");
  assert.equal(tie.bank, null, "a number that is merely nearby is not the one");
  assert.match(tie.why, /none of them close/);
  m.free();
});

test("a deposit still in transit says so rather than being forced onto something", () => {
  const m = books(
    [bank("b1", 1359, "2026-03-01")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const out = reconcile(m, { bank: ["Bank"] });
  assert.equal(out.ties[0].confidence, "none");
  assert.match(out.ties[0].why, /may not have arrived yet/);
  assert.equal(
    out.arrivedUnexplained.length,
    1,
    "the March payment is still unexplained, and is reported as such",
  );
  m.free();
});

test("one bank line cannot settle two deposits", () => {
  const m = books(
    [bank("b1", 500, "2026-04-17")],
    [deposit("po_1", 500, "2026-04-16"), deposit("po_2", 500, "2026-04-17")],
  );
  const out = reconcile(m, { bank: ["Bank"] });
  const claimed = out.ties.filter((tie) => tie.bank).length;
  assert.equal(claimed, 1, "the money only arrived once");
  assert.equal(
    out.ties.filter((tie) => tie.confidence === "none").length,
    1,
    "the other is honestly left unmatched",
  );
  m.free();
});

test("money going out is never matched to a deposit coming in", () => {
  const m = books(
    [bank("b1", -1359, "2026-04-17", "PAYMENT TO SUPPLIER")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const out = reconcile(m, { bank: ["Bank"] });
  assert.equal(
    out.ties[0].confidence,
    "none",
    "the same number with the opposite sign is the opposite event",
  );
  assert.equal(out.arrivedUnexplained.length, 0);
  m.free();
});

test("a deposit holding a refund does not equal its sales, and that is said plainly", () => {
  const m = books(
    [bank("b1", 1300, "2026-04-17")],
    [
      deposit("po_7", 1300, "2026-04-16"),
      sale("pay_1", 900, "2026-04-15", "po_7"),
      sale("pay_2", 459, "2026-04-15", "po_7"),
    ],
  );
  const out = reconcile(m, { bank: ["Bank"] });
  const [tie] = out.ties;
  assert.equal(tie.confidence, "certain", "the bank still ties exactly");
  assert.equal(tie.shortBy, -59, "the deposit is 59 less than the sales in it");
  assert.match(out.said.join(" "), /does not equal the sales named/);
  m.free();
});

test("a sale whose deposit has not arrived yet is counted, not lost", () => {
  const m = books([], [sale("pay_1", 900, "2026-04-15", "po_not_here_yet")]);
  const out = reconcile(m, { bank: ["Bank"] });
  assert.equal(out.awaitingDeposit, 1);
  assert.match(out.said.join(" "), /not here yet/);
  m.free();
});

test("with nothing to tie, it says so rather than reporting success", () => {
  const m = books([bank("b1", 20, "2026-04-17")], []);
  const out = reconcile(m, { bank: ["Bank"] });
  assert.equal(out.ties.length, 0);
  assert.match(out.said[0], /no deposits here to tie/);
  m.free();
});

test("the bank's own sheet is never reconciled against itself", () => {
  const m = books(
    [bank("b1", 1359, "2026-04-17")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  // Naming every sheet as a source would otherwise let the bank line
  // match itself and report a perfect, meaningless tie.
  const out = reconcile(m, { bank: ["Bank"], from: ["Bank", "Square"] });
  assert.equal(out.ties.length, 1);
  assert.equal(out.ties[0].settlement.id, "po_7");
  m.free();
});

/* ------------------------ decisions that stick ----------------------- */

test("a decision outranks the guess, and is never asked about again", () => {
  const m = books(
    [bank("b1", 397.5, "2026-04-21")],
    [deposit("po_8", 400, "2026-04-20")],
  );
  // On its own it is only likely: close, but not the same number.
  const before = reconcile(m, { bank: ["Bank"] });
  assert.equal(before.ties[0].confidence, "likely");

  // The owner says it is the one: a bank charge came out on the way.
  recordDecision(m, "Bank", before.ties[0].bank!.row, "po_8");

  const after = reconcile(m, { bank: ["Bank"] });
  const [tie] = after.ties;
  assert.equal(tie.confidence, "stated", "it is a fact now, not a guess");
  assert.equal(tie.bank?.id, "b1");
  assert.equal(
    tie.difference,
    -2.5,
    "confirming does not make the amounts equal",
  );
  assert.match(
    after.said[0],
    /1 of 1 deposit ties to the bank, 1 of them because you said so/,
  );
  m.free();
});

test("a decision is not undone by the next sync", () => {
  const m = books(
    [bank("b1", 397.5, "2026-04-21")],
    [deposit("po_8", 400, "2026-04-20")],
  );
  recordDecision(m, "Bank", 2, "po_8");
  // The bank's own feed comes round again with the same entry. It has
  // nothing to say about what the entry is, and must not erase what does.
  mergeLines(m, "Bank", [bank("b1", 397.5, "2026-04-21")]);
  assert.equal(reconcile(m, { bank: ["Bank"] }).ties[0].confidence, "stated");
  m.free();
});

test("a bank entry the owner explained stops being a mystery", () => {
  const m = books(
    [bank("b1", 240, "2026-04-22", "TRANSFER FROM J OKORO")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  assert.equal(reconcile(m, { bank: ["Bank"] }).arrivedUnexplained.length, 1);
  recordDecision(m, "Bank", 2, "J Okoro paying invoice 41 direct");
  const after = reconcile(m, { bank: ["Bank"] });
  assert.equal(after.arrivedUnexplained.length, 0);
  assert.match(after.said.join(" "), /a note from you saying what it is/);
  m.free();
});

test("one bank entry cannot be given to two deposits, even by hand", () => {
  const m = books(
    [bank("b1", 500, "2026-04-17")],
    [deposit("po_1", 500, "2026-04-16"), deposit("po_2", 500, "2026-04-17")],
  );
  recordDecision(m, "Bank", 2, "po_2");
  const out = reconcile(m, { bank: ["Bank"] });
  const stated = out.ties.filter((tie) => tie.confidence === "stated");
  assert.deepEqual(
    stated.map((tie) => tie.settlement.id),
    ["po_2"],
  );
  assert.equal(
    out.ties.find((tie) => tie.settlement.id === "po_1")?.bank,
    null,
    "the entry is spoken for, so the other deposit cannot also claim it",
  );
  m.free();
});

test("a decision can be changed, and the old one is handed back", () => {
  const m = books(
    [bank("b1", 500, "2026-04-17")],
    [deposit("po_1", 500, "2026-04-16")],
  );
  recordDecision(m, "Bank", 2, "po_1");
  const again = recordDecision(m, "Bank", 2, "Not Square at all, a refund");
  assert.equal(again.was, "po_1", "so a change can be undone or reported");
  assert.equal(reconcile(m, { bank: ["Bank"] }).ties[0].confidence, "none");
  m.free();
});

test("a decision cannot be written onto a row that is not there", () => {
  const m = books([bank("b1", 500, "2026-04-17")], []);
  assert.throws(() => recordDecision(m, "Bank", 9, "po_1"), /no line at row 9/);
  assert.throws(
    () => recordDecision(m, "Nowhere", 2, "po_1"),
    /no sheet called/,
  );
  m.free();
});

test("a note that looks like a formula is kept as the words it is", () => {
  const m = books([bank("b1", 500, "2026-04-17")], []);
  recordDecision(m, "Bank", 2, "=refund from supplier");
  const rows = readFeedSheet(m, "Bank");
  assert.equal(rows[0].settlesInto, "=refund from supplier");
  m.free();
});

/* --------------------- filed in the workbook ------------------------- */

const shownOn = (bytes: string, sheetName: string) => {
  const m = decode(bytes);
  const sheet = m
    .getWorksheetsProperties()
    .findIndex((p) => p.name === sheetName);
  const rows: string[][] = [];
  for (let r = 1; r <= 40; r++) {
    const row: string[] = [];
    for (let c = 1; c <= 10; c++)
      row.push(m.getFormattedCellValue(sheet, r, c));
    if (row.some(Boolean)) rows.push(row);
  }
  const contentAt = (r: number, c: number) => m.getCellContent(sheet, r, c);
  const out = { rows, contentAt, free: () => m.free() };
  return out;
};

test("the tie out is written into the workbook as a sheet of its own", () => {
  const m = books(
    [bank("b1", 1359, "2026-04-17"), bank("b2", 240, "2026-04-22", "J OKORO")],
    [
      deposit("po_7", 1359, "2026-04-16"),
      sale("pay_1", 1359, "2026-04-15", "po_7"),
    ],
  );
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "Tie out, April 2026",
    bank: ["Bank"],
    from: [],
    place: "Tie out April",
  });
  assert.equal(made.newSheet, true);
  assert.equal(made.sheet, "Tie out April");
  assert.deepEqual(
    { deposits: made.deposits, tied: made.tied, unexplained: made.unexplained },
    { deposits: 1, tied: 1, unexplained: 1 },
  );

  const sheet = shownOn(made.preview, "Tie out April");
  assert.equal(sheet.rows[0][0], "Tie out, April 2026");
  const headings = sheet.rows.find((row) => row[0] === "Deposit on");
  assert.ok(headings, "it has a heading row");
  assert.equal(headings![7], "How sure");
  const line = sheet.rows.find((row) => row[1] === "po_7");
  assert.ok(line, "the deposit is on it");
  assert.equal(line![7], "Certain");
  assert.ok(
    sheet.rows.some(
      (row) => row[0] === "Arrived with nothing here to explain it",
    ),
    "and so is what it could not explain",
  );
  sheet.free();
});

test("every amount on it points at the row it came from, so it cannot go stale", () => {
  const m = books(
    [bank("b1", 1359, "2026-04-17")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "Tie out",
    bank: ["Bank"],
    from: [],
    place: "Tie out",
  });
  const sheet = shownOn(made.preview, "Tie out");
  // Row 5 is the first deposit: amount, bank amount, difference.
  assert.match(
    sheet.contentAt(5, 3),
    /^=Square!/,
    "the deposit's amount is a reference, not a copy",
  );
  assert.match(sheet.contentAt(5, 6), /^=Bank!/);
  assert.equal(sheet.contentAt(5, 7), "=F5-C5");
  assert.match(sheet.contentAt(6, 3), /^=SUM\(C5:C5\)/, "and it totals itself");
  assert.equal(sheet.rows.find((r) => r[1] === "In total")?.[6], "0.00");
  sheet.free();
});

test("a deposit that changes afterwards makes the tie out stop tying, by itself", () => {
  const m = books(
    [bank("b1", 1359, "2026-04-17")],
    [deposit("po_7", 1359, "2026-04-16")],
  );
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "Tie out",
    bank: ["Bank"],
    from: [],
    place: "Tie out",
  });
  // The bank restates the entry: the money that actually arrived was less.
  const after = decode(made.preview);
  const square = after
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Bank");
  // Looked up by name: a column's position is not a fact about it.
  let netColumn = 0;
  for (let c = 1; c <= 24; c++)
    if (after.getFormattedCellValue(square, 1, c).trim() === "Net")
      netColumn = c;
  assert.ok(netColumn, "the Net column is there");
  after.setUserInput(square, 2, netColumn, "1300");
  after.evaluate();
  const sheet = after
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Tie out");
  assert.equal(
    after.getFormattedCellValue(sheet, 5, 7),
    "-59.00",
    "the difference recomputed without anyone reconciling again",
  );
  after.free();
});

test("writing it again replaces the last one rather than piling up", () => {
  const m = books(
    [
      bank("b1", 1359, "2026-04-17"),
      bank("b2", 400, "2026-04-20"),
      bank("b3", 250, "2026-04-23"),
    ],
    [
      deposit("po_7", 1359, "2026-04-16"),
      deposit("po_8", 400, "2026-04-20"),
      deposit("po_9", 250, "2026-04-22"),
    ],
  );
  const bytes = encode(m);
  m.free();
  const where = {
    title: "Tie out",
    bank: ["Bank"],
    from: [],
    place: "Tie out",
  };
  const first = planTieOut(bytes, where);
  assert.equal(first.deposits, 3);
  const before = shownOn(first.preview, "Tie out").rows.length;

  // Two of them turn out to have been withdrawn, along with the entries
  // that matched them, so the next reconciliation is a shorter document.
  const trimmed = decode(first.preview);
  mergeLines(trimmed, "Square", [], ["po_8", "po_9"]);
  mergeLines(trimmed, "Bank", [], ["b2", "b3"]);
  const shorter = encode(trimmed);
  trimmed.free();

  const second = planTieOut(shorter, where);
  assert.equal(second.newSheet, false);
  assert.equal(second.deposits, 1);
  const sheet = shownOn(second.preview, "Tie out");
  assert.ok(
    sheet.rows.length < before,
    `the older, longer answer is gone (${sheet.rows.length} rows, was ${before})`,
  );
  const everything = sheet.rows.flat().join(" ");
  assert.ok(
    !everything.includes("po_8") && !everything.includes("po_9"),
    "no line survives from the reconciliation before",
  );
  assert.ok(!everything.includes("3 of 3"), "and neither does its verdict");
  sheet.free();
});

test("a month with bank activity but no deposits is still written down", () => {
  // A business with no card processor never has a deposit to tie, and
  // still closes its months.
  const m = books([bank("b1", 20, "2026-04-17")], []);
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "Tie out",
    bank: ["Bank"],
    from: [],
    place: "Tie out",
  });
  assert.equal(made.deposits, 0);
  const sheet = shownOn(made.preview, "Tie out");
  assert.ok(
    sheet.rows.some((row) => row[0]?.startsWith("Nothing here sends deposits")),
    "and it says so rather than looking like a reconciliation that tied",
  );
  sheet.free();
});

test("a period with nothing in it at all has nothing to write down", () => {
  const m = books([bank("b1", 20, "2026-04-17")], []);
  const bytes = encode(m);
  m.free();
  assert.throws(
    () =>
      planTieOut(bytes, {
        title: "Tie out",
        bank: ["Bank"],
        from: [],
        place: "Tie out",
        period: "2026-01",
      }),
    /nothing in January 2026 to write down/,
  );
});

/* ---------------------------- a period ------------------------------- */

const APRIL = { since: "2026-04-01", until: "2026-04-30" };

test("a period takes the deposits sent in it and leaves the rest alone", () => {
  const m = books(
    [
      bank("b1", 100, "2026-03-31"),
      bank("b2", 200, "2026-04-15"),
      bank("b3", 300, "2026-05-10"),
    ],
    [
      deposit("po_march", 100, "2026-03-30"),
      deposit("po_april", 200, "2026-04-14"),
      deposit("po_may", 300, "2026-05-09"),
    ],
  );
  const out = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.deepEqual(
    out.ties.map((tie) => tie.settlement.id),
    ["po_april"],
    "only April's deposits are April's business",
  );
  assert.equal(out.ties[0].confidence, "certain");
  m.free();
});

test("a deposit sent at the end of the month may land in the next one", () => {
  const m = books(
    // Sent 29 April, arrives 2 May: still April's reconciliation.
    [bank("b1", 500, "2026-05-02")],
    [deposit("po_7", 500, "2026-04-29")],
  );
  const out = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.equal(out.ties[0].confidence, "certain");
  assert.equal(out.ties[0].bank?.date, "2026-05-02");
  m.free();
});

test("money arriving after the period ends is not this period's mystery", () => {
  const m = books(
    [
      bank("b1", 200, "2026-04-15"),
      bank("b2", 900, "2026-05-03", "NEW CUSTOMER"),
    ],
    [deposit("po_7", 200, "2026-04-14")],
  );
  const out = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.equal(out.ties[0].confidence, "certain");
  assert.deepEqual(
    out.arrivedUnexplained.map((row) => row.id),
    [],
    "May's takings are May's business, even though they are in reach",
  );
  m.free();
});

test("a bank entry last period already claimed is not claimed again by this one", () => {
  const m = books(
    [bank("b1", 500, "2026-04-01")],
    [
      deposit("po_march", 500, "2026-03-30"),
      deposit("po_april", 500, "2026-04-02"),
    ],
  );
  // March's close said the 1 April entry settles March's deposit.
  recordDecision(m, "Bank", 2, "po_march");
  const out = reconcile(m, { bank: ["Bank"], ...APRIL });
  const april = out.ties.find((tie) => tie.settlement.id === "po_april");
  assert.equal(
    april?.bank,
    null,
    "two closes must not both claim the same money",
  );
  assert.equal(out.ties.length, 1, "and March's deposit is not April's to tie");
  m.free();
});

test("a period with nothing in it says which period it means", () => {
  const m = books(
    [bank("b1", 500, "2026-05-02")],
    [deposit("po_7", 500, "2026-05-01")],
  );
  const out = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.equal(out.ties.length, 0);
  assert.match(out.said[0], /no deposits in April 2026/);
  m.free();
});

test("a whole calendar month is said as a month, and anything else as it is", () => {
  assert.equal(aboutWhen("2026-04-01", "2026-04-30"), "April 2026");
  assert.equal(aboutWhen("2026-02-01", "2026-02-28"), "February 2026");
  assert.equal(
    aboutWhen("2026-04-01", "2026-04-15"),
    "2026-04-01 to 2026-04-15",
  );
  assert.equal(aboutWhen(undefined, undefined), "everything here");
  assert.equal(aboutWhen("2026-04-01", undefined), "2026-04-01 onwards");
});

/* ------------------- appearance is not meaning ----------------------- */

const named = (m: Model, name: string) =>
  m.getWorksheetsProperties().findIndex((p) => p.name === name);
const columnOf = (m: Model, heading: string, sheet: number) => {
  for (let c = 1; c <= 24; c++)
    if (m.getFormattedCellValue(sheet, 1, c).trim() === heading) return c;
  return 0;
};

/** The format a person might reasonably put on their own Date column. */
const reformat = (m: Model, sheet: string, heading: string, format: string) => {
  const at = named(m, sheet);
  const col = columnOf(m, heading, at);
  const rows = 40;
  m.updateRangeStyle(
    { sheet: at, row: 2, column: col, width: 1, height: rows },
    "num_fmt",
    format,
  );
  m.evaluate();
};

test("formatting the Date column does not move a row into another month", () => {
  const m = books(
    [bank("b1", 500, "2026-04-10")],
    [deposit("po_7", 500, "2026-04-09")],
  );
  const before = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.equal(before.ties.length, 1);
  assert.equal(before.ties[0].confidence, "certain");

  // Purely cosmetic, and in this engine it changes what the cell reads
  // back as: 2026-04-10 becomes 10/04/2026, which is not in April at all
  // when compared as text.
  reformat(m, "Bank", "Date", "dd/mm/yyyy");
  reformat(m, "Square", "Date", "dd/mm/yyyy");

  const after = reconcile(m, { bank: ["Bank"], ...APRIL });
  assert.equal(after.ties.length, 1, "the deposit is still in April");
  assert.equal(after.ties[0].confidence, "certain", "and still ties");
  assert.equal(after.ties[0].settlement.date, "2026-04-09");
  assert.equal(after.ties[0].bank?.date, "2026-04-10");
  m.free();
});

test("formatting an amount column does not change what the amount is", () => {
  const m = books(
    [bank("b1", 1234.56, "2026-04-10")],
    [deposit("po_7", 1234.56, "2026-04-09")],
  );
  const sheet = named(m, "Bank");
  // A calculated net, which is the case that has to be read as a value.
  m.setUserInput(sheet, 2, columnOf(m, "Net", sheet), "=1234.56");
  m.evaluate();
  reformat(m, "Bank", "Net", '"£"#,##0');
  const rows = readFeedSheet(m, "Bank");
  assert.equal(
    rows[0].net,
    1234.56,
    "rounded to the pound on screen, still pennies underneath",
  );
  m.free();
});

test("a plain number wearing a date format is not read as a date", () => {
  const m = books([bank("b1", 500, "2026-04-10")], []);
  const sheet = named(m, "Bank");
  // =1234.56 under dd/mm/yyyy displays as 18/05/1903.
  m.setUserInput(sheet, 3, columnOf(m, ID_HEADING, sheet), "'odd");
  m.setUserInput(sheet, 3, columnOf(m, "Date", sheet), "=1234.56");
  m.evaluate();
  reformat(m, "Bank", "Date", "dd/mm/yyyy");
  const rows = readFeedSheet(m, "Bank");
  const odd = rows.find((row) => row.id === "odd");
  assert.equal(
    odd?.date,
    "1903-05-18",
    "read as the day that number actually is, not as the text of it",
  );
  m.free();
});

test("a hundred euros does not tie to a hundred pounds", () => {
  const m = books(
    [bank("b1", 100, "2026-04-12", "STRIPE PAYMENTS")],
    [
      line({
        lineId: "po_eur",
        businessDate: "2026-04-10",
        description: "Stripe payout",
        gross: 100,
        net: 100,
        settlementId: "po_eur",
        currency: "EUR",
      }),
    ],
  );
  const out = reconcile(m, {
    bank: ["Bank"],
    since: "2026-04-01",
    until: "2026-04-30",
  });
  assert.equal(out.ties.length, 1);
  assert.equal(
    out.ties[0].confidence,
    "none",
    "the same number in different money is a coincidence, not a match",
  );
  assert.match(out.ties[0].why, /in other currencies/);
  assert.match(out.ties[0].why, /does not guess at a rate/);
  m.free();
});

test("a sheet that never said what its money was still ties", () => {
  const m = books(
    [bank("b1", 100, "2026-04-12", "STRIPE PAYMENTS")],
    [
      line({
        lineId: "po_1",
        businessDate: "2026-04-10",
        description: "Stripe payout",
        gross: 100,
        net: 100,
        settlementId: "po_1",
        currency: "",
      }),
    ],
  );
  const out = reconcile(m, {
    bank: ["Bank"],
    since: "2026-04-01",
    until: "2026-04-30",
  });
  assert.equal(
    out.ties[0].confidence,
    "certain",
    "one currency that nobody wrote down is still one currency",
  );
  m.free();
});
