import { moneyIn } from "./reading.js";

/**
 * The bank statement, which is the one file every business can get and
 * the only place the money actually arriving lives. A till says what was
 * sold and a processor says what it took; only the bank says what landed,
 * and reconciling the first two against the third is most of bookkeeping.
 *
 * Every bank offers Download as Quicken or QuickBooks, which is OFX under
 * three names: .ofx, .qfx and .qbo are the same thing. Older files are
 * SGML, where tags are opened and never closed, and newer ones are XML.
 * Both are read here, along with a file carrying several accounts, which
 * banks do without warning and a reader that takes the first one silently
 * loses the rest.
 */

export type StatementLine = {
  /** The bank's own id for this entry, unique only within this account. */
  id: string;
  posted: string;
  /** Signed as the bank wrote it: money in is positive, out negative. */
  amount: number;
  kind: string;
  description: string;
  memo: string;
  cheque: string;
};

export type Statement = {
  institution: string;
  account: string;
  accountType: string;
  currency: string;
  from: string;
  to: string;
  /** What the bank says the balance was, and when it said it. */
  balance: number | null;
  balanceAt: string;
  lines: StatementLine[];
};

export type Statements = {
  format: "ofx-sgml" | "ofx-xml";
  statements: Statement[];
  /** What was in the file that this reader did not take in. */
  notes: string[];
};

/** OFX writes 20260415120000.000[-5:EST]; the day is the first eight. */
export function ofxDate(value: string): string {
  const digits = value.trim().replace(/^[^\d]*/, "");
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(digits);
  if (!match) return "";
  const [, year, month, day] = match;
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (at.getUTCMonth() !== Number(month) - 1) return "";
  return at.toISOString().slice(0, 10);
}

/**
 * The tags of an OFX file, in order, whether it closes them or not. SGML
 * OFX writes <TRNAMT>-45.99 with no closing tag and the value running to
 * the end of the line, which is why this is not an XML parser.
 */
function tagsOf(text: string) {
  const out: { tag: string; value: string; closing: boolean }[] = [];
  const pattern = /<(\/?)([A-Za-z0-9._]+)>([^<]*)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    out.push({
      closing: match[1] === "/",
      tag: match[2].toUpperCase(),
      value: match[3].replace(/\s+/g, " ").trim(),
    });
  }
  return out;
}

const unescape = (value: string) =>
  value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

/**
 * The statements in an OFX, QFX or QBO file: every account it carries,
 * every entry with the sign the bank gave it, and what the bank says the
 * balance was.
 */
