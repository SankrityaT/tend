import type { Line } from "./sources.js";

/**
 * A feed is a place money is already being recorded, read directly rather
 * than downloaded. Nobody logs into their bank on the third of the month
 * to export a QFX, and a business that has to remember to do that has not
 * been given a system, it has been given homework. So the workbook goes
 * and gets it: the till, the card processor and the bank each hand over
 * what has happened since the last time it asked.
 *
 * Every feed lands in the same shape a file does, so nothing downstream
 * knows or cares which way the money arrived. What differs is that a feed
 * can be asked again: each pull leaves a cursor saying where it got to,
 * and every line carries the provider's own id, so asking twice adds
 * nothing twice.
 *
 * The dangerous part is money itself. These APIs speak in minor units, so
 * 1050 is ten pounds fifty and reading it as a thousand is a thousand-fold
 * error in the direction nobody checks; and not every currency has two
 * decimal places. Signs are worse: Stripe writes a fee as a positive
 * amount taken, Plaid writes money leaving as positive, and a bank writes
 * it as negative. Each convention is stated where it is used and turned
 * into one convention here: money in is positive, money out is negative,
 * and a fee is what the provider kept.
 */

/** A line as a feed hands it over, before it has a row to sit on. */
export type Feedline = Omit<Line, "row"> & {
  /** The provider's own id for this record: what makes asking twice safe. */
  lineId: string;
  /**
   * Not a record of its own, but something further learned about one that
   * another feed owns: which deposit a sale was paid out in, what the
   * processor turned out to keep once it settled. It fills in the row that
   * sale is already on and is dropped where there is none, because half a
   * row saying only that a payment nobody has heard of settled somewhere
   * is worse than nothing at all. The sale's own feed will bring it along
   * in its own time, and this will land the next time it is asked.
   */
  onlyWhereKnown?: boolean;
  /**
   * The columns it is written in, in their order, for an account whose records
   * are not money moving (see COPY). Then these are all there is of it on the
   * sheet, and gross, fee and net are left empty.
   */
  as?: [heading: string, value: string | number | null][];
  /** What such a record is, says it comes to and says is left to pay: to look
   *  it up by and to tell it from the next, never to add. */
  what?: string;
  total?: number | null;
  owed?: number | null;
};

/**
 * The start of the id of a record of something, as against the thing itself.
 *
 * Books kept elsewhere hold the same sale the till does and the same deposit
 * the bank does. Counted with them it would be there twice, and three times
 * within the books themselves: as the invoice, the payment and the deposit. So
 * they can be told by their id, wherever the row has got to, and whatever adds
 * up or matches money passes over them.
 */
export const COPY = "qb:";
export const isCopy = (id: string) => id.replace(/^'/, "").startsWith(COPY);

/**
 * Where a pull got to. A time for providers that answer "since when", a
 * token for those that hand back their own place marker.
 */
export type Cursor = {
  /** ISO instant: everything at or before this has been taken. */
  at?: string;
  /** The provider's own marker, meaningless to anyone else. */
  token?: string;
  /**
   * Where `at` will move to once the walk in progress finishes. A
   * provider that answers newest first is walked backwards towards the
   * last cursor, so the newest instant seen is only safe to keep when the
   * walk has reached the far end: moving it sooner would step over
   * everything still unread beneath it.
   */
  pending?: string;
};

export type Pull = {
  lines: Feedline[];
  cursor: Cursor;
  /** More waiting: the caller should come straight back for it. */
  more: boolean;
  /**
   * Lines the provider has taken back. A bank shows a payment as pending
   * and then replaces it with the settled one, and a workbook that only
   * ever appends would end up holding both. Only a provider that tracks
   * this fills it in.
   */
  removed?: string[];
  /** Anything the owner should know about this pull. */
  notes: string[];
  /** And what they should know for longer than whoever pressed the button is
   *  looking, because it is about what is on the sheet from now on. */
  tell?: string;
};

export type Checked = {
  /** What this credential turned out to be, in the owner's words. */
  account: string;
  /** What it can see, so an over-powered key can be said to be so. */
  reach: string;
  notes: string[];
};

/** What a feed needs pasted before it can do anything. */
export type Need = {
  key: string;
  label: string;
  hint: string;
  /** Held encrypted and never shown again. */
  secret: boolean;
};

export type Credential = Record<string, string>;

/** The one way a feed touches the network, so a test can stand in for it. */
export type Wire = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

/**
 * What a feed needs to know before it starts asking about money, learned
 * once at the start of a run and handed to every page of it.
 *
 * Square has to be asked where its tills are and Stripe which timezone
 * the account keeps, because neither fact is on any of the records and
 * both decide which day a sale belongs to. Asked inside a pull, they
 * would be asked again for every page, which on a first run of forty
 * pages is forty times the same question.
 *
 * Small facts as strings, because that is all any of them are, and
 * their own notes, because a feed that could not find out should be the
 * one to say what that costs.
 */
export type Ready = { facts: Record<string, string>; notes: string[] };

export type Feed = {
  id: string;
  title: string;
  /** What this brings, in the words of someone who runs a shop. */
  brings: string;
  needs: Need[];
  /** How a pull is bounded when there is no cursor yet. */
  firstReach: string;
  /**
   * Set where this cannot yet be connected by pasting alone, saying what
   * is actually involved. A form somebody cannot complete is worse than
   * no form: it wastes their time and then makes them doubt the rest.
   */
  notYet?: string;
  /** Minutes between asking, where the usual is too often. */
  every?: number;
  /** Its records are of what happened elsewhere, and not money moving. */
  copies?: boolean;
  /** How the ids of what this sign-in brings begin, where another sign-in to
   *  the same service could bring somebody else's. */
  idsStart?(credential: Credential): string;
  /** Set where there is no key to paste, saying so for a copy of Tend that has
   *  no way to sign in. */
  bySignInOnly?: string;
  /** What is worth knowing before pressing allow on their page. */
  beforeYouAllow?: string;
  check(credential: Credential, wire: Wire): Promise<Checked>;
  /** Asked once per run, before the first page. */
  ready?(credential: Credential, wire: Wire): Promise<Ready>;
  pull(
    credential: Credential,
    from: Cursor,
    wire: Wire,
    facts?: Record<string, string>,
  ): Promise<Pull>;
};

/* -------------------------------------------------------------------- */

/**
 * Currencies whose minor unit is not a hundredth. A yen is a whole yen,
 * and a dinar is a thousandth, so dividing everything by a hundred turns
 * ¥1050 into ten and a half yen and KD 1.050 into a hundred and five.
 */
const NO_DECIMALS = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "UYI",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);
const THREE_DECIMALS = new Set([
  "BHD",
  "IQD",
  "JOD",
  "KWD",
  "LYD",
  "OMR",
  "TND",
]);

