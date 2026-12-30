import { currentWorkspaceId } from "./context.js";
import { blank, type Feedline } from "./feeds.js";
import { pool } from "./store.js";

/**
 * Every record a connected account ever handed over, kept for good.
 *
 * A sheet is somewhere people work. Rows get tidied, sorted and deleted, a
 * workbook is put away and another one started, and none of that should be
 * how a business forgets it was paid. So what arrives is written here first,
 * as it came, and then onto the sheet.
 *
 * It is also what an agent asks. "Did Whitmore ever pay in spring?" is a
 * question about everything that has arrived, not about whichever workbook
 * happens to be open.
 *
 * The provider's own id is the key, so asking twice keeps one. What a later
 * answer leaves out is not wiped, and what a provider takes back is marked
 * and not removed: that it was once there is itself worth knowing.
 */
export const LEDGER_TABLE = `CREATE TABLE IF NOT EXISTS tend_ledger(
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  feed text NOT NULL,
  line_id text NOT NULL,
  day text NOT NULL DEFAULT '',
  amount numeric,
  currency text NOT NULL DEFAULT '',
  line jsonb NOT NULL,
  first_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  PRIMARY KEY(workspace_id,feed,line_id));
CREATE INDEX IF NOT EXISTS tend_ledger_day ON tend_ledger(workspace_id,day);
CREATE INDEX IF NOT EXISTS tend_ledger_first ON tend_ledger(workspace_id,first_at)`;

/** Only what a line actually says. Nothing in it can blank what is known. */
const stated = (line: Feedline) =>
  Object.fromEntries(
    Object.entries(line).filter(
      ([key, value]) =>
        key !== "lineId" &&
        key !== "onlyWhereKnown" &&
        value !== null &&
        value !== "" &&
        !(typeof value === "object" && !Object.keys(value).length),
    ),
  );
const dayOf = (line: Feedline) => {
  const day = line.businessDate || line.occurredAt.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
};
/** One that comes whole takes the place of what was known of it. */
const NOW =
  "(CASE WHEN EXCLUDED.line ? 'as' THEN EXCLUDED.line ELSE l.line||EXCLUDED.line END)";
const AT_ONCE = 500;
function* batches<T>(all: T[]) {
  for (let from = 0; from < all.length; from += AT_ONCE)
    yield all.slice(from, from + AT_ONCE);
}

/** Keeps what arrived. Doing it again with the same lines changes nothing. */
export async function keepLines(
  feed: string,
  lines: Feedline[],
  removed: string[] = [],
) {
  const workspace = currentWorkspaceId();
  // The last word on a record is the one that counts, and one statement
  // cannot touch the same row twice.
  const own = new Map<string, Feedline>(),
    notes: Feedline[] = [];
  for (const line of lines) {
    if (!line.lineId) continue;
    if (line.onlyWhereKnown) notes.push(line);
    else own.set(line.lineId, line);
  }
  const packed = (some: Feedline[]) =>
    JSON.stringify(
      some.map((line) => ({
        line_id: line.lineId,
        day: dayOf(line),
        amount: line.net ?? line.gross,
        currency: line.currency,
        line: stated(line),
      })),
    );
  const AS =
    "jsonb_to_recordset($2::jsonb) AS x(line_id text,day text,amount numeric,currency text,line jsonb)";
  for (const some of batches([...own.values()]))
    await pool.query(
      `INSERT INTO tend_ledger AS l(workspace_id,feed,line_id,day,amount,currency,line)
       SELECT $1,$3,x.line_id,x.day,x.amount,coalesce(x.currency,''),x.line FROM ${AS}
       ON CONFLICT(workspace_id,feed,line_id) DO UPDATE SET
         day=CASE WHEN EXCLUDED.day='' THEN l.day ELSE EXCLUDED.day END,
         amount=coalesce(EXCLUDED.amount,l.amount),
         currency=CASE WHEN EXCLUDED.currency='' THEN l.currency ELSE EXCLUDED.currency END,
         line=${NOW},changed_at=now(),withdrawn_at=NULL
       WHERE l.withdrawn_at IS NOT NULL OR ${NOW} IS DISTINCT FROM l.line`,
      [workspace, packed(some), feed],
    );
  // Something learned about a record another feed brought goes with it.
  for (const some of batches(notes))
    await pool.query(
      `UPDATE tend_ledger l SET line=l.line||x.line,amount=coalesce(x.amount,l.amount),changed_at=now()
       FROM ${AS}
       WHERE l.workspace_id=$1 AND l.line_id=x.line_id AND (l.line||x.line) IS DISTINCT FROM l.line`,
      [workspace, packed(some)],
    );
  if (removed.length)
    await pool.query(
      "UPDATE tend_ledger SET withdrawn_at=now(),changed_at=now() WHERE workspace_id=$1 AND feed=$2 AND line_id=ANY($3) AND withdrawn_at IS NULL",
      [workspace, feed, removed],
    );
}

/** Another company's books, from before this one's were connected. They are
 *  where they were, and no longer what this workspace goes by. */
export async function onlyFrom(feed: string, start: string) {
  await pool.query(
    "UPDATE tend_ledger SET withdrawn_at=now(),changed_at=now() WHERE workspace_id=$1 AND feed=$2 AND NOT starts_with(line_id,$3) AND withdrawn_at IS NULL",
    [currentWorkspaceId(), feed, start],
  );
}

