import { dateIn, dateOrderOf, moneyIn, readColumn } from "./reading.js";

/**
 * Knowing what a file is. A till, a card processor and a bank all export
 * their money as a CSV, and every one of them writes it differently: the
 * same Square report ships with sixty columns in one account and
 * forty-four in another, Stripe's header row is whatever the owner
 * ticked, and Ramp lets an admin rename and reorder the lot. So a file is
 * recognised by the names of its columns, never by their number or their
 * order, and any column not recognised is kept and shown rather than
 * quietly dropped.
 *
 * What comes out is one shape whatever went in: what the customer was
 * charged, what the processor took, what actually moved, when, under
 * which reference, and which payout it settles into. The signs are the
 * dangerous part, because every provider writes them differently and
 * getting one wrong turns income into expense without a word, so each
 * provider's convention is stated here and the arithmetic is checked
 * against the file rather than assumed.
 */

export type Canonical =
  | "occurredAt"
  | "businessDate"
  | "reference"
  | "description"
  | "party"
  | "gross"
  | "fee"
  | "net"
  | "tax"
  | "tip"
  | "currency"
  | "settlementId"
  | "tender"
  | "status"
  | "account"
  | "lineId";

/** How a provider writes the processor's cut. */
type FeeSign =
  /** Already negative, as money leaving: gross + fee = net. */
  | "negative"
  /** Positive, as an amount taken: gross - fee = net. */
  | "positive";

export type Known = {
  provider: string;
  report: string;
  /** Headers that must all be there for this to be that report. Chosen to
   *  be the ones every variant of it carries. */
  must: string[];
  /** One row is one what: a payment, an order, a line of an order. */
  grain: string;
  fee: FeeSign;
  /** Which header holds which meaning, by name. */
  map: Partial<Record<Canonical, string[]>>;
  /** Where the header list came from, so it can be checked again. */
  source: string;
};

