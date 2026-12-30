import {
  ask,
  at,
  blank,
  day,
  fromMinor,
  dayIn,
  instant,
  KNOWS_ZONES,
  NO_ZONES_HERE,
  type Checked,
  type Credential,
  type Feed,
  type Feedline,
  type Need,
  type Pull,
  type Ready,
  type Wire,
} from "./feeds.js";

/**
 * Square, which for a cafe or a shop is where the day actually happens.
 * Two things are read, because they answer two different questions and
 * confusing them is how a set of books goes wrong: what was taken at the
 * till, and what Square later put in the bank. The first is sales, the
 * second is a single deposit covering many of them less what Square kept,
 * and it is the second that the bank statement will show.
 *
 * Square's conventions, from its own field descriptions: money is an
 * object of a minor-unit amount and a currency; `total_money` is what the
 * customer paid including any tip; and `processing_fee` is a list of
 * positive amounts Square kept, which does not exist yet on a payment
 * taken minutes ago. Where the fee is not yet known this says so rather
 * than reporting the gross as though it were the net, because a net that
 * is quietly too high is worse than one that is honestly missing.
 */

const LIVE = "https://connect.squareup.com/v2";
const TEST = "https://connect.squareupsandbox.com/v2";
/** Pinned: a Square version is a contract, and drifting off it silently
 *  changes field meanings under us. */
const VERSION = "2025-01-23";
const PAGE = 100;

const base = (credential: Credential) =>
  credential.environment === "sandbox" ? TEST : LIVE;
const headers = (credential: Credential) => ({
  Authorization: `Bearer ${credential.token}`,
  "Square-Version": VERSION,
  "Content-Type": "application/json",
});

type Money = { amount?: number; currency?: string } | null;
type Payment = {
  id?: string;
  created_at?: string;
  amount_money?: Money;
  tip_money?: Money;
  total_money?: Money;
  total_tax_money?: Money;
  processing_fee?: { amount_money?: Money; type?: string }[];
  refunded_money?: Money;
  status?: string;
  source_type?: string;
  card_details?: {
    card?: { card_brand?: string; last_4?: string } | null;
    entry_method?: string;
  } | null;
  location_id?: string;
  order_id?: string;
  receipt_number?: string;
  note?: string;
  customer_id?: string;
  buyer_email_address?: string;
};
/**
 * One line of a deposit: which payment it was, what it was worth and what
 * Square kept out of it. This is the link that makes reconciling a deposit
 * against the bank possible at all, because Square states outright which
 * payments a deposit is made of rather than leaving it to be worked out
 * from amounts that happen to add up.
 */
type Entry = {
  id?: string;
  payout_id?: string;
  type?: string;
  gross_amount_money?: Money;
  fee_amount_money?: Money;
  net_amount_money?: Money;
} & Record<string, unknown>;
/**
 * Money given back. Square keeps refunds on their own endpoint rather
 * than as negative payments, so a feed that reads only payments reports
 * a shop's takings as though nothing was ever returned. Worse, a refund
 * against a sale from three months ago never appears at all, because
 * that sale is long behind the cursor.
 */
type Refund = {
  id?: string;
  status?: string;
  location_id?: string;
  created_at?: string;
  amount_money?: Money;
  processing_fee?: { amount_money?: Money }[];
  payment_id?: string;
  order_id?: string;
  reason?: string;
};
/**
 * A chargeback. A customer's bank takes money back and asks Square to
 * justify it, and the outcome is not known for weeks. Only a lost one
 * has actually cost anything, so only a lost one is written as money
 * gone; the rest are written at zero with the amount recorded as at
 * risk, because a sum that swings by hundreds depending on an outcome
 * nobody knows yet is not a figure anybody should be handed.
 */
