import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { decode, encode, Model } from "../server/calculation.js";
import { aware } from "../server/aware.js";
import {
  addConnection,
  dueEverywhere,
  getConnection,
  migrateConnections,
  release,
} from "../server/connections.js";
import { requestScope } from "../server/context.js";
import { quickbooksFeed } from "../server/feed-quickbooks.js";
import { blank, isCopy, type Cursor, type Feedline } from "../server/feeds.js";
import { keepLines, onlyFrom, whatCameIn } from "../server/ledger.js";
import { runQuery, type ChartQuery } from "../server/chart-query.js";
import { seenBefore } from "../server/seen-before.js";
import { planSummary } from "../server/sheet-summary.js";
import { monthSummary } from "../server/month.js";
import { feedSheets, looksLikeBank, reconcile } from "../server/reconcile.js";
import { learnedFrom, startSignIn, wireFor } from "../server/sign-in.js";
import {
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import {
  collectFeed,
  mergeLines,
  noLock,
  sheetFor,
  type Lock,
} from "../server/sync.js";
import { syncConnection } from "../server/sync-run.js";
import { Books, daysAgo, harbour } from "./quickbooks-fixture.js";

/** QuickBooks read against a made-up company. Nothing here goes out. */
const ids: string[] = [];
before(async () => {
  await migrate();
  await migrateConnections();
});
after(async () => {
  for (const id of ids) await deleteWorkspace(id).catch(() => {});
  await pool.end();
});
const bring = async (books: Books, from: Cursor = {}, limit?: number) =>
  collectFeed(
    quickbooksFeed,
    { company: books.company },
    from,
    books.wire,
    limit,
  );
const blankBook = () => new Model("Books", "en", "UTC", "en");
/** The sheet as somebody reads it, a row at a time by its number or name. */
function rows(m: Model, name = "QuickBooks") {
  const sheet = m
      .getWorksheetsProperties()
      .findIndex((one) => one.name === name),
    heads: string[] = [];
  for (let c = 1; m.getCellContent(sheet, 1, c); c++)
    heads.push(m.getCellContent(sheet, 1, c));
  return {
    heads,
    rows: Array.from(m.getRowsWithData(sheet, heads.length))
      .sort((a, b) => a - b)
      .slice(1)
      .map((row) =>
        Object.fromEntries(
          heads.map((head, i) => [
            head,
            m.getFormattedCellValue(sheet, row, i + 1),
          ]),
        ),
      ),
  };
}

test("the first time it brings the last 90 days and whatever is still owed, in plain words", async () => {
  const books = harbour(),
    got = await bring(books),
    m = blankBook();
  assert.equal(got.more, false);
  assert.ok(got.cursor.at && !got.cursor.token);
  mergeLines(m, "QuickBooks", got.lines, got.removed, noLock);
  const { heads, rows: all } = rows(m);
  assert.deepEqual(heads, [
    "Date",
    "What",
    "Who",
    "Total",
    "Still owed",
    "Due",
    "Status",
    "For",
    "Number",
    "Category",
    "Account",
    "Currency",
    "Feed id",
  ]);
  const by = (word: string) =>
    all.find((row) => Object.values(row).includes(word))!;
  assert.equal(all.length, 9, "the one paid a year ago is left where it is");
  assert.deepEqual(
    [by("1001")["Total"], by("1001")["Still owed"], by("1001")["Status"]],
    ["480.00", "180.00", "Part paid"],
  );
  assert.equal(by("1001")["For"], "Espresso blend, 12 kg, and 1 more");
  assert.equal(by("0940")["Status"], "Not paid yet", "however old it is");
  assert.equal(by("Santos Beans")["Category"], "Stock");
  assert.equal(by("Cup Company")["What"], "Money back");
  assert.equal(by("S-9")["Status"], "Cancelled");
  // A name that looks like a formula is a name.
  assert.equal(by("=Fuel & Go")["Total"], "42.75");
  assert.equal(by("1002")["Currency"], "GBP");
  m.free();
});

test("after that it asks once, and hears what was paid and what was deleted", async () => {
  const books = harbour(),
    m = blankBook(),
    first = await bring(books);
  mergeLines(m, "QuickBooks", first.lines, first.removed, noLock);
  books.put("Invoice", "102", 0, { Balance: 0 });
  books.drop("Purchase", "401");
  books.asked = [];
  const next = await bring(books, first.cursor);
  assert.equal(books.asked.length, 1, "every question there is counted");
  assert.match(books.asked[0], /^cdc\?/);
  const did = mergeLines(m, "QuickBooks", next.lines, next.removed, noLock);
  assert.deepEqual([did.added, did.changed, did.gone], [0, 1, 1]);
  const { rows: all } = rows(m);
  const paid = all.find((row) => row.Number === "1002")!;
  assert.deepEqual([paid["Still owed"], paid["Status"]], ["0.00", "Paid"]);
  assert.ok(!all.some((row) => row.Who === "=Fuel & Go"));
  // And the same again is nothing at all.
  const again = await bring(books, next.cursor);
  const same = mergeLines(m, "QuickBooks", again.lines, again.removed, noLock);
  assert.deepEqual([same.added, same.changed, same.gone], [0, 0, 0]);
  m.free();
});

test("nothing is stepped over when somebody is at work in it meanwhile", async () => {
  const books = new Books();
  // More than a page of them written in the very same second, as an import is.
  const second = daysAgo(30).slice(0, 19) + "Z";
  for (let n = 1; n <= 450; n++)
    books.put("Invoice", String(n), 30, {
      TotalAmt: n,
      Balance: 0,
    }).MetaData.LastUpdatedTime = second;
  for (let n = 451; n <= 900; n++)
    books.put("Invoice", String(n), 29 - n / 100, { TotalAmt: n, Balance: 0 });
  // After each answer, one that was already read is changed. By page number
  // that would push another out of the next page.
  let touched = 460;
  books.after = (url) => {
    if (url.includes("from+Invoice"))
      books.put("Invoice", String(touched++), 0, { Balance: 1 });
  };
  const got = await bring(books);
  const seen = new Set(got.lines.map((line) => line.lineId));
  assert.equal(seen.size, 900);
});

test("a stop halfway is gone on from", async () => {
  const books = new Books();
  for (let n = 1; n <= 700; n++)
    books.put("Bill", String(n), 60 - n / 20, { TotalAmt: n, Balance: n });
  const one = await bring(books, {}, 2);
  assert.equal(one.more, true);
  const two = await bring(books, one.cursor);
  assert.equal(two.more, false);
  assert.equal(
    new Set([...one.lines, ...two.lines].map((line) => line.lineId)).size,
    700,
  );
  // From when it began and not from when it ended, or what changed in
  // between would never be asked for.
  assert.equal(two.cursor.at, one.cursor.pending);
});

test("away for longer than the change list reaches, it goes through what changed and says what it can't know", async () => {
  const books = harbour();
  const got = await bring(books, { at: daysAgo(45) });
  assert.ok(books.asked.some((one) => one.startsWith("query")));
  assert.match(got.tell!, /everything that was deleted/);
  assert.equal(
    got.lines.filter((line) => /:Invoice:/.test(line.lineId)).length,
    2,
  );
  // The same where more happened than one list will tell.
  const busy = new Books();
  for (let n = 1; n <= 1100; n++)
    busy.put("Payment", String(n), 1, { TotalAmt: 1 });
  const all = await bring(busy, { at: daysAgo(2) });
  assert.equal(new Set(all.lines.map((line) => line.lineId)).size, 1100);
});

test("a company that can't be asked for old unpaid bills still connects", async () => {
  const books = harbour();
  books.noBillBalance = true;
  const got = await bring(books);
  assert.equal(got.more, false);
  assert.ok(got.notes.some((one) => /still unpaid/.test(one)));
  assert.ok(got.lines.some((line) => line.reference === "0940"));
});

const sale = (lineId: string, over: Partial<Feedline> = {}): Feedline => ({
  ...blank(),
  lineId,
  businessDate: daysAgo(12).slice(0, 10),
  gross: 300,
  net: 300,
  currency: "GBP",
  ...over,
});
test("money the till and the bank have is not there a second time", async () => {
  const m = blankBook(),
    period = daysAgo(12).slice(0, 7);
  mergeLines(
    m,
    "Square",
    [sale("p1", { settlementId: "po" }), sale("po", { settlementId: "po" })],
    [],
    noLock,
  );
  mergeLines(
    m,
    "Bank",
    [sale("b1"), sale("b2", { net: -20, gross: -20 })],
    [],
    noLock,
  );
  const before = {
    sheets: feedSheets(m),
    bank: looksLikeBank(m),
    month: monthSummary(m, period, { bank: ["Bank"] }),
    ties: reconcile(m, { bank: ["Bank"] }).ties.length,
  };
  const { lines } = await bring(harbour());
  assert.ok(lines.every((line) => isCopy(line.lineId) && line.gross === null));
  mergeLines(m, "QuickBooks", lines, [], noLock);
  assert.deepEqual(
    {
      sheets: feedSheets(m),
      bank: looksLikeBank(m),
      month: monthSummary(m, period, { bank: ["Bank"] }),
      ties: reconcile(m, { bank: ["Bank"] }).ties.length,
    },
    before,
  );
  m.free();
});

test("an invoice from a signed month is still marked as paid when it is", async () => {
  const books = harbour(),
    m = blankBook(),
    signed: Lock = {
      any: true,
      on: (date) => ({ period: date.slice(0, 7), by: "Ana" }),
    };
  const first = await bring(books);
  const did = mergeLines(m, "QuickBooks", first.lines, [], signed);
  assert.deepEqual([did.added, did.held.length], [9, 0]);
  books.put("Invoice", "101", 0, { Balance: 0 });
  books.drop("Deposit", "601");
  const next = await bring(books, first.cursor);
  const then = mergeLines(m, "QuickBooks", next.lines, next.removed, signed);
  assert.deepEqual([then.changed, then.gone, then.held.length], [1, 1, 0]);
  m.free();
});

test("it is kept and found again by anybody's words, and never added up", async () => {
  const id = "test-" + randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const books = harbour();
    const state = await getState(id);
    await mutate(state.revision, (s) => {
      const m = blankBook();
      s.importedWorkbook = encode(m);
      m.free();
    });
    const made = await addConnection({
      feed: "quickbooks",
      label: books.name,
      credential: { signIn: "ca_1", company: books.company },
      sheet: "QuickBooks",
      // Only by hand: the clock is everybody's, and its own test runs beside
      // this one.
      every: 0,
    });
    assert.ok(!JSON.stringify(made).includes(books.company));
    // The way out is a stand-in for Composio, which passes it on.
    process.env.COMPOSIO_API_KEY = "ak_madeup";
    try {
      const out = await syncConnection(made.id, async (url, init) => {
        assert.match(url, /\/tools\/execute\/proxy$/);
        const passed = JSON.parse(init!.body!) as {
          endpoint: string;
          method: string;
          parameters: { name: string; value: string; type: string }[];
        };
        assert.equal(passed.method, "GET");
        const to = new URL(passed.endpoint);
        for (const one of passed.parameters)
          if (one.type === "query") to.searchParams.set(one.name, one.value);
        const { status, body } = books.answer(to.toString());
        const text = JSON.stringify({ status, data: body, headers: {} });
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => text,
        };
      });
      assert.equal(out.added, 9);
    } finally {
      delete process.env.COMPOSIO_API_KEY;
    }
    const m = decode((await getState(id)).importedWorkbook!);
    assert.equal(rows(m).rows.length, 9);
    m.free();

    const everything = await whatCameIn({});
    assert.equal(everything.found, 9);
    assert.deepEqual(
      everything.totals.map((one) => [one.moneyIn, one.moneyOut]),
      [[0, 0]],
    );
    const whitmore = await whatCameIn({ text: "whitmore" });
    assert.deepEqual(
      whitmore.lines.map((one) => one.amount).sort(),
      [300, 480],
    );
    assert.equal(
      (await whatCameIn({ least: 1000 })).lines[0].party,
      "Santos Beans",
    );
    const [told] = await aware();
    assert.equal(told.writesDownWhatHappenedElsewhere, true);

    // What is worth knowing stays up over the runs that come after it, and
    // comes down by itself.
    const ran = { cursor: {}, added: 0, again: 0, took: 1 };
    await release(made.id, { ...ran, tell: "Some may be gone." });
    await release(made.id, ran);
    const says = async () => (await getConnection(made.id))!.tell;
    assert.equal(await says(), "Some may be gone.");
    await pool.query(
      "UPDATE tend_connections SET told_at=now()-interval '15 days' WHERE id=$1",
      [made.id],
    );
    assert.equal(await says(), null);
    // The clock reads the same columns by way of another table.
    await dueEverywhere(1);
  });
});