/** How many decimal places this currency's minor unit sits at. */
export function places(currency: string): number {
  const code = (currency || "USD").toUpperCase();
  if (NO_DECIMALS.has(code)) return 0;
  if (THREE_DECIMALS.has(code)) return 3;
  return 2;
}

/** The signs people actually write. Everything else says its code. */
const SIGN: Record<string, string> = {
  GBP: "\u00a3",
  USD: "$",
  EUR: "\u20ac",
  JPY: "\u00a5",
  CNY: "\u00a5",
  INR: "\u20b9",
  AUD: "A$",
  CAD: "C$",
  NZD: "NZ$",
  HKD: "HK$",
  SGD: "S$",
  ZAR: "R",
  BRL: "R$",
  MXN: "MX$",
  KRW: "\u20a9",
  PHP: "\u20b1",
  NGN: "\u20a6",
  TRY: "\u20ba",
  ILS: "\u20aa",
  VND: "\u20ab",
  THB: "\u0e3f",
};

/**
 * An amount with its unit on it.
 *
 * A figure with no unit is not a smaller version of a figure with one;
 * it is a different claim. Three hundred of something is the answer to
 * a question nobody asked, and it reads as pounds to anyone whose books
 * are in pounds even when it is not.
 *
 * Where the sheets never said what the money was, neither does this:
 * inventing a unit would be worse than leaving the figure bare.
 */
export function money(amount: number, currency: string): string {
  const code = (currency || "").trim().toUpperCase();
  // Pence are always two figures: 1495.8 is a number, 1495.80 is money.
  const figure = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(places(currency));
  if (!code) return figure;
  const sign = SIGN[code];
  if (!sign) return `${figure} ${code}`;
  return amount < 0 ? `-${sign}${figure.slice(1)}` : `${sign}${figure}`;
}

/**
 * What an amount in minor units actually comes to. Every one of these
 * APIs counts in the smallest unit there is, so this is the single place
 * that division happens and the single place a currency without two
 * decimal places is remembered.
 */
export function fromMinor(
  amount: number | null | undefined,
  currency: string,
): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount))
    return null;
  const scale = 10 ** places(currency);
  return Number((amount / scale).toFixed(places(currency)));
}

/* -------------------------------------------------------------------- */

export class FeedError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    /** Worth trying again: a rate limit or their end having a moment. */
    readonly again = false,
  ) {
    super(message);
  }
}

/** A credential must never reach a log, a message or an error. */
export const hide = (text: string, credential: Credential) => {
  let out = text;
  for (const value of Object.values(credential))
    if (value && value.length > 6) out = out.split(value).join("(the key)");
  return out;
};

const WAIT = [400, 1200, 3000];

/**
 * Asking a provider for something, with the waiting a shared service
 * expects of anyone using it. A rate limit is not an error, it is being
 * asked to come back shortly, so it is waited out rather than reported;
 * their bad minute is treated the same way. Anything else is the owner's
 * problem to see, which means it has to arrive in language they can act
 * on rather than as a status code.
 */