type Dispute = {
  id?: string;
  state?: string;
  location_id?: string;
  amount_money?: Money;
  reason?: string;
  created_at?: string;
  due_at?: string;
  disputed_payment?: { payment_id?: string } | null;
};
type Payout = {
  id?: string;
  status?: string;
  location_id?: string;
  created_at?: string;
  amount_money?: Money;
  destination?: { type?: string; id?: string } | null;
  arrival_date?: string;
  type?: string;
};

const needs: Need[] = [
  {
    key: "token",
    label: "Access token",
    hint: "Square Developer dashboard, your application, Production access token. It reads payments and payouts; it never needs to take one.",
    secret: true,
  },
  {
    key: "environment",
    label: "Which Square",
    hint: "production, unless you are trying this against Square's sandbox.",
    secret: false,
  },
];

/** What a credential can see, which is the answer to "did that work". */
async function locations(credential: Credential, wire: Wire) {
  const answer = (await ask(wire, `${base(credential)}/locations`, {
    headers: headers(credential),
    credential,
    what: "Square",
  })) as {
    locations?: {
      id?: string;
      name?: string;
      currency?: string;
      status?: string;
      /** IANA, e.g. America/Los_Angeles. Which day a sale belongs to. */
      timezone?: string;
    }[];
  };
  return (answer.locations ?? []).filter((one) => one.status !== "INACTIVE");
}

/**
 * Where each till is, so a sale can be dated by the day it was actually
 * made rather than the day it was in Greenwich. Square stamps everything
 * UTC and says separately where the location is; without asking, a shop
 * that closes at six in California puts its whole evening on tomorrow.
 */
export type Zones = { of(locationId: string | undefined): string };

/**
 * Asked once at the start of a run: where each till is. Kept as plain
 * facts so they can be carried to every page without asking again.
 * A line that names no location belongs to the only shop there is,
 * which is the ordinary case.
 */
async function squareReady(credential: Credential, wire: Wire): Promise<Ready> {
  try {
    const found = await locations(credential, wire);
    const facts: Record<string, string> = {};
    for (const one of found)
      if (one.id && one.timezone) facts[one.id] = one.timezone;
    if (found.length === 1 && found[0].timezone) facts[""] = found[0].timezone;
    return {
      facts,
      notes: Object.keys(facts).length && !KNOWS_ZONES ? [NO_ZONES_HERE] : [],
    };
  } catch {
    return {
      facts: {},
      notes: [
        "Square would not say where the tills are this time, so days are as Square stamped them, in UTC.",
      ],
    };
  }
}

const zonesFrom = (facts: Record<string, string> = {}): Zones => ({
  of: (id) => (id && facts[id]) || facts[""] || "",
});

/** No locations to ask, so days are as the provider stamped them. */
const noZones: Zones = { of: () => "" };

const checkSquare = async (
  credential: Credential,
  wire: Wire,
): Promise<Checked> => {
  const notes: string[] = [];
  if (credential.environment === "sandbox")
    notes.push("This is the sandbox, so what arrives will be test data.");
  const found = await locations(credential, wire);
  if (!found.length)
    notes.push("This token can see no open locations, so nothing will arrive.");
  return {
    account:
      found
        .map((one) => one.name)
        .filter(Boolean)
        .join(", ") || "this Square account",
    reach: `${found.length} ${found.length === 1 ? "location" : "locations"}${found[0]?.currency ? `, in ${found[0].currency}` : ""}`,
    notes,
  };
};

/* ------------------------------ sales ------------------------------- */

