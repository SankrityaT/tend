import test from "node:test";
import assert from "node:assert/strict";
import { Model, decode, encode } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import { monthOf, readFeedSheet, recordDecision } from "../server/reconcile.js";
import { planTieOut } from "../server/tie-out.js";
import {
  closeOn,
  closedOn,
  coverOf,
  driftFrom,
  readyToClose,
  notingDrift,
  reopen,
  signOff,
} from "../server/closing.js";
import { newState } from "../server/domain.js";
import type { Close } from "../server/domain.js";
import type { Feedline } from "../server/feeds.js";

/**
 * A close is worth something only for what it refuses. These check the
 * refusing: that a month with a week missing, a number still moving, or
 * a deposit nobody matched is not reported as finished.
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
const bank = (id: string, amount: number, date: string, over = {}) =>
  line({
    lineId: id,
    businessDate: date,
    description: "SQUARE INC",
    gross: amount,
    net: amount,
    ...over,
  });
const deposit = (id: string, amount: number, date: string) =>
  line({
    lineId: id,
    businessDate: date,
    description: "Square deposit",
    gross: amount,
    net: amount,
    settlementId: id,
  });

/** A April that is complete and ties: the case everything else varies. */
function goodApril() {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    bank("b1", 500, "2026-04-10"),
    bank("b2", 700, "2026-04-29"),
  ]);
  mergeLines(m, "Square", [
    deposit("po_1", 500, "2026-04-09"),
    deposit("po_2", 700, "2026-04-28"),
  ]);
  return m;
}
const closing = (m: Model) => readyToClose(m, "2026-04", { bank: ["Bank"] });

test("a month is a month, and anything else is refused", () => {
  assert.deepEqual(monthOf("2026-04"), {
    since: "2026-04-01",
    until: "2026-04-30",
  });
  assert.equal(monthOf("2026-02").until, "2026-02-28");
  assert.equal(monthOf("2024-02").until, "2024-02-29", "a leap year is longer");
  assert.throws(() => monthOf("2026-04-01"), /written like 2026-04/);
  assert.throws(() => monthOf("2026-13"), /no month 13/);
});

test("a month where everything is in and everything ties is ready", () => {
  const m = goodApril();
  const out = closing(m);
  assert.equal(out.ready, true);
  assert.deepEqual(out.outstanding, []);
  assert.deepEqual(
    { deposits: out.deposits, tied: out.tied },
    { deposits: 2, tied: 2 },
  );
  assert.match(out.said[0], /April 2026 is ready to close/);
  m.free();
});

test("a feed that stops before the month did is not a finished month", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [bank("b1", 500, "2026-04-10")]);
  // The till has nothing after the 10th: three weeks are probably missing.
  mergeLines(m, "Square", [deposit("po_1", 500, "2026-04-09")]);
  const out = closing(m);
  assert.equal(out.ready, false);
  const missing = out.outstanding.filter((one) => one.kind === "missing");
  assert.equal(missing.length, 2, "both sheets stop short");
  assert.match(missing[0].says, /nothing after 2026-04-10/);
  m.free();
});

test("a sheet holding nothing in the period says so rather than passing", () => {
  const m = goodApril();
  mergeLines(m, "Stripe", [deposit("po_march", 100, "2026-03-02")]);
  const out = closing(m);
  assert.ok(
    out.outstanding.some((one) =>
      /Stripe holds nothing in April 2026/.test(one.says),
    ),
    JSON.stringify(out.outstanding),
  );
  m.free();
});

test("an entry the bank still calls pending is not a final number", () => {
  const m = goodApril();
  mergeLines(m, "Bank", [
    bank("b3", 120, "2026-04-30", { status: "pending", description: "CARD" }),
  ]);
  const out = closing(m);
  assert.equal(out.ready, false);
  const pending = out.outstanding.find((one) => one.kind === "pending");
  assert.match(pending!.says, /1 bank entry is still pending/);
  m.free();
});

