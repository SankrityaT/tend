/**
 * What somebody can ask for and simply get.
 *
 * "Close November" is not a question. There is a thing that closes November,
 * and the answer is that thing, here in the conversation, ready to be used.
 * So this decides which sentences are asking for one of them. Everything else
 * is a question about the workbook and goes to an agent.
 *
 * It never guesses. A sentence counts only when every word in it is about the
 * thing: "what changed" is asking for the versions, and "what changed in
 * wages since October" is a question that deserves an answer. No model is
 * needed for any of it, so all of this works in a workspace that has none.
 */
export type Want =
  | { kind: "money" }
  | { kind: "month"; period?: string }
  | { kind: "versions" }
  | { kind: "accounts" }
  /** Making one opens a window over the conversation as well. */
  | { kind: "agents"; making?: boolean }
  | { kind: "memory" }
  | { kind: "settings" }
  | { kind: "people" }
  /** Tend from inside an AI that is not Tend's. */
  | { kind: "outside" }
  | { kind: "bring" }
  | { kind: "new" }
  | { kind: "download" }
  | { kind: "print" }
  | { kind: "theme"; to: "light" | "dark" };

/** The ones that are answered with something to look at and use. */
export type CardWant = Extract<
  Want,
  {
    kind:
      | "money"
      | "month"
      | "versions"
      | "accounts"
      | "agents"
      | "memory"
      | "settings"
      | "people";
  }
>;
export const isCard = (want: Want): want is CardWant =>
  [
    "money",
    "month",
    "versions",
    "accounts",
    "agents",
    "memory",
    "settings",
    "people",
  ].includes(want.kind);

/**
 * The ones with things to set up. They open in a window over whatever
 * somebody is doing: beside a sheet, a conversation is a narrow strip, which
 * is room to answer a question in and not to go through a page of choices.
 */
export const isWindow = (
  want: CardWant,
): want is Extract<CardWant, { kind: "settings" | "accounts" | "people" }> =>
  ["settings", "accounts", "people"].includes(want.kind);

/** One of them, as it stands in the conversation. */
export type Card = {
  id: string;
  /** When, so that it stands among what was said before and after it. */
  at: string;
  /** What was typed to get it. Empty when a button did it. */
  said: string;
  want: CardWant;
};

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const NAMED = new RegExp(
  `\\b(?:(${MONTHS.map((name) => `${name}|${name.slice(0, 3)}`).join("|")}|sept)\\b)(?:\\s+(20\\d\\d))?`,
);

const words = (list: string) => new Set(list.split(/\s+/));
/** What people put around a request without changing what it is for. */
const AROUND = words(
  "a an the my our your this that these those it its is are was be do does did can could would you i we me us want wanted need like to for of in on at and please just now again some all any let lets help with show see open view find get give go take look bring up here there have has ok okay hey hi what whats where which how s d ll re fin rey benji tend",
);
const about = (needs: RegExp, list: string) => ({ needs, words: words(list) });

/** Which words a request for each may be made of, and which must be there.
 *  In this order: the narrower ones first. */