function paymentLine(payment: Payment, zones: Zones = noZones): Feedline {
  const total = payment.total_money ?? payment.amount_money ?? null;
  const currency = (total?.currency ?? "").toUpperCase();
  const line = blank();
  line.lineId = payment.id ?? "";
  line.occurredAt = instant(payment.created_at);
  line.businessDate = dayIn(line.occurredAt, zones.of(payment.location_id));
  line.reference = payment.receipt_number || payment.id || "";
  line.description =
    payment.note ||
    (payment.source_type
      ? `${payment.source_type.charAt(0)}${payment.source_type.slice(1).toLowerCase()} payment`
      : "Payment");
  line.party = payment.buyer_email_address || payment.customer_id || "";
  line.gross = fromMinor(total?.amount, currency);
  // What the till says the tax inside that was. Square states it, and
  // it is the one figure a business cannot work out again afterwards
  // without knowing how every item was rated.
  line.tax = fromMinor(payment.total_tax_money?.amount, currency);
  // Square's fee arrives once the payment has settled, and not before.
  const kept = payment.processing_fee?.length
    ? payment.processing_fee.reduce(
        (sum, one) => sum + (one.amount_money?.amount ?? 0),
        0,
      )
    : null;
  line.fee = fromMinor(kept, currency);
  line.net =
    line.gross !== null && line.fee !== null
      ? Number((line.gross - line.fee).toFixed(2))
      : null;
  line.currency = currency;
  const card = payment.card_details?.card;
  line.tender = card?.card_brand
    ? `${card.card_brand}${card.last_4 ? ` ${card.last_4}` : ""}`
    : (payment.source_type ?? "");
  line.status = payment.status ?? "";
  line.rest = {
    Location: payment.location_id ?? "",
    ...(payment.order_id ? { Order: payment.order_id } : {}),
    ...(payment.tip_money?.amount
      ? { Tip: String(fromMinor(payment.tip_money.amount, currency)) }
      : {}),
    ...(payment.refunded_money?.amount
      ? { Refunded: String(fromMinor(payment.refunded_money.amount, currency)) }
      : {}),
    ...(line.fee === null ? { Fee: "not settled yet" } : {}),
  };
  return line;
}

/** A refund as a line: money going the other way. */
function refundLine(refund: Refund, zones: Zones = noZones): Feedline {
  const currency = (refund.amount_money?.currency ?? "").toUpperCase();
  const amount = fromMinor(refund.amount_money?.amount, currency);
  const line = blank();
  line.lineId = refund.id ?? "";
  line.occurredAt = instant(refund.created_at);
  line.businessDate = dayIn(line.occurredAt, zones.of(refund.location_id));
  // The sale it is against, so the two can be seen together.
  line.reference = refund.payment_id ?? refund.id ?? "";
  line.description = refund.reason ? `Refund: ${refund.reason}` : "Refund";
  // Money leaving is negative, the same as everywhere else here.
  line.gross = amount === null ? null : -Math.abs(amount);
  const kept = refund.processing_fee?.length
    ? refund.processing_fee.reduce(
        (sum, one) => sum + (one.amount_money?.amount ?? 0),
        0,
      )
    : null;
  line.fee = fromMinor(kept, currency);
  line.net =
    line.gross !== null && line.fee !== null
      ? Number((line.gross - line.fee).toFixed(2))
      : line.gross;
  line.currency = currency;
  line.status = refund.status ?? "";
  line.rest = {
    Kind: "Refund",
    ...(refund.payment_id ? { "Against sale": refund.payment_id } : {}),
    ...(refund.order_id ? { Order: refund.order_id } : {}),
  };
  return line;
}

/**
 * The refunds since a given moment. Asked by when the refund happened
 * rather than when the sale did, which is why a refund of an old sale
 * is caught: it is new even though what it undoes is not.
 */
async function refundsSince(
  credential: Credential,
  wire: Wire,
  since: string,
  zones: Zones,
): Promise<{ lines: Feedline[]; more: boolean }> {
  const out: Feedline[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < REFUND_PAGES; page++) {
    const answer = (await ask(
      wire,
      at(`${base(credential)}/refunds`, {
        begin_time: since,
        sort_order: "ASC",
        limit: String(PAGE),
        cursor,
      }),
      { headers: headers(credential), credential, what: "Square" },
    )) as { refunds?: Refund[]; cursor?: string };
    out.push(
      ...(answer.refunds ?? [])
        .map((one) => refundLine(one, zones))
        .filter((one) => one.lineId),
    );
    cursor = answer.cursor;
    if (!cursor || !(answer.refunds ?? []).length)
      return { lines: out, more: false };
  }
  return { lines: out, more: true };
}

