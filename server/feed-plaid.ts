import {
  ask,
  blank,
  day,
  instant,
  type Checked,
  type Credential,
  type Feed,
  type Feedline,
  type Pull,
  type Wire,
} from "./feeds.js";

/**
 * The bank, read directly. This is the one that decides whether any of
 * this is worth having: a till and a card processor say what was sold,
 * but only the bank says what arrived, and a business whose bank data
 * comes in once a month by hand is a business doing its books once a
 * month by hand.
 *
 * Plaid's sync endpoint exists for exactly this and is used as intended:
 * it is asked what has changed since a cursor and answers with what was
 * added, what was altered and what it has taken back. That last one
 * matters more than it looks. A card payment appears as pending and is
 * then replaced by the settled version at a different amount, and a
 * workbook that only ever adds rows would show the coffee twice.
 *
 * Two of Plaid's conventions are traps and are undone here rather than
 * passed on. Amounts are in whole currency units, not minor ones, unlike
 * every other feed. And the sign is backwards from how a bank writes it:
 * Plaid makes money leaving the account positive, so it is flipped to the
 * convention everything else here uses, money in positive.
 */

const HOME: Record<string, string> = {
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com",
};
/** Plaid's maximum for one sync page. */
const PAGE = 500;
/**
 * How far back to ask on the first connection, in days. Plaid gives
 * ninety unless asked, and two years is its ceiling. Ninety days is
 * three months, which does not cover a tax year, does not cover last
 * year to compare against, and is not what somebody connecting their
 * bank to a set of books is expecting. It is only read once: after the
 * account is set up this is ignored, so asking small costs history
 * that cannot be got back without starting again.
 */
const HISTORY = 730;

const base = (credential: Credential) =>
  HOME[credential.environment ?? "production"] ?? HOME.production;

