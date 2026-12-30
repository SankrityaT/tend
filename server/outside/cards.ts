import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { requestScope, type Scope } from "../context.js";
import { atLeast, refusal } from "../rights.js";
import { decideProposal } from "../runs.js";
import { Conflict, getState, migrating, pool } from "../store.js";
import type { Outsider } from "./links.js";
import { suggestionBy, TEND, type Card } from "./reach.js";

/**
 * How an answer looks where a chat can show more than words (MCP Apps).
 *
 * The page is one file with nothing fetched. It is handed what the tool said,
 * shaped here, and the same thing goes to the model as text either way.
 */
export const CARD_URI = "ui://tend/card.html";
export const CARD_TYPE = "text/html;profile=mcp-app";
export const CARDS = "io.modelcontextprotocol/ui";
let page: string | undefined;
export const cardPage = () =>
  (page ??= readFileSync(new URL("./card.html", import.meta.url), "utf8"));

/** Whether whoever is on the other end said it can show them. */
export function showsCards(capabilities: unknown): boolean {
  const types = (
    capabilities as {
      extensions?: Record<string, { mimeTypes?: unknown } | undefined>;
    }
  )?.extensions?.[CARDS]?.mimeTypes;
  return Array.isArray(types) && types.includes(CARD_TYPE);
}

type Table = {
  kind: "table";
  title: string;
  workbook: string;
  columns: string[];
  rows: string[][];
  more: number;
  note?: string;
  openAt: string;
};
type Findings = {
  kind: "findings";
  title: string;
  workbook: string;
  findings: { what: string; where: string; more?: string }[];
  openAt: string;
};
const number = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (n: unknown, currency = "") =>
  typeof n === "number"
    ? `${number.format(n)}${currency ? ` ${currency}` : ""}`
    : "";
const say = (value: unknown) =>
  value === null || value === undefined
    ? ""
    : typeof value === "number"
      ? Number.isInteger(value)
        ? String(value)
        : number.format(value)
      : String(value);

