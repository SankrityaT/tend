import {
  ask,
  at,
  blank,
  day,
  dayIn,
  fromMinor,
  KNOWS_ZONES,
  NO_ZONES_HERE,
  instant,
  type Checked,
  type Credential,
  type Feed,
  type Feedline,
  type Pull,
  type Ready,
  type Wire,
} from "./feeds.js";

/**
 * Stripe, read from the one endpoint that answers the question a business
 * actually has. There are prettier endpoints for charges and payouts, but
 * a charge is not money and a payout is not a sale: the balance is where
 * both meet, and a balance transaction is every single thing that moved
 * the account, with what was charged, what Stripe kept and what is left,
 * all three stated rather than worked out.
 *
 * Stripe's conventions, taken from their own field descriptions rather
 * than assumed: amounts are in the currency's smallest unit; `amount` is
 * signed, so a refund and a payout arrive negative without anything here
 * having to know what a refund is; `fee` is positive and is what Stripe
 * kept; and `net` is `amount` minus `fee`. The list answers newest first,
 * which is why the walk runs backwards to the last cursor and only moves
 * the cursor when it gets there.
 */

const API = "https://api.stripe.com/v1";
/** Stripe's list maximum. Fewer requests for the same work. */
const PAGE = 100;

type Money = { amount?: number; currency?: string };
type Card = {
  brand?: string;
  last4?: string;
  wallet?: { type?: string } | null;
};
type Source =
  | string
  | {
      id?: string;
      description?: string | null;
      receipt_number?: string | null;
      statement_descriptor?: string | null;
      billing_details?: { name?: string | null; email?: string | null } | null;
      customer?: string | null;
      payment_method_details?: { type?: string; card?: Card | null } | null;
    }
  | null;
type Transaction = Money & {
  id?: string;
  created?: number;
  available_on?: number;
  description?: string | null;
  fee?: number;
  net?: number;
  status?: string;
  type?: string;
  reporting_category?: string;
  source?: Source;
};

/** The words Stripe's own dashboard uses, so a row reads as it does there. */
const KIND: Record<string, string> = {
  charge: "Payment",
  payment: "Payment",
  refund: "Refund",
  payment_refund: "Refund",
  payout: "Payout to bank",
  payout_cancel: "Payout returned",
  payout_failure: "Payout failed",
  adjustment: "Adjustment",
  dispute: "Dispute",
  stripe_fee: "Stripe fee",
  application_fee: "Application fee",
  transfer: "Transfer",
};

const headers = (credential: Credential) => ({
  Authorization: `Bearer ${credential.key}`,
  "Stripe-Version": "2024-06-20",
  "Content-Type": "application/x-www-form-urlencoded",
});

/**
 * One balance transaction as a line. Everything Stripe states is kept as
 * Stripe stated it; nothing here recomputes a net that the provider has
 * already told us, because a difference between the two is worth seeing
 * rather than quietly papering over.
 */
function lineOf(transaction: Transaction, zone = ""): Feedline {
  const currency = (transaction.currency ?? "").toUpperCase();
  const source =
    typeof transaction.source === "object" && transaction.source
      ? transaction.source
      : null;
  const card = source?.payment_method_details?.card ?? null;
  const kind =
    KIND[transaction.reporting_category ?? ""] ??
    KIND[transaction.type ?? ""] ??
    transaction.type ??
    "";
  const line = blank();
  line.lineId = transaction.id ?? "";
  line.occurredAt = instant(transaction.created);
  line.businessDate = dayIn(line.occurredAt, zone);
  line.reference =
    typeof transaction.source === "string"
      ? transaction.source
      : (source?.id ?? transaction.id ?? "");
  line.description =
    transaction.description ??
    source?.description ??
    source?.statement_descriptor ??
    kind;
  line.party = source?.billing_details?.name ?? source?.customer ?? "";
  // Signed as Stripe signs it: a refund and a payout arrive negative.
  line.gross = fromMinor(transaction.amount, currency);
  // Positive, and it is what Stripe kept.
  line.fee = fromMinor(transaction.fee, currency);
  line.net = fromMinor(transaction.net, currency);
  line.currency = currency;
  line.tender = card?.brand
    ? `${card.brand}${card.last4 ? ` ${card.last4}` : ""}`
    : (source?.payment_method_details?.type ?? "");
  line.status = transaction.status ?? "";
  line.rest = {
    Kind: kind,
    "Available on": day(instant(transaction.available_on)),
    ...(source?.receipt_number ? { Receipt: source.receipt_number } : {}),
    ...(source?.billing_details?.email
      ? { Email: source.billing_details.email }
      : {}),
  };
  // A payout is its own settlement: it is the line the bank will show.
  if ((transaction.reporting_category ?? transaction.type) === "payout")
    line.settlementId = line.reference;
  return line;
}

/** A ceiling on the asking, so one run cannot turn into hundreds of
 *  requests against somebody else's service. */
const PAYOUT_PAGES = 4;

/**
 * What a payout to the bank was made of. Stripe will list the balance
 * transactions belonging to a payout, which is the link that lets a line
 * on the bank statement be traced back to the individual sales it paid
 * for. Each one is written onto the sale itself rather than kept
 * somewhere apart, because which deposit a sale settled into is a fact
 * about the sale.
 */