test("a deposit nobody matched keeps the month open, and says which one", () => {
  const m = goodApril();
  mergeLines(m, "Square", [deposit("po_3", 999, "2026-04-30")]);
  const out = closing(m);
  assert.equal(out.ready, false);
  const undecided = out.outstanding.find((one) => one.kind === "undecided");
  assert.match(
    undecided!.says,
    /deposit of \u00a3999 on 2026-04-30 is not settled/,
  );
  assert.match(undecided!.at!, /^'?Square'?!/, "and where to look at it");
  m.free();
});

test("money nothing explains keeps the month open until somebody says what it is", () => {
  const m = goodApril();
  mergeLines(m, "Bank", [
    bank("b9", 240, "2026-04-22", { description: "TRANSFER FROM J OKORO" }),
  ]);
  assert.equal(closing(m).ready, false);
  // Saying what it was is what finishes it.
  const rows = decode(encode(m));
  rows.free();
  recordDecision(m, "Bank", 4, "J Okoro paying invoice 41 direct");
  const after = closing(m);
  assert.equal(after.ready, true, JSON.stringify(after.outstanding));
  m.free();
});

test("last month being unfinished does not keep this month open", () => {
  const m = goodApril();
  // March has a deposit nobody ever matched. April is still April.
  mergeLines(m, "Square", [deposit("po_march", 77, "2026-03-15")]);
  const out = closing(m);
  assert.equal(out.ready, true, JSON.stringify(out.outstanding));
  m.free();
});

test("the filed reconciliation is named for the period and signed", () => {
  const m = goodApril();
  const bytes = encode(m);
  m.free();
  const made = planTieOut(bytes, {
    title: "",
    bank: ["Bank"],
    from: [],
    place: "Tie out 2026-04",
    period: "2026-04",
    by: "Morgan Reyes",
    on: "2026-05-02",
  });
  assert.equal(made.title, "Tie out, April 2026", "not the day it was written");
  assert.equal(made.covers, "April 2026");
  const after = decode(made.preview);
  const sheet = after
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Tie out 2026-04");
  assert.equal(after.getFormattedCellValue(sheet, 1, 1), "Tie out, April 2026");
  assert.match(after.getFormattedCellValue(sheet, 2, 1), /^April 2026\./);
  assert.equal(
    after.getFormattedCellValue(sheet, 3, 1),
    "Reconciled by Morgan Reyes on 2026-05-02.",
  );
  after.free();
});

test("closing May does not erase April", () => {
  const m = goodApril();
  mergeLines(m, "Bank", [bank("b3", 300, "2026-05-10")]);
  mergeLines(m, "Square", [deposit("po_may", 300, "2026-05-09")]);
  const bytes = encode(m);
  m.free();
  const where = { title: "", bank: ["Bank"], from: [] };
  const april = planTieOut(bytes, {
    ...where,
    place: "Tie out 2026-04",
    period: "2026-04",
  });
  const may = planTieOut(april.preview, {
    ...where,
    place: "Tie out 2026-05",
    period: "2026-05",
  });
  const after = decode(may.preview);
  const names = after.getWorksheetsProperties().map((p) => p.name);
  assert.ok(names.includes("Tie out 2026-04"), "April is still there");
  assert.ok(names.includes("Tie out 2026-05"));
  assert.equal(april.deposits, 2);
  assert.equal(may.deposits, 1, "and each covers only its own month");
  after.free();
});

/* ------------------------- signing it off ---------------------------- */

const WHERE = { bank: ["Bank"] };

test("what a month held when it was signed is recorded, and it is stable", () => {
  const m = goodApril();
  const first = coverOf(m, "2026-04", WHERE);
  assert.deepEqual(
    { rows: first.rows, total: first.total },
    { rows: 4, total: 2400 },
    "two bank entries and two deposits, both sides counted",
  );
  // Asked twice about an unchanged month, it says the same thing.
  assert.deepEqual(coverOf(m, "2026-04", WHERE), first);
  m.free();
});

