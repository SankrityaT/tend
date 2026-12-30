import test from "node:test";
import assert from "node:assert/strict";
import { Model, encode, decode } from "../server/calculation.js";
import { mergeLines } from "../server/sync.js";
import { signOff } from "../server/closing.js";
import { booksState, recentMonths } from "../server/books.js";
import { newState } from "../server/domain.js";
import type { Feedline } from "../server/feeds.js";

/**
 * Somebody opening the app has one question, and it is never "what does
 * this screen do". It is whether there is anything they need to do. The
 * answer has to be one sentence, and it has to pick the right one.
 */

const line = (
  id: string,
  amount: number,
  date: string,
  over = {},
): Feedline => ({
  lineId: id,
  occurredAt: "",
  businessDate: date,
  reference: "",
  description: "SQUARE INC",
  party: "",
  gross: amount,
  fee: null,
  net: amount,
  tax: null,
  currency: "GBP",
  settlementId: "",
  tender: "",
  status: "",
  rest: {},
  ...over,
});
const TODAY = "2026-05-14";

/** A workbook with a complete April and a part-finished May. */
function books() {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [
    line("b0", 300, "2026-03-11"),
    line("b1", 500, "2026-04-10"),
    line("b2", 700, "2026-04-29"),
    line("b3", 90, "2026-05-06"),
  ]);
  mergeLines(m, "Square", [
    line("po_0", 300, "2026-03-10", {
      settlementId: "po_0",
      description: "Square deposit",
    }),
    line("po_1", 500, "2026-04-09", {
      settlementId: "po_1",
      description: "Square deposit",
    }),
    line("po_2", 700, "2026-04-28", {
      settlementId: "po_2",
      description: "Square deposit",
    }),
  ]);
  const s = newState();
  s.importedWorkbook = encode(m);
  s.rules.owner = "Morgan Reyes";
  return { m, s };
}

test("the months it asks about are this one and the few before it", () => {
  assert.deepEqual(recentMonths("2026-05-14"), [
    "2026-05",
    "2026-04",
    "2026-03",
  ]);
  assert.deepEqual(recentMonths("2026-01-03", 2), ["2026-01", "2025-12"]);
});

test("a month that is finished is nobody's homework: signing it off is never suggested", () => {
  const { m, s } = books();
  const out = booksState(s, m, TODAY);
  assert.equal(out.months[1].ready, true);
  assert.equal(out.next, null);
  assert.equal(out.needing, 0);
  m.free();
});

test("the month still running is never chased", () => {
  const { m, s } = books();
  const out = booksState(s, m, TODAY);
  assert.equal(out.months[0].period, "2026-05");
  assert.equal(
    out.next,
    null,
    "May is not over, so there is nothing to be behind on",
  );
  m.free();
});

test("once everything is signed there is nothing to say", () => {
  const { m, s } = books();
  signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-05-02T09:00:00.000Z",
  );
  signOff(
    s,
    "2026-03",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-04-02T09:00:00.000Z",
  );
  const after = decode(s.importedWorkbook!);
  const out = booksState(s, after, TODAY);
  assert.equal(
    out.next,
    null,
    "silence is the right answer to a tidy set of books",
  );
  assert.equal(out.months[1].closed?.by, "Morgan Reyes");
  after.free();
  m.free();
});

test("money that cannot go in outranks everything else", () => {
  const { m, s } = books();
  const out = booksState(s, m, TODAY, { "2026-04": 3 });
  assert.match(
    out.next!,
    /3 lines are waiting to go into a month you have signed/,
  );
  m.free();
});

test("a signed month that has moved outranks an unsigned one", () => {
  const { m, s } = books();
  signOff(
    s,
    "2026-03",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-04-02T09:00:00.000Z",
  );
  // March moves after the fact.
  const edit = decode(s.importedWorkbook!);
  mergeLines(edit, "Bank", [line("late", 40, "2026-03-15")]);
  s.importedWorkbook = encode(edit);
  const out = booksState(s, edit, TODAY);
  assert.match(out.next!, /March 2026 has changed since it was signed off/);
  edit.free();
  m.free();
});

test("payments nobody has explained are what is asked about, in plain words", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [line("b1", 500, "2026-04-10")]);
  mergeLines(m, "Square", [
    line("po_1", 900, "2026-04-09", { settlementId: "po_1" }),
  ]);
  const s = newState();
  s.importedWorkbook = encode(m);
  const out = booksState(s, m, TODAY);
  assert.match(out.next!, /Money came in and I’m not sure what it was/);
  assert.equal(out.nextAt, "money");
  m.free();
});

