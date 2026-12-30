import test from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import {
  FeedError,
  ask,
  dayIn,
  fromMinor,
  KNOWS_ZONES,
  NO_ZONES_HERE,
  places,
  type Feedline,
  type Wire,
} from "../server/feeds.js";
import { stripeFeed } from "../server/feed-stripe.js";
import { squareFeed, squarePayoutsFeed } from "../server/feed-square.js";
import { plaidFeed, signingState, startSigning } from "../server/feed-plaid.js";
import { aboutItself } from "./provider-fixture.js";
import { seal, unseal, fingerprint } from "../server/connections.js";
import {
  ID_HEADING,
  collectFeed,
  mergeLines,
  runFeed,
} from "../server/sync.js";

/**
 * These stand in for the providers rather than calling them, so the part
 * being checked is the part that can be wrong without anyone noticing:
 * what their numbers mean. A fee read with the wrong sign or an amount
 * read a hundred times too large produces a workbook that adds up
 * perfectly and is completely untrue.
 */

/** A provider that answers with what was recorded from its own docs. */
/**
 * Pages of whatever is being asked for, in turn. A provider also gets
 * asked about itself before it is asked about money, and that answer
 * costs no page and is left out of `asked`, which holds the questions
 * about money.
 */
const answers = (pages: unknown[]): { wire: Wire; asked: string[] } => {
  const asked: string[] = [];
  let n = 0;
  return {
    asked,
    wire: async (url) => {
      const itself = aboutItself(url);
      const body = JSON.stringify(
        itself ?? (asked.push(url), pages[Math.min(n++, pages.length - 1)]),
      );
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => body,
      };
    },
  };
};
const refuses =
  (status: number, body: unknown): Wire =>
  async () => ({
    ok: false,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });

/** The merge makes its own sheet, so nothing here may assume sheet zero. */
const named = (m: Model, name: string) =>
  m.getWorksheetsProperties().findIndex((p) => p.name === name);
const sheetOf = (m: Model, sheet: number) => {
  const rows: string[][] = [];
  for (let r = 1; r <= 40; r++) {
    const row: string[] = [];
    for (let c = 1; c <= 24; c++)
      row.push(m.getFormattedCellValue(sheet, r, c));
    if (row.some(Boolean)) rows.push(row);
  }
  return rows;
};
const columnOf = (m: Model, heading: string, sheet: number) => {
  for (let c = 1; c <= 24; c++)
    if (m.getFormattedCellValue(sheet, 1, c).trim() === heading) return c;
  return 0;
};
const valueAt = (m: Model, row: number, heading: string, sheet: number) =>
  m.getFormattedCellValue(sheet, row, columnOf(m, heading, sheet));

/* --------------------------- minor units ---------------------------- */

test("an amount is divided by what its own currency counts in", () => {
  assert.equal(fromMinor(1050, "GBP"), 10.5);
  assert.equal(fromMinor(1050, "USD"), 10.5);
  // A yen is a whole yen; dividing by a hundred would lose 99% of it.
  assert.equal(places("JPY"), 0);
  assert.equal(fromMinor(1050, "JPY"), 1050);
  // A dinar is a thousandth.
  assert.equal(places("KWD"), 3);
  assert.equal(fromMinor(1050, "KWD"), 1.05);
  assert.equal(fromMinor(null, "GBP"), null);
  assert.equal(fromMinor(undefined, "GBP"), null);
});

/* ------------------------------ Stripe ------------------------------ */

const balanceTransaction = {
  id: "txn_1",
  object: "balance_transaction",
  amount: 2000,
  available_on: 1_712_000_000,
  created: 1_711_900_000,
  currency: "gbp",
  description: "Subscription",
  fee: 78,
  net: 1922,
  reporting_category: "charge",
  status: "available",
  type: "charge",
  source: {
    id: "ch_1",
    billing_details: { name: "Ivy Chen", email: "ivy@example.com" },
    payment_method_details: {
      type: "card",
      card: { brand: "visa", last4: "4242" },
    },
    receipt_number: "2042-1111",
  },
};

test("Stripe's own signs survive: a fee is what they kept, a refund is negative", async () => {
  const { wire } = answers([
    {
      has_more: false,
      data: [
        balanceTransaction,
        // A refund arrives already negative; nothing here has to know
        // what a refund is.
        {
          ...balanceTransaction,
          id: "txn_2",
          amount: -2000,
          fee: 0,
          net: -2000,
          reporting_category: "refund",
          type: "refund",
        },
        // A payout to the bank, which is the line the statement shows.
        {
          ...balanceTransaction,
          id: "txn_3",
          amount: -5000,
          fee: 0,
          net: -5000,
          reporting_category: "payout",
          type: "payout",
          source: "po_9",
        },
      ],
    },
  ]);
  const pull = await stripeFeed.pull({ key: "rk_test_x" }, {}, wire);
  const [charge, refund, payout] = pull.lines;

  assert.equal(charge.gross, 20);
  assert.equal(charge.fee, 0.78, "the fee is positive: what Stripe kept");
  assert.equal(charge.net, 19.22);
  assert.equal(
    charge.gross! - charge.fee!,
    charge.net,
    "gross less fee is net",
  );
  assert.equal(charge.party, "Ivy Chen");
  assert.equal(charge.tender, "visa 4242");
  assert.equal(charge.currency, "GBP");
  assert.equal(charge.businessDate, "2024-03-31");

  assert.equal(refund.gross, -20, "a refund is money going out");
  assert.equal(payout.gross, -50);
  assert.equal(payout.settlementId, "po_9", "a payout is its own settlement");
  assert.equal(
    charge.settlementId,
    "",
    "a charge is not claimed to be settled",
  );
});