test("a month that has not changed shows no drift", () => {
  const m = goodApril();
  const close: Close = {
    period: "2026-04",
    at: "2026-05-02T09:00:00.000Z",
    by: "Morgan Reyes",
    sheet: "Tie out 2026-04",
    scope: { bank: ["Bank"], from: [] },
    covered: coverOf(m, "2026-04", WHERE),
    closedOver: [],
  };
  assert.equal(driftFrom(close, coverOf(m, "2026-04", WHERE)), null);
  m.free();
});

test("a line added to a signed month is noticed, and said in full", () => {
  const m = goodApril();
  const close: Close = {
    period: "2026-04",
    at: "2026-05-02T09:00:00.000Z",
    by: "Morgan Reyes",
    sheet: "Tie out 2026-04",
    scope: { bank: ["Bank"], from: [] },
    covered: coverOf(m, "2026-04", WHERE),
    closedOver: [],
  };
  mergeLines(m, "Bank", [bank("late", 120, "2026-04-28")]);
  const said = driftFrom(close, coverOf(m, "2026-04", WHERE));
  assert.ok(said, "a signed month that changed must not change quietly");
  assert.match(
    said!,
    /April 2026 was signed off by Morgan Reyes on 2026-05-02/,
  );
  assert.match(said!, /holding 4 lines totalling 2400/);
  assert.match(said!, /now holds 5 totalling 2520/);
  assert.match(said!, /1 line added/);
  assert.match(said!, /up 120/);
  m.free();
});

test("an amount changed inside a signed month is noticed even though the count is the same", () => {
  const m = goodApril();
  const close: Close = {
    period: "2026-04",
    at: "2026-05-02T09:00:00.000Z",
    by: "Morgan Reyes",
    sheet: "Tie out 2026-04",
    scope: { bank: ["Bank"], from: [] },
    covered: coverOf(m, "2026-04", WHERE),
    closedOver: [],
  };
  // The same line, restated at a different amount: the trap a row count
  // alone would walk straight past.
  mergeLines(m, "Bank", [bank("b1", 480, "2026-04-10")]);
  const said = driftFrom(close, coverOf(m, "2026-04", WHERE));
  assert.ok(said);
  assert.match(said!, /now holds 4 totalling 2380/);
  assert.match(said!, /down 20/);
  m.free();
});

test("a change outside the signed month is not drift in it", () => {
  const m = goodApril();
  const close: Close = {
    period: "2026-04",
    at: "2026-05-02T09:00:00.000Z",
    by: "Morgan Reyes",
    sheet: "Tie out 2026-04",
    scope: { bank: ["Bank"], from: [] },
    covered: coverOf(m, "2026-04", WHERE),
    closedOver: [],
  };
  mergeLines(m, "Bank", [bank("may", 900, "2026-05-04")]);
  assert.equal(driftFrom(close, coverOf(m, "2026-04", WHERE)), null);
  m.free();
});

/* ------------------------ closing and opening ------------------------ */

const NOW = "2026-09-02T09:00:00.000Z";
/** A workspace holding a given workbook, and nothing else of interest. */
function workspace(m: Model) {
  const s = newState();
  s.importedWorkbook = encode(m);
  s.rules.owner = "Morgan Reyes";
  return s;
}

test("signing a month off files it, names who said so, and records what it held", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  const { close, made } = signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    NOW,
  );
  assert.equal(close.period, "2026-04");
  assert.equal(close.by, "Morgan Reyes");
  assert.equal(close.at, NOW);
  assert.equal(close.sheet, "Tie out 2026-04");
  assert.deepEqual(
    { rows: close.covered.rows, total: close.covered.total },
    { rows: 4, total: 2400 },
  );
  assert.deepEqual(close.closedOver, [], "nothing was left open");
  assert.equal(made.deposits, 2);
  // The sheet is in the workbook it left behind.
  const after = decode(s.importedWorkbook!);
  assert.ok(
    after.getWorksheetsProperties().some((p) => p.name === "Tie out 2026-04"),
  );
  after.free();
  assert.equal(closeOn(s, "2026-04")?.by, "Morgan Reyes");
  assert.equal(closeOn(s, "2026-03"), null);
});