/** A ceiling on the asking. Refunds are rare beside sales. */
const REFUND_PAGES = 3;

/** The states in which the money has actually gone. */
const LOST = /^(LOST|ACCEPTED)$/i;

function disputeLine(dispute: Dispute, zones: Zones = noZones): Feedline {
  const currency = (dispute.amount_money?.currency ?? "").toUpperCase();
  const amount = fromMinor(dispute.amount_money?.amount, currency);
  const state = dispute.state ?? "";
  const gone = LOST.test(state);
  const line = blank();
  line.lineId = dispute.id ?? "";
  line.occurredAt = instant(dispute.created_at);
  line.businessDate = dayIn(line.occurredAt, zones.of(dispute.location_id));
  line.reference = dispute.disputed_payment?.payment_id ?? dispute.id ?? "";
  line.description = dispute.reason
    ? `Chargeback: ${dispute.reason}`
    : "Chargeback";
  // Nothing has moved until it is lost, and pretending otherwise would
  // swing a month's takings on a question nobody has answered yet.
  line.gross = gone && amount !== null ? -Math.abs(amount) : 0;
  line.net = line.gross;
  line.currency = currency;
  line.status = state;
  line.rest = {
    Kind: "Chargeback",
    ...(gone || amount === null ? {} : { "At risk": String(Math.abs(amount)) }),
    ...(dispute.due_at ? { "Answer by": day(instant(dispute.due_at)) } : {}),
    ...(dispute.disputed_payment?.payment_id
      ? { "Against sale": dispute.disputed_payment.payment_id }
      : {}),
  };
  return line;
}

/** The chargebacks raised since a given moment. */
async function disputesSince(
  credential: Credential,
  wire: Wire,
  since: string,
  zones: Zones,
): Promise<Feedline[]> {
  const out: Feedline[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < REFUND_PAGES; page++) {
    const answer = (await ask(
      wire,
      at(`${base(credential)}/disputes`, { states: undefined, cursor }),
      { headers: headers(credential), credential, what: "Square" },
    )) as { disputes?: Dispute[]; cursor?: string };
    // Square does not take a since for disputes, so the filtering is
    // here: an old one whose outcome has not changed merges to nothing.
    out.push(
      ...(answer.disputes ?? [])
        .filter((one) => !one.created_at || instant(one.created_at) >= since)
        .map((one) => disputeLine(one, zones))
        .filter((one) => one.lineId),
    );
    cursor = answer.cursor;
    if (!cursor || !(answer.disputes ?? []).length) break;
  }
  return out;
}