test("Stripe answers newest first, so the cursor only moves once the walk reaches the end", async () => {
  const newest = {
    ...balanceTransaction,
    id: "txn_new",
    created: 1_711_900_000,
  };
  const oldest = {
    ...balanceTransaction,
    id: "txn_old",
    created: 1_711_000_000,
  };
  const { wire, asked } = answers([
    { has_more: true, data: [newest] },
    { has_more: false, data: [oldest] },
  ]);
  const first = await stripeFeed.pull(
    { key: "rk_x" },
    { at: "2024-03-01T00:00:00.000Z" },
    wire,
  );
  assert.equal(first.more, true);
  assert.equal(
    first.cursor.at,
    "2024-03-01T00:00:00.000Z",
    "mid-walk the cursor must not move over pages not yet read",
  );
  assert.equal(first.cursor.token, "txn_new");
  assert.equal(first.cursor.pending, "2024-03-31T15:46:40.000Z");

  const second = await stripeFeed.pull({ key: "rk_x" }, first.cursor, wire);
  assert.equal(second.more, false);
  assert.equal(
    second.cursor.at,
    "2024-03-31T15:46:40.000Z",
    "once the walk is done the newest instant seen is safe to keep",
  );
  assert.equal(second.cursor.token, undefined);
  assert.match(asked[1], /starting_after=txn_new/);
  assert.match(asked[0], /created%5Bgt%5D=/);
});

/* ------------------------------ Square ------------------------------ */

const payment = {
  id: "pay_1",
  created_at: "2026-04-15T10:30:00.000Z",
  amount_money: { amount: 1200, currency: "GBP" },
  tip_money: { amount: 200, currency: "GBP" },
  total_money: { amount: 1400, currency: "GBP" },
  processing_fee: [
    { type: "INITIAL", amount_money: { amount: 41, currency: "GBP" } },
  ],
  status: "COMPLETED",
  source_type: "CARD",
  card_details: { card: { card_brand: "MASTERCARD", last_4: "9876" } },
  location_id: "L1",
  order_id: "ord_1",
  receipt_number: "aB12",
};

test("Square's total includes the tip and its fee is what Square kept", async () => {
  const { wire, asked } = answers([{ payments: [payment] }]);
  const pull = await squareFeed.pull(
    { token: "t", environment: "production" },
    {},
    wire,
  );
  const [line] = pull.lines;
  assert.equal(line.gross, 14, "the customer paid twelve plus a two pound tip");
  assert.equal(line.fee, 0.41);
  assert.equal(line.net, 13.59);
  assert.equal(line.tender, "MASTERCARD 9876");
  assert.equal(line.rest.Tip, "2");
  assert.equal(line.businessDate, "2026-04-15");
  assert.match(asked[0], /sort_order=ASC/);
  assert.match(asked[0], /connect\.squareup\.com/);
});

test("a Square payment that has not settled has no net, rather than a net that is too high", async () => {
  const { wire } = answers([
    { payments: [{ ...payment, processing_fee: undefined }] },
  ]);
  const pull = await squareFeed.pull({ token: "t" }, {}, wire);
  assert.equal(pull.lines[0].gross, 14);
  assert.equal(pull.lines[0].fee, null);
  assert.equal(
    pull.lines[0].net,
    null,
    "an unknown fee must not be read as no fee",
  );
  assert.equal(pull.lines[0].rest.Fee, "not settled yet");
  assert.match(pull.notes.join(" "), /not settled yet/);
});

test("the Square sandbox is a different Square", async () => {
  const { wire, asked } = answers([{ payments: [] }]);
  await squareFeed.pull({ token: "t", environment: "sandbox" }, {}, wire);
  assert.match(asked[0], /squareupsandbox\.com/);
});

test("a Square deposit carries the id the bank statement will show", async () => {
  const { wire } = answers([
    {
      payouts: [
        {
          id: "po_7",
          status: "PAID",
          created_at: "2026-04-16T09:00:00.000Z",
          arrival_date: "2026-04-17",
          amount_money: { amount: 135900, currency: "GBP" },
          destination: { type: "BANK_ACCOUNT" },
          location_id: "L1",
        },
      ],
    },
  ]);
  const pull = await squarePayoutsFeed.pull({ token: "t" }, {}, wire);
  assert.equal(pull.lines[0].gross, 1359);
  assert.equal(pull.lines[0].settlementId, "po_7");
  assert.equal(
    pull.lines[0].businessDate,
    "2026-04-17",
    "the day it lands, not the day it was sent",
  );
});

/* ------------------------------- Plaid ------------------------------- */

test("Plaid's backwards sign is turned round to how a bank writes it", async () => {
  const { wire } = answers([
    {
      added: [
        {
          transaction_id: "tx_1",
          account_id: "acc_1",
          // Plaid makes money leaving the account positive.
          amount: 12.5,
          iso_currency_code: "GBP",
          date: "2026-04-15",
          name: "COSTA COFFEE",
          merchant_name: "Costa",
          pending: false,
          payment_channel: "in store",
        },
        {
          transaction_id: "tx_2",
          account_id: "acc_1",
          amount: -1359,
          iso_currency_code: "GBP",
          date: "2026-04-17",
          name: "SQUARE INC DEPOSIT",
          pending: true,
        },
      ],
      modified: [],
      removed: [{ transaction_id: "tx_old" }],
      accounts: [
        { account_id: "acc_1", name: "Business current", mask: "4417" },
      ],
      next_cursor: "cur_2",
      has_more: false,
    },
  ]);
  const pull = await plaidFeed.pull(
    { clientId: "c", secret: "s", accessToken: "a", environment: "sandbox" },
    {},
    wire,
  );
  const [spend, deposit] = pull.lines;
  assert.equal(
    spend.gross,
    -12.5,
    "money spent is negative, as a statement writes it",
  );
  assert.equal(deposit.gross, 1359, "money arriving is positive");
  assert.equal(spend.rest.Account, "Business current ••4417");
  assert.equal(deposit.status, "pending");
  assert.deepEqual(pull.removed, ["tx_old"]);
  assert.equal(pull.cursor.token, "cur_2");
  assert.match(pull.notes.join(" "), /still pending/);
});