const KINDS: { want: Want; needs: RegExp; words: Set<string> }[] = [
  {
    want: { kind: "outside" },
    ...about(
      /\b(claude|chatgpt|gpt|cursor|codex|copilot|mcp|(my|other|another|own) ai)\b/,
      "claude chatgpt gpt cursor codex copilot code mcp ai ais other another own use using connect link add from inside work works talk set up app chat vs",
    ),
  },
  {
    want: { kind: "theme", to: "dark" },
    ...about(/\bdark\b/, "dark mode theme turn switch make change use night"),
  },
  {
    want: { kind: "theme", to: "light" },
    ...about(/\blight\b/, "light mode theme turn switch make change use day"),
  },
  {
    want: { kind: "settings" },
    ...about(
      /\b(settings?|preferences|password|everything|delete .*account|change .*name|pause|sign ?out|privacy)\b/,
      "settings setting preferences change password name delete remove close account download export everything out pause stop agents sign privacy data",
    ),
  },
  {
    want: { kind: "people" },
    ...about(
      /\b(share|shared|sharing|invite|invites|invited|collaborate|collaborators?|people|teammates?|co ?workers?|bookkeeper|accountant|access|somebody|someone|everyone|who (can|has|else))\b/,
      "share shared sharing invite invites invited collaborate collaborator collaborators people teammate teammates coworker coworkers bookkeeper accountant partner access somebody someone everyone else add let link workbook spreadsheet sheet workspace working work together who remove",
    ),
  },
  {
    want: { kind: "memory" },
    ...about(
      /\b(remember|remembered|memory|memories|know about|told)\b/,
      "remember remembered memory memories know about told notes note agents they so far already",
    ),
  },
  {
    want: { kind: "new" },
    ...about(
      /\b(new|blank|empty) (workbook|spreadsheet|sheet book|book)\b/,
      "new blank empty workbook spreadsheet book start create make begin",
    ),
  },
  {
    want: { kind: "print" },
    ...about(/\bprint\b/, "print printer paper pdf sheet workbook page out"),
  },
  {
    want: { kind: "download" },
    ...about(
      /\b(download|export)\b/,
      "download export save copy excel xlsx as file workbook spreadsheet sheet",
    ),
  },
  {
    want: { kind: "accounts" },
    ...about(
      /\b(connect|connected|accounts?|stripe|square|plaid|quickbooks|feeds?|files|uploads?|originals?)\b/,
      "connect connected connection connections account accounts link linked stripe square plaid quickbooks bank till card feed feeds file files upload uploads uploaded original originals sync payments sales deposits source sources numbers come from",
    ),
  },
  {
    want: { kind: "bring" },
    ...about(
      /\b(import|upload|add|bring|open|load|attach)\b.*\b(file|statement|excel|xlsx|csv|workbook|spreadsheet)\b/,
      "import upload add bring load attach file statement bank excel xlsx csv ofx workbook spreadsheet old existing own from computer new month months last",
    ),
  },
  {
    want: { kind: "versions" },
    ...about(
      /\b(versions?|history|changed|changes|undo|restore|earlier|yesterday|go back|went back|put .*back|who (made|did))\b/,
      "version versions history changed changes change changing undo restore earlier older previous yesterday last week today recent recently back went before who when made did happened workbook sheet everything way was were been wrong mistake",
    ),
  },
  {
    want: { kind: "money" },
    ...about(
      /\b(payments?|deposits?|money|transactions?|reconcile|bank)\b/,
      "check out payment payments deposit deposits money transaction transactions unknown unexplained explain sort sorted ask question questions check through came in bank lines missing name reconcile match statement",
    ),
  },
  {
    want: { kind: "agents", making: true },
    ...about(
      /\b(new|make|create|add|another)\b.*\bagent\b/,
      "new make create add another agent own custom",
    ),
  },
  {
    want: { kind: "agents" },
    ...about(
      /\b(agents?|team|who works|who is working)\b/,
      "agent agents team who works working work manage change edit rename settings",
    ),
  },
];
/** Closing the books has a vocabulary of its own, and a month in it. Only
 *  somebody who already knows the words gets the thing they are for. */
const CLOSING = {
  verbs:
    /\b(close|closed|closing|finish|finished|sign|signed|reconcile|reconciled|reconciliation|reopen|month ?end|books|tie|match|left|done|ready)\b/,
  words: words(
    "close closed closing finish finished finishing sign signed signing off reconcile reconciled reconciliation reopen month months monthend end books bank tie ties match matched matching out deposits statement left still done ready last next year",
  ),
};

const period = (year: number, index: number) =>
  `${year}-${String(index + 1).padStart(2, "0")}`;

/** Which month a sentence names, if it does: the last one of that name. */
function monthIn(text: string, today: Date): string | undefined {
  const year = today.getFullYear(),
    now = today.getMonth();
  const named = NAMED.exec(text);
  if (named) {
    const index = MONTHS.findIndex((name) =>
      name.startsWith(named[1].slice(0, 3)),
    );
    return period(
      named[2] ? Number(named[2]) : index > now ? year - 1 : year,
      index,
    );
  }
  if (/\bthis month\b/.test(text)) return period(year, now);
  if (/\blast month\b/.test(text))
    return now ? period(year, now - 1) : period(year - 1, 11);
  return undefined;
}

export function wantOf(said: string, today = new Date()): Want | null {
  const text = said
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Longer than this and somebody is explaining something.
  if (!text || text.length > 80) return null;
  const only = (list: Set<string>, of: string) =>
    of.split(" ").every((word) => !word || list.has(word) || AROUND.has(word));

  for (const kind of KINDS)
    if (kind.needs.test(text) && only(kind.words, text)) return kind.want;

  const month = monthIn(text, today);
  const rest = text
    .replace(NAMED, " ")
    .replace(/\b20\d\d\b/, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    only(CLOSING.words, rest) &&
    // A month by itself is asking to see it.
    (CLOSING.verbs.test(text) || (month && NAMED.test(text) && !rest))
  )
    return { kind: "month", ...(month ? { period: month } : {}) };
  return null;
}