export function readOfx(text: string): Statements {
  const body = text.replace(/\r\n?/g, "\n");
  if (!/<OFX>/i.test(body))
    throw new Error(
      "This is not an OFX file. A bank's Download as Quicken (.ofx, .qfx) or QuickBooks (.qbo) is what this reads.",
    );
  const format = /<\?xml|<OFX[^>]*>\s*<[A-Za-z]+>[^<]*<\//.test(body)
    ? "ofx-xml"
    : "ofx-sgml";
  const notes: string[] = [];
  const statements: Statement[] = [];

  // The bank names itself in the sign-on block, before any statement
  // opens, so it is kept for the statements that follow it.
  let org = "";
  let statement: Statement | null = null;
  let line: Partial<StatementLine> | null = null;
  let inBalance = false;
  const start = () => ({
    institution: "",
    account: "",
    accountType: "",
    currency: "",
    from: "",
    to: "",
    balance: null as number | null,
    balanceAt: "",
    lines: [] as StatementLine[],
  });
  const amountOf = (value: string) => moneyIn(value)?.value ?? null;

  for (const { tag, value, closing } of tagsOf(body)) {
    const said = unescape(value);
    // A file can hold several accounts; each opens its own statement.
    if (tag === "STMTRS" || tag === "CCSTMTRS") {
      if (!closing) statement = start();
      else if (statement) {
        if (!statement.institution) statement.institution = org;
        statements.push(statement);
        statement = null;
      }
      continue;
    }
    if (!statement) {
      if (tag === "ORG" && said && !closing) org = said;
      continue;
    }
    if (tag === "STMTTRN") {
      if (!closing) line = {};
      else if (line) {
        // An entry with no amount is not an entry; say so rather than
        // letting a nothing through as a zero.
        if (line.amount === undefined || line.amount === null)
          notes.push(
            `an entry on ${line.posted || "an unstated date"} had no amount and was left out`,
          );
        else
          statement.lines.push({
            id: line.id ?? "",
            posted: line.posted ?? "",
            amount: line.amount,
            kind: line.kind ?? "",
            description: line.description ?? "",
            memo: line.memo ?? "",
            cheque: line.cheque ?? "",
          });
        line = null;
      }
      continue;
    }
    if (tag === "LEDGERBAL") {
      inBalance = !closing;
      continue;
    }
    if (closing) continue;
    if (line) {
      if (tag === "FITID") line.id = said;
      else if (tag === "DTPOSTED") line.posted = ofxDate(said);
      else if (tag === "TRNAMT") line.amount = amountOf(said) ?? undefined;
      else if (tag === "TRNTYPE") line.kind = said;
      else if (tag === "NAME") line.description = said;
      else if (tag === "MEMO") line.memo = said;
      else if (tag === "CHECKNUM") line.cheque = said;
      continue;
    }
    if (inBalance) {
      if (tag === "BALAMT") statement.balance = amountOf(said);
      else if (tag === "DTASOF") statement.balanceAt = ofxDate(said);
      continue;
    }
    if (tag === "ORG") statement.institution = said;
    else if (tag === "BANKID" && !statement.institution && !org)
      statement.institution = said;
    else if (tag === "ACCTID") statement.account = said;
    else if (tag === "ACCTTYPE") statement.accountType = said;
    else if (tag === "CURDEF") statement.currency = said;
    else if (tag === "DTSTART") statement.from = ofxDate(said);
    else if (tag === "DTEND") statement.to = ofxDate(said);
  }
  if (statement) {
    if (!statement.institution) statement.institution = org;
    statements.push(statement);
  }
  if (!statements.length)
    throw new Error(
      "This OFX file holds no statement. It may be a response to a different kind of request.",
    );
  const entries = statements.reduce((sum, s) => sum + s.lines.length, 0);
  if (!entries) notes.push("no entries in the period this file covers");
  if (statements.length > 1)
    notes.push(
      `${statements.length} accounts in one file: ${statements.map((s) => s.account || "unnamed").join(", ")}`,
    );
  return { format, statements, notes };
}

/**
 * Whether the entries add up to the balance the bank states. A statement
 * that does not tie to its own closing balance is the first thing worth
 * knowing about it, and no bank writes the opening balance, so this is
 * only answerable when a previous statement's closing balance is known.
 */
export function tiesOut(
  statement: Statement,
  opening: number | null,
): { ok: boolean; says: string } {
  const moved = statement.lines.reduce((sum, line) => sum + line.amount, 0);
  const rounded = Math.round(moved * 100) / 100;
  if (statement.balance === null)
    return {
      ok: true,
      says: `${statement.lines.length} entries moving ${rounded}. The file states no balance to check against.`,
    };
  if (opening === null)
    return {
      ok: true,
      says: `${statement.lines.length} entries moving ${rounded}, ending at ${statement.balance}. With the previous closing balance this could be checked.`,
    };
  const expected = Math.round((opening + moved) * 100) / 100;
  const ok = Math.abs(expected - statement.balance) <= 0.005;
  return {
    ok,
    says: ok
      ? `${statement.lines.length} entries moving ${rounded}: ${opening} to ${statement.balance}, which ties out.`
      : `${opening} plus ${rounded} comes to ${expected}, but the bank says the balance is ${statement.balance}, out by ${Math.round((statement.balance - expected) * 100) / 100}.`,
  };
}