test("the company is taken from the sign-in, wherever it is kept, and never made up", async () => {
  process.env.COMPOSIO_API_KEY = "ak_madeup";
  const says = (body: unknown) => async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });
  try {
    for (const account of [
      { status: "ACTIVE", state: { val: { realmId: "9341455000001" } } },
      { status: "ACTIVE", data: { realm_id: 9341455000001 } },
      { status: "ACTIVE", params: { deep: { realmID: "9341455000001" } } },
    ])
      assert.deepEqual(await learnedFrom("quickbooks", "ca_1", says(account)), {
        company: "9341455000001",
      });
    // Composio blots out what it takes for a secret.
    for (const account of [
      { status: "ACTIVE" },
      { data: { realmId: "9341…" } },
    ])
      assert.deepEqual(
        await learnedFrom("quickbooks", "ca_1", says(account)),
        {},
      );
    assert.deepEqual(await learnedFrom("stripe", "ca_1", says({})), {});
    await assert.rejects(
      quickbooksFeed.check({ signIn: "ca_1" }, says({})),
      /didn’t say which company/,
    );
    await assert.rejects(
      wireFor(
        { signIn: "ca_1" },
        "ws",
        says({}),
      )("https://quickbooks.api.intuit.com/v3/company/1/invoice", {
        method: "POST",
        body: "{}",
      }),
      /only ever reads/,
    );
    // Nothing to do with taking or making payments is asked for.
    const asked: string[] = [];
    await startSignIn("quickbooks", "ws", async (url, init) => {
      asked.push(`${url} ${init?.body ?? ""}`);
      return says(
        url.includes("auth_configs?")
          ? { items: [] }
          : url.endsWith("auth_configs")
            ? { auth_config: { id: "ac_1" } }
            : {
                redirect_url: "https://connect.composio.dev/x",
                connected_account_id: "ca_2",
              },
      )();
    });
    const made = asked.find((one) => /auth_configs \{/.test(one))!;
    assert.match(made, /"scopes":"com\.intuit\.quickbooks\.accounting"/);
    assert.ok(!/payment"/.test(made) && !/read only/i.test(made));
  } finally {
    delete process.env.COMPOSIO_API_KEY;
  }
});