test("what was left open is kept, because closing over four things is a different statement", () => {
  const m = goodApril();
  mergeLines(m, "Bank", [
    bank("b9", 240, "2026-04-22", { description: "TRANSFER FROM J OKORO" }),
  ]);
  const s = workspace(m);
  m.free();
  const { close } = signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    NOW,
  );
  assert.equal(close.closedOver.length, 1);
  assert.match(close.closedOver[0], /240 arrived on 2026-04-22/);
});

test("signing off again replaces the record rather than piling up", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Sam Okafor",
    "2026-09-03T10:00:00.000Z",
  );
  assert.equal(s.closes!.length, 1, "one month, one statement");
  assert.equal(s.closes![0].by, "Sam Okafor");
  // And the sheet was rewritten, not duplicated.
  const after = decode(s.importedWorkbook!);
  assert.equal(
    after.getWorksheetsProperties().filter((p) => p.name.startsWith("Tie out"))
      .length,
    1,
  );
  after.free();
});

test("a month knows which close stands over it, and a day knows its month", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  assert.equal(closedOn(s, "2026-04-15")?.period, "2026-04");
  assert.equal(closedOn(s, "2026-05-01"), null);
  assert.equal(closedOn(s, ""), null, "a row with no date is in no month");
});

test("opening a month again is deliberate, says why, and cannot be done twice", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  const opened = reopen(
    s,
    "2026-04",
    "The bank restated a refund",
    "Morgan Reyes",
    "2026-09-05T11:00:00.000Z",
  );
  assert.equal(opened.reopenedWhy, "The bank restated a refund");
  assert.equal(opened.reopenedBy, "Morgan Reyes");
  assert.equal(closeOn(s, "2026-04"), null, "it is open again");
  assert.equal(closedOn(s, "2026-04-15"), null);
  assert.throws(
    () => reopen(s, "2026-04", "again", "Morgan Reyes", NOW),
    /already open/,
  );
  assert.throws(
    () => reopen(s, "2026-03", "never closed", "Morgan Reyes", NOW),
    /not closed/,
  );
  // And what it said before is still there to read.
  assert.equal(s.closes![0].by, "Morgan Reyes");
  assert.equal(s.closes![0].covered.rows, 4);
});

test("a month cannot be closed when there is no workbook at all", () => {
  const s = newState();
  s.importedWorkbook = null;
  assert.throws(
    () => signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW),
    /no workbook to close/,
  );
});

test("a close remembers the sheets it was made over, and is judged by them", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  // Closed over the bank and the till, and nothing else.
  const { close } = signOff(
    s,
    "2026-04",
    { bank: ["Bank"], from: ["Square"] },
    "Morgan Reyes",
    NOW,
  );
  assert.deepEqual(close.scope, { bank: ["Bank"], from: ["Square"] });

  // A new Stripe sheet turns up afterwards with an April row on it. It
  // was never part of what was signed, so it is not a change to it.
  const after = decode(s.importedWorkbook!);
  mergeLines(after, "Stripe", [bank("s1", 99, "2026-04-14")]);
  const asClosed = coverOf(after, "2026-04", close.scope);
  assert.equal(
    driftFrom(close, asClosed),
    null,
    "a sheet the close never covered cannot have moved it",
  );
  // Asked the wrong way, it would have cried wolf.
  const asEverything = coverOf(after, "2026-04", { bank: ["Bank"], from: [] });
  assert.ok(
    driftFrom(close, asEverything),
    "which is exactly what recomputing with the wrong scope does",
  );
  after.free();
});

test("a business with only a bank account can still close its months", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    bank("b1", 500, "2026-04-10", { description: "A CUSTOMER PAID" }),
    bank("b2", -220, "2026-04-29", { description: "RENT" }),
  ]);
  const s = workspace(m);
  m.free();
  // Nothing sends deposits here, so there is nothing to tie. That is not
  // the same as nothing to record.
  const { close, made } = signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    NOW,
  );
  assert.equal(made.deposits, 0);
  assert.equal(close.covered.rows, 2);
  const after = decode(s.importedWorkbook!);
  const sheet = after
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Tie out 2026-04");
  assert.ok(sheet >= 0, "the month was still written down");
  assert.equal(
    after.getFormattedCellValue(sheet, 5, 1),
    "Nothing here sends deposits, so there was nothing to tie.",
  );
  after.free();
});

