import test from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import { argsOf, whyNotFound } from "../server/lookups.js";

/**
 * #N/A means "not found", which the person already knows. Every test
 * here is about saying why, and every why is something invisible on
 * screen: a trailing space, a number that is really text, a character
 * pasted out of a web page.
 */

/** A price list and a formula looking something up in it. */
function book(prices: string[], looking: string, formula: string) {
  const m = new Model("w", "en", "UTC", "en");
  prices.forEach((value, i) => {
    m.setUserInput(0, i + 1, 1, value);
    m.setUserInput(0, i + 1, 2, String((i + 1) * 10));
  });
  m.setUserInput(0, 1, 5, looking);
  m.setUserInput(0, 1, 7, formula);
  m.evaluate();
  return m;
}
const sheet = (m: Model) => m.getWorksheetsProperties()[0].name;
const ask = (m: Model) => whyNotFound(m, `${sheet(m)}!G1`);

test("the arguments of a call are split at the top level only", () => {
  assert.deepEqual(argsOf("VLOOKUP(E1,A1:B3,2,FALSE)"), [
    "E1",
    "A1:B3",
    "2",
    "FALSE",
  ]);
  assert.deepEqual(
    argsOf("INDEX(B1:B3,MATCH(E1,A1:A3,0))"),
    ["B1:B3", "MATCH(E1,A1:A3,0)"],
    "a nested call is one argument, not three",
  );
  assert.deepEqual(
    argsOf('VLOOKUP("a,b",A1:B3,2,FALSE)'),
    ['"a,b"', "A1:B3", "2", "FALSE"],
    "a comma inside quotes is not a separator",
  );
});

test("a trailing space in the list is named, with the cell it is in", () => {
  const m = book(["Apple ", "Banana"], "Apple", "=VLOOKUP(E1,A1:B2,2,FALSE)");
  const out = ask(m);
  assert.equal(out.why, "spaces");
  assert.match(out.says, /holds the same text with a space around it/);
  assert.match(out.says, /"Apple "/);
  assert.ok(out.evidence.includes("Sheet1!A1"), JSON.stringify(out.evidence));
  m.free();
});

test("a non-breaking space is called what it is, and where it comes from", () => {
  const m = book(
    ["Apple Pie", "Banana"],
    "Apple Pie",
    "=VLOOKUP(E1,A1:B2,2,FALSE)",
  );
  const out = ask(m);
  assert.equal(out.why, "invisible");
  assert.match(out.says, /invisible character/);
  assert.match(out.says, /pasting out of a web page/);
  m.free();
});

test("a number written as text is named, because on screen it looks the same", () => {
  const m = new Model("w", "en", "UTC", "en");
  // The list holds real numbers; the thing being looked up is text.
  m.setUserInput(0, 1, 1, "1001");
  m.setUserInput(0, 2, 1, "1002");
  m.setUserInput(0, 1, 5, "'1001");
  m.setUserInput(0, 1, 7, "=VLOOKUP(E1,A1:B2,2,FALSE)");
  m.evaluate();
  const out = whyNotFound(m, "Sheet1!G1");
  assert.equal(out.why, "text-for-number");
  assert.match(
    out.says,
    /one of them is a number and the other is the text of a number/,
  );
  assert.match(out.says, /which side of the cell the value sits on/);
  m.free();
});

test("a value sitting in the table but not the first column is the one people stare at", () => {
  const m = new Model("w", "en", "UTC", "en");
  // The code is in column B; VLOOKUP only ever searches column A. The
  // value is plainly on screen inside the range they named.
  m.setUserInput(0, 1, 1, "x");
  m.setUserInput(0, 1, 2, "Widget");
  m.setUserInput(0, 1, 5, "Widget");
  m.setUserInput(0, 1, 7, "=VLOOKUP(E1,A1:B1,2,FALSE)");
  m.evaluate();
  const out = whyNotFound(m, "Sheet1!G1");
  assert.equal(out.why, "wrong-column");
  assert.match(out.says, /but in column B/);
  assert.match(out.says, /only ever searches the first column/);
  assert.match(out.fix, /INDEX and MATCH/);
  assert.ok(out.evidence.includes("Sheet1!B1"), JSON.stringify(out.evidence));
  m.free();
});

test("an approximate lookup down unsorted values is named as the trap it is", () => {
  // The last argument left out, which is what people copy from the web.
  // Cherry would have quietly returned Pear's price; Aardvark, sorting
  // before everything, is the one that fails loudly instead.
  const m = book(
    ["Pear", "Apple", "Banana"],
    "Aardvark",
    "=VLOOKUP(E1,A1:B3,2)",
  );
  const out = ask(m);
  assert.equal(out.why, "sorted");
  assert.match(out.says, /approximate lookup/);
  assert.match(out.says, /as easily return the wrong answer as none/);
  assert.match(out.fix, /Add FALSE/);
  m.free();
});

test("genuinely missing is an answer too, with the nearest things it did find", () => {
  const m = book(
    ["Apple", "Banana", "Cherry"],
    "Appel",
    "=VLOOKUP(E1,A1:B3,2,FALSE)",
  );
  const out = ask(m);
  assert.equal(out.why, "not-there");
  assert.match(out.says, /in any spelling this could find/);
  assert.deepEqual(
    out.nearest.map((one) => one.value),
    ["Apple"],
    "did you mean this one is the next thought",
  );
  m.free();
});

test("XLOOKUP and MATCH are taken apart the same way", () => {
  for (const formula of [
    "=XLOOKUP(E1,A1:A2,B1:B2)",
    "=MATCH(E1,A1:A2,0)",
    "=INDEX(B1:B2,MATCH(E1,A1:A2,0))",
  ]) {
    const m = book(["Apple ", "Banana"], "Apple", formula);
    assert.equal(ask(m).why, "spaces", formula);
    m.free();
  }
});

test("a cell that is not failing is told so rather than diagnosed", () => {
  const m = book(["Apple", "Banana"], "Apple", "=VLOOKUP(E1,A1:B2,2,FALSE)");
  const out = ask(m);
  assert.equal(out.why, "fine");
  assert.match(out.says, /is not saying it could not find anything/);
  m.free();
});

test("what it cannot take apart, it says it cannot take apart", () => {
  const m = book(["Apple"], "Apple", "=NA()");
  assert.equal(ask(m).why, "unreadable");
  const plain = book(["Apple"], "Apple", "just text");
  assert.match(ask(plain).says, /holds no formula/);
  m.free();
  plain.free();
});