/* ------------------------- asking politely --------------------------- */

test("a rate limit is waited out, not reported as a failure", async () => {
  let calls = 0;
  const wire: Wire = async () => {
    calls++;
    if (calls === 1)
      return {
        ok: false,
        status: 429,
        headers: { get: () => null },
        text: async () => "{}",
      };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ fine: true }),
    };
  };
  const answer = await ask(wire, "https://example.test/x", { what: "them" });
  assert.deepEqual(answer, { fine: true });
  assert.equal(calls, 2);
});

test("a refused key says so plainly and never repeats the key back", async () => {
  const key = "rk_live_SUPERSECRETVALUE";
  const wire = refuses(401, {
    error: { message: `Invalid API Key provided: ${key}` },
  });
  await assert.rejects(
    () =>
      ask(wire, "https://example.test/x", {
        what: "Stripe",
        credential: { key },
      }),
    (e: FeedError) => {
      assert.equal(e.status, 401);
      assert.match(e.message, /refused by Stripe/);
      assert.ok(
        !e.message.includes(key),
        "the key must never appear in an error",
      );
      assert.match(e.message, /\(the key\)/);
      return true;
    },
  );
});

test("a full secret key is accepted but said to be more than is needed", async () => {
  const { wire } = answers([]);
  const checked = await stripeFeed.check({ key: "sk_live_abc" }, wire);
  assert.equal(checked.account, "Alder Court");
  assert.match(checked.notes.join(" "), /restricted key/);
});

/* ------------------------------ the vault ---------------------------- */

test("a credential is sealed before it is stored and can be opened again", () => {
  const credential = { key: "rk_live_abcdefgh1234" };
  const sealed = seal(credential);
  assert.ok(
    !sealed.includes("rk_live"),
    "the stored form must not hold the key",
  );
  assert.deepEqual(unseal(sealed), credential);
  // Two sealings of the same key differ, so the table gives nothing away.
  assert.notEqual(sealed, seal(credential));
  assert.equal(fingerprint(credential, stripeFeed), "ends 1234");
});

test("a tampered credential will not open", () => {
  const sealed = seal({ key: "rk_live_abcdefgh1234" });
  const raw = Buffer.from(sealed, "base64");
  raw[raw.length - 1] ^= 0xff;
  assert.throws(() => unseal(raw.toString("base64")));
});

/* ------------------------------ merging ------------------------------ */

const lineOf = (id: string, over: Record<string, unknown> = {}) =>
  ({
    lineId: id,
    occurredAt: "2026-04-15T10:30:00.000Z",
    businessDate: "2026-04-15",
    reference: "aB12",
    description: "Card payment",
    party: "Ivy Chen",
    gross: 14,
    fee: 0.41,
    net: 13.59,
    currency: "GBP",
    settlementId: "",
    tender: "VISA 4242",
    status: "COMPLETED",
    rest: {},
    ...over,
  }) as Parameters<typeof mergeLines>[2][number];

test("asking twice adds nothing twice", () => {
  const m = new Model("w", "en", "UTC", "en");
  const first = mergeLines(m, "Square", [lineOf("p1"), lineOf("p2")]);
  assert.equal(first.added, 2);
  const second = mergeLines(m, "Square", [lineOf("p1"), lineOf("p2")]);
  assert.deepEqual(
    { added: second.added, changed: second.changed, again: second.again },
    { added: 0, changed: 0, again: 2 },
    "the same two lines again are recognised, not appended",
  );
  assert.equal(
    sheetOf(m, named(m, "Square")).length,
    3,
    "a heading row and two lines",
  );
  m.free();
});

test("the date lands as a date the workbook can sum by month", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [lineOf("p1")]);
  const sheet = named(m, "Square");
  assert.equal(
    m.getCellType(sheet, 2, columnOf(m, "Date", sheet)),
    1,
    "a real date, not text",
  );
  assert.equal(valueAt(m, 2, "Time", sheet), "10:30");
  assert.equal(valueAt(m, 2, "Gross", sheet), "14.00");
  assert.equal(valueAt(m, 2, ID_HEADING, sheet), "p1");
  m.free();
});

test("a line that changes lands on the row it is already on", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [
    lineOf("p1", { fee: null, net: null, status: "APPROVED" }),
  ]);
  const settled = mergeLines(m, "Square", [
    lineOf("p1", { status: "COMPLETED" }),
  ]);
  assert.deepEqual(
    { added: settled.added, changed: settled.changed },
    { added: 0, changed: 1 },
  );
  const sheet = named(m, "Square");
  assert.equal(sheetOf(m, sheet).length, 2, "still one line, now filled in");
  assert.equal(valueAt(m, 2, "Fee", sheet), "0.41");
  assert.equal(valueAt(m, 2, "Status", sheet), "COMPLETED");
  m.free();
});

test("a later pull that knows less does not wipe what an earlier one knew", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [lineOf("p1")]);
  mergeLines(m, "Square", [lineOf("p1", { fee: null, net: null })]);
  const sheet = named(m, "Square");
  assert.equal(valueAt(m, 2, "Fee", sheet), "0.41", "the settled fee stays");
  assert.equal(valueAt(m, 2, "Net", sheet), "13.59");
  m.free();
});

