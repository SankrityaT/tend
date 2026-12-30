import test from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import { taxLook, CAVEAT } from "../server/tax-checks.js";
import type { Feedline } from "../server/feeds.js";

/**
 * These say things about the figures, never about what anybody owes.
 * The line matters: what rate a supply carries is a question about the
 * law and this has no business answering it, while "eleven of these
 * imply a different rate from the other four hundred" is a statement
 * about the data and is exactly what a person wants before signing.
 */

const sale = (id: string, gross: number, tax: number | null, date: string) =>
  ({
    lineId: id,
    occurredAt: "",
    businessDate: date,
    reference: "",
    description: "Card payment",
    party: "",
    gross,
    fee: null,
    net: gross,
    tax,
    currency: "GBP",
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  }) satisfies Feedline;

/** A month of ordinary standard-rated sales. */
function month(make: (n: number) => Feedline, count = 20) {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(
    m,
    "Square",
    Array.from({ length: count }, (_, i) => make(i)),
  );
  return m;
}
const at20 = (gross: number) => Number((gross / 6).toFixed(2));
const look = (m: Model) => taxLook(m, "2026-04", { bank: ["Bank"] });

test("a clean month of one rate says nothing, and says what the rate looked like", () => {
  const m = month((i) =>
    sale(`s${i}`, 12, at20(12), `2026-04-${10 + (i % 10)}`),
  );
  const out = look(m);
  assert.equal(out.stated, 20);
  assert.ok(out.usualRate && Math.abs(out.usualRate - 0.2) < 0.005);
  assert.deepEqual(out.notes, [], "nothing to say is a valid answer");
  m.free();
});

test("a handful at a different rate are pointed at, not judged", () => {
  const m = month((i) =>
    i < 3
      ? sale(`s${i}`, 12, Number(((12 * 0.05) / 1.05).toFixed(2)), "2026-04-11")
      : sale(`s${i}`, 12, at20(12), "2026-04-12"),
  );
  const out = look(m);
  const rate = out.notes.find((one) => one.kind === "rate");
  assert.ok(rate, "the odd ones out are found");
  assert.equal(rate!.rows, 3);
  assert.match(rate!.says, /different rate from the 20%/);
  assert.match(
    rate!.says,
    /may be exactly right/,
    "and are never called wrong: a reduced rate is a legal question",
  );
  assert.ok(rate!.at, "with somewhere to look");
  m.free();
});

test("rounding down every time is named, because it never rounds back", () => {
  // 12.99 at 20% is 2.165: always taken down to 2.16.
  const m = month((i) =>
    sale(`s${i}`, 12.99, 2.16, `2026-04-${10 + (i % 10)}`),
  );
  const out = look(m);
  const rounding = out.notes.find((one) => one.kind === "rounding");
  assert.ok(rounding);
  assert.match(rounding!.says, /rounded down on 20 of 20/);
  assert.match(rounding!.says, /never rounds back/);
  m.free();
});

test("rounding both ways in one month is named as the inconsistency it is", () => {
  const m = month((i) =>
    sale(`s${i}`, 12.99, i % 2 ? 2.16 : 2.17, `2026-04-${10 + (i % 10)}`),
  );
  const rounding = look(m).notes.find((one) => one.kind === "rounding");
  assert.ok(rounding);
  assert.match(rounding!.says, /rounded down on 10 lines and up on 10/);
  m.free();
});

test("fractions of a penny are surfaced, because where they round changes the total", () => {
  const m = month((i) =>
    i === 0
      ? sale("odd", 12.005, 2.001, "2026-04-11")
      : sale(`s${i}`, 12, at20(12), "2026-04-11"),
  );
  const pennies = look(m).notes.find((one) => one.kind === "pennies");
  assert.ok(pennies);
  assert.equal(pennies!.rows, 1);
  m.free();
});

test("the same amount on the same day on two sheets is how money gets counted twice", () => {
  const m = month((i) => sale(`s${i}`, 12, at20(12), "2026-04-11"));
  mergeLines(m, "Typed in by hand", [sale("h1", 12, at20(12), "2026-04-11")]);
  const twice = look(m).notes.find((one) => one.kind === "duplicate");
  assert.ok(twice);
  assert.match(twice!.says, /more than one sheet/);
  assert.match(twice!.says, /ordinary where a till and a processor both saw/);
  m.free();
});

