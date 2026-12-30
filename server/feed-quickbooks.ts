import { createHash } from "node:crypto";
import {
  ask,
  at,
  blank,
  COPY,
  FeedError,
  instant,
  type Checked,
  type Credential,
  type Cursor,
  type Feed,
  type Feedline,
  type Pull,
  type Ready,
  type Wire,
} from "./feeds.js";

/**
 * QuickBooks, which is not a place money moves but a place it is written down.
 *
 * That is the whole difference from the till, the card processor and the bank,
 * and everything here follows from it. An invoice, the payment of it and the
 * deposit it went to the bank in are three records of one sale, and the till
 * and the bank hold that sale as well. So nothing here is ever added up with
 * anything: the amounts go in columns of their own, under words of their own,
 * and what reads the sheets for money passes over them (see COPY in feeds.ts).
 *
 * Taken from Intuit's published schema (Finance.xsd in their SDKs) rather than
 * assumed: every record has an Id, a TxnDate and a MetaData.LastUpdatedTime,
 * which is the one thing all of them can be both filtered and sorted by; an
 * invoice and a bill carry a Balance, which is what is left to pay; a Purchase
 * with Credit set is money coming back; amounts are whole decimals and not
 * minor units. A record that was deleted can only be learned of from the
 * change list, which reaches back thirty days and tells of a thousand at most.
 *
 * QuickBooks has no permission that only looks. What keeps this to looking is
 * that it asks questions and nothing else, and that the way out refuses to
 * carry anything that isn't one (see wireFor in sign-in.ts).
 */
const API = "https://quickbooks.api.intuit.com/v3/company";
const VERSION = "75";
/** Every record comes with all of its lines, so not too many at a time. */
const PAGE = 200;
/** The most there can be in one answer. */
const MOST_AT_ONCE = 1000;
/** What the change list will tell of in one answer. */
const MOST_CHANGES = 1000;
const DAY = 86_400_000;
/** Short of the thirty days it reaches back, so as not to ask for a moment
 *  that has just gone out of reach. */
const REACH = 29 * DAY;
/** Asked again from a little before, because asking twice adds nothing. */
const OVERLAP = 5 * 60_000;

type Ref = { value?: string; name?: string };
type Detail = { AccountRef?: Ref; ItemRef?: Ref };
type Entry = {
  Id?: string;
  status?: string;
  DocNumber?: string;
  PaymentRefNum?: string;
  TxnDate?: string;
  DueDate?: string;
  TotalAmt?: number;
  Balance?: number;
  Credit?: boolean;
  CurrencyRef?: Ref;
  CustomerRef?: Ref;
  VendorRef?: Ref;
  EntityRef?: Ref;
  AccountRef?: Ref;
  DepositToAccountRef?: Ref;
  CheckPayment?: { BankAccountRef?: Ref };
  CreditCardPayment?: { CCAccountRef?: Ref };
  PrivateNote?: string;
  Line?: {
    Description?: string;
    AccountBasedExpenseLineDetail?: Detail;
    ItemBasedExpenseLineDetail?: Detail;
    SalesItemLineDetail?: Detail;
  }[];
  MetaData?: { CreateTime?: string; LastUpdatedTime?: string };
};

/** What each is called by somebody who has never kept books. */
const KINDS = {
  Invoice: "Invoice",
  SalesReceipt: "Sale",
  Payment: "Customer paid",
  CreditMemo: "Credit to a customer",
  RefundReceipt: "Refund",
  Bill: "Bill",
  BillPayment: "Bill paid",
  VendorCredit: "Credit from a supplier",
  Purchase: "Expense",
  Deposit: "Paid into the bank",
} as const;
type Kind = keyof typeof KINDS;
const EVERY_KIND = Object.keys(KINDS) as Kind[];
/** The ones that can be owed on. */
const OWED = new Set<Kind>(["Invoice", "Bill"]);

const companyOf = (credential: Credential) => {
  const company = credential.company ?? "";
  if (!/^\d{4,30}$/.test(company))
    throw new FeedError(
      "QuickBooks didn’t say which company this sign-in is for, so there is nothing to read. Sign in again and pick the company.",
      401,
    );
  return company;
};
/** Whose books an id is out of, without saying which company that is: the id is
 *  on the sheet, for everybody it is shared with. */