test("what the bank takes back leaves with its row", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [lineOf("a"), lineOf("b"), lineOf("c")]);
  const after = mergeLines(m, "Bank", [lineOf("d")], ["b"]);
  assert.equal(after.gone, 1);
  assert.equal(after.added, 1);
  const sheet = named(m, "Bank");
  const id = columnOf(m, ID_HEADING, sheet);
  const ids = sheetOf(m, sheet)
    .slice(1)
    .map((row) => row[id - 1]);
  assert.deepEqual(ids, ["a", "c", "d"]);
  m.free();
});

test("a note typed beside a line is still beside it after the next sync", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Square", [lineOf("p1")]);
  const sheet = named(m, "Square");
  // The owner adds their own column and writes in it.
  const mine = columnOf(m, ID_HEADING, sheet) + 1;
  m.setUserInput(sheet, 1, mine, "Mine");
  m.setUserInput(sheet, 2, mine, "query with Ivy");
  m.evaluate();
  mergeLines(m, "Square", [lineOf("p1", { status: "REFUNDED" }), lineOf("p2")]);
  assert.equal(m.getFormattedCellValue(sheet, 1, mine), "Mine");
  assert.equal(m.getFormattedCellValue(sheet, 2, mine), "query with Ivy");
  assert.equal(valueAt(m, 2, "Status", sheet), "REFUNDED");
  m.free();
});

test("a column the feed did not have before is added rather than dropped", () => {
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Bank", [lineOf("a")]);
  mergeLines(m, "Bank", [
    lineOf("b", { rest: { Category: "Food and drink" } }),
  ]);
  const sheet = named(m, "Bank");
  assert.equal(valueAt(m, 3, "Category", sheet), "Food and drink");
  m.free();
});

test("a sheet without the id column refuses to be synced into", () => {
  const m = new Model("w", "en", "UTC", "en");
  m.setUserInput(0, 1, 1, "Date");
  m.setUserInput(0, 1, 2, "Amount");
  m.evaluate();
  assert.throws(
    () => mergeLines(m, m.getWorksheetsProperties()[0].name, [lineOf("a")]),
    /no Feed id column/,
  );
  m.free();
});

/* ------------------------------- a run ------------------------------- */

test("a run walks every page and stops where the provider stops", async () => {
  const m = new Model("w", "en", "UTC", "en");
  // Answers by what is asked, because a pull of sales also asks about
  // refunds and a wire that answers in turn would hand it a page of
  // payments instead.
  const pages = [
    { payments: [payment], cursor: "c1" },
    { payments: [{ ...payment, id: "pay_2" }], cursor: "c2" },
    { payments: [{ ...payment, id: "pay_3" }] },
  ];
  let n = 0;
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        aboutItself(url) ??
          (url.includes("/refunds")
            ? { refunds: [] }
            : url.includes("/disputes")
              ? { disputes: [] }
              : pages[Math.min(n++, pages.length - 1)]),
      ),
  });
  const ran = await runFeed(m, squareFeed, { token: "t" }, {}, "Square", wire);
  assert.equal(ran.pages, 3);
  assert.equal(ran.added, 3);
  assert.equal(ran.more, false);
  assert.equal(ran.cursor.at, "2026-04-15T10:30:00.000Z");
  m.free();
});

test("a long history stops politely and says it will carry on", async () => {
  const m = new Model("w", "en", "UTC", "en");
  let n = 0;
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      aboutItself(url)
        ? JSON.stringify(aboutItself(url))
        : url.includes("/refunds") || url.includes("/disputes")
          ? JSON.stringify({ refunds: [], disputes: [] })
          : JSON.stringify({
              payments: [{ ...payment, id: `pay_${n++}` }],
              cursor: "more",
            }),
  });
  const ran = await runFeed(
    m,
    squareFeed,
    { token: "t" },
    {},
    "Square",
    wire,
    3,
  );
  assert.equal(ran.pages, 3);
  assert.equal(ran.more, true);
  assert.match(ran.notes.join(" "), /more still waiting/);
  // Stopping early leaves a cursor that repeats, never one that skips.
  assert.equal(ran.cursor.token, "more");
  m.free();
});

/* --------------------- what a deposit is made of --------------------- */

test("Square says which sales a deposit covers, and it lands on the sales", async () => {
  const asked: string[] = [];
  const wire: Wire = async (url) => {
    asked.push(url);
    const body = (aboutItself(url) ??
      (url.includes("payout-entries")
        ? {
            payout_entries: [
              {
                id: "pe_1",
                payout_id: "po_7",
                type: "CHARGE",
                gross_amount_money: { amount: 1400, currency: "GBP" },
                // Square's own sign on this field is theirs to choose; what
                // was kept is read from gross against net instead.
                fee_amount_money: { amount: -41, currency: "GBP" },
                net_amount_money: { amount: 1359, currency: "GBP" },
                type_charge_details: { payment_id: "pay_1" },
              },
            ],
          }
        : {
            payouts: [
              {
                id: "po_7",
                status: "PAID",
                created_at: "2026-04-16T09:00:00.000Z",
                arrival_date: "2026-04-17",
                amount_money: { amount: 1359, currency: "GBP" },
              },
            ],
          })) as object;
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
  const pull = await squarePayoutsFeed.pull({ token: "t" }, {}, wire);
  assert.ok(
    asked.some((one) => /payouts\/po_7\/payout-entries/.test(one)),
    "it goes and asks what that deposit was made of",
  );
  const stamp = pull.lines.find((line) => line.lineId === "pay_1");
  assert.ok(stamp, "the deposit's parts come back as facts about the sales");
  assert.equal(stamp!.onlyWhereKnown, true);
  assert.equal(stamp!.settlementId, "po_7");
  assert.equal(stamp!.fee, 0.41, "what Square kept is gross less net");
  assert.equal(stamp!.net, 13.59);
});

test("a deposit that has not been paid yet is not asked what it is made of", async () => {
  const asked: string[] = [];
  const wire: Wire = async (url) => {
    asked.push(url);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(
          aboutItself(url) ?? {
            payouts: [
              {
                id: "po_8",
                status: "SENT_FAILED",
                created_at: "2026-04-16T09:00:00.000Z",
                amount_money: { amount: 100, currency: "GBP" },
              },
            ],
          },
        ),
    };
  };
  await squarePayoutsFeed.pull({ token: "t" }, {}, wire);
  assert.deepEqual(
    asked.filter((one) => one.includes("payout-entries")),
    [],
    "nothing to break down, so nothing asked",
  );
});