test("a month nothing happened in is never chased", () => {
  const { m, s } = books();
  const out = booksState(s, m, "2026-03-04");
  // February is empty; January is empty. Neither is work.
  assert.deepEqual(
    out.months.slice(1).map((one) => one.empty),
    [true, true],
  );
  assert.equal(out.next, null);
  m.free();
});

test("with nothing connected at all it says nothing rather than inventing work", () => {
  const m = new Model("w", "en", "UTC", "en");
  const s = newState();
  s.importedWorkbook = encode(m);
  const out = booksState(s, m, TODAY);
  assert.equal(out.next, null);
  assert.equal(out.months.length, 3);
  m.free();
});

test("the count says how many things need a person, not how much data there is", () => {
  const { m, s } = books();
  // Two months nobody has signed are not two things to do.
  assert.equal(booksState(s, m, TODAY).needing, 0);
  // Two lines that cannot get into a signed month are, and so is whatever
  // is worth asking about.
  assert.equal(booksState(s, m, TODAY, { "2026-04": 2 }).needing, 2);
  assert.equal(booksState(s, m, TODAY, { "2026-04": 2 }, [], 3).needing, 5);
  m.free();
});

test("a tidy set of books counts nothing, because there is nothing", () => {
  const { m, s } = books();
  signOff(
    s,
    "2026-04",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-05-02T09:00:00.000Z",
  );
  signOff(
    s,
    "2026-03",
    { bank: ["Bank"] },
    "Morgan Reyes",
    "2026-04-02T09:00:00.000Z",
  );
  const after = decode(s.importedWorkbook!);
  assert.equal(booksState(s, after, TODAY).needing, 0);
  after.free();
  m.free();
});

test("asking again reads the workbook as it now is, not as it was", () => {
  const { m, s } = books();
  const before = booksState(s, m, TODAY);
  assert.equal(
    before.months[1].outstanding.filter((one) => one.kind === "unexplained")
      .length,
    0,
    "April explains itself to begin with",
  );

  // Money arrives in April that nothing accounts for. A reader kept
  // from the last question would not see it.
  mergeLines(m, "Bank", [
    line("mystery", 55, "2026-04-14", { description: "WHO IS THIS" }),
  ]);
  const after = booksState(s, m, TODAY);
  assert.equal(
    after.months[1].outstanding.filter((one) => one.kind === "unexplained")
      .length,
    1,
    "and the next question sees it",
  );
  m.free();
});

/** What a connection looks like once it has stopped working. */
const stopped = (label: string, since: string, says: string, failures = 4) => ({
  id: "c1",
  feed: "square",
  label,
  // The provider's own words, which are not what the first screen says.
  error: "Invalid API Key provided: rk_live_****************9876",
  kind: "refused" as const,
  says,
  since,
  failures,
});

test("a feed that has stopped comes before anything else", () => {
  const { m, s } = books();
  const out = booksState(s, m, TODAY, { "2026-04": 3 }, [
    stopped(
      "Alder Court till",
      "2026-04-21T09:00:00.000Z",
      "Its key was refused, so it needs a new one.",
    ),
  ]);
  assert.match(out.next!, /Nothing has come from Alder Court till for 23 days/);
  assert.match(out.next!, /Its key was refused, so it needs a new one\./);
  assert.ok(
    !out.next!.includes("rk_live"),
    "a first screen does not carry a provider's message to a developer",
  );
  assert.equal(out.silent.length, 1);
  assert.equal(out.silent[0].days, 23);
  m.free();
});

test("a stopped feed counts among the things needing a person", () => {
  const { m, s } = books();
  const quiet = booksState(s, m, TODAY);
  const loud = booksState(s, m, TODAY, {}, [
    stopped(
      "Beck Lane till",
      "2026-05-13T09:00:00.000Z",
      "It could not be reached.",
    ),
  ]);
  assert.equal(loud.needing, quiet.needing + 1);
  m.free();
});

test("nothing is said about feeds that are working", () => {
  const { m, s } = books();
  const out = booksState(s, m, TODAY, {}, []);
  assert.deepEqual(out.silent, []);
  assert.equal(out.next, null);
  m.free();
});