test("a record of a busy second is not lost when one before it leaves that second", async () => {
  for (const when of [1, 2, 3]) {
    const books = new Books(),
      second = daysAgo(30).slice(0, 19) + "Z";
    for (let n = 1; n <= 450; n++)
      books.put("Invoice", String(n), 30, {
        TotalAmt: n,
        Balance: 0,
      }).MetaData.LastUpdatedTime = second;
    let answers = 0;
    books.after = (url) => {
      if (url.includes("from+Invoice") && ++answers === when)
        books.put("Invoice", "3", 0, { Balance: 1 });
    };
    const got = await bring(books);
    assert.equal(new Set(got.lines.map((line) => line.lineId)).size, 450);
  }
});

test("read twice in one run with another day the second time, the second is what stands", async () => {
  const books = harbour(),
    m = blankBook(),
    [first] = (await bring(books)).lines.filter((l) => l.reference === "1002");
  books.put("Invoice", "102", 0, { Balance: 0, TxnDate: "2020-01-01" });
  const [then] = (await bring(books)).lines.filter(
    (l) => l.reference === "1002",
  );
  mergeLines(m, "QuickBooks", [first, then], [], noLock);
  const { rows: all } = rows(m);
  assert.deepEqual(
    all.map((row) => [row.Date, row.Status]),
    [["2020-01-01", "Paid"]],
  );
  m.free();
});