test("lines with no tax at all are noted without being called a mistake", () => {
  const m = month((i) =>
    i < 5
      ? sale(`z${i}`, 12, null, "2026-04-11")
      : sale(`s${i}`, 12, at20(12), "2026-04-11"),
  );
  const shape = look(m).notes.find((one) => one.kind === "shape");
  assert.ok(shape);
  assert.match(
    shape!.says,
    /Zero-rated and exempt sales look exactly like this/,
  );
  m.free();
});

test("too few lines to say anything says nothing", () => {
  const m = month((i) => sale(`s${i}`, 12, at20(12), "2026-04-11"), 3);
  const out = look(m);
  assert.equal(out.usualRate, null, "three sales are not the shape of a month");
  assert.deepEqual(
    out.notes.filter((one) => one.kind === "rate" || one.kind === "rounding"),
    [],
  );
  m.free();
});

test("a month outside the period is not this month's business", () => {
  const m = month((i) => sale(`s${i}`, 12.99, 2.16, "2026-05-11"));
  const out = look(m);
  assert.equal(out.stated, 0);
  assert.deepEqual(out.notes, []);
  m.free();
});

test("it says out loud that it is not a tax return", () => {
  const m = month((i) => sale(`s${i}`, 12, at20(12), "2026-04-11"));
  assert.equal(look(m).caveat, CAVEAT);
  assert.match(CAVEAT, /not a tax return and not advice/);
  assert.match(CAVEAT, /yours and your accountant's to decide/);
  m.free();
});

test("a month whose tax runs at a different rate from the months before it is noticed", () => {
  const m = new Model("w", "en", "UTC", "en");
  const lines: Feedline[] = [];
  // February and March at twenty percent.
  for (const month of ["2026-02", "2026-03"])
    for (let i = 0; i < 12; i++)
      lines.push(sale(`${month}-${i}`, 12, at20(12), `${month}-1${i % 9}`));
  // April at five, which is either a real change or the start of one.
  for (let i = 0; i < 12; i++)
    lines.push(
      sale(
        `apr-${i}`,
        12,
        Number(((12 * 0.05) / 1.05).toFixed(2)),
        `2026-04-1${i % 9}`,
      ),
    );
  mergeLines(m, "Square", lines);
  const shape = taxLook(m, "2026-04", { bank: ["Bank"] }).notes.find((one) =>
    /against/.test(one.says),
  );
  assert.ok(shape, "the months are compared, which needs them side by side");
  assert.match(shape!.says, /runs at 5%, against 20%/);
  assert.match(
    shape!.says,
    /Either what is being sold has changed, or something has/,
  );
  m.free();
});

test("a steady month says nothing about the months before it", () => {
  const m = new Model("w", "en", "UTC", "en");
  const lines: Feedline[] = [];
  for (const month of ["2026-02", "2026-03", "2026-04"])
    for (let i = 0; i < 12; i++)
      lines.push(sale(`${month}-${i}`, 12, at20(12), `${month}-1${i % 9}`));
  mergeLines(m, "Square", lines);
  assert.equal(
    taxLook(m, "2026-04", { bank: ["Bank"] }).notes.filter((one) =>
      /against/.test(one.says),
    ).length,
    0,
  );
  m.free();
});

test("the same number in different money is not the same money twice", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [sale("s1", 100, 20, "2026-04-10")]);
  mergeLines(m, "Stripe", [
    { ...sale("p1", 100, 20, "2026-04-10"), currency: "EUR" },
  ]);
  const out = taxLook(m, "2026-04", { bank: [] });
  assert.deepEqual(
    out.notes.filter((one) => one.kind === "duplicate"),
    [],
    "a coincidence is not double counting",
  );
  m.free();
});

test("the same amount on two sheets in one currency is still worth saying", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [sale("s1", 100, 20, "2026-04-10")]);
  mergeLines(m, "Stripe", [sale("p1", 100, 20, "2026-04-10")]);
  const out = taxLook(m, "2026-04", { bank: [] });
  assert.equal(
    out.notes.filter((one) => one.kind === "duplicate").length,
    1,
    "the check still works where it should",
  );
  m.free();
});