const FN: Record<string, string> = {
  sum: "Total",
  avg: "Average",
  min: "Lowest",
  max: "Highest",
};
/** “sum of Amount” is what a measure is called. “Total Amount” is English. */
function heading(name: string) {
  if (name === "rows" || name.startsWith("count of ")) return "How many";
  const [, fn, column] = /^(sum|avg|min|max) of (.+)$/.exec(name) ?? [];
  return fn ? `${FN[fn]} ${column}` : name;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- what the agents' tools
   say is told apart by which was asked, as it is for the model. */
/** What one of the tools said, as a table or a list. Null for one that is
 *  only words. */
export function drawn(
  tool: string,
  asked: Record<string, any>,
  said: any,
  workbook: string,
): Table | Findings | null {
  const table = (
    title: string,
    columns: string[],
    rows: string[][],
    more = 0,
    note?: string,
  ): Table => ({
    kind: "table",
    title,
    workbook,
    columns,
    rows,
    more,
    ...(note ? { note } : {}),
    openAt: TEND,
  });
  if (tool === "check_for_mistakes")
    return {
      kind: "findings",
      title: "Mistakes worth a look",
      workbook,
      findings: (said.findings ?? []).slice(0, 12).map((one: any) => ({
        what: one.detail,
        where: one.cell,
      })),
      openAt: TEND,
    };
  if (tool === "total_up") {
    const { result, sheet } = said;
    const of = (rows: Record<string, unknown>[]) => {
      const columns = Object.keys(rows[0] ?? {});
      // Pence in one line of a column, and they are in all of it.
      const pence = columns.map((c) =>
        rows.some((row) => typeof row[c] === "number" && row[c] % 1 !== 0),
      );
      return [
        columns.map(heading),
        rows.map((row) =>
          columns.map((c, i) =>
            pence[i] && typeof row[c] === "number"
              ? number.format(row[c])
              : say(row[c]),
          ),
        ),
      ] as [string[], string[][]];
    };
    if (result.totals)
      return table(
        sheet,
        ...of([result.totals]),
        0,
        `${said.rows_matched} rows`,
      );
    if (result.groups)
      return table(
        `${sheet} by ${asked.group_by}`,
        ...of(result.groups),
        Math.max(0, result.group_count - result.groups.length),
      );
    return table(sheet, ...of(result.rows), result.more);
  }
  if (tool === "search_payments")
    return table(
      "Payments",
      ["Day", "Who", "Amount", "What"],
      said.lines.map((one: any) => [
        one.day,
        one.party ?? "",
        money(one.amount, one.currency),
        one.what ?? one.description ?? one.reference ?? "",
      ]),
      said.notShown,
    );
  if (tool === "month_in_numbers") {
    const worths = [said, ...(said.alongside ?? [])];
    const rows = worths.flatMap((one: any) => [
      ...(one.takings
        ? [
            ["Taken", money(one.takings.gross, one.currency)],
            ["Given back", money(one.takings.refunds.total, one.currency)],
            [
              "Kept by the card companies",
              money(one.takings.kept, one.currency),
            ],
          ]
        : []),
      ...(one.bank
        ? [
            ["Into the bank", money(one.bank.in.total, one.currency)],
            ["Out of the bank", money(one.bank.out.total, one.currency)],
          ]
        : []),
    ]);
    return table(said.period, ["", "Came to"], rows, 0, said.caveat);
  }
  if (tool === "match_the_bank")
    return table(
      `${said.tied} of ${said.deposits} deposits matched`,
      ["Day", "Amount", "Why it needs a look"],
      [
        ...said.needsADecision.map((one: any) => [
          one.deposit.date,
          money(one.deposit.amount),
          one.why,
        ]),
        ...said.arrivedUnexplained.map((one: any) => [
          one.date,
          money(one.amount),
          `In the bank with nothing to explain it: ${one.description}`,
        ]),
      ],
      said.moreNeedingADecision + said.moreUnexplained,
    );
  return null;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Saying yes on the card.
 *
 * It is a person who presses it, and never the model: the tool behind the
 * button is hidden from it, and wants a code that only the card was handed.
 * A code is for one suggestion, one press and one hour.
 */
const TABLE = `CREATE TABLE IF NOT EXISTS tend_outside_codes(
  proposal_id uuid PRIMARY KEY REFERENCES tend_proposals(id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES tend_outside(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);`;
export const migrateCards = () =>
  migrating(async (db) => {
    await db.query(TABLE);
  });
const hashOf = (code: string) =>
  createHash("sha256").update(code).digest("hex");

/**
 * Only somebody who could say yes in Tend can on a card, and only in a chat
 * that lives on servers of its own.
 *
 * An AI on their own computer may be able to run commands there. It could read
 * its key, say it is a chat that shows cards, take the code and say yes to
 * itself. For those the yes is said in Tend.
 */
export const mayDecide = ({ agent: { within }, hosted, only }: Outsider) =>
  !!hosted && only?.suggest !== false && atLeast(within.role, "editor");

export async function codeFor(outsider: Outsider, card: Card) {
  if (!mayDecide(outsider) || card.status !== "waiting") return null;
  const code = randomBytes(24).toString("base64url");
  await pool.query(
    `INSERT INTO tend_outside_codes(proposal_id,link_id,code_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')
     ON CONFLICT(proposal_id) DO UPDATE SET code_hash=$3,expires_at=now()+interval '1 hour'`,
    [card.id, outsider.link.id, hashOf(code)],
  );
  return code;
}

export async function decideOnCard(
  outsider: Outsider,
  { id, code, yes }: { id: string; code: string; yes: boolean },
) {
  const { role, money } = outsider.agent.within;
  const no = refusal("POST", `/proposals/${id}/decision`, role, money);
  if (no) throw new Error(no);
  // Used up by being tried, so that it can't be guessed at.
  const { rowCount } = await pool.query(
    "WITH tried AS (DELETE FROM tend_outside_codes WHERE proposal_id=$1 AND link_id=$2 RETURNING code_hash,expires_at) SELECT 1 FROM tried WHERE code_hash=$3 AND expires_at>now()",
    [id, outsider.link.id, hashOf(code)],
  );
  if (!rowCount)
    throw new Error("This card is too old to answer from. Say yes in Tend.");
  // They are the one saying yes, and not the AI.
  const person: Scope = { ...requestScope.getStore()!, agents: [] };
  await requestScope.run(person, async () => {
    for (let go = 0; ; go++)
      try {
        await decideProposal(id, (await getState()).revision, yes);
        return;
      } catch (e) {
        if (!(e instanceof Conflict) || go > 2) throw e;
        const now = await suggestionBy(outsider.agent.id, id);
        if (now.status !== "waiting") throw e;
      }
  });
  return suggestionBy(outsider.agent.id, id);
}