const norm = (header: string) =>
  header
    .replace(/[\u00a0\u2007\u202f\u200b\ufeff]/g, " ")
    .replace(/[^\w %]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * The exports these systems actually write. Header names are taken from
 * their own documentation or from real files, never invented: a wrong
 * header here would read a column as something it is not.
 */
export const KNOWN: Known[] = [
  {
    provider: "Square",
    report: "Transactions",
    must: ["date", "gross sales", "net total", "transaction id"],
    grain: "one payment",
    fee: "negative",
    map: {
      businessDate: ["date"],
      occurredAt: ["time"],
      gross: ["gross sales"],
      fee: ["fees"],
      net: ["net total"],
      tax: ["tax"],
      tip: ["tip"],
      lineId: ["transaction id"],
      reference: ["payment id", "transaction id"],
      settlementId: ["deposit id", "transfer id"],
      tender: ["card brand", "source"],
      description: ["description", "details"],
      party: ["customer name", "customer id"],
      account: ["location"],
    },
    source:
      "https://github.com/Tribowl-LLC/Perfect-Game-Daily-Dash (a real transactions-<start>-<end>.csv)",
  },
  {
    provider: "Square",
    report: "Item sales detail",
    must: ["item", "qty", "gross sales", "transaction id"],
    grain: "one item on one sale",
    fee: "negative",
    map: {
      businessDate: ["date"],
      occurredAt: ["time"],
      gross: ["gross sales"],
      net: ["net sales"],
      tax: ["tax"],
      lineId: ["transaction id"],
      description: ["item"],
      account: ["location"],
    },
    source:
      "https://github.com/socrtwo/Schola (a real items-<start>-<end>.csv)",
  },
  {
    provider: "Square",
    report: "Invoices",
    must: ["invoice id", "requested amount", "amount paid"],
    grain: "one invoice",
    fee: "negative",
    map: {
      businessDate: ["invoice date"],
      reference: ["invoice id"],
      lineId: ["invoice token", "invoice id"],
      gross: ["requested amount"],
      net: ["amount paid"],
      party: ["customer name"],
      status: ["status"],
      description: ["invoice title"],
    },
    source: "Square Dashboard invoices-export-<YYYYMMDD>T<HHMM>.csv",
  },
  {
    provider: "Toast",
    report: "Payment details",
    must: ["payment id", "order id", "paid date", "amount"],
    grain: "one payment on one check",
    fee: "positive",
    map: {
      occurredAt: ["paid date"],
      businessDate: ["order date"],
      lineId: ["payment id"],
      reference: ["order", "order id", "check"],
      gross: ["amount"],
      tip: ["tip"],
      tax: ["tax"],
      net: ["total"],
      tender: ["type", "card type"],
      status: ["status"],
      account: ["location"],
      party: ["server"],
    },
    source:
      "https://support.toasttab.com/en/article/Automated-Nightly-Data-Export-1492723819691",
  },
  {
    provider: "Toast",
    report: "Order details",
    must: ["order id", "opened", "checks"],
    grain: "one order",
    fee: "positive",
    map: {
      occurredAt: ["opened"],
      businessDate: ["opened"],
      lineId: ["order id"],
      reference: ["order"],
      gross: ["amount"],
      tax: ["tax"],
      tip: ["tip"],
      net: ["total"],
      account: ["location"],
      party: ["server"],
    },
    source:
      "https://support.toasttab.com/en/article/Automated-Nightly-Data-Export-1492723819691",
  },
  {
    provider: "Toast",
    report: "Settled deposits",
    must: ["settled date", "total payments", "net deposits"],
    grain: "one deposit",
    fee: "positive",
    map: {
      businessDate: ["sales date"],
      occurredAt: ["settled date"],
      gross: ["total payments"],
      fee: ["fees"],
      net: ["net deposits"],
      account: ["location"],
    },
    source:
      "https://support.toasttab.com/en/article/Bank-Statements-and-Sales-Summary-Report-Do-Not-Match",
  },
  {
    provider: "Stripe",
    report: "Balance change from activity",
    must: ["balance_transaction_id", "gross", "fee", "net"],
    grain: "one balance movement",
    fee: "positive",
    map: {
      occurredAt: ["created_utc", "created", "available_on_utc"],
      businessDate: ["created"],
      lineId: ["balance_transaction_id"],
      reference: ["charge_id", "payment_intent_id", "invoice_number"],
      gross: ["gross"],
      fee: ["fee"],
      net: ["net"],
      currency: ["currency"],
      settlementId: ["automatic_payout_id", "payout_id"],
      description: ["description"],
      party: ["customer_email", "customer_id"],
      status: ["reporting_category"],
    },
    source: "https://docs.stripe.com/reports/report-types/balance",
  },
  {
    provider: "Stripe",
    report: "Itemised payouts",
    must: ["payout_id", "gross", "fee", "net"],
    grain: "one line of one payout",
    fee: "positive",
    map: {
      occurredAt: ["effective_at_utc", "effective_at"],
      lineId: ["balance_transaction_id"],
      settlementId: ["payout_id"],
      gross: ["gross"],
      fee: ["fee"],
      net: ["net"],
      currency: ["currency"],
      description: ["description", "payout_description"],
    },
    source: "https://docs.stripe.com/reports/report-types/balance",
  },
  {
    provider: "Stripe",
    report: "Payments",
    must: ["id", "amount", "currency", "fee"],
    grain: "one payment",
    fee: "positive",
    map: {
      occurredAt: ["created date utc", "created date"],
      lineId: ["id"],
      gross: ["amount"],
      fee: ["fee"],
      currency: ["currency"],
      description: ["description"],
      status: ["status", "captured"],
      party: ["customer email", "customer id"],
    },
    source: "Stripe Dashboard unified_payments.csv",
  },
  {
    provider: "Ramp",
    report: "Transactions",
    must: ["merchant name", "transaction date", "amount"],
    grain: "one card charge",
    fee: "positive",
    map: {
      businessDate: ["transaction date", "accounting date"],
      occurredAt: ["transaction time", "transaction date"],
      gross: ["amount"],
      currency: ["original currency code"],
      party: ["merchant name", "user"],
      description: ["memo", "merchant description"],
      status: ["status"],
      account: ["ramp location", "entity"],
      tender: ["card display name", "card last 4"],
    },
    source: "https://support.ramp.com/exporting-your-data-to-csv.md",
  },
  {
    provider: "Ramp",
    report: "Bills paid",
    must: ["vendor", "bill amount", "invoice number"],
    grain: "one bill",
    fee: "positive",
    map: {
      businessDate: ["invoice date"],
      occurredAt: ["payment scheduled date"],
      reference: ["invoice number"],
      gross: ["bill amount"],
      party: ["vendor"],
      status: ["status"],
      account: ["entity"],
    },
    source: "https://support.ramp.com/exporting-your-data-to-csv.md",
  },
  {
    provider: "Shopify",
    report: "Orders",
    must: ["name", "financial status", "total", "currency"],
    grain: "one order line",
    fee: "positive",
    map: {
      occurredAt: ["paid at", "created at"],
      businessDate: ["created at", "paid at"],
      reference: ["name"],
      gross: ["subtotal"],
      tax: ["taxes"],
      net: ["total"],
      currency: ["currency"],
      status: ["financial status"],
      party: ["email", "billing name"],
    },
    source:
      "https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders",
  },
  {
    provider: "Shopify",
    report: "Transaction histories",
    must: ["order", "gateway", "kind", "amount"],
    grain: "one payment event",
    fee: "positive",
    map: {
      occurredAt: ["created at"],
      reference: ["order", "name"],
      gross: ["amount"],
      currency: ["currency"],
      status: ["status"],
      tender: ["payment method", "card type", "gateway"],
    },
    source:
      "https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders",
  },
  {
    provider: "PayPal",
    report: "Transaction detail",
    must: ["transaction_id", "gross_transaction_amount", "fee_amount"],
    grain: "one transaction",
    fee: "negative",
    map: {
      occurredAt: [
        "transaction_completion_date",
        "transaction_initiation_date",
      ],
      lineId: ["transaction_id"],
      reference: ["invoice_id", "paypal_reference_id"],
      gross: ["gross_transaction_amount"],
      fee: ["fee_amount"],
      currency: ["gross_transaction_currency"],
      status: ["transaction_status"],
    },
    source:
      "https://developer.paypal.com/docs/reports/sftp-reports/transaction-detail/",
  },
];

/** The meanings a column can carry when nothing else names it. */
const PLAIN: Partial<Record<Canonical, string[]>> = {
  businessDate: ["date", "transaction date", "posted date", "value date"],
  occurredAt: ["datetime", "timestamp", "time"],
  reference: [
    "reference",
    "ref",
    "invoice",
    "invoice no",
    "invoice number",
    "document",
    "cheque",
    "check no",
  ],
  description: [
    "description",
    "narration",
    "particulars",
    "details",
    "memo",
    "note",
  ],
  party: [
    "vendor",
    "supplier",
    "customer",
    "payee",
    "merchant",
    "name",
    "counterparty",
  ],
  gross: ["amount", "gross", "value"],
  fee: ["fee", "fees", "charges", "commission"],
  net: ["net", "net amount", "total", "net total"],
  tax: ["tax", "vat", "gst"],
  currency: ["currency", "ccy"],
  status: ["status", "state"],
  settlementId: ["payout", "payout id", "deposit id", "settlement"],
  tender: ["method", "payment method", "type", "card"],
};

export type Identified = {
  /** The export this is, or null when nothing recognised it. */
  known: Known | null;
  /** How many of the must-have headers were there. */
  matched: number;
  /** Which header answers which meaning, by index into the header row. */
  columns: Partial<Record<Canonical, number>>;
  /** Headers nothing claimed, kept verbatim so nothing is lost quietly. */
  unclaimed: string[];
};

/**
 * What this file is, from the names of its columns. A known export is
 * recognised whatever order or number of columns it arrived with; an
 * unknown one still gets what can be read from its header names.
 */
export function identify(headers: string[]): Identified {
  const seen = headers.map(norm);
  const at = (names: string[]) => {
    for (const name of names) {
      const found = seen.indexOf(norm(name));
      if (found >= 0) return found;
    }
    return -1;
  };
  let best: Known | null = null,
    bestScore = 0;
  for (const known of KNOWN) {
    const matched = known.must.filter((name) => seen.includes(norm(name)));
    if (matched.length === known.must.length && known.must.length > bestScore) {
      best = known;
      bestScore = known.must.length;
    }
  }
  const columns: Partial<Record<Canonical, number>> = {};
  const claimed = new Set<number>();
  const take = (field: Canonical, names: string[]) => {
    if (columns[field] !== undefined) return;
    const found = at(names);
    if (found >= 0) {
      columns[field] = found;
      claimed.add(found);
    }
  };
  if (best)
    for (const [field, names] of Object.entries(best.map))
      take(field as Canonical, names);
  // Whatever the known map did not claim, the plain names may.
  for (const [field, names] of Object.entries(PLAIN))
    take(field as Canonical, names);
  return {
    known: best,
    matched: bestScore,
    columns,
    unclaimed: headers.filter((_, index) => !claimed.has(index)),
  };
}

export type Line = {
  row: number;
  occurredAt: string;
  businessDate: string;
  reference: string;
  description: string;
  party: string;
  gross: number | null;
  fee: number | null;
  net: number | null;
  /** The tax the provider says is inside the gross, where it says so. A
   *  till knows this and it is thrown away everywhere else. */
  tax: number | null;
  currency: string;
  settlementId: string;
  tender: string;
  status: string;
  /** Everything the file held that nothing claimed, kept as it was. */
  rest: Record<string, string>;
};

export type Landing = {
  provider: string;
  report: string;
  grain: string;
  lines: Line[];
  /** What was read and what would not read, column by column. */
  columns: {
    header: string;
    as: Canonical | "";
    reading: string;
    fits: string;
  }[];
  /** Rows where the file's own arithmetic does not hold. */
  disagrees: { row: number; why: string }[];
  unclaimed: string[];
};

/**
 * The rows of a file as one shape, whatever wrote it. Dates are read from
 * the column as a whole rather than row by row, money keeps the sign the
 * provider meant, and where the file states gross, fee and net the three
 * are checked against each other rather than trusted.
 */
export function land(
  headers: string[],
  rows: string[][],
  identified = identify(headers),
): Landing {
  const { known, columns } = identified;
  const column = (field: Canonical) => {
    const index = columns[field];
    return index === undefined
      ? null
      : rows.map((row) => (row[index] ?? "").trim());
  };
  const dateColumn = (field: Canonical) => {
    const values = column(field);
    if (!values) return null;
    const { order } = dateOrderOf(values);
    return values.map((value) => dateIn(value, order) ?? value);
  };
  const moneyColumn = (field: Canonical) => {
    const values = column(field);
    if (!values) return null;
    const reading = readColumn(values);
    const decimal = reading.decimal ?? ".";
    return values.map((value) => moneyIn(value, decimal)?.value ?? null);
  };
  const text = (field: Canonical) => column(field) ?? rows.map(() => "");

  const when = dateColumn("occurredAt") ?? dateColumn("businessDate");
  const day = dateColumn("businessDate") ?? when;
  const gross = moneyColumn("gross");
  const fee = moneyColumn("fee");
  const net = moneyColumn("net");
  const tax = moneyColumn("tax");
  const reference = text("reference");
  const description = text("description");
  const party = text("party");
  const currency = text("currency");
  const settlement = text("settlementId");
  const tender = text("tender");
  const status = text("status");
  const claimedIndexes = new Set(Object.values(columns));
  const rest = headers
    .map((header, index) => ({ header, index }))
    .filter((column) => !claimedIndexes.has(column.index));

  const disagrees: Landing["disagrees"] = [];
  const lines = rows.map((row, i) => {
    const line: Line = {
      row: i + 2,
      occurredAt: when?.[i] ?? "",
      businessDate: day?.[i] ?? "",
      reference: reference[i] ?? "",
      description: description[i] ?? "",
      party: party[i] ?? "",
      gross: gross?.[i] ?? null,
      fee: fee?.[i] ?? null,
      net: net?.[i] ?? null,
      tax: tax?.[i] ?? null,
      currency: currency[i] ?? "",
      settlementId: settlement[i] ?? "",
      tender: tender[i] ?? "",
      status: status[i] ?? "",
      rest: Object.fromEntries(
        rest.map((column) => [column.header, row[column.index] ?? ""]),
      ),
    };
    // The file states all three, so they have to agree. Which way the fee
    // points is the provider's own convention, stated rather than guessed.
    if (line.gross !== null && line.fee !== null && line.net !== null) {
      const expected =
        known?.fee === "positive"
          ? line.gross - line.fee
          : line.gross + line.fee;
      if (Math.abs(expected - line.net) > 0.005 && disagrees.length < 20)
        disagrees.push({
          row: line.row,
          why: `gross ${line.gross} and fee ${line.fee} come to ${Number(expected.toFixed(2))}, but the file says the net is ${line.net}`,
        });
    }
    return line;
  });

  const byField = new Map<number, Canonical>();
  for (const [field, index] of Object.entries(columns))
    if (index !== undefined) byField.set(index, field as Canonical);
  return {
    provider: known?.provider ?? "Unknown",
    report: known?.report ?? "Unrecognised export",
    grain: known?.grain ?? "one row",
    lines,
    columns: headers.map((header, index) => {
      const reading = readColumn(rows.map((row) => row[index] ?? ""));
      return {
        header,
        as: byField.get(index) ?? "",
        reading: reading.kind,
        fits: `${reading.fits} of ${reading.filled}`,
      };
    }),
    disagrees,
    unclaimed: identified.unclaimed,
  };
}