/** Everything first received after a moment and not taken back since. */
export async function linesSince(
  feed: string,
  since: string,
): Promise<Feedline[]> {
  const { rows } = await pool.query<{
    line_id: string;
    line: Partial<Feedline>;
  }>(
    "SELECT line_id,line FROM tend_ledger WHERE workspace_id=$1 AND feed=$2 AND first_at>$3::timestamptz AND withdrawn_at IS NULL ORDER BY day,first_at,line_id",
    [currentWorkspaceId(), feed, since],
  );
  return rows.map((row) => ({ ...blank(), ...row.line, lineId: row.line_id }));
}

/** The records with these ids, as far as each is known. */
export async function linesOf(
  ids: string[],
): Promise<Map<string, Partial<Feedline>>> {
  const { rows } = await pool.query<{
    line_id: string;
    line: Partial<Feedline>;
  }>(
    "SELECT line_id,line FROM tend_ledger WHERE workspace_id=$1 AND line_id=ANY($2)",
    [currentWorkspaceId(), ids],
  );
  return new Map(rows.map((row) => [row.line_id, row.line]));
}

export type Arrived = {
  feed: string;
  currency: string;
  count: number;
  /** Listed, and in none of these sums. */
  didNotGoThrough: number;
  moneyIn: number;
  moneyOut: number;
  /** The days they are dated, not the days they were fetched. */
  from: string;
  until: string;
};
/** Tried, and no money moved: a card declined, a sale called off. */
const MOVED =
  "coalesce(line->>'status','') !~* '^(failed|cancell?ed|rejected|declined|voided?|expired)$'";
const summed = `feed,currency,count(*) FILTER (WHERE ${MOVED})::int AS count,
  count(*) FILTER (WHERE NOT ${MOVED})::int AS "didNotGoThrough",
  coalesce(sum(amount) FILTER (WHERE amount>0 AND ${MOVED}),0)::float8 AS "moneyIn",
  coalesce(-sum(amount) FILTER (WHERE amount<0 AND ${MOVED}),0)::float8 AS "moneyOut",
  coalesce(min(nullif(day,'')),'') AS "from",max(day) AS until`;

/**
 * What is dated in the last few days, for each account on its own.
 *
 * Never one total across accounts: a sale at the till and the same money
 * reaching the bank are two records of one payment, and adding them up
 * would double it.
 */
export async function lately(days = 7, today = new Date()): Promise<Arrived[]> {
  const since = new Date(today.getTime() - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { rows } = await pool.query<Arrived>(
    `SELECT ${summed} FROM tend_ledger
     WHERE workspace_id=$1 AND withdrawn_at IS NULL AND day>$2
     GROUP BY feed,currency ORDER BY feed,currency`,
    [currentWorkspaceId(), since],
  );
  return rows;
}

export type Looking = {
  /** Words that must all be somewhere in the record. */
  text?: string;
  from?: string;
  until?: string;
  least?: number | null;
  most?: number | null;
  feed?: string;
};
export const MOST_SHOWN = 40;
/** What a record comes to. One out of somebody's books has an amount to be
 *  found by, and none that is ever part of a sum. */
const SAYS = "coalesce(amount,(line->>'total')::numeric)";

/** Everything that arrived and fits, added up, and the newest of it. */
export async function whatCameIn(look: Looking) {
  const values: unknown[] = [currentWorkspaceId()];
  const where = ["workspace_id=$1", "withdrawn_at IS NULL"];
  const add = (sql: (n: string) => string, value: unknown) => {
    values.push(value);
    where.push(sql(`$${values.length}`));
  };
  for (const word of (look.text ?? "").split(/\s+/).filter(Boolean).slice(0, 8))
    // A per cent sign somebody typed is a per cent sign.
    add(
      (n) =>
        `concat_ws(' ',line->>'party',line->>'description',line->>'reference',line->>'status',line->>'tender',line->>'rest',(SELECT string_agg(one->>1,' ') FROM jsonb_array_elements(line->'as') one)) ILIKE ${n}`,
      `%${word.replace(/[\\%_]/g, "\\$&")}%`,
    );
  if (look.from) add((n) => `day>=${n}`, look.from);
  if (look.until) add((n) => `day<=${n} AND day<>''`, look.until);
  if (typeof look.least === "number")
    add((n) => `abs(${SAYS})>=${n}`, look.least);
  if (typeof look.most === "number")
    add((n) => `abs(${SAYS})<=${n}`, look.most);
  if (look.feed) add((n) => `feed=${n}`, look.feed);
  const that = where.join(" AND ");
  const [totals, lines] = await Promise.all([
    pool.query<Arrived>(
      `SELECT ${summed} FROM tend_ledger WHERE ${that} GROUP BY feed,currency ORDER BY feed,currency`,
      values,
    ),
    pool.query<{
      feed: string;
      day: string;
      amount: number | null;
      currency: string;
      party: string | null;
      description: string | null;
      reference: string | null;
      status: string | null;
      /** For a record out of the owner's books. */
      what?: string;
      stillOwed?: number;
    }>(
      `SELECT feed,day,${SAYS}::float8 AS amount,currency,line->>'party' AS party,left(line->>'description',160) AS description,line->>'reference' AS reference,line->>'status' AS status,line->>'what' AS what,(line->>'owed')::float8 AS "stillOwed"
       FROM tend_ledger WHERE ${that} ORDER BY day DESC,first_at DESC,line_id LIMIT ${MOST_SHOWN}`,
      values,
    ),
  ]);
  const found = totals.rows.reduce(
    (sum, row) => sum + row.count + row.didNotGoThrough,
    0,
  );
  return {
    found,
    totals: totals.rows,
    lines: lines.rows.map(({ what, stillOwed, ...row }) => ({
      ...row,
      ...(what ? { what } : {}),
      ...(typeof stillOwed === "number" ? { stillOwed } : {}),
    })),
    notShown: Math.max(0, found - lines.rows.length),
  };
}