const post = (
  wire: Wire,
  credential: Credential,
  path: string,
  body: Record<string, unknown>,
) =>
  ask(wire, `${base(credential)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: credential.clientId,
      secret: credential.secret,
      ...body,
    }),
    credential,
    what: "your bank through Plaid",
  });

type Transaction = {
  transaction_id?: string;
  account_id?: string;
  amount?: number;
  iso_currency_code?: string | null;
  unofficial_currency_code?: string | null;
  date?: string;
  datetime?: string | null;
  authorized_date?: string | null;
  name?: string;
  merchant_name?: string | null;
  pending?: boolean;
  pending_transaction_id?: string | null;
  payment_channel?: string;
  check_number?: string | null;
  personal_finance_category?: { primary?: string; detailed?: string } | null;
};
type Account = {
  account_id?: string;
  name?: string;
  official_name?: string | null;
  mask?: string | null;
  subtype?: string | null;
};

function transactionLine(
  transaction: Transaction,
  named: Map<string, string>,
): Feedline {
  const currency = (
    transaction.iso_currency_code ??
    transaction.unofficial_currency_code ??
    ""
  ).toUpperCase();
  const line = blank();
  line.lineId = transaction.transaction_id ?? "";
  line.occurredAt =
    instant(transaction.datetime) ||
    (transaction.date ? `${transaction.date}T00:00:00.000Z` : "");
  line.businessDate = transaction.date || day(line.occurredAt);
  line.reference = transaction.check_number || transaction.transaction_id || "";
  line.description = transaction.name ?? "";
  line.party = transaction.merchant_name ?? "";
  // Plaid writes money leaving as positive. A bank statement, and
  // everything else here, writes it as negative.
  const amount =
    typeof transaction.amount === "number" ? -transaction.amount : null;
  line.gross = amount;
  line.net = amount;
  line.currency = currency;
  line.tender = transaction.payment_channel ?? "";
  line.status = transaction.pending ? "pending" : "posted";
  line.rest = {
    Account: named.get(transaction.account_id ?? "") ?? "",
    ...(transaction.personal_finance_category?.primary
      ? { Category: transaction.personal_finance_category.primary }
      : {}),
    ...(transaction.authorized_date
      ? { Authorised: transaction.authorized_date }
      : {}),
    ...(transaction.pending_transaction_id
      ? { Replaces: transaction.pending_transaction_id }
      : {}),
  };
  return line;
}

export const plaidFeed: Feed = {
  id: "plaid",
  title: "Your bank",
  brings:
    "every entry on the account as the bank posts it, including the ones still pending",
  firstReach:
    "up to two years of history, as far back as the bank keeps it, then each change as it happens",
  needs: [
    {
      key: "clientId",
      label: "Plaid client id",
      hint: "Plaid dashboard, Team settings, Keys.",
      secret: false,
    },
    {
      key: "secret",
      label: "Plaid secret",
      hint: "The secret for the environment you are using.",
      secret: true,
    },
    {
      key: "accessToken",
      label: "Access token",
      hint: "For the item you want read. Almost nobody types this: it is what signing in at your own bank hands back, and Connect a bank does that for you. This is here for a token you already hold, from Plaid's dashboard or your own testing.",
      secret: true,
    },
    {
      key: "environment",
      label: "Which Plaid",
      hint: "production, or sandbox to try it with their test bank.",
      secret: false,
    },
  ],

  async check(credential, wire): Promise<Checked> {
    const notes: string[] = [];
    if (credential.environment === "sandbox")
      notes.push("This is the sandbox, so what arrives will be a test bank.");
    const answer = (await post(wire, credential, "/accounts/get", {
      access_token: credential.accessToken,
    })) as {
      accounts?: Account[];
      item?: { institution_id?: string | null };
    };
    const accounts = answer.accounts ?? [];
    return {
      account:
        accounts
          .map((one) =>
            [one.name ?? one.official_name, one.mask ? `••${one.mask}` : ""]
              .filter(Boolean)
              .join(" "),
          )
          .filter(Boolean)
          .join(", ") || "this bank",
      reach: `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`,
      notes,
    };
  },

  async pull(credential, from, wire): Promise<Pull> {
    const answer = (await post(wire, credential, "/transactions/sync", {
      access_token: credential.accessToken,
      cursor: from.token,
      count: PAGE,
      // Only read the first time, when the account is being set up.
      options: { days_requested: HISTORY },
    })) as {
      added?: Transaction[];
      modified?: Transaction[];
      removed?: { transaction_id?: string }[];
      accounts?: Account[];
      next_cursor?: string;
      has_more?: boolean;
      transactions_update_status?: string;
    };
    const named = new Map<string, string>();
    for (const account of answer.accounts ?? [])
      if (account.account_id)
        named.set(
          account.account_id,
          [
            account.name ?? account.official_name,
            account.mask ? `••${account.mask}` : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
    // An altered entry is the same entry: it lands on the row it is
    // already on rather than beside it.
    const lines = [...(answer.added ?? []), ...(answer.modified ?? [])]
      .map((transaction) => transactionLine(transaction, named))
      .filter((line) => line.lineId);
    const removed = (answer.removed ?? [])
      .map((one) => one.transaction_id ?? "")
      .filter(Boolean);
    const notes: string[] = [];
    const pending = lines.filter((line) => line.status === "pending").length;
    if (pending)
      notes.push(
        `${pending} ${pending === 1 ? "entry is" : "entries are"} still pending, so the amount may change when the bank settles ${pending === 1 ? "it" : "them"}.`,
      );
    if (removed.length)
      notes.push(
        `${removed.length} ${removed.length === 1 ? "entry the bank has" : "entries the bank has"} taken back, usually a pending one that has now settled.`,
      );
    // A bank that has not finished handing over its history yet. Said
    // out loud because an empty first run and an empty account look
    // exactly the same, and one of them is worth waiting for.
    if (answer.transactions_update_status === "NOT_READY")
      notes.push(
        "The bank has not finished handing over this account yet, so what is here is not all of it. The next run will bring more.",
      );
    else if (answer.transactions_update_status === "INITIAL_UPDATE_COMPLETE")
      notes.push(
        "The recent entries are in; the older history is still coming and will arrive over the next runs.",
      );
    return {
      lines,
      removed,
      more: Boolean(answer.has_more),
      // Plaid's own marker is the whole cursor: it knows what it has sent.
      cursor: { token: answer.next_cursor ?? from.token },
      notes,
    };
  },
};

/**
 * The calls that turn a bank login into a token this can use. The owner
 * never hands over their bank password: Plaid takes it, and what comes
 * back here is a token that can read the account and nothing else.
 *
 * The sign-in happens on a page Plaid hosts, which the owner is simply
 * sent to. The usual way is to load Plaid's own script into this page
 * and open their window inside it, and this will not do that: nothing
 * here loads code from anywhere else, and relaxing that to connect a
 * bank would be relaxing it on the page that holds the books. A plain
 * link to somebody else's site costs nothing and gives up nothing.
 *
 * Because there is no window inside this app, there is nothing to hand
 * the answer back. So the answer is asked for instead: Plaid will say
 * what became of a session for six hours after it ended.
 */

/** How long the sign-in page stays open for, in seconds. */
const SIGNING_LIFETIME = 3600;

export type Signing = {
  /** What this attempt is known by, so it can be asked about later. */
  linkToken: string;
  /** Where to send the owner. Plaid's page, on Plaid's domain. */
  at: string;
  /** When that page stops working. */
  until: string;
};

export async function startSigning(
  credential: Credential,
  wire: Wire,
  forUser: string,
  /** Where Plaid sends them afterwards, if it has been set up. Plaid
   *  requires it to be registered in their dashboard, so it is left out
   *  unless somebody has done that; without it they are shown a "return
   *  to the app" message on Plaid's page, and this notices either way. */
  backTo?: string,
): Promise<Signing> {
  const answer = (await post(wire, credential, "/link/token/create", {
    user: { client_user_id: forUser.slice(0, 128) },
    client_name: "Tend",
    products: ["transactions"],
    transactions: { days_requested: HISTORY },
    country_codes: (credential.countries || "US")
      .split(",")
      .map((c) => c.trim()),
    language: "en",
    hosted_link: {
      url_lifetime_seconds: SIGNING_LIFETIME,
      ...(backTo ? { completion_redirect_uri: backTo } : {}),
    },
  })) as {
    link_token?: string;
    hosted_link_url?: string;
    expiration?: string;
  };
  if (!answer.link_token)
    throw new Error("Plaid did not hand back a link token.");
  if (!answer.hosted_link_url)
    throw new Error(
      "Plaid did not hand back a page to sign in on. Connecting a bank needs that page, because nothing here will load their code into your books.",
    );
  return {
    linkToken: answer.link_token,
    at: answer.hosted_link_url,
    until: answer.expiration ?? "",
  };
}

/** What became of a sign-in. Asked, because there is nothing to tell us. */
export type Signed =
  | { state: "waiting" }
  | { state: "done"; publicToken: string }
  | { state: "stopped"; says: string };

export async function signingState(
  credential: Credential,
  wire: Wire,
  linkToken: string,
): Promise<Signed> {
  const answer = (await post(wire, credential, "/link/token/get", {
    link_token: linkToken,
  })) as {
    link_sessions?: {
      finished_at?: string | null;
      results?: {
        item_add_results?: { public_token?: string }[] | null;
      } | null;
      exit?: {
        error?: {
          display_message?: string | null;
          error_message?: string | null;
        } | null;
      } | null;
    }[];
  };
  const sessions = answer.link_sessions ?? [];
  // One token can be used more than once, so the sessions are looked
  // through rather than the first one taken: an abandoned attempt
  // followed by a successful one must read as successful.
  for (const session of sessions)
    for (const result of session.results?.item_add_results ?? [])
      if (result.public_token)
        return { state: "done", publicToken: result.public_token };
  const stopped = sessions.find((one) => one.exit);
  if (stopped)
    return {
      state: "stopped",
      says:
        stopped.exit?.error?.display_message ||
        stopped.exit?.error?.error_message ||
        "The sign-in was closed before it finished.",
    };
  // Over, but with neither a token nor a reason for stopping. Nothing
  // known can produce this, which is exactly why it is said rather than
  // reported as still going: waiting for something that has already
  // finished ends in a timeout twenty minutes later and a message about
  // the wrong thing.
  if (sessions.some((one) => one.finished_at))
    return {
      state: "stopped",
      says: "Plaid says that sign-in is finished but did not hand back anything to connect with. Nothing has been connected; starting again is safe.",
    };
  return { state: "waiting" };
}

/** Where Plaid is to call when something on the account changes. Null for
 *  nowhere. It takes effect on the bank that is already connected. */
export const aboutWebhooks = (
  credential: Credential,
  wire: Wire,
  address: string | null,
) =>
  post(wire, credential, "/item/webhook/update", {
    access_token: credential.accessToken,
    webhook: address,
  });

/** The key one of its calls was signed with. */
export async function webhookKey(
  credential: Credential,
  wire: Wire,
  id: string,
) {
  const { key } = (await post(
    wire,
    credential,
    "/webhook_verification_key/get",
    { key_id: id },
  )) as { key?: { expired_at?: number | null } };
  return key && !key.expired_at ? key : null;
}

/** Kept for a token got some other way, such as Plaid's own dashboard. */
export async function linkToken(
  credential: Credential,
  wire: Wire,
  forUser: string,
) {
  return (await startSigning(credential, wire, forUser)).linkToken;
}

export async function exchange(
  credential: Credential,
  wire: Wire,
  publicToken: string,
) {
  const answer = (await post(wire, credential, "/item/public_token/exchange", {
    public_token: publicToken,
  })) as { access_token?: string; item_id?: string };
  if (!answer.access_token)
    throw new Error("Plaid did not hand back an access token.");
  return { accessToken: answer.access_token, itemId: answer.item_id ?? "" };
}