export const squareFeed: Feed = {
  id: "square",
  title: "Square sales",
  brings:
    "every payment taken at the till or online, and every refund given back, with the card, the tip and what Square kept",
  firstReach: "the last 60 days, then everything new from then on",
  needs,
  check: checkSquare,

  ready: squareReady,

  async pull(credential, from, wire, facts): Promise<Pull> {
    const since =
      from.at ?? new Date(Date.now() - 60 * 86400_000).toISOString();
    // Where the tills are, found out once before the first page. A sale
    // belongs to the day the shop was open, not the day it was in
    // Greenwich, and Square stamps everything UTC.
    const zones = zonesFrom(facts);
    const notes: string[] = [];
    // Oldest first, so the cursor only ever moves forwards over ground
    // that has actually been read.
    const url = at(`${base(credential)}/payments`, {
      begin_time: since,
      sort_order: "ASC",
      limit: String(PAGE),
      cursor: from.token,
    });
    const page = (await ask(wire, url, {
      headers: headers(credential),
      credential,
      what: "Square",
    })) as { payments?: Payment[]; cursor?: string };
    const payments = page.payments ?? [];
    const lines = payments
      .map((one) => paymentLine(one, zones))
      .filter((line) => line.lineId);

    // And the money given back, which Square keeps somewhere else
    // entirely. Without it the takings are simply too high, and a refund
    // against an older sale never shows up at all.
    try {
      const given = await refundsSince(credential, wire, since, zones);
      lines.push(...given.lines);
      if (given.more)
        notes.push(
          "There were more refunds than one run reads; the rest come with the next.",
        );
    } catch {
      notes.push(
        "Square would not list refunds this time, so any money given back is not in these figures yet.",
      );
    }

    // And chargebacks, which are money a customer's bank has taken back
    // and which nobody knows the end of for weeks.
    try {
      const disputed = await disputesSince(credential, wire, since, zones);
      lines.push(...disputed);
      const open = disputed.filter((one) => one.rest["At risk"]);
      if (open.length)
        notes.push(
          `${open.length} ${open.length === 1 ? "chargeback is" : "chargebacks are"} still open, so ${open.length === 1 ? "that amount is" : "those amounts are"} at risk and counted neither way until Square decides.`,
        );
    } catch {
      notes.push(
        "Square would not list chargebacks this time, so any money taken back by a customer's bank is not in these figures yet.",
      );
    }
    const unsettled = lines.filter((line) => line.fee === null).length;
    if (unsettled)
      notes.push(
        `${unsettled} ${unsettled === 1 ? "payment has" : "payments have"} not settled yet, so what Square kept on ${unsettled === 1 ? "it" : "them"} is not known and has been left empty rather than guessed.`,
      );
    const last = lines[lines.length - 1]?.occurredAt;
    const more = Boolean(page.cursor) && payments.length > 0;
    return {
      lines,
      more,
      // Walking oldest first means the ground behind is safe at any point.
      cursor: more
        ? { at: from.at, token: page.cursor, pending: last ?? from.pending }
        : { at: last ?? from.pending ?? from.at },
      notes,
    };
  },
};

/* ---------------------------- deposits ------------------------------ */

/** Deposits are daily, so a page of them is already a month; kept small
 *  because each one is asked what it is made of. */
const PAYOUT_PAGE = 20;
/** A ceiling on the asking, so one run cannot turn into hundreds of
 *  requests against somebody else's service. */
const ENTRY_PAGES = 4;

/**
 * Which payment an entry is about. Square nests it under a differently
 * named details object for each kind of entry, and there are many kinds,
 * so it is looked for rather than enumerated: a kind not thought of here
 * still finds its payment instead of silently going missing.
 */
function paymentIn(entry: Entry): string {
  for (const [key, value] of Object.entries(entry)) {
    if (!key.startsWith("type_") || !value || typeof value !== "object")
      continue;
    const id = (value as { payment_id?: unknown }).payment_id;
    if (typeof id === "string" && id) return id;
  }
  return "";
}

/**
 * What a deposit is made of, as annotations on the payments themselves.
 * Each one says which deposit that payment went out in and what Square
 * actually kept, which is only truly known once it has settled.
 */
async function partsOf(
  credential: Credential,
  wire: Wire,
  payoutId: string,
): Promise<Feedline[]> {
  const out: Feedline[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < ENTRY_PAGES; page++) {
    const answer = (await ask(
      wire,
      at(
        `${base(credential)}/payouts/${encodeURIComponent(payoutId)}/payout-entries`,
        {
          limit: "100",
          cursor,
        },
      ),
      { headers: headers(credential), credential, what: "Square" },
    )) as { payout_entries?: Entry[]; cursor?: string };
    for (const entry of answer.payout_entries ?? []) {
      const payment = paymentIn(entry);
      if (!payment) continue;
      const currency = (
        entry.gross_amount_money?.currency ??
        entry.net_amount_money?.currency ??
        ""
      ).toUpperCase();
      const gross = fromMinor(entry.gross_amount_money?.amount, currency);
      const net = fromMinor(entry.net_amount_money?.amount, currency);
      const line = blank();
      line.lineId = payment;
      // A fact about a payment, not a payment of its own.
      line.onlyWhereKnown = true;
      line.settlementId = payoutId;
      // What Square kept, taken as the difference between what the
      // customer paid and what arrived. Their fee field carries a sign
      // whose direction is theirs to choose and has changed before; this
      // subtraction cannot be wrong about which way round it goes.
      if (gross !== null && net !== null) {
        line.fee = Number((gross - net).toFixed(2));
        line.net = net;
      }
      line.currency = currency;
      out.push(line);
    }
    cursor = answer.cursor;
    if (!cursor) break;
  }
  return out;
}

