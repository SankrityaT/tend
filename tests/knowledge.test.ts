import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { Model, decode, encode } from "../server/calculation.js";
import { requestScope } from "../server/context.js";
import { event } from "../server/domain.js";
import {
  asked,
  A_DAY,
  believe,
  decide,
  forget,
  knows,
  learn,
  nothingYet,
  take,
  type Noticed,
} from "../server/knowledge/engine.js";
import { payer } from "../server/knowledge/payments.js";
import {
  answer,
  brief,
  fillIn,
  migrateKnowledge,
  skip,
  unlearn,
} from "../server/knowledge/service.js";
import {
  archiveWorkspace,
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import { readFeedSheet } from "../server/reconcile.js";
import { mergeLines } from "../server/sync.js";
import type { Feedline } from "../server/feeds.js";

// The rules are tested on parcels, not payments: they know about neither.
const NOW = new Date("2026-12-25T12:00:00Z");
const saw = (
  subject: string,
  value: string,
  by: "you" | "file",
  from: string,
  at = "2026-01-01",
): Noticed => ({ topic: "parcel", subject, value, by, from, at });
const of = (...all: Noticed[]) => believe(learn([], all)[0]);
const gap = (subject: string, weight = 1) => ({
  topic: "parcel",
  subject,
  weight,
});

test("what is forgotten stays forgotten until you say it again", () => {
  const files = [1, 2, 3].map((n) => saw("a", "Books", "file", `${n}`));
  const known = take(nothingYet(), files);
  assert.deepEqual(
    knows(known).map((one) => [one.subject, one.value]),
    [["a", "Books"]],
  );
  // The same file is read again each time something in it is changed.
  const after = take(forget(known, gap("a")), files);
  assert.deepEqual(knows(after), []);
  assert.equal(decide([gap("a")], after, NOW).questions.length, 1);
  const told = take(after, [saw("a", "Shoes", "you", "x")]);
  assert.equal(knows(told)[0].value, "Shoes");
  assert.deepEqual(told.unheard, []);
});

test("what you say beats what files show, and your last word beats your first", () => {
  assert.equal(
    of(
      saw("a", "Books", "file", "1"),
      saw("a", "Books", "file", "2"),
      saw("a", "Books", "file", "3"),
      saw("a", "Shoes", "you", "x", "2026-02-01"),
    )?.value,
    "Shoes",
  );
  assert.equal(
    of(
      saw("a", "Shoes", "you", "x", "2026-02-01"),
      saw("a", "Hats", "you", "y", "2026-03-01"),
    )?.value,
    "Hats",
  );
});

test("files make it sure only when enough of them agree", () => {
  assert.equal(of(saw("a", "Books", "file", "1"))?.how, "likely");
  // Read again, the same place is still one thing seen.
  assert.equal(
    of(...[1, 2, 3].map(() => saw("a", "Books", "file", "1")))?.how,
    "likely",
  );
  assert.equal(
    of(...["1", "2", "3"].map((f) => saw("a", "Books", "file", f)))?.how,
    "sure",
  );
  assert.equal(
    of(saw("a", "Books", "file", "1"), saw("a", "Shoes", "file", "2")),
    null,
  );
});

test("it does not ask what it knows, asks what matters most first, and stops when it is told to", () => {
  let k = nothingYet();
  k.facts = learn(
    [],
    [saw("known", "Books", "you", "x"), saw("guess", "Hats", "file", "1")],
  );
  const gaps = [
    gap("small", 1),
    gap("known", 99),
    gap("guess", 5),
    gap("big", 50),
  ];
  const out = decide(gaps, k, NOW);
  assert.deepEqual(
    out.known.map((one) => one.subject),
    ["known"],
  );
  assert.deepEqual(
    out.questions.map((one) => [one.subject, one.guess?.value]),
    [
      ["big", undefined],
      ["guess", "Hats"],
      ["small", undefined],
    ],
  );

  k = asked(k, gap("big"), "skipped", NOW);
  const has = (at: string) =>
    decide(gaps, k, new Date(at)).questions.some(
      (one) => one.subject === "big",
    );
  assert.equal(has("2026-12-26T12:00:00Z"), false, "not the next day");
  assert.equal(has("2026-12-29T12:00:00Z"), true, "once more, later");
  k = asked(k, gap("big"), "skipped", new Date("2026-12-29T12:00:00Z"));
  assert.equal(has("2027-12-29T12:00:00Z"), false, "and never after that");
});

test("a few a day is all it brings up by itself", () => {
  const gaps = Array.from({ length: 20 }, (_, i) => gap(`n${i}`));
  let k = nothingYet();
  assert.equal(decide(gaps, k, NOW).nudge, A_DAY);
  for (let i = 0; i < A_DAY; i++) k = asked(k, gap(`n${i}`), "answered", NOW);
  assert.equal(decide(gaps, k, NOW).nudge, 0);
  assert.equal(decide(gaps, k, new Date("2026-12-26T12:00:00Z")).nudge, A_DAY);
});

test("forgetting something lets it be asked again", () => {
  let k = nothingYet();
  k.facts = learn([], [saw("a", "Books", "you", "x")]);
  k = forget(k, gap("a"));
  assert.deepEqual(
    decide([gap("a")], k, NOW).questions.map((one) => one.subject),
    ["a"],
  );
});

test("a payer is the same one whatever date or number the bank puts after it", () => {
  assert.equal(
    payer("SQUARE INC DEPOSIT 1103"),
    payer("Square Inc Deposit 1204 #88"),
  );
  assert.notEqual(payer("SQUARE INC"), payer("STRIPE"));
});

// ---- joined to a workspace -------------------------------------------------
before(async () => {
  await migrate();
  await migrateKnowledge();
});
after(() => pool.end());

const recent = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const paid = (
  id: string,
  from: string,
  amount: number,
  daysAgo: number,
  says = "",
): Feedline => ({
  lineId: id,
  occurredAt: "",
  businessDate: recent(daysAgo),
  reference: "",
  description: from,
  party: "",
  gross: amount,
  fee: null,
  net: amount,
  tax: null,
  currency: "USD",
  settlementId: says,
  tender: "",
  status: "",
  rest: {},
});
const bookWith = (lines: Feedline[]) => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", lines);
  const bytes = encode(m);
  m.free();
  return bytes;
};
async function open(name: string, bytes: string) {
  await mutate((await getState()).revision, (s) => {
    s.importedWorkbook = bytes;
    s.importedName = name;
    s.importedAt = new Date().toISOString();
    event(s, `Imported independent workbook: ${name}`);
  });
}
const names = (list: { subject: string }[]) => list.map((one) => one.subject);