test("what is taken off a record there is taken off here", async () => {
  const books = harbour(),
    m = blankBook(),
    first = await bring(books);
  mergeLines(m, "QuickBooks", first.lines, [], noLock);
  books.put("Purchase", "402", 0, { EntityRef: undefined });
  books.put("Invoice", "101", 0, { DocNumber: undefined, DueDate: undefined });
  const next = await bring(books, first.cursor);
  assert.equal(mergeLines(m, "QuickBooks", next.lines, [], noLock).changed, 2);
  const { rows: all } = rows(m);
  assert.ok(
    !all.some((row) => row.Who === "Cup Company" || row.Number === "1001"),
  );
  m.free();
});

test("what somebody wrote is kept as they wrote it, and is no change the next time", async () => {
  const books = new Books(),
    odd = [
      "$100",
      "TRUE",
      "#N/A",
      "1E5",
      ".5",
      "2026-01-02",
      "€1,200.50",
      "=1+1",
      "0007",
      "Jan 5",
      "-3",
      "'quoted",
    ];
  odd.forEach((DocNumber, i) =>
    books.put("Invoice", String(i), 5, { DocNumber, TotalAmt: 1, Balance: 0 }),
  );
  const m = blankBook(),
    got = await bring(books);
  mergeLines(m, "QuickBooks", got.lines, [], noLock);
  assert.deepEqual(
    rows(m)
      .rows.map((row) => row.Number)
      .sort(),
    [...odd].sort(),
  );
  const again = mergeLines(m, "QuickBooks", got.lines, [], noLock);
  assert.deepEqual([again.changed, again.again], [0, odd.length]);
  m.free();
});

