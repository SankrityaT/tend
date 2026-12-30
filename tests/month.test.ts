import test from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import { monthSummary, CAVEAT } from "../server/month.js";
import type { Feedline } from "../server/feeds.js";

/**
 * Arithmetic and nothing else. What somebody wants at the end of a month
 * is what they took, what it cost to take it, and what is left; what
 * they must not be handed is a product's opinion about which of it
 * counts as income.
 */

const L = (o: Partial<Feedline> & { lineId: string }): Feedline => ({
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
  ...o,
});
const look = (m: Model) => monthSummary(m, "2026-04", { bank: ["Bank"] });

/** A month: two sales, the deposit that sends them, and the bank. */
function month() {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    L({
      lineId: "b1",
      businessDate: "2026-04-17",
      description: "SQUARE INC",
      gross: 1330,
      net: 1330,
    }),
    L({
      lineId: "b2",
      businessDate: "2026-04-18",
      description: "RENT",
      gross: -800,
      net: -800,
    }),
    L({
      lineId: "b3",
      businessDate: "2026-04-25",
      description: "RENT",
      gross: -200,
      net: -200,
    }),
  ]);
  mergeLines(m, "Square", [
    L({
      lineId: "p1",
      businessDate: "2026-04-15",
      description: "Card payment",
      gross: 900,
      fee: 26,
      net: 874,
    }),
    L({
      lineId: "p2",
      businessDate: "2026-04-15",
      description: "Card payment",
      gross: 500,
      fee: 44,
      net: 456,
    }),
    // The deposit is the same money again, on its way to the bank.
    L({
      lineId: "po_7",
      businessDate: "2026-04-16",
      description: "Square deposit",
      gross: 1330,
      net: 1330,
      settlementId: "po_7",
    }),
  ]);
  return m;
}

test("the takings are the sales, and a deposit is not a sale", () => {
  const m = month();
  const out = look(m);
  assert.equal(out.takings!.count, 2, "the deposit is the same money again");
  assert.equal(out.takings!.gross, 1400);
  assert.equal(out.takings!.kept, 70);
  assert.equal(out.takings!.net, 1330);
  m.free();
});

test("the bank says what actually moved, both ways", () => {
  const m = month();
  const out = look(m);
  assert.equal(out.bank!.in.total, 1330);
  assert.equal(out.bank!.out.total, -1000);
  assert.equal(out.bank!.net, 330);
  assert.match(out.says.join(" "), /leaving it up \u00a3330 over the month/);
  m.free();
});

test("the biggest few are named, and the same name adds up once", () => {
  const m = month();
  const out = look(m);
  assert.deepEqual(out.bank!.out.most, [
    { what: "RENT", total: -1000, count: 2 },
  ]);
  m.free();
});

test("what has not settled is left out of the net and said out loud", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [
    L({
      lineId: "p1",
      businessDate: "2026-04-15",
      gross: 900,
      fee: 26,
      net: 874,
    }),
    L({
      lineId: "p2",
      businessDate: "2026-04-29",
      gross: 500,
      fee: null,
      net: null,
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.takings!.gross, 1400);
  assert.equal(out.takings!.kept, 26, "only what is actually known");
  assert.equal(out.takings!.unsettled, 1);
  assert.match(out.says.join(" "), /has not settled/);
  m.free();
});

test("another month is another month", () => {
  const m = month();
  const out = monthSummary(m, "2026-05", { bank: ["Bank"] });
  assert.equal(out.takings, null);
  assert.equal(out.bank!.in.count, 0);
  assert.match(out.says.join(" "), /took in 0/);
  m.free();
});

test("an empty workbook says there is nothing to add up", () => {
  const m = new Model("w", "en", "UTC", "en");
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.bank, null);
  assert.equal(out.takings, null);
  assert.match(out.says[0], /nothing in this month to add up/);
  m.free();
});

test("it says what it is not doing", () => {
  const m = month();
  assert.equal(look(m).caveat, CAVEAT);
  assert.match(CAVEAT, /does not decide what counts as income/);
  assert.match(CAVEAT, /transfer between your own accounts/);
  m.free();
});