test("Stripe says which payments a payout covers", async () => {
  const wire: Wire = async (url) => {
    const body = url.includes("payout=po_9")
      ? { has_more: false, data: [{ id: "txn_1" }, { id: "txn_2" }] }
      : {
          has_more: false,
          data: [
            {
              ...balanceTransaction,
              id: "txn_p",
              reporting_category: "payout",
              type: "payout",
              source: "po_9",
              amount: -5000,
              fee: 0,
              net: -5000,
            },
          ],
        };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
  const pull = await stripeFeed.pull({ key: "rk_x" }, {}, wire);
  const stamps = pull.lines.filter((line) => line.onlyWhereKnown);
  assert.deepEqual(
    stamps.map((line) => [line.lineId, line.settlementId]),
    [
      ["txn_1", "po_9"],
      ["txn_2", "po_9"],
    ],
  );
});

test("a fact about a sale that has not arrived yet waits rather than making a row", () => {
  const m = new Model("w", "en", "UTC", "en");
  const stamp = {
    ...lineOf("pay_unknown"),
    onlyWhereKnown: true,
    settlementId: "po_7",
  };
  const first = mergeLines(m, "Square deposits", [stamp]);
  assert.deepEqual(
    { added: first.added, waiting: first.waiting },
    { added: 0, waiting: 1 },
    "half a row saying only that an unknown payment settled is worse than none",
  );
  m.free();
});

test("a fact about a sale lands on that sale, on whichever sheet it is", () => {
  const m = new Model("w", "en", "UTC", "en");
  // The sale arrives on its own sheet, from its own feed.
  mergeLines(m, "Square sales", [lineOf("pay_1", { fee: null, net: null })]);
  // The deposit, and what it turns out to be made of, arrives on another.
  const after = mergeLines(m, "Square deposits", [
    lineOf("po_7", { gross: 13.59, net: 13.59, settlementId: "po_7" }),
    {
      ...lineOf("pay_1"),
      onlyWhereKnown: true,
      settlementId: "po_7",
      fee: 0.41,
      net: 13.59,
    },
  ]);
  assert.equal(after.added, 1, "only the deposit is a new row");
  assert.equal(after.changed, 1, "the sale was filled in where it already was");

  const sales = named(m, "Square sales");
  assert.equal(sheetOf(m, sales).length, 2, "the sale did not gain a twin");
  assert.equal(valueAt(m, 2, "Settles into", sales), "po_7");
  assert.equal(
    valueAt(m, 2, "Fee", sales),
    "0.41",
    "the fee is known now the deposit has settled",
  );
  assert.equal(sheetOf(m, named(m, "Square deposits")).length, 2);
  m.free();
});

/* ------------------------- money given back -------------------------- */

/** Square answering by what is asked: payments and refunds are separate. */
const squareWith = (payments: unknown[], refunds: unknown[]): Wire => {
  const seen = new Set<string>();
  return async (url) => {
    const once = (what: string, body: unknown) =>
      seen.has(what) ? {} : (seen.add(what), body);
    const body = url.includes("/refunds")
      ? once("refunds", { refunds })
      : once("payments", { payments });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
};

test("a Square refund is money going the other way, not a note on the sale", async () => {
  const pull = await squareFeed.pull(
    { token: "t" },
    {},
    squareWith(
      [payment],
      [
        {
          id: "rf_1",
          status: "COMPLETED",
          created_at: "2026-04-20T09:00:00.000Z",
          amount_money: { amount: 1400, currency: "GBP" },
          processing_fee: [{ amount_money: { amount: -41, currency: "GBP" } }],
          payment_id: "pay_1",
          reason: "Customer changed their mind",
        },
      ],
    ),
  );
  const back = pull.lines.find((line) => line.lineId === "rf_1");
  assert.ok(back, "the refund is a line of its own");
  assert.equal(back!.gross, -14, "and it is negative, like everything leaving");
  assert.equal(back!.reference, "pay_1", "pointing at the sale it undoes");
  assert.match(back!.description, /Refund: Customer changed their mind/);
  assert.equal(back!.rest["Against sale"], "pay_1");
});

test("a refund of an old sale still arrives, because it is itself new", async () => {
  // The cursor is long past the sale; the refund happened yesterday.
  const asked: string[] = [];
  const wire: Wire = async (url) => {
    asked.push(url);
    const body = url.includes("/refunds")
      ? {
          refunds: [
            {
              id: "rf_old",
              created_at: "2026-06-01T09:00:00.000Z",
              amount_money: { amount: 500, currency: "GBP" },
              payment_id: "pay_from_march",
            },
          ],
        }
      : { payments: [] };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
  const pull = await squareFeed.pull(
    { token: "t" },
    { at: "2026-05-01T00:00:00.000Z" },
    wire,
  );
  assert.ok(
    asked.some((url) => /\/refunds\?.*begin_time=2026-05-01/.test(url)),
    "asked by when the refund happened, not when the sale did",
  );
  assert.equal(pull.lines[0].lineId, "rf_old");
  assert.equal(pull.lines[0].gross, -5);
});

test("Square refusing to list refunds does not cost the takings", async () => {
  const wire: Wire = async (url) => {
    if (url.includes("/refunds"))
      return {
        ok: false,
        status: 500,
        headers: { get: () => null },
        text: async () => "{}",
      };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ payments: [payment] }),
    };
  };
  const pull = await squareFeed.pull({ token: "t" }, {}, wire);
  assert.equal(pull.lines.length, 1, "the payments still landed");
  assert.match(
    pull.notes.join(" "),
    /any money given back is not in these figures yet/,
    "and it says what is missing rather than looking complete",
  );
});

