import assert from "node:assert/strict";
import test from "node:test";
import { formatter } from "../src/dashboard/data.js";
import { scaleOf, sizesOf } from "../src/dashboard/scale.js";

test("an axis starts at nothing and ends on a round figure above the peak", () => {
  const scale = scaleOf([48_210, 51_940, 33_980]);
  assert.equal(scale.bottom, 0);
  assert.equal(scale.top, 80_000);
  assert.deepEqual(scale.ticks, [0, 20_000, 40_000, 60_000, 80_000]);
});

test("costs written as minuses hang below zero instead of lying flat on it", () => {
  // The wages row of an ordinary profit and loss.
  const wages = [-14_250, -14_250, -14_610, -14_610, -15_180, -12_140];
  const scale = scaleOf(wages);
  assert.equal(scale.top, 0);
  assert.ok(scale.bottom <= -15_180, "the lowest figure is on the axis");
  assert.ok(scale.ticks.includes(0));
  assert.equal(scale.ticks.at(-1), 0);
  assert.ok(
    !scale.ticks.some((tick) => Object.is(tick, -0)),
    "no minus nought",
  );
});

test("gains and losses share one axis, with zero on it", () => {
  const scale = scaleOf([1_200, -300, 450, -80]);
  assert.ok(scale.top >= 1_200 && scale.bottom <= -300);
  assert.ok(scale.ticks.includes(0));
  const gaps = scale.ticks.slice(1).map((tick, i) => tick - scale.ticks[i]);
  assert.ok(gaps.every((gap) => Math.abs(gap - scale.step) < 1e-9));
});

test("nothing to show is still an axis", () => {
  for (const values of [[], [0, 0], [Number.NaN]])
    assert.deepEqual(scaleOf(values).ticks, [0, 0.25, 0.5, 0.75, 1]);
});

test("parts of a whole are compared by size, costs included", () => {
  assert.deepEqual(sizesOf([-85_040, -25_200, 0]), [85_040, 25_200, 0]);
  assert.deepEqual(sizesOf([300, 100]), [300, 100]);
  // A refund among sales is not a slice of them.
  assert.deepEqual(sizesOf([300, -40]), [300, 0]);
});

const dollars = formatter({ format: "currency", currency: "$" });

test("a cost is written the way people write one, with the minus first", () => {
  assert.equal(dollars.full(-14_250), "-$14,250");
  assert.equal(dollars.full(-0.004), "$0", "too small to see is not a minus");
  assert.equal(dollars.short(-15_180), "-$15.2K");
  assert.equal(dollars.short(-5_000), "-$5,000");
  const rupees = formatter({ format: "currency", currency: "₹" });
  assert.equal(rupees.full(-125_000), "-₹1,25,000");
  const kroner = formatter({ format: "currency", currency: "kr" });
  assert.equal(kroner.full(-50), "-kr 50");
});

test("the steps of one axis are all in the same unit", () => {
  const steps = [-20_000, -15_000, -10_000, -5_000, 0];
  assert.deepEqual(steps.map(dollars.axis(steps)), [
    "-$20K",
    "-$15K",
    "-$10K",
    "-$5K",
    "$0",
  ]);
  const small = [0, 250, 500, 750, 1_000];
  assert.deepEqual(small.map(dollars.axis(small)), [
    "$0",
    "$250",
    "$500",
    "$750",
    "$1,000",
  ]);
  const share = formatter({ format: "percent", currency: "" });
  assert.deepEqual([0, 0.5, 1].map(share.axis([0, 0.5, 1])), [
    "0%",
    "50%",
    "100%",
  ]);
});