test("one that was connected before hears what was deleted since, and too much to hear of is said to last", async () => {
  const books = harbour();
  await bring(books);
  books.drop("Invoice", "102");
  const fresh = await bring(books);
  assert.ok(fresh.removed.some((id) => id.endsWith(":Invoice:102")));
  assert.equal(fresh.tell, undefined);
  // One more list for each kind, and then it knows after all.
  const busy = harbour();
  busy.most = 1000;
  for (let n = 1; n <= 600; n++) {
    busy.put("Payment", `p${n}`, 1, { TotalAmt: 1 });
    busy.put("Purchase", `e${n}`, 1, { TotalAmt: 1 });
  }
  busy.drop("Deposit", "601");
  const all = await bring(busy, { at: daysAgo(20) });
  assert.ok(all.removed.some((id) => id.endsWith(":Deposit:601")));
  assert.equal(all.tell, undefined);
  const away = await bring(harbour(), { at: daysAgo(45) });
  assert.match(away.tell!, /may no longer be in QuickBooks/);
});

test("two companies' books are not put on one sheet, or found as one", async () => {
  const m = blankBook(),
    ours = new Books("9341455000001", "Harbour Coffee"),
    theirs = new Books("9341455000002", "Quay [Bakery]: Ltd");
  harbour(ours);
  harbour(theirs);
  const begin = (books: Books) =>
    quickbooksFeed.idsStart!({ company: books.company });
  assert.ok(!begin(ours).includes(ours.company), "nor is it said which");
  const a = await bring(ours),
    b = await bring(theirs);
  const on = (books: Books) =>
    sheetFor(m, "QuickBooks", begin(books), books.name);
  assert.equal(on(ours), "QuickBooks");
  mergeLines(m, on(ours), a.lines, [], noLock);
  assert.equal(on(ours), "QuickBooks", "come back to, it goes on there");
  assert.equal(on(theirs), "QuickBooks Quay Bakery Ltd");
  mergeLines(m, on(theirs), b.lines, [], noLock);
  assert.equal(rows(m).rows.length, 9);
  m.free();

  const id = "test-" + randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    await getState(id);
    await keepLines("quickbooks", a.lines);
    await onlyFrom("quickbooks", begin(theirs));
    await keepLines("quickbooks", b.lines);
    assert.equal((await whatCameIn({ text: "whitmore" })).found, 2);
    // Words that are only headings find nothing by themselves.
    for (const text of ["due", "null", "number"])
      assert.equal((await whatCameIn({ text })).found, 0, text);
    const [mill] = (await whatCameIn({ text: "santos" })).lines;
    assert.deepEqual([mill.what, mill.stillOwed], ["Bill", 1200]);
  });
});

test("one sale is not added up as its invoice and its payment, in a chart or a summary", async () => {
  const m = blankBook();
  mergeLines(m, "QuickBooks", (await bring(harbour())).lines, [], noLock);
  const chart = (over: Partial<ChartQuery>) =>
    runQuery(m, {
      sheet: "QuickBooks",
      header_row: 1,
      group_by: "Who",
      by_month: false,
      measure: "Total",
      fn: "sum",
      where: [],
      order: "value",
      limit: 12,
      ...over,
    });
  assert.throws(() => chart({}), /counted several times/);
  assert.throws(() => chart({ group_by: "" }), /counted several times/);
  const invoices = chart({
    where: [{ column: "What", op: "=", value: "Invoice" }],
  });
  assert.equal(invoices.values[invoices.labels.indexOf("Whitmore Hotel")], 480);
  assert.ok(chart({ group_by: "What" }).labels.includes("Bill"));
  assert.ok(chart({ fn: "count" }).values.length);
  const plan = (group_by: string) => ({
    title: "Totals",
    sheet: "QuickBooks",
    header_row: 1,
    group_by,
    measures: [{ column: "Total", fn: "sum" as const }],
    place: "Sums",
    descending: true,
  });
  assert.throws(
    () => planSummary(encode(m), plan("Who")),
    /counted several times/,
  );
  assert.ok(planSummary(encode(m), plan("What")).preview);
  m.free();
});

test("an invoice that is on last month's workbook too is not called counted twice", async () => {
  const some = (n: number, from: number) => {
    const books = new Books();
    for (let i = from; i < from + n; i++)
      books.put("Invoice", String(i), 5, {
        DocNumber: `INV-20${100 + i}`,
        TotalAmt: 100 + i,
        Balance: 0,
      });
    return bring(books);
  };
  const last = blankBook(),
    now = blankBook();
  mergeLines(last, "QuickBooks", (await some(3, 0)).lines, [], noLock);
  mergeLines(now, "QuickBooks", (await some(12, 0)).lines, [], noLock);
  assert.deepEqual(seenBefore(now, [{ name: "November", model: last }]), []);
  last.free();
  now.free();
});