const booksOf = (company: string) =>
  `${COPY}${createHash("sha256").update(`quickbooks ${company}`).digest("hex").slice(0, 10)}:`;
const idOf = (company: string, kind: string, id: string) =>
  `${booksOf(company)}${kind}:${id}`;

/** The first few words of what it was for, and that there was more. */
function several(all: (string | undefined)[]) {
  const said = [...new Set(all.map((one) => one?.trim()).filter(Boolean))];
  const first = (said[0] ?? "").replace(/\s+/g, " ").slice(0, 120);
  return said.length > 1 ? `${first}, and ${said.length - 1} more` : first;
}

function lineOf(kind: Kind, entry: Entry, company: string, home: string) {
  const line: Feedline = blank();
  const total = entry.TotalAmt ?? null,
    owed = OWED.has(kind) ? (entry.Balance ?? null) : null;
  line.lineId = idOf(company, kind, entry.Id ?? "");
  line.occurredAt = instant(entry.MetaData?.CreateTime);
  // The day somebody wrote on it, which has no hour and no zone.
  line.businessDate = entry.TxnDate ?? "";
  line.reference = entry.DocNumber || entry.PaymentRefNum || "";
  line.description = several([
    ...(entry.Line ?? []).map((one) => one.Description),
    ...(entry.Line ?? []).map((one) => one.SalesItemLineDetail?.ItemRef?.name),
    entry.PrivateNote,
  ]);
  line.party =
    entry.CustomerRef?.name ??
    entry.VendorRef?.name ??
    entry.EntityRef?.name ??
    "";
  line.currency = (entry.CurrencyRef?.value || home).toUpperCase();
  // One that is called off stays, with nothing on it and a note that says so.
  const off = !total && /^\s*voided/i.test(entry.PrivateNote ?? "");
  line.status = off
    ? "Cancelled"
    : owed === null
      ? ""
      : owed <= 0
        ? "Paid"
        : total !== null && owed < total
          ? "Part paid"
          : "Not paid yet";
  line.what = kind === "Purchase" && entry.Credit ? "Money back" : KINDS[kind];
  line.total = total;
  line.owed = owed;
  // Who and how much first: that is what fits on the screen.
  line.as = [
    ["Date", line.businessDate],
    ["What", line.what],
    ["Who", line.party],
    ["Total", total],
    ["Still owed", owed],
    ["Due", owed === null ? "" : (entry.DueDate ?? "")],
    ["Status", line.status],
    ["For", line.description],
    ["Number", line.reference],
    [
      "Category",
      several(
        (entry.Line ?? []).map(
          (one) =>
            (
              one.AccountBasedExpenseLineDetail ??
              one.ItemBasedExpenseLineDetail
            )?.AccountRef?.name,
        ),
      ),
    ],
    [
      "Account",
      entry.DepositToAccountRef?.name ??
        entry.AccountRef?.name ??
        entry.CheckPayment?.BankAccountRef?.name ??
        entry.CreditCardPayment?.CCAccountRef?.name ??
        "",
    ],
    ["Currency", line.currency],
  ];
  return line;
}

const question = (credential: Credential) => ({
  headers: {
    Accept: "application/json",
    ...(credential.key ? { Authorization: `Bearer ${credential.key}` } : {}),
  },
  credential,
  what: "QuickBooks",
});
async function query(
  credential: Credential,
  wire: Wire,
  words: string,
): Promise<Record<string, unknown>> {
  const { QueryResponse } = (await ask(
    wire,
    at(`${API}/${companyOf(credential)}/query`, {
      query: words,
      minorversion: VERSION,
    }),
    question(credential),
  )) as { QueryResponse?: Record<string, unknown> };
  return QueryResponse ?? {};
}

/** To the second and in UTC, which is how they write a moment. */
const moment = (time: number | string) =>
  new Date(time).toISOString().replace(/\.\d+Z$/, "Z");

/**
 * Going through everything of one kind after another, from a moment on.
 *
 * Page numbers would shift whenever somebody changed a record halfway, and one
 * would be stepped over without a word. So each page asks from the last moment
 * the one before it saw, and what comes twice is known by its id.
 */