export async function ask(
  wire: Wire,
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    credential?: Credential;
    /** What is being asked for, for the message when it will not come. */
    what: string;
  },
): Promise<unknown> {
  const { what, credential = {}, ...rest } = init;
  let last: FeedError | null = null;
  for (let attempt = 0; attempt <= WAIT.length; attempt++) {
    if (attempt) await new Promise((go) => setTimeout(go, WAIT[attempt - 1]));
    let response;
    try {
      response = await wire(url, rest);
    } catch (e) {
      last = new FeedError(
        `Could not reach ${what}: ${hide(e instanceof Error ? e.message : String(e), credential)}`,
        0,
        true,
      );
      continue;
    }
    const body = await response.text().catch(() => "");
    if (response.ok) {
      try {
        return body ? JSON.parse(body) : {};
      } catch {
        throw new FeedError(
          `${what} answered with something that is not JSON.`,
        );
      }
    }
    // Their own words about what is wrong are more use than a number.
    let said: string;
    try {
      const parsed = JSON.parse(body) as {
        error?: { message?: string };
        errors?: { detail?: string; message?: string }[];
        error_message?: string;
        message?: string;
        Fault?: { Error?: { Message?: string; Detail?: string }[] };
      };
      said =
        parsed.error?.message ??
        parsed.errors?.[0]?.detail ??
        parsed.errors?.[0]?.message ??
        parsed.error_message ??
        parsed.Fault?.Error?.[0]?.Detail ??
        parsed.Fault?.Error?.[0]?.Message ??
        parsed.message ??
        "";
    } catch {
      said = body.slice(0, 200);
    }
    said = hide(said, credential);
    if (response.status === 429 || response.status >= 500) {
      const after = Number(response.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0 && after <= 30)
        await new Promise((go) => setTimeout(go, after * 1000));
      last = new FeedError(
        response.status === 429
          ? `${what} is asking for fewer requests just now.`
          : `${what} is having trouble at their end${said ? `: ${said}` : "."}`,
        response.status,
        true,
      );
      continue;
    }
    if (response.status === 401 || response.status === 403)
      throw new FeedError(
        `That key was refused by ${what}${said ? `: ${said}` : ". It may have been revoked, or it may not reach this far."}`,
        response.status,
      );
    throw new FeedError(
      `${what} would not answer${said ? `: ${said}` : ` (${response.status}).`}`,
      response.status,
    );
  }
  throw last ?? new FeedError(`${what} could not be reached.`, 0, true);
}

/** A URL with its query, built so a value can never escape into the path. */
export const at = (
  base: string,
  params: Record<string, string | undefined>,
) => {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== "") url.searchParams.set(key, value);
  return url.toString();
};

/** The instant something happened, as the workbook writes instants. */
export const instant = (value: number | string | null | undefined) => {
  if (value === null || value === undefined || value === "") return "";
  const at =
    typeof value === "number" ? new Date(value * 1000) : new Date(value);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
};

/** The day something happened, as the workbook writes days. */
export const day = (iso: string) => (iso ? iso.slice(0, 10) : "");

/**
 * The day something happened where it happened.
 *
 * Providers stamp everything in UTC, and a day sliced off a UTC stamp is
 * the right day only for a business that happens to be on that meridian.
 * A shop in California taking a payment at five on the last afternoon of
 * April has it stamped the first of May, and a shop in Sydney opening on
 * the first of May has its morning stamped the thirtieth of April. Both
 * are the last evening's takings landing in the wrong month, which is
 * the one thing signing a month off is supposed to rule out.
 *
 * The provider knows where the business is, so it is asked. A zone it
 * does not recognise falls back to the stamp as written: being wrong the
 * way this has always been wrong beats failing a whole run over a
 * spelling.
 */
export function dayIn(iso: string, zone: string): string {
  if (!iso) return "";
  if (!zone) return iso.slice(0, 10);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(iso));
    const at = (what: string) =>
      parts.find((one) => one.type === what)?.value ?? "";
    const year = at("year"),
      month = at("month"),
      dayOf = at("day");
    return year && month && dayOf
      ? `${year}-${month}-${dayOf}`
      : iso.slice(0, 10);
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Whether this runtime can tell one timezone from another at all.
 *
 * Node can be built with a cut-down set of locale and timezone data, and
 * on such a build asking for a day in California throws rather than
 * answering. The fallback below is a UTC day, which is the right answer
 * nowhere, so it is worth knowing: a whole deployment silently putting
 * every evening on tomorrow looks exactly like a deployment that is
 * fine.
 */
export const KNOWS_ZONES = (() => {
  try {
    return (
      dayIn("2026-05-01T00:00:00.000Z", "America/Los_Angeles") === "2026-04-30"
    );
  } catch {
    return false;
  }
})();

/** Said wherever a feed would otherwise claim to have used the local day. */
export const NO_ZONES_HERE =
  "This server cannot tell one timezone from another, so days are as the provider stamped them, in UTC. A sale taken late in the evening may be counted on the next day.";

/** An empty line, so each feed only writes the parts it actually knows. */
export const blank = (): Feedline => ({
  lineId: "",
  occurredAt: "",
  businessDate: "",
  reference: "",
  description: "",
  party: "",
  gross: null,
  fee: null,
  net: null,
  tax: null,
  currency: "",
  settlementId: "",
  tender: "",
  status: "",
  rest: {},
});