async function partsOf(
  credential: Credential,
  wire: Wire,
  payoutId: string,
): Promise<Feedline[]> {
  const out: Feedline[] = [];
  let after: string | undefined;
  for (let page = 0; page < PAYOUT_PAGES; page++) {
    const answer = (await ask(
      wire,
      at(`${API}/balance_transactions`, {
        payout: payoutId,
        limit: String(PAGE),
        starting_after: after,
      }),
      { headers: headers(credential), credential, what: "Stripe" },
    )) as { data?: Transaction[]; has_more?: boolean };
    const data = answer.data ?? [];
    for (const transaction of data) {
      if (!transaction.id || transaction.id === payoutId) continue;
      const line = blank();
      line.lineId = transaction.id;
      // A fact about a payment, not a payment of its own.
      line.onlyWhereKnown = true;
      line.settlementId = payoutId;
      out.push(line);
    }
    if (!answer.has_more || !data.length) break;
    after = data[data.length - 1]?.id;
  }
  return out;
}

export const stripeFeed: Feed = {
  id: "stripe",
  title: "Stripe",
  brings:
    "every payment, refund, fee and payout to your bank, with what Stripe kept on each one",
  firstReach: "the last 90 days, then everything new from then on",
  needs: [
    {
      key: "key",
      label: "Restricted key",
      hint: "Stripe dashboard, Developers, API keys, Create restricted key. Read for Balance transactions and Charges is all this needs. A key that can only read cannot move your money.",
      secret: true,
    },
  ],

  async check(credential, wire) {
    const notes: string[] = [];
    const key = credential.key ?? "";
    if (!/^(rk|sk)_/.test(key))
      notes.push(
        "That does not look like a Stripe secret or restricted key; those start rk_ or sk_.",
      );
    if (key.startsWith("sk_"))
      notes.push(
        "This is a full secret key, which can also move money. A restricted key with read access to balance transactions would do everything needed here and nothing else.",
      );
    if (key.includes("_test_"))
      notes.push("This is a test key, so what arrives will be test data.");
    const account = (await ask(wire, `${API}/account`, {
      headers: headers(credential),
      credential,
      what: "Stripe",
    })) as {
      id?: string;
      business_profile?: { name?: string | null } | null;
      settings?: { dashboard?: { display_name?: string | null } | null } | null;
      default_currency?: string;
      country?: string;
    };
    const named =
      account.business_profile?.name ??
      account.settings?.dashboard?.display_name ??
      account.id ??
      "this Stripe account";
    return {
      account: named,
      reach: `balance transactions in ${(account.default_currency ?? "").toUpperCase() || "its own currency"}${account.country ? `, ${account.country}` : ""}`,
      notes,
    } satisfies Checked;
  },

  /**
   * Which day a charge belongs to depends on where the business is, and
   * Stripe counts in seconds since 1970 with no opinion about that. The
   * account says where it is, so it is asked, once, before the first
   * page: without it a shop in California puts every evening on
   * tomorrow, and the last evening of a month into the next one.
   */
  async ready(credential, wire): Promise<Ready> {
    try {
      const account = (await ask(wire, `${API}/account`, {
        headers: headers(credential),
        credential,
        what: "Stripe",
      })) as {
        settings?: { dashboard?: { timezone?: string | null } | null } | null;
      };
      const said = account.settings?.dashboard?.timezone ?? "";
      // Stripe writes "Etc/UTC" for an account that never set one, and
      // that is the same as saying nothing.
      const zone = said && said !== "Etc/UTC" ? said : "";
      return {
        facts: { zone },
        notes: zone && !KNOWS_ZONES ? [NO_ZONES_HERE] : [],
      };
    } catch {
      return {
        facts: {},
        notes: [
          "Stripe would not say which timezone this account keeps, so days are as Stripe stamped them, in UTC.",
        ],
      };
    }
  },

  async pull(credential, from, wire, facts): Promise<Pull> {
    const notes: string[] = [];
    const zone = facts?.zone ?? "";
    // Nothing taken yet: far enough back to be useful, near enough that a
    // first connection does not spend ten minutes reading history.
    const since =
      from.at ?? new Date(Date.now() - 90 * 86400_000).toISOString();
    // A little before where it got to. Another payment can be made in the
    // very second the last one was, and asking twice adds nothing twice.
    const after = Math.floor(new Date(since).getTime() / 1000) - 5;
    const url = at(`${API}/balance_transactions`, {
      limit: String(PAGE),
      "created[gt]": String(after),
      "expand[]": "data.source",
      starting_after: from.token,
    });
    const page = (await ask(wire, url, {
      headers: headers(credential),
      credential,
      what: "Stripe",
    })) as { data?: Transaction[]; has_more?: boolean };
    const data = page.data ?? [];
    const lines = data
      .map((one) => lineOf(one, zone))
      .filter((line) => line.lineId);
    if (lines.length < data.length)
      notes.push(
        `${data.length - lines.length} records arrived without an id and were left out rather than risk being added twice.`,
      );

    // Which sales each payout to the bank was made of, put onto those
    // sales. This is what makes a line on the bank statement traceable to
    // the takings behind it.
    const parts: Feedline[] = [];
    for (const line of lines) {
      if (!line.settlementId) continue;
      try {
        parts.push(...(await partsOf(credential, wire, line.settlementId)));
      } catch {
        // One payout refusing to break itself down must not cost the
        // whole run. It is asked again next time.
        notes.push(
          `Stripe would not say what the payout on ${line.businessDate || "an unstated date"} was made of. The payout is here; which payments it covers is not, yet.`,
        );
      }
    }

    // Newest first, so the newest instant on the first page is where the
    // cursor will end up; it is only safe to keep once the walk has run
    // all the way back to where the last one stopped.
    const newest = from.pending ?? lines[0]?.occurredAt ?? "";
    const more = Boolean(page.has_more) && data.length > 0;
    return {
      lines: [...lines, ...parts],
      more,
      cursor: more
        ? { at: from.at, token: data[data.length - 1]?.id, pending: newest }
        : { at: newest || from.at },
      notes,
    };
  },
};