/** Square answering payments, refunds and disputes each on their own. */
const squareAll = (parts: {
  payments?: unknown[];
  refunds?: unknown[];
  disputes?: unknown[];
}): Wire => {
  const seen = new Set<string>();
  return async (url) => {
    const once = (what: string, body: unknown) =>
      seen.has(what) ? {} : (seen.add(what), body);
    const body = url.includes("/disputes")
      ? once("disputes", { disputes: parts.disputes ?? [] })
      : url.includes("/refunds")
        ? once("refunds", { refunds: parts.refunds ?? [] })
        : once("payments", { payments: parts.payments ?? [] });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
};
const dispute = (id: string, minor: number, state: string) => ({
  id,
  state,
  amount_money: { amount: minor, currency: "GBP" },
  reason: "NO_KNOWLEDGE",
  created_at: "2026-04-22T09:00:00.000Z",
  due_at: "2026-05-06T09:00:00.000Z",
  disputed_payment: { payment_id: "pay_1" },
});

test("a chargeback that is lost is money gone", async () => {
  const pull = await squareFeed.pull(
    { token: "t" },
    { at: "2026-04-01T00:00:00.000Z" },
    squareAll({ disputes: [dispute("dp_1", 2400, "LOST")] }),
  );
  const back = pull.lines.find((line) => line.lineId === "dp_1");
  assert.equal(back!.gross, -24);
  assert.equal(back!.status, "LOST");
  assert.equal(back!.reference, "pay_1", "pointing at the sale it takes back");
  assert.equal(
    back!.rest["At risk"],
    undefined,
    "it is not at risk, it is gone",
  );
});

test("a chargeback nobody has decided is at risk, and counted neither way", async () => {
  const pull = await squareFeed.pull(
    { token: "t" },
    { at: "2026-04-01T00:00:00.000Z" },
    squareAll({ disputes: [dispute("dp_2", 2400, "EVIDENCE_REQUIRED")] }),
  );
  const open = pull.lines.find((line) => line.lineId === "dp_2");
  assert.equal(
    open!.gross,
    0,
    "a month's takings must not swing on a question nobody has answered",
  );
  assert.equal(open!.rest["At risk"], "24");
  assert.equal(open!.rest["Answer by"], "2026-05-06");
  assert.match(
    pull.notes.join(" "),
    /still open, so that amount is at risk and counted neither way/,
  );
});

test("an old chargeback from before the cursor is left alone", async () => {
  const pull = await squareFeed.pull(
    { token: "t" },
    { at: "2026-05-01T00:00:00.000Z" },
    squareAll({ disputes: [dispute("dp_old", 2400, "LOST")] }),
  );
  assert.deepEqual(
    pull.lines.filter((line) => line.lineId === "dp_old"),
    [],
    "it was raised before this asked, and has been seen already",
  );
});

test("Square refusing to list chargebacks does not cost the takings", async () => {
  const wire: Wire = async (url) => {
    if (url.includes("/disputes"))
      return {
        ok: false,
        status: 403,
        headers: { get: () => null },
        text: async () => "{}",
      };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(
          url.includes("/refunds") ? { refunds: [] } : { payments: [payment] },
        ),
    };
  };
  const pull = await squareFeed.pull({ token: "t" }, {}, wire);
  assert.equal(pull.lines.length, 1);
  assert.match(
    pull.notes.join(" "),
    /taken back by a customer's bank is not in these figures yet/,
  );
});

test("a column of money is formatted as that money actually counts", () => {
  const at = (id: string, gross: number, currency: string): Feedline => ({
    lineId: id,
    occurredAt: "",
    businessDate: "2026-04-10",
    reference: "",
    description: "Sale",
    party: "",
    gross,
    fee: 0,
    net: gross,
    tax: null,
    currency,
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  });
  const m = new Model("w", "en", "UTC", "en");
  mergeLines(m, "Sales", [
    // A yen is a whole yen; a dinar is a thousandth; a pound is a
    // hundredth. One format for all three is wrong for two of them.
    at("a", 1200, "JPY"),
    at("b", 1.5, "KWD"),
    at("c", 12.5, "GBP"),
  ]);
  const sheet = m
    .getWorksheetsProperties()
    .findIndex((one) => one.name === "Sales");
  let gross = 0;
  for (let c = 1; c <= 16; c++)
    if (m.getFormattedCellValue(sheet, 1, c).trim() === "Gross") gross = c;
  assert.ok(gross, "there is a Gross column");
  assert.equal(m.getFormattedCellValue(sheet, 2, gross), "1,200");
  assert.equal(
    m.getFormattedCellValue(sheet, 3, gross),
    "1.500",
    "a dinar keeps its third digit rather than losing it to rounding",
  );
  assert.equal(m.getFormattedCellValue(sheet, 4, gross), "12.50");
  m.free();
});