type Walk = {
  step: number;
  from: string;
  /** Of the ones at that very moment, how many were seen. */
  skip: number;
  /** A whole page of them was of one second, as after an import. They have no
   *  order among themselves, so that second is asked for again in one go. */
  wide: boolean;
  since: string;
  /** What is still owed is wanted however old it is. */
  owed: boolean;
};
type Step = { kind: Kind; owed: boolean };
const stepsOf = (walk: Pick<Walk, "owed">): Step[] => [
  ...EVERY_KIND.map((kind) => ({ kind, owed: false })),
  ...(walk.owed ? [...OWED].map((kind) => ({ kind, owed: true })) : []),
];
/** The earliest there can be: QuickBooks itself is younger. */
const EVER = "1990-01-01T00:00:00Z";

async function walkOn(
  credential: Credential,
  wire: Wire,
  walk: Walk,
  home: string,
) {
  const steps = stepsOf(walk),
    company = companyOf(credential),
    notes: string[] = [];
  let next: Walk | null = walk;
  // A kind there is none of is passed over, so that an answer always has
  // something in it for as long as there is something left.
  while (next) {
    const at: Walk = next,
      { step, from, skip, wide } = at,
      page = wide ? MOST_AT_ONCE : PAGE,
      { kind, owed } = steps[step];
    let found: Entry[] = [];
    try {
      const answer = await query(
        credential,
        wire,
        `select * from ${kind} where MetaData.LastUpdatedTime >= '${from}'${owed ? " and Balance > '0'" : ""} orderby MetaData.LastUpdatedTime startposition ${skip + 1} maxresults ${page}`,
      );
      found = (answer[kind] as Entry[] | undefined) ?? [];
    } catch (e) {
      // Not every company can be asked for what is owed by itself. Then only
      // the older ones are missing, and that is said.
      if (!owed || !(e instanceof FeedError) || e.status !== 400) throw e;
      notes.push(
        `QuickBooks would not list ${kind === "Bill" ? "bills" : "invoices"} from before that are still unpaid, so only the recent ones are here.`,
      );
    }
    const last = found.at(-1)?.MetaData?.LastUpdatedTime,
      reached: string = last ? moment(last) : from;
    if (found.length === page)
      next =
        reached !== from
          ? { ...at, from: reached, skip: 0, wide: false }
          : wide
            ? { ...at, skip: skip + page }
            : { ...at, skip: 0, wide: true };
    else
      next =
        step + 1 < steps.length
          ? {
              ...at,
              step: step + 1,
              from: steps[step + 1].owed ? EVER : walk.since,
              skip: 0,
              wide: false,
            }
          : null;
    if (found.length)
      return {
        lines: found
          .filter((entry) => entry.Id)
          .map((entry) => lineOf(kind, entry, company, home)),
        next,
        notes,
      };
  }
  return { lines: [], next, notes };
}

/** What changed since a moment and what was deleted, and whether that is all of
 *  it: the list stops at so many without saying so. */
async function changes(
  credential: Credential,
  wire: Wire,
  since: string,
  home: string,
  kinds: readonly Kind[] = EVERY_KIND,
): Promise<{ lines: Feedline[]; removed: string[]; all: boolean }> {
  const company = companyOf(credential);
  const answer = (await ask(
    wire,
    at(`${API}/${company}/cdc`, {
      entities: kinds.join(","),
      changedSince: since,
      minorversion: VERSION,
    }),
    question(credential),
  )) as {
    CDCResponse?: { QueryResponse?: Record<string, unknown>[] }[];
  };
  const lines: Feedline[] = [],
    removed: string[] = [];
  let told = 0;
  for (const one of answer.CDCResponse ?? [])
    for (const block of one.QueryResponse ?? [])
      for (const kind of kinds)
        for (const entry of (block[kind] as Entry[] | undefined) ?? []) {
          told++;
          if (!entry.Id) continue;
          if (/^deleted$/i.test(entry.status ?? ""))
            removed.push(idOf(company, kind, entry.Id));
          else lines.push(lineOf(kind, entry, company, home));
        }
  if (told < MOST_CHANGES) return { lines, removed, all: true };
  if (kinds.length === 1) return { lines, removed, all: false };
  // Then one kind at a time, which is a list each.
  const each = [];
  for (const kind of kinds)
    each.push(await changes(credential, wire, since, home, [kind]));
  return {
    lines: each.flatMap((one) => one.lines),
    removed: each.flatMap((one) => one.removed),
    all: each.every((one) => one.all),
  };
}