test("a period with nothing in it at all has nothing to write down", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  assert.throws(
    () => signOff(s, "2026-01", { bank: ["Bank"] }, "Morgan Reyes", NOW),
    /nothing in January 2026 to write down/,
  );
});

/* ------------------- a change that carries a name -------------------- */

test("changing a signed month is allowed, and gets the name of whoever did it", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);

  notingDrift(
    s,
    "saved edits in the workbook",
    "Sam Okafor",
    "2026-09-04T10:00:00.000Z",
    () => {
      const edit = decode(s.importedWorkbook!);
      mergeLines(edit, "Bank", [bank("late", 63.4, "2026-04-28")]);
      s.importedWorkbook = encode(edit);
      edit.free();
    },
  );

  const close = s.closes![0];
  assert.equal(close.touches?.length, 1, "it was noticed");
  assert.equal(close.touches![0].by, "Sam Okafor");
  assert.equal(close.touches![0].what, "saved edits in the workbook");
  assert.match(close.touches![0].says, /now holds 5 totalling 2463.4/);
  // And on the record everybody reads, naming the month.
  assert.match(
    s.activity[0].action,
    /Changed 2026-04 after it was closed: saved edits/,
  );
});

test("a change to an open month is nobody's business", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  const activity = s.activity.length;

  notingDrift(
    s,
    "saved edits",
    "Sam Okafor",
    "2026-09-04T10:00:00.000Z",
    () => {
      const edit = decode(s.importedWorkbook!);
      mergeLines(edit, "Bank", [bank("may", 20, "2026-05-04")]);
      s.importedWorkbook = encode(edit);
      edit.free();
    },
  );
  assert.equal(s.closes![0].touches, undefined, "May is not April");
  assert.equal(s.activity.length, activity);
});

test("with nothing signed, noticing costs nothing and says nothing", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  const out = notingDrift(s, "saved edits", "Sam Okafor", NOW, () => 42);
  assert.equal(out, 42, "and it hands back what the work returned");
  assert.equal(s.closes, undefined);
});

test("noticing never fails the work it was watching", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  // A workbook that cannot be read afterwards must not turn a completed
  // save into an error; the save already happened.
  const out = notingDrift(s, "saved edits", "Sam Okafor", NOW, () => {
    s.importedWorkbook = "not a workbook at all";
    return "done";
  });
  assert.equal(out, "done");
});

test("a month remembers every hand that touched it, newest first", () => {
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);
  for (const [who, id, amount] of [
    ["Sam Okafor", "x1", 10],
    ["Ann Devlin", "x2", 20],
  ] as const)
    notingDrift(s, "saved edits", who, NOW, () => {
      const edit = decode(s.importedWorkbook!);
      mergeLines(edit, "Bank", [bank(id, amount, "2026-04-12")]);
      s.importedWorkbook = encode(edit);
      edit.free();
    });
  assert.deepEqual(
    s.closes![0].touches?.map((one) => one.by),
    ["Ann Devlin", "Sam Okafor"],
  );
});

/* --------------------- sending it to somebody ------------------------ */

