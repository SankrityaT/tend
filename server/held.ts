import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { currentWorkspaceId } from "./context.js";
import { migrating, pool } from "./store.js";
import type { Held } from "./sync.js";

/**
 * Lines a signed month refused, kept until somebody deals with them.
 *
 * The cursor still moves past them, and that is deliberate. A cursor
 * says what has been seen, not what has been written, and holding it
 * back would be worse than losing a line: Stripe's cursor is a moment in
 * time and Plaid's is an opaque token, so refusing to advance over one
 * backdated April line would make the feed re-read the same window every
 * hour, for ever, and never reach anything newer. One line inside a
 * closed month would stall the whole connection.
 *
 * So the promise "never lose a line" is kept by a second route: the line
 * itself is kept here, whole, with what it was going to do and why it
 * could not. Opening the month again applies it.
 *
 * This lives in its own table rather than in the workspace state for
 * three reasons. State is re-serialised on every workbook write and has
 * a hard ceiling. Held lines are per-connection working data, like the
 * cursor and the last error, which already live beside the connection.
 * And writing one must not move the workbook's version: a refusal at
 * three in the morning telling every open tab that the workbook changed
 * would be exactly the interruption the refusal exists to prevent.
 */

/** Past this, a workspace has a problem a queue will not fix. */
export const MAX_HELD = 2000;

export type HeldLine = Held & {
  id: string;
  connectionId: string;
  /** How many runs have now been refused for this same reason. */
  seen: number;
  firstAt: string;
  lastAt: string;
};

type Row = {
  id: string;
  connection_id: string;
  period: string;
  kind: Held["kind"];
  line_id: string;
  sheet: string;
  row_at: number | null;
  says: string;
  line: Held["line"];
  seen: number;
  first_at: Date;
  last_at: Date;
};

const COLUMNS =
  "id,connection_id,period,kind,line_id,sheet,row_at,says,line,seen,first_at,last_at";

const shown = (row: Row): HeldLine => ({
  id: row.id,
  connectionId: row.connection_id,
  period: row.period,
  kind: row.kind,
  lineId: row.line_id,
  sheet: row.sheet,
  row: row.row_at ?? 0,
  says: row.says,
  line: row.line,
  seen: row.seen,
  firstAt: row.first_at.toISOString(),
  lastAt: row.last_at.toISOString(),
});

export async function migrateHeld() {
  await migrating(async (db) => {
    await db.query(
      `CREATE TABLE IF NOT EXISTS tend_held(
        id uuid PRIMARY KEY,
        workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
        connection_id uuid NOT NULL,
        period text NOT NULL,
        kind text NOT NULL,
        line_id text NOT NULL,
        sheet text NOT NULL,
        row_at int,
        says text NOT NULL,
        line jsonb,
        seen int NOT NULL DEFAULT 1,
        first_at timestamptz NOT NULL DEFAULT now(),
        last_at timestamptz NOT NULL DEFAULT now())`,
    );
    // The same line refused again is the same held line, not another one.
    await db.query(
      "CREATE UNIQUE INDEX IF NOT EXISTS tend_held_one ON tend_held(workspace_id,connection_id,line_id,kind)",
    );
    await db.query(
      "CREATE INDEX IF NOT EXISTS tend_held_period ON tend_held(workspace_id,period)",
    );
  });
}

/**
 * Keeping what was refused. Written after the workbook has been saved
 * and outside its transaction: losing this write costs a repeat on the
 * next run, because the same refusal will be derived again, and the
 * upsert makes repeating free.
 */
export async function hold(connectionId: string, lines: Held[]) {
  if (!lines.length) return { kept: 0, full: false };
  const workspace = currentWorkspaceId();
  const { rows: count } = await pool.query<{ n: string }>(
    "SELECT count(*) n FROM tend_held WHERE workspace_id=$1",
    [workspace],
  );
  let room = MAX_HELD - Number(count[0]?.n ?? 0);
  let kept = 0;
  for (const line of lines) {
    // An already-held line refused again costs no room; a new one does.
    const { rowCount } = await pool.query(
      `INSERT INTO tend_held(id,workspace_id,connection_id,period,kind,line_id,sheet,row_at,says,line)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (workspace_id,connection_id,line_id,kind) DO UPDATE
         SET seen=tend_held.seen+1,last_at=now(),line=EXCLUDED.line,
             says=EXCLUDED.says,row_at=EXCLUDED.row_at,period=EXCLUDED.period
       RETURNING (xmax=0) AS inserted`,
      [
        randomUUID(),
        workspace,
        connectionId,
        line.period,
        line.kind,
        line.lineId,
        line.sheet,
        line.row || null,
        line.says.slice(0, 500),
        line.line ? JSON.stringify(line.line) : null,
      ],
    );
    if (rowCount) kept++;
    room--;
    if (room <= 0) return { kept, full: true };
  }
  return { kept, full: false };
}

/** Everything held, newest trouble first. */
export async function heldLines(period?: string): Promise<HeldLine[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM tend_held
     WHERE workspace_id=$1 ${period ? "AND period=$2" : ""}
     ORDER BY period, first_at`,
    period ? [currentWorkspaceId(), period] : [currentWorkspaceId()],
  );
  return rows.map(shown);
}

/** What is waiting, by month, for somewhere to say so at a glance. */
export async function heldByPeriod(): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ period: string; n: string }>(
    "SELECT period, count(*) n FROM tend_held WHERE workspace_id=$1 GROUP BY period",
    [currentWorkspaceId()],
  );
  return Object.fromEntries(rows.map((row) => [row.period, Number(row.n)]));
}

/**
 * The lines a connection is holding for months that are open again, so
 * they can go in. They are only forgotten once the workbook that took
 * them has been saved, which is why forgetting takes the transaction's
 * own client.
 */
export async function drainable(
  connectionId: string,
  closed: (period: string) => boolean,
): Promise<HeldLine[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM tend_held WHERE workspace_id=$1 AND connection_id=$2 ORDER BY first_at`,
    [currentWorkspaceId(), connectionId],
  );
  return rows.map(shown).filter((one) => !closed(one.period));
}

export async function forget(ids: string[], client?: PoolClient) {
  if (!ids.length) return;
  await (client ?? pool).query(
    "DELETE FROM tend_held WHERE workspace_id=$1 AND id = ANY($2::uuid[])",
    [currentWorkspaceId(), ids],
  );
}

/** Everything a connection was holding, when the connection itself goes. */
export async function forgetConnection(connectionId: string) {
  await pool.query(
    "DELETE FROM tend_held WHERE workspace_id=$1 AND connection_id=$2",
    [currentWorkspaceId(), connectionId],
  );
}