/* --------------------------- which day it was ------------------------- */

test("a day is the day where the shop is, not the day in Greenwich", () => {
  // Five in the afternoon on the last day of April, in California.
  assert.equal(
    dayIn("2026-05-01T00:00:00.000Z", "America/Los_Angeles"),
    "2026-04-30",
  );
  // Nine in the morning on the first of May, in Sydney.
  assert.equal(
    dayIn("2026-04-30T23:00:00.000Z", "Australia/Sydney"),
    "2026-05-01",
  );
  // And it catches Britain too: at eleven at night in summer, London is
  // already on tomorrow.
  assert.equal(
    dayIn("2026-04-30T23:00:00.000Z", "Europe/London"),
    "2026-05-01",
  );
  // Nothing said, or something unsayable: as stamped, which is what this
  // has always done. A spelling is not worth failing a run over.
  assert.equal(dayIn("2026-04-30T23:00:00.000Z", ""), "2026-04-30");
  assert.equal(
    dayIn("2026-04-30T23:00:00.000Z", "Nowhere/AtAll"),
    "2026-04-30",
  );
  assert.equal(dayIn("", "Europe/London"), "");
});

test("a Square sale after closing time stays in the month it was made", async () => {
  const late = {
    ...payment,
    id: "pay_late",
    // Half past four on the last afternoon of April, in California.
    created_at: "2026-05-01T00:30:00.000Z",
    location_id: "L1",
  };
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        url.includes("/locations")
          ? {
              locations: [
                {
                  id: "L1",
                  name: "Alder Court",
                  currency: "USD",
                  status: "ACTIVE",
                  timezone: "America/Los_Angeles",
                },
              ],
            }
          : url.includes("/refunds")
            ? { refunds: [] }
            : url.includes("/disputes")
              ? { disputes: [] }
              : { payments: [late] },
      ),
  });
  // Through a whole run, because where the tills are is found out once
  // before the first page rather than inside it.
  const pull = await collectFeed(squareFeed, { token: "t" }, {}, wire);
  const line = pull.lines.find((one) => one.lineId === "pay_late")!;
  assert.equal(
    line.businessDate,
    "2026-04-30",
    "it was April's takings and it belongs in April",
  );
  // The instant itself is untouched: only which day it counts as moves.
  assert.equal(line.occurredAt, "2026-05-01T00:30:00.000Z");
});

test("Square not saying where the tills are costs the days, not the run", async () => {
  const wire: Wire = async (url) => {
    if (url.includes("/locations"))
      return {
        ok: false,
        status: 403,
        headers: { get: () => null },
        text: async () => JSON.stringify({ errors: [{ detail: "No." }] }),
      };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(
          url.includes("/refunds")
            ? { refunds: [] }
            : url.includes("/disputes")
              ? { disputes: [] }
              : { payments: [payment] },
        ),
    };
  };
  const pull = await collectFeed(squareFeed, { token: "t" }, {}, wire);
  assert.equal(pull.lines.length, 1, "the takings still arrive");
  assert.match(pull.notes.join(" "), /days are as Square stamped them, in UTC/);
});

test("a Stripe charge is dated where the account keeps its days", async () => {
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        /\/account$/.test(url)
          ? { settings: { dashboard: { timezone: "America/Los_Angeles" } } }
          : {
              has_more: false,
              data: [
                {
                  ...balanceTransaction,
                  id: "txn_late",
                  // Half past four, last afternoon of March, in California.
                  created: Math.floor(
                    Date.parse("2026-04-01T00:30:00.000Z") / 1000,
                  ),
                },
              ],
            },
      ),
  });
  const pull = await collectFeed(stripeFeed, { key: "rk_x" }, {}, wire);
  assert.equal(pull.lines[0].businessDate, "2026-03-31");
});

test("Stripe saying Etc/UTC is the same as saying nothing", async () => {
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        /\/account$/.test(url)
          ? { settings: { dashboard: { timezone: "Etc/UTC" } } }
          : {
              has_more: false,
              data: [
                {
                  ...balanceTransaction,
                  id: "txn_utc",
                  created: Math.floor(
                    Date.parse("2026-04-01T00:30:00.000Z") / 1000,
                  ),
                },
              ],
            },
      ),
  });
  const pull = await collectFeed(stripeFeed, { key: "rk_x" }, {}, wire);
  assert.equal(pull.lines[0].businessDate, "2026-04-01");
});

/* ------------------------- signing in at a bank ----------------------- */

test("connecting a bank sends the owner to Plaid rather than loading their code here", async () => {
  const sent: string[] = [];
  const wire: Wire = async (url, init) => {
    sent.push(String(init?.body ?? ""));
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          link_token: "link-sandbox-abc",
          hosted_link_url: "https://secure.plaid.com/hl/abc",
          expiration: "2026-09-20T18:00:00Z",
        }),
    };
  };
  const signing = await startSigning(
    { clientId: "c", secret: "s", environment: "sandbox" },
    wire,
    "ws-1",
    "https://books.example/done",
  );
  assert.equal(signing.at, "https://secure.plaid.com/hl/abc");
  assert.equal(signing.linkToken, "link-sandbox-abc");
  assert.equal(signing.until, "2026-09-20T18:00:00Z");
  const asked = JSON.parse(sent[0]) as {
    hosted_link?: { completion_redirect_uri?: string };
    products?: string[];
    transactions?: { days_requested?: number };
  };
  assert.ok(asked.hosted_link, "the page is asked for by name");
  assert.equal(
    asked.hosted_link!.completion_redirect_uri,
    "https://books.example/done",
  );
  assert.deepEqual(asked.products, ["transactions"], "reading, nothing else");
  assert.equal(
    asked.transactions?.days_requested,
    730,
    "as much history as the bank will give, asked for once",
  );
});