test("a signed month survives being exported and opened somewhere else", async () => {
  const { exportWorkbook, readWorkbook } = await import("../server/files.js");
  const m = goodApril();
  const s = workspace(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", NOW);

  // The whole point of the artefact is that somebody else can open it.
  const out = decode(s.importedWorkbook!);
  const bytes = await exportWorkbook(out);
  out.free();
  const { model, report } = await readWorkbook(bytes, "april.xlsx");
  assert.equal(report.errors.length, 0);

  const sheet = model
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Tie out 2026-04");
  assert.ok(sheet >= 0, "the reconciliation came with it");
  assert.equal(
    model.getFormattedCellValue(sheet, 3, 1),
    "Reconciled by Morgan Reyes on 2026-09-02.",
    "and so did the signature",
  );
  // The amounts are references, and a reference that did not survive is
  // a document that has quietly stopped meaning anything.
  assert.match(model.getCellContent(sheet, 5, 3), /^='?Square'?!/);
  assert.match(model.getCellContent(sheet, 5, 6), /^=Bank!/);
  assert.equal(model.getCellContent(sheet, 5, 7), "=F5-C5");
  assert.equal(
    model.getFormattedCellValue(sheet, 5, 7),
    "0.00",
    "and they still calculate",
  );
  // The totals row too.
  const totals = model.getCellContent(sheet, 7, 3);
  assert.match(totals, /^=SUM\(C5:C6\)/);
  assert.equal(model.getFormattedCellValue(sheet, 7, 3), "1,200.00");
  model.free();
});

test("what the feeds brought survives the same trip", async () => {
  const { exportWorkbook, readWorkbook } = await import("../server/files.js");
  const m = goodApril();
  const bytes = await exportWorkbook(m);
  m.free();
  const { model } = await readWorkbook(bytes, "april.xlsx");
  const rows = readFeedSheet(model, "Bank");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, "2026-04-10", "a date is still a date");
  assert.equal(rows[0].net, 500);
  assert.ok(rows[0].id, "and every row still knows what it is");
  model.free();
});

test("identical amounts do not stop a month, but a missing amount does", () => {
  // A shop taking the same amount every day: which entry is which
  // cannot be told apart, and it does not matter.
  const same = new Model("w", "en", "UTC", "en");
  mergeLines(same, "Bank", [
    bank("b1", 135, "2026-04-02"),
    bank("b2", 135, "2026-04-03"),
  ]);
  mergeLines(same, "Square", [
    { ...bank("po_1", 135, "2026-04-01"), settlementId: "po_1" },
    { ...bank("po_2", 135, "2026-04-02"), settlementId: "po_2" },
  ]);
  const out = readyToClose(same, "2026-04", { bank: ["Bank"] });
  assert.equal(
    out.outstanding.filter((one) => one.kind === "undecided").length,
    0,
    "the money is accounted for whichever entry is whichever",
  );
  same.free();

  // A deposit that arrived short is a different thing entirely.
  const short = new Model("w", "en", "UTC", "en");
  mergeLines(short, "Bank", [bank("b1", 132.5, "2026-04-02")]);
  mergeLines(short, "Square", [
    { ...bank("po_1", 135, "2026-04-01"), settlementId: "po_1" },
  ]);
  const gap = readyToClose(short, "2026-04", { bank: ["Bank"] });
  assert.equal(
    gap.outstanding.filter((one) => one.kind === "undecided").length,
    1,
    "money that did not arrive is money unaccounted for",
  );
  short.free();
});

test("the filed month carries the figures and the tax, not only the matching", () => {
  const m = new Model("w", "en", "UTC", "en");
  // A month with enough in it to have something to say about the tax.
  const sales = Array.from({ length: 14 }, (_, i) => ({
    ...bank(
      `p${i}`,
      12.99,
      `2026-04-${String(10 + (i % 15)).padStart(2, "0")}`,
    ),
    description: "Card payment",
    tax: 2.16,
    fee: 0.58,
  }));
  mergeLines(m, "Square", [
    ...sales,
    {
      ...bank("po_1", 500, "2026-04-09"),
      settlementId: "po_1",
      description: "Square deposit",
    },
  ]);
  mergeLines(m, "Bank", [bank("b1", 500, "2026-04-10")]);
  const s = workspace(m);
  m.free();

  const { made } = signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    NOW,
  );
  const after = decode(made.preview);
  const sheet = after
    .getWorksheetsProperties()
    .findIndex((p) => p.name === "Tie out 2026-04");
  const text: string[] = [];
  for (let r = 1; r <= 60; r++)
    text.push(after.getFormattedCellValue(sheet, r, 1));
  const all = text.join("\n");

  assert.match(all, /What April 2026 came to/, "the figures are on it");
  assert.match(all, /sales came to/);
  assert.match(all, /does not decide what counts as income/);
  assert.match(all, /About the tax in April 2026/, "and the tax notes");
  assert.match(all, /not a tax return and not advice/);
  after.free();
});

