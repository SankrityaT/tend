import { test } from "node:test";
import assert from "node:assert/strict";
import { identify, land } from "../server/sources.js";

/** The header names come from these providers' own documentation or from
 *  real exports; see KNOWN in server/sources.ts for each source. */
const square = [
  "Date",
  "Time",
  "Time Zone",
  "Gross Sales",
  "Discounts",
  "Service Charges",
  "Net Sales",
  "Gift Card Sales",
  "Tax",
  "Tip",
  "Partial Refunds",
  "Total Collected",
  "Source",
  "Card",
  "Card Entry Methods",
  "Cash",
  "Square Gift Card",
  "Other Tender",
  "Tender Note",
  "Fees",
  "Net Total",
  "Transaction ID",
  "Payment ID",
  "Card Brand",
  "PAN Suffix",
  "Device Name",
  "Staff Name",
  "Staff ID",
  "Details",
  "Description",
  "Event Type",
  "Location",
  "Dining Option",
  "Customer ID",
  "Customer Name",
  "Customer Reference ID",
  "Deposit ID",
  "Deposit Date",
  "Deposit Details",
  "Fee Percentage Rate",
  "Fee Fixed Rate",
];

test("a Square transactions export is recognised however many columns it came with", () => {
  const full = identify(square);
  assert.equal(full.known?.provider, "Square");
  assert.equal(full.known?.report, "Transactions");
  // The same report ships with different column sets; the names decide.
  const trimmed = identify([
    "Date",
    "Gross Sales",
    "Net Sales",
    "Fees",
    "Net Total",
    "Transaction ID",
  ]);
  assert.equal(trimmed.known?.report, "Transactions");
  // Reordering changes nothing either.
  const shuffled = identify([...square].reverse());
  assert.equal(shuffled.known?.report, "Transactions");
});

test("each provider's own export is told apart from the others", () => {
  assert.equal(
    identify([
      "Location",
      "Payment Id",
      "Order Id",
      "Paid Date",
      "Amount",
      "Tip",
      "Type",
    ]).known?.provider,
    "Toast",
  );
  assert.equal(
    identify([
      "balance_transaction_id",
      "gross",
      "fee",
      "net",
      "currency",
      "automatic_payout_id",
    ]).known?.report,
    "Balance change from activity",
  );
  assert.equal(
    identify([
      "Merchant Name",
      "Ramp Category",
      "Transaction Date",
      "Amount",
      "Card Last 4",
    ]).known?.provider,
    "Ramp",
  );
  assert.equal(
    identify([
      "Order",
      "Name",
      "Payment Method",
      "Kind",
      "Gateway",
      "Created At",
      "Status",
      "Amount",
      "Currency",
    ]).known?.report,
    "Transaction histories",
  );
  // Something nobody wrote a profile for is still read by its names.
  const unknown = identify([
    "Posted date",
    "Narration",
    "Withdrawal",
    "Deposit",
    "Balance",
  ]);
  assert.equal(unknown.known, null);
  assert.equal(unknown.columns.businessDate, 0);
  assert.equal(unknown.columns.description, 1);
});

test("a column nothing claimed is kept and named, never dropped", () => {
  const found = identify([
    "Date",
    "Gross Sales",
    "Net Sales",
    "Fees",
    "Net Total",
    "Transaction ID",
    "Loyalty Tier",
    "Weather",
  ]);
  // Net Sales is Square's gross less discounts, which is not the same
  // meaning as Net Total, so it is surfaced rather than claimed wrongly.
  assert.deepEqual(found.unclaimed, ["Net Sales", "Loyalty Tier", "Weather"]);
});

test("rows land as one shape, with the money keeping the sign its provider meant", () => {
  const headers = [
    "Date",
    "Time",
    "Gross Sales",
    "Tax",
    "Tip",
    "Fees",
    "Net Total",
    "Transaction ID",
    "Card Brand",
    "Deposit ID",
    "Loyalty Tier",
  ];
  const rows = [
    [
      "15/04/2026",
      "09:12:00",
      "$120.00",
      "$6.00",
      "$10.00",
      "-$3.78",
      "$132.22",
      "sq-1",
      "Visa",
      "dep-9",
      "gold",
    ],
    [
      "16/04/2026",
      "13:40:00",
      "$80.00",
      "$4.00",
      "$0.00",
      "-$2.62",
      "$81.38",
      "sq-2",
      "Amex",
      "dep-9",
      "silver",
    ],
  ];
  const landed = land(headers, rows);
  assert.equal(landed.provider, "Square");
  assert.equal(landed.lines.length, 2);
  const first = landed.lines[0];
  // The dates are read from the column as a whole: 15 can only be a day.
  assert.equal(first.businessDate, "2026-04-15");
  assert.equal(first.gross, 120);
  // Square writes its fee as money leaving, and it is kept that way.
  assert.equal(first.fee, -3.78);
  assert.equal(first.net, 132.22);
  assert.equal(first.reference, "sq-1");
  assert.equal(first.settlementId, "dep-9");
  assert.equal(first.tender, "Visa");
  // The column nothing claimed rides along with the row.
  assert.equal(first.rest["Loyalty Tier"], "gold");
  assert.deepEqual(landed.unclaimed, ["Loyalty Tier"]);
});

test("the file's own arithmetic is checked rather than trusted", () => {
  const headers = [
    "Date",
    "Gross Sales",
    "Fees",
    "Net Total",
    "Transaction ID",
    "Net Sales",
  ];
  const rows = [
    // gross + fee = net, as Square writes it: fine.
    ["15/04/2026", "120.00", "-3.78", "116.22", "sq-1", "120.00"],
    ["16/04/2026", "80.00", "-2.62", "77.38", "sq-2", "80.00"],
    // This one's net is a pound out, the kind of thing nobody notices.
    ["17/04/2026", "50.00", "-1.75", "47.00", "sq-3", "50.00"],
  ];
  const landed = land(headers, rows);
  assert.equal(landed.disagrees.length, 1);
  assert.equal(landed.disagrees[0].row, 4);
  assert.match(
    landed.disagrees[0].why,
    /48\.25.*but the file says the net is 47/,
  );
});

test("Stripe's fee points the other way, and is read that way", () => {
  const headers = [
    "balance_transaction_id",
    "created_utc",
    "gross",
    "fee",
    "net",
    "currency",
    "automatic_payout_id",
  ];
  const rows = [
    ["txn_1", "2026-04-15 09:12:00", "120.00", "3.78", "116.22", "usd", "po_9"],
    ["txn_2", "2026-04-16 13:40:00", "80.00", "2.62", "77.38", "usd", "po_9"],
  ];
  const landed = land(headers, rows);
  assert.equal(landed.provider, "Stripe");
  // Stripe states the fee as an amount taken, so gross - fee = net.
  assert.equal(landed.lines[0].fee, 3.78);
  assert.equal(landed.lines[0].net, 116.22);
  assert.equal(landed.disagrees.length, 0);
  assert.equal(landed.lines[0].settlementId, "po_9");
  assert.equal(landed.lines[0].currency, "usd");
});