test("told once, it knows it next month and in the next workbook", async () => {
  const id = `ws-knowledge-${randomUUID()}`;
  await requestScope.run({ id, userId: id, sample: false }, async () => {
    try {
      await getState();
      const out = [paid("x", "RENT", -900, 9)];
      await open(
        "Autumn",
        bookWith([
          paid("1", "SQUARE INC 0911", 500, 30),
          paid("2", "SQUARE INC 0912", 400, 20),
          paid("3", "J OKORO", 240, 10),
          ...out,
        ]),
      );
      let now = await brief();
      assert.deepEqual(names(now.questions), ["square inc", "okoro"]);
      assert.equal(now.questions[0].lines.length, 2, "one question for both");

      const s = await answer(now.revision, "square inc", "Card sales");
      const m = decode(s.importedWorkbook!);
      assert.deepEqual(
        readFeedSheet(m, "Bank")
          .filter((r) => r.description.startsWith("SQUARE"))
          .map((r) => r.settlesInto),
        ["Card sales", "Card sales"],
      );
      m.free();
      await skip("okoro");
      now = await brief();
      assert.deepEqual([names(now.questions), names(now.known)], [[], []]);

      // Another workbook, another month. It is not asked again: it offers.
      await mutate(now.revision, async (s, db) => {
        await archiveWorkspace(db, s, "independent");
      });
      await open(
        "Winter",
        bookWith([
          paid("9", "SQUARE INC 1201", 700, 3),
          paid("8", "ROOK LTD", 60, 2),
          ...out,
        ]),
      );
      now = await brief();
      assert.deepEqual(
        now.known.map((one) => [one.subject, one.belief.value]),
        [["square inc", "Card sales"]],
      );
      assert.deepEqual(names(now.questions), ["rook ltd"]);
      await fillIn(now.revision);
      now = await brief();
      assert.deepEqual(names(now.known), []);

      await unlearn("payment", "square inc");
    } finally {
      await deleteWorkspace(id);
    }
  });
});

test("an old workbook teaches it without anybody being asked", async () => {
  const id = `ws-knowledge-${randomUUID()}`;
  await requestScope.run({ id, userId: id, sample: false }, async () => {
    try {
      await getState();
      const out = [paid("x", "RENT", -900, 200)];
      await open(
        "Last year",
        bookWith([paid("a", "STRIPE", 10, 200, "Online orders"), ...out]),
      );
      await mutate((await getState()).revision, async (s, db) => {
        await archiveWorkspace(db, s, "independent");
      });
      await open("This year", bookWith([paid("b", "STRIPE", 30, 4), ...out]));
      const now = await brief();
      assert.equal(now.questions[0].guess?.value, "Online orders");
      assert.equal(
        now.questions[0].guess?.how,
        "likely",
        "once is a guess, and is asked",
      );
    } finally {
      await deleteWorkspace(id);
    }
  });
});