test("a month holding two currencies says so before anybody signs it", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    bank("b1", 500, "2026-04-12"),
    bank("b2", 300, "2026-04-20", { description: "STRIPE PAYMENTS" }),
  ]);
  mergeLines(m, "Square", [
    deposit("po_1", 500, "2026-04-10"),
    line({
      lineId: "po_2",
      businessDate: "2026-04-18",
      description: "Stripe payout",
      gross: 300,
      net: 300,
      settlementId: "po_2",
      currency: "EUR",
    }),
  ]);
  const said = closing(m).outstanding.find((one) => one.kind === "currency");
  assert.ok(said, "it is named as something to look at");
  assert.match(said!.says, /money in 2 currencies/);
  assert.match(said!.says, /£1300 over 3 lines/);
  assert.match(said!.says, /€300 over 1 line/);
  assert.match(said!.says, /Nothing here turns one into the other/);
  m.free();
});

test("one currency is not something to look at", () => {
  const m = goodApril();
  assert.deepEqual(
    closing(m).outstanding.filter((one) => one.kind === "currency"),
    [],
    "the ordinary case says nothing",
  );
  m.free();
});

test("the filed sheet says what money it is in", () => {
  const s = newState();
  const m = goodApril();
  s.importedWorkbook = encode(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", "2026-05-02");
  const filed = decode(s.importedWorkbook!);
  const sheet = filed
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Tie out 2026-04");
  assert.ok(sheet >= 0, "the sheet is there");
  const head: string[] = [];
  for (let c = 1; c <= 10; c++)
    head.push(filed.getFormattedCellValue(sheet, 4, c));
  // It leaves the app. On somebody else's desk a column of bare numbers
  // is a column of bare numbers.
  assert.ok(head.includes("Amount (GBP)"), `headings were ${head.join(", ")}`);
  assert.ok(head.includes("Bank amount (GBP)"));
  assert.ok(head.includes("Difference (GBP)"));
  filed.free();
});

test("the filed sheet says what was still open when it was signed", () => {
  const s = newState();
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    bank("b1", 500, "2026-04-10"),
    bank("b9", 240, "2026-04-22", { description: "TRANSFER FROM J OKORO" }),
  ]);
  mergeLines(m, "Square", [deposit("po_1", 500, "2026-04-09")]);
  s.importedWorkbook = encode(m);
  m.free();

  const ready = readyToClose(decode(s.importedWorkbook), "2026-04", {
    bank: ["Bank"],
  });
  assert.ok(ready.outstanding.length, "there is something to look at");

  // Signing it anyway is the owner's call. The paper has to say so.
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", "2026-05-02");
  const filed = decode(s.importedWorkbook!);
  const sheet = filed
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Tie out 2026-04");
  const text: string[] = [];
  for (let r = 1; r <= 80; r++)
    text.push(filed.getFormattedCellValue(sheet, r, 1));
  const said = text.join("\n");
  assert.match(said, /Still unsettled when this was signed/);
  assert.match(said, /TRANSFER FROM J OKORO/);
  filed.free();
});

test("a month with nothing open does not grow an empty heading", () => {
  const s = newState();
  const m = goodApril();
  s.importedWorkbook = encode(m);
  m.free();
  signOff(s, "2026-04", { bank: ["Bank"] }, "Morgan Reyes", "2026-05-02");
  const filed = decode(s.importedWorkbook!);
  const sheet = filed
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Tie out 2026-04");
  const text: string[] = [];
  for (let r = 1; r <= 80; r++)
    text.push(filed.getFormattedCellValue(sheet, r, 1));
  assert.ok(
    !text.join("\n").includes("Still unsettled"),
    "a tidy month says nothing about being untidy",
  );
  filed.free();
});