test("money given back is counted apart, not folded into the takings", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [
    L({
      lineId: "p1",
      businessDate: "2026-04-15",
      gross: 900,
      fee: 26,
      net: 874,
    }),
    L({
      lineId: "p2",
      businessDate: "2026-04-16",
      gross: 500,
      fee: 15,
      net: 485,
    }),
    // A refund: a sale undone, not a sale and not a cost.
    L({
      lineId: "rf1",
      businessDate: "2026-04-20",
      description: "Refund",
      gross: -200,
      fee: -6,
      net: -194,
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.takings!.count, 2, "a refund is not a sale");
  assert.equal(out.takings!.gross, 1400, "and does not reduce what was sold");
  assert.deepEqual(out.takings!.refunds, { count: 1, total: 200 });
  assert.equal(out.takings!.kept, 35, "the processor gave its cut back too");
  assert.equal(out.takings!.net, 1165, "1400 less 200 given back less 35 kept");
  assert.match(out.says[0], /less \u00a3200 given back over 1 refund/);
  m.free();
});

test("a month with nothing given back does not mention refunds", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [
    L({
      lineId: "p1",
      businessDate: "2026-04-15",
      gross: 900,
      fee: 26,
      net: 874,
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.takings!.refunds.count, 0);
  assert.ok(!out.says[0].includes("given back"));
  m.free();
});

test("money in another currency is never added into the total", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Stripe", [
    L({ lineId: "p1", businessDate: "2026-04-10", gross: 100, fee: 0 }),
    L({ lineId: "p2", businessDate: "2026-04-10", gross: 220, fee: 0 }),
    L({
      lineId: "p3",
      businessDate: "2026-04-11",
      gross: 100,
      fee: 0,
      currency: "EUR",
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.currency, "GBP", "the books are in what most of it is in");
  assert.equal(out.takings!.gross, 320, "not 420");
  assert.equal(out.takings!.count, 2);
  assert.equal(out.alongside.length, 1);
  assert.equal(out.alongside[0].currency, "EUR");
  // The same figures to the same depth, not a footnote: a summary that
  // shrinks real money is worse than one that is merely wrong.
  assert.equal(out.alongside[0].takings!.gross, 100);
  assert.equal(out.alongside[0].takings!.count, 1);
  assert.equal(out.alongside[0].takings!.net, 100);
  assert.match(out.says[0], /2 sales came to £320\./);
  assert.match(out.says.join(" "), /Separately, 1 sale came to €100\./);
  assert.match(out.says.join(" "), /a rate on a day, and that is yours/);
  m.free();
});

test("every figure carries the unit it is in", () => {
  const m = month();
  const out = look(m);
  assert.equal(out.currency, "GBP");
  const said = out.says.join(" ");
  for (const amount of [
    out.takings!.gross,
    out.takings!.kept,
    out.takings!.net,
    out.bank!.in.total,
    Math.abs(out.bank!.out.total),
    Math.abs(out.bank!.net),
  ])
    assert.ok(
      said.includes(`£${amount}`),
      `${amount} is said as pounds, not bare, in: ${said}`,
    );
  m.free();
});

test("sheets that never said what the money was do not get a unit invented", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Stripe", [
    L({
      lineId: "p1",
      businessDate: "2026-04-10",
      gross: 100,
      fee: 0,
      currency: "",
    }),
    L({
      lineId: "p2",
      businessDate: "2026-04-11",
      gross: 40,
      fee: 0,
      currency: "",
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.currency, "");
  assert.equal(out.takings!.gross, 140, "they are still all the same money");
  assert.deepEqual(out.alongside, []);
  assert.match(out.says[0], /2 sales came to 140\./);
  m.free();
});

test("a line with no currency belongs to whatever the rest are in", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Stripe", [
    L({ lineId: "p1", businessDate: "2026-04-10", gross: 100, fee: 0 }),
    L({
      lineId: "p2",
      businessDate: "2026-04-11",
      gross: 40,
      fee: 0,
      currency: "",
    }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: [] });
  assert.equal(out.currency, "GBP");
  assert.equal(out.takings!.gross, 140, "the quiet one is not left out");
  assert.deepEqual(out.alongside, []);
  m.free();
});

test("the bank decides what the books are in, not the busiest month", () => {
  const m = new Model("w", "en", "UTC", "en");
  // A good month for the euro side. The books are still in pounds,
  // because that is the account the money lands in.
  mergeLines(m, "Stripe", [
    L({ lineId: "p1", businessDate: "2026-04-10", gross: 100, fee: 0 }),
    L({
      lineId: "p2",
      businessDate: "2026-04-11",
      gross: 900,
      fee: 0,
      currency: "EUR",
    }),
  ]);
  mergeLines(m, "Bank", [
    L({ lineId: "b1", businessDate: "2026-04-14", gross: 100, net: 100 }),
  ]);
  const out = monthSummary(m, "2026-04", { bank: ["Bank"] });
  assert.equal(out.currency, "GBP", "the bank account is one currency");
  assert.equal(out.takings!.gross, 100);
  assert.equal(out.alongside[0].currency, "EUR");
  assert.equal(out.alongside[0].takings!.gross, 900);
  m.free();
});

test("another currency with only bank lines reads as a sentence", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    L({ lineId: "b1", businessDate: "2026-04-13", gross: 500, net: 500 }),
    L({
      lineId: "b2",
      businessDate: "2026-04-14",
      gross: 300,
      net: 300,
      currency: "EUR",
    }),
  ]);
  mergeLines(m, "Stripe", [
    L({ lineId: "p1", businessDate: "2026-04-10", gross: 500, fee: 0 }),
  ]);
  const said = monthSummary(m, "2026-04", { bank: ["Bank"] }).says.join(" ");
  assert.match(said, /Separately, the bank took in €300/);
  assert.ok(
    !said.includes("Separately, The"),
    "a sentence does not start in the middle of itself",
  );
  assert.ok(
    !/paid out €\d+ in EUR/.test(said),
    "the sign on the figure already says which money it is",
  );
  m.free();
});