export const squarePayoutsFeed: Feed = {
  id: "square-payouts",
  title: "Square deposits",
  brings:
    "each deposit Square sends to your bank, which is the line the bank statement will show",
  firstReach: "the last 90 days, then everything new from then on",
  needs,
  check: checkSquare,

  ready: squareReady,

  async pull(credential, from, wire, facts): Promise<Pull> {
    const since =
      from.at ?? new Date(Date.now() - 90 * 86400_000).toISOString();
    // Square states the day a deposit arrives, so this is only the
    // fallback for one that has not been given a date yet.
    const zones = zonesFrom(facts);
    const url = at(`${base(credential)}/payouts`, {
      begin_time: since,
      sort_order: "ASC",
      limit: String(PAYOUT_PAGE),
      cursor: from.token,
    });
    const page = (await ask(wire, url, {
      headers: headers(credential),
      credential,
      what: "Square",
    })) as { payouts?: Payout[]; cursor?: string };
    const payouts = page.payouts ?? [];
    const lines = payouts
      .map((payout) => {
        const currency = (payout.amount_money?.currency ?? "").toUpperCase();
        const line = blank();
        line.lineId = payout.id ?? "";
        line.occurredAt = instant(payout.created_at);
        line.businessDate =
          payout.arrival_date ||
          dayIn(line.occurredAt, zones.of(payout.location_id));
        line.reference = payout.id ?? "";
        line.description = "Square deposit";
        line.gross = fromMinor(payout.amount_money?.amount, currency);
        line.net = line.gross;
        line.currency = currency;
        // A deposit is its own settlement: this is what to find in the bank.
        line.settlementId = payout.id ?? "";
        line.status = payout.status ?? "";
        line.tender = payout.destination?.type ?? "";
        line.rest = {
          Location: payout.location_id ?? "",
          ...(payout.arrival_date ? { Arrives: payout.arrival_date } : {}),
          ...(payout.type ? { Kind: payout.type } : {}),
        };
        return line;
      })
      .filter((line) => line.lineId);
    const last = lines[lines.length - 1]?.occurredAt;
    const more = Boolean(page.cursor) && payouts.length > 0;

    // What each deposit is made of, put on the payments themselves. A
    // deposit that has not been paid yet has nothing to break down, so it
    // is not asked; it will have when it lands and its status changes.
    const parts: Feedline[] = [];
    const notes: string[] = [];
    for (const line of lines) {
      if (line.status && line.status !== "PAID" && line.status !== "SENT")
        continue;
      try {
        parts.push(...(await partsOf(credential, wire, line.lineId)));
      } catch {
        // One deposit refusing to say what it is made of must not cost
        // the whole run: the deposit itself is already the useful part,
        // and this is asked again next time.
        notes.push(
          `Square would not say what the deposit on ${line.businessDate || "an unstated date"} was made of. The deposit is here; which sales it covers is not, yet.`,
        );
      }
    }
    return {
      lines: [...lines, ...parts],
      more,
      cursor: more
        ? { at: from.at, token: page.cursor, pending: last ?? from.pending }
        : { at: last ?? from.pending ?? from.at },
      notes,
    };
  },
};
