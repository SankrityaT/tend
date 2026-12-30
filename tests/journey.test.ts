import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestScope } from "../server/context.js";
import { Model, decode, encode } from "../server/calculation.js";
import { getState, migrate, mutate, pool } from "../server/store.js";
import { addConnection, migrateConnections } from "../server/connections.js";
import { migrateHeld, heldLines } from "../server/held.js";
import { syncConnection } from "../server/sync-run.js";
import { mergeLines } from "../server/sync.js";
import {
  closeOn,
  notingDrift,
  readyToClose,
  reopen,
  signOff,
} from "../server/closing.js";
import {
  readFeedSheet,
  recordDecision,
  reconcile,
} from "../server/reconcile.js";
import { taxLook } from "../server/tax-checks.js";
import type { Wire } from "../server/feeds.js";

/**
 * The whole arc, in the order a month actually happens: takings arrive
 * on their own, they are tied to the bank, what did not tie is decided,
 * the month is signed off, and then the world carries on happening to a
 * month that has been signed for.
 *
 * Every piece of this is tested on its own elsewhere. This is here
 * because the places software breaks are the joins.
 */

const ids: string[] = [];
after(async () => {
  for (const id of ids)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

const APRIL = "2026-04";
/**
 * Square, answering by what is asked of it rather than in turn, because
 * the deposits feed asks three different questions in one run.
 */
const squareSaying = (answers: {
  payments?: unknown[];
  payouts?: unknown[];
  entries?: unknown[];
}): Wire => {
  const seen = new Set<string>();
  return async (url) => {
    const once = (what: string, body: unknown) => {
      // A second page of anything is empty, which is how these feeds
      // say they have reached the end.
      if (seen.has(what)) return {};
      seen.add(what);
      return body;
    };
    const body = url.includes("payout-entries")
      ? once("entries", { payout_entries: answers.entries ?? [] })
      : url.includes("/payouts")
        ? once("payouts", { payouts: answers.payouts ?? [] })
        : url.includes("/locations")
          ? { locations: [{ id: "L1", name: "Alder Court", currency: "GBP" }] }
          : once("payments", { payments: answers.payments ?? [] });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
};
/** What Square says a deposit was made of. */
const entry = (paymentId: string, grossMinor: number, netMinor: number) => ({
  id: `pe_${paymentId}`,
  type: "CHARGE",
  gross_amount_money: { amount: grossMinor, currency: "GBP" },
  net_amount_money: { amount: netMinor, currency: "GBP" },
  type_charge_details: { payment_id: paymentId },
});
const payment = (id: string, minor: number, day: string, fee = 0) => ({
  id,
  created_at: `2026-04-${day}T10:00:00.000Z`,
  total_money: { amount: minor, currency: "GBP" },
  total_tax_money: { amount: Math.floor(minor / 6), currency: "GBP" },
  processing_fee: [{ amount_money: { amount: fee, currency: "GBP" } }],
  status: "COMPLETED",
  source_type: "CARD",
  card_details: { card: { card_brand: "VISA", last_4: "4242" } },
});
const bankLine = (id: string, amount: number, day: string, what: string) => ({
  lineId: id,
  occurredAt: "",
  businessDate: `2026-04-${day}`,
  reference: "",
  description: what,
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
});

test("a month, from the takings arriving to the month being signed and carrying on", async () => {
  await migrate();
  await migrateConnections();
  await migrateHeld();
  const id = "test-" + randomUUID();
  ids.push(id);

  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    // The bank is already coming in; the till is about to be connected.
    const start = await getState(id);
    const m = new Model("Books", "en", "UTC", "en");
    mergeLines(m, "Bank", [
      // 1440 and 960 taken, less 69.60 Square kept.
      bankLine("b1", 2330.4, "17", "SQUARE INC 4417"),
      bankLine("b2", -800, "18", "RENT ALDER COURT"),
      bankLine("b3", 240, "22", "TRANSFER FROM J OKORO"),
    ]);
    const bytes = encode(m);
    m.free();
    await mutate(
      start.revision,
      (s) => {
        s.importedWorkbook = bytes;
        s.rules.owner = "Morgan Reyes";
      },
      id,
    );

    /* 1. The takings arrive on their own. */
    const till = await addConnection({
      feed: "square",
      label: "Alder Court till",
      credential: { token: "EAAAtok1234" },
      sheet: "Square",
      every: 60,
    });
    const brought = await syncConnection(
      till.id,
      squareSaying({
        payments: [
          payment("pay_1", 144000, "15", 4176),
          payment("pay_2", 96000, "15", 2784),
        ],
      }),
    );
    assert.equal(brought.added, 2, "the takings landed");
    assert.equal(brought.held.length, 0, "nothing was signed for yet");

    let state = await getState(id);
    const sales = readFeedSheet(decode(state.importedWorkbook!), "Square");
    assert.equal(sales.length, 2);
    assert.equal(sales[0].gross, 1440, "in pounds, not pence");
    assert.equal(sales[0].tax, 240, "and the tax the till stated is kept");

    /* 2. And so does the deposit that sends them to the bank. */
    const deposits = await addConnection({
      feed: "square-payouts",
      label: "Square deposits",
      credential: { token: "EAAAtok1234" },
      sheet: "Square deposits",
      every: 180,
    });
    const sent = await syncConnection(
      deposits.id,
      squareSaying({
        payouts: [
          {
            id: "po_7",
            status: "PAID",
            created_at: "2026-04-16T09:00:00.000Z",
            arrival_date: "2026-04-17",
            amount_money: { amount: 233040, currency: "GBP" },
            destination: { type: "BANK_ACCOUNT" },
          },
        ],
        entries: [entry("pay_1", 144000, 139824), entry("pay_2", 96000, 93216)],
      }),
    );
    assert.equal(sent.added, 1, "the deposit itself");
    assert.equal(
      sent.changed,
      2,
      "and what it was made of, written onto the sales it covers",
    );

    /* 3. It is tied to the bank. */
    state = await getState(id);
    const model = decode(state.importedWorkbook!);
    const tie = reconcile(model, {
      bank: ["Bank"],
      since: "2026-04-01",
      until: "2026-04-30",
    });
    assert.equal(tie.ties.length, 1);
    assert.equal(tie.ties[0].confidence, "certain", "the deposit ties exactly");
    assert.equal(
      tie.ties[0].covers.count,
      2,
      "and it knows the two sales in it",
    );
    assert.equal(
      tie.arrivedUnexplained.length,
      1,
      "the transfer from J Okoro is nobody's deposit",
    );
    assert.equal(
      tie.arrivedUnexplained[0].description,
      "TRANSFER FROM J OKORO",
    );

    /* 4. What did not tie is decided, and it sticks. */
    const row = tie.arrivedUnexplained[0].row;
    recordDecision(model, "Bank", row, "J Okoro paying invoice 41 direct");
    const decided = encode(model);
    model.free();
    await mutate(
      (await getState(id)).revision,
      (s) => {
        s.importedWorkbook = decided;
      },
      id,
    );
    const after = decode((await getState(id)).importedWorkbook!);
    assert.equal(
      reconcile(after, {
        bank: ["Bank"],
        since: "2026-04-01",
        until: "2026-04-30",
      }).arrivedUnexplained.length,
      0,
      "said once is enough",
    );

    /* 5. What the tax looks like, before signing anything. */
    const tax = taxLook(after, APRIL, { bank: ["Bank"] });
    assert.match(tax.caveat, /not a tax return and not advice/);
    after.free();

    /* 6. The month is signed off. */
    state = await getState(id);
    const ready = readyToClose(decode(state.importedWorkbook!), APRIL, {
      bank: ["Bank"],
    });
    await mutate(
      state.revision,
      (s) => {
        signOff(
          s,
          APRIL,
          { bank: ["Bank"] },
          "Morgan Reyes",
          "2026-05-02T09:00:00.000Z",
        );
      },
      id,
    );
    state = await getState(id);
    const close = closeOn(state, APRIL)!;
    assert.equal(close.by, "Morgan Reyes");
    assert.equal(
      close.covered.rows,
      6,
      "three bank lines, two sales and the deposit",
    );
    const filed = decode(state.importedWorkbook!);
    assert.ok(
      filed.getWorksheetsProperties().some((p) => p.name === "Tie out 2026-04"),
      "and it is written down",
    );
    filed.free();
    void ready;

    /* 7. The world carries on: a payment turns up dated inside April. */
    const late = await syncConnection(
      till.id,
      squareSaying({ payments: [payment("pay_late", 6000, "28", 174)] }),
    );
    assert.equal(late.added, 0, "nothing goes into a month that was signed");
    assert.equal(late.held.length, 1);
    const waiting = await heldLines(APRIL);
    assert.equal(waiting.length, 1, "and it is kept, not lost");
    assert.equal(
      (await getState(id)).revision,
      state.revision,
      "a refused run leaves the workbook exactly where it was",
    );

    /* 8. The owner edits April themselves. That is allowed, and named. */
    state = await getState(id);
    await mutate(
      state.revision,
      (s) => {
        notingDrift(
          s,
          "saved edits in the workbook",
          "Sam Okafor",
          "2026-05-04T11:00:00.000Z",
          () => {
            const edit = decode(s.importedWorkbook!);
            mergeLines(edit, "Bank", [bankLine("b9", 15, "12", "BANK CHARGE")]);
            s.importedWorkbook = encode(edit);
            edit.free();
          },
        );
      },
      id,
    );
    state = await getState(id);
    const touched = closeOn(state, APRIL)!;
    assert.equal(touched.touches?.length, 1);
    assert.equal(touched.touches![0].by, "Sam Okafor");

    /* 9. April is opened again, and what was waiting goes in. */
    await mutate(
      state.revision,
      (s) => {
        reopen(
          s,
          APRIL,
          "A payment arrived late",
          "Morgan Reyes",
          "2026-05-06T09:00:00.000Z",
        );
      },
      id,
    );
    const drained = await syncConnection(till.id, squareSaying({}));
    assert.equal(drained.added, 1, "what was held goes in once it may");
    assert.deepEqual(await heldLines(), [], "and is no longer waiting");

    const end = decode((await getState(id)).importedWorkbook!);
    assert.ok(
      readFeedSheet(end, "Square").some((one) => one.id === "pay_late"),
      "the late payment is on the sheet at last",
    );
    end.free();
  });
});