test("Plaid not offering a page to sign in on is said plainly", async () => {
  const wire: Wire = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify({ link_token: "link-1" }),
  });
  await assert.rejects(
    startSigning({ clientId: "c", secret: "s" }, wire, "ws-1"),
    /did not hand back a page to sign in on/,
  );
});

test("a sign-in still going, finished, and abandoned each read as themselves", async () => {
  const credential = { clientId: "c", secret: "s", environment: "sandbox" };
  const answering =
    (body: unknown): Wire =>
    async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    });

  assert.deepEqual(
    await signingState(credential, answering({ link_sessions: [] }), "link-1"),
    { state: "waiting" },
    "nothing started yet is not nothing happening",
  );
  assert.deepEqual(
    await signingState(
      credential,
      answering({ link_sessions: [{ finished_at: null, results: {} }] }),
      "link-1",
    ),
    { state: "waiting" },
  );
  assert.deepEqual(
    await signingState(
      credential,
      answering({
        link_sessions: [
          {
            finished_at: "2026-09-20T17:00:00Z",
            results: { item_add_results: [{ public_token: "public-abc" }] },
          },
        ],
      }),
      "link-1",
    ),
    { state: "done", publicToken: "public-abc" },
  );
  const gave = await signingState(
    credential,
    answering({
      link_sessions: [
        {
          finished_at: "2026-09-20T17:00:00Z",
          results: {},
          exit: { error: { display_message: "You closed the window." } },
        },
      ],
    }),
    "link-1",
  );
  assert.equal(gave.state, "stopped");
  assert.match(
    gave.state === "stopped" ? gave.says : "",
    /You closed the window/,
  );
});

test("one attempt given up and another finished reads as finished", async () => {
  const wire: Wire = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify({
        link_sessions: [
          { finished_at: "1", results: {}, exit: { error: {} } },
          {
            finished_at: "2",
            results: { item_add_results: [{ public_token: "public-xyz" }] },
          },
        ],
      }),
  });
  assert.deepEqual(
    await signingState({ clientId: "c", secret: "s" }, wire, "link-1"),
    { state: "done", publicToken: "public-xyz" },
    "one token can be used more than once, so they are all looked through",
  );
});

test("where the tills are is asked once a run, not once a page", async () => {
  const asked: string[] = [];
  const pages = [
    { payments: [{ ...payment, id: "pay_1" }], cursor: "c1" },
    { payments: [{ ...payment, id: "pay_2" }], cursor: "c2" },
    { payments: [{ ...payment, id: "pay_3" }] },
  ];
  let n = 0;
  const wire: Wire = async (url) => {
    asked.push(new URL(url).pathname);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify(
          aboutItself(url) ??
            (url.includes("/refunds")
              ? { refunds: [] }
              : url.includes("/disputes")
                ? { disputes: [] }
                : pages[Math.min(n++, pages.length - 1)]),
        ),
    };
  };
  const ran = await collectFeed(squareFeed, { token: "t" }, {}, wire);
  assert.equal(ran.pages, 3, "three pages of takings");
  assert.equal(
    asked.filter((one) => one.includes("/locations")).length,
    1,
    "and one question about where the shop is, not three",
  );
});

test("a sign-in that is over but says nothing is not reported as still going", async () => {
  const wire: Wire = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify({
        link_sessions: [{ finished_at: "2026-09-20T17:00:00Z", results: {} }],
      }),
  });
  const said = await signingState({ clientId: "c", secret: "s" }, wire, "l1");
  assert.equal(
    said.state,
    "stopped",
    "waiting for something already finished ends in a timeout and the wrong message",
  );
  assert.match(
    said.state === "stopped" ? said.says : "",
    /Nothing has been connected/,
  );
});

test("the keys can be handed out sealed and read back, and nothing else can", () => {
  const credential = {
    clientId: "client-abc",
    secret: "secret-xyz",
    environment: "sandbox",
  };
  const holding = seal(credential);
  assert.ok(
    !holding.includes("secret-xyz"),
    "what goes to the browser is not the secret",
  );
  assert.deepEqual(unseal(holding), credential, "and it comes back whole");
  // A blob from somewhere else is refused rather than half read.
  assert.throws(() => unseal(Buffer.from("not ours").toString("base64")));
  assert.throws(() =>
    unseal(
      Buffer.concat([
        Buffer.from(holding, "base64").subarray(0, 28),
        Buffer.from("tampered"),
      ]).toString("base64"),
    ),
  );
});

test("a runtime that can tell timezones apart says so by saying nothing", async () => {
  // This one can, which is why the days tests above mean anything. The
  // note exists for a Node built without the timezone data, where every
  // evening would quietly land on the next day and look fine.
  assert.equal(KNOWS_ZONES, true, "if this fails, every day here is UTC");
  const wire: Wire = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        aboutItself(url) ??
          (url.includes("/refunds")
            ? { refunds: [] }
            : url.includes("/disputes")
              ? { disputes: [] }
              : { payments: [payment] }),
      ),
  });
  const ran = await collectFeed(squareFeed, { token: "t" }, {}, wire);
  assert.ok(
    !ran.notes.some((one) => one === NO_ZONES_HERE),
    "nothing is said when there is nothing wrong",
  );
});