/** What a company keeps its books in does not change from hour to hour, and
 *  every question to QuickBooks is counted. */
const homes = new Map<string, { currency: string; until: number }>();

export const quickbooksFeed: Feed = {
  id: "quickbooks",
  title: "QuickBooks",
  brings:
    "your invoices, bills, expenses and payments, with who they are for and what is still owed",
  firstReach:
    "the last 90 days and anything still unpaid, then everything new from then on",
  needs: [],
  every: 60,
  copies: true,
  bySignInOnly:
    "QuickBooks is connected by signing in to it, and that isn’t set up on this copy of Tend yet.",
  beforeYouAllow:
    "QuickBooks’ own page asks to let it make changes as well, because QuickBooks has no permission to only look. Tend only ever looks.",

  idsStart: (credential) => booksOf(companyOf(credential)),

  async check(credential, wire) {
    const company = companyOf(credential);
    const { CompanyInfo } = (await ask(
      wire,
      at(`${API}/${company}/companyinfo/${company}`, {
        minorversion: VERSION,
      }),
      question(credential),
    )) as { CompanyInfo?: { CompanyName?: string; Country?: string } };
    return {
      account: CompanyInfo?.CompanyName || "QuickBooks",
      reach: `the books of ${CompanyInfo?.CompanyName || "this company"}${CompanyInfo?.Country ? `, ${CompanyInfo.Country}` : ""}`,
      notes: [],
    } satisfies Checked;
  },

  /** A record only says what currency it is in where a company uses more than
   *  one. Otherwise it is the one the company keeps its books in. */
  async ready(credential, wire): Promise<Ready> {
    const company = companyOf(credential),
      known = homes.get(company);
    if (known && known.until > Date.now())
      return { facts: { home: known.currency }, notes: [] };
    const answer = await query(credential, wire, "select * from Preferences");
    const [first] = (answer.Preferences ?? []) as {
      CurrencyPrefs?: { HomeCurrency?: Ref };
    }[];
    const currency = first?.CurrencyPrefs?.HomeCurrency?.value ?? "";
    if (currency) homes.set(company, { currency, until: Date.now() + DAY });
    return {
      facts: { home: currency },
      notes: currency
        ? []
        : [
            "QuickBooks would not say which currency these books are in, so the amounts are here without one.",
          ],
    };
  },

  async pull(credential, from, wire, facts): Promise<Pull> {
    const home = facts?.home ?? "",
      now = Date.now();
    let walk: Walk | null = from.token
      ? (JSON.parse(from.token) as Walk)
      : null;
    const began = from.pending ?? new Date(now).toISOString(),
      removed: string[] = [],
      notes: string[] = [];
    let tell: string | undefined;
    if (!walk) {
      const since = from.at ? Date.parse(from.at) - OVERLAP : now - 90 * DAY;
      walk = {
        step: 0,
        from: moment(since),
        skip: 0,
        wide: false,
        since: moment(since),
        owed: !from.at,
      };
      // The first time as well: it may have been connected before, with rows
      // still here of what was deleted since.
      const inReach = since >= now - REACH,
        got = await changes(
          credential,
          wire,
          moment(Math.max(since, now - REACH)),
          home,
        );
      if (from.at && inReach && got.all)
        return {
          lines: got.lines,
          removed: got.removed,
          more: false,
          cursor: { at: began },
          notes,
        };
      // Too long ago or too much for the list. What changed is gone through
      // kind by kind; what was deleted only the list can tell.
      removed.push(...got.removed);
      if (from.at)
        tell =
          "So much changed in QuickBooks while Tend wasn’t looking that it couldn’t learn of everything that was deleted there. A row on this sheet may no longer be in QuickBooks.";
    }
    const got = await walkOn(credential, wire, walk, home);
    const cursor: Cursor = got.next
      ? { at: from.at, token: JSON.stringify(got.next), pending: began }
      : { at: began };
    return {
      lines: got.lines,
      removed,
      more: !!got.next,
      cursor,
      notes: [...notes, ...got.notes],
      ...(tell ? { tell } : {}),
    };
  },
};
