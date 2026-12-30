import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scryptSync,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { currentWorkspaceId } from "./context.js";
import { migrating, pool } from "./store.js";
import { plaidFeed } from "./feed-plaid.js";
import { quickbooksFeed } from "./feed-quickbooks.js";
import { squareFeed, squarePayoutsFeed } from "./feed-square.js";
import { stripeFeed } from "./feed-stripe.js";
import { LEDGER_TABLE } from "./ledger.js";
import { signedIn } from "./sign-in.js";
import type { Credential, Cursor, Feed } from "./feeds.js";

/**
 * A connection is a standing arrangement: this workbook may go and ask
 * that account what has happened, on its own, without anyone being
 * present. Which makes the thing being stored a key to somebody's money,
 * and that changes what is owed here.
 *
 * So: the key is encrypted before it goes anywhere near the database, with
 * a key that lives on the machine rather than in the table, and it is
 * never sent back out. Once pasted it cannot be read again through any
 * route here, only used or replaced. What the owner sees afterwards is the
 * last four characters, which is enough to recognise which key it is and
 * not enough to be one.
 *
 * Everything else about a connection is in the open: which account, what
 * it brings, when it last ran, what it found and what went wrong.
 */

export const FEEDS: Feed[] = [
  stripeFeed,
  squareFeed,
  squarePayoutsFeed,
  plaidFeed,
  quickbooksFeed,
];
export const feedNamed = (id: string) => FEEDS.find((feed) => feed.id === id);

/* ------------------------------ the vault ---------------------------- */

/**
 * The key the credentials are sealed with. It comes from the environment
 * where there is one, and otherwise from a file only this account can
 * read, made once. It is deliberately not the database: someone holding a
 * copy of the table holds nothing they can use.
 */
function sealingKey() {
  const given = process.env.TEND_SECRET_KEY ?? process.env.BETTER_AUTH_SECRET;
  if (given) return scryptSync(given, "tend-connection-keys", 32);
  mkdirSync(".data", { recursive: true });
  const path = ".data/connection-key";
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  return Buffer.from(readFileSync(path, "utf8").trim(), "hex");
}
let key: Buffer | null = null;
const sealer = () => (key ??= sealingKey());

export function seal(credential: Credential): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealer(), iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(credential), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function unseal(sealed: string): Credential {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    sealer(),
    raw.subarray(0, 12),
  );
  decipher.setAuthTag(raw.subarray(12, 28));
  const body = Buffer.concat([
    decipher.update(raw.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(body) as Credential;
}

/** The keys still to be pasted. Somebody who signed in has none. */
const lacking = (feed: Feed, credential: Credential) =>
  signedIn(credential)
    ? []
    : feed.needs
        .filter((need) => need.secret && !credential[need.key])
        .map((need) => need.label);
/** The parts of it anybody may see. */
const openParts = (feed: Feed, credential: Credential) => ({
  ...Object.fromEntries(
    feed.needs
      .filter((need) => !need.secret && credential[need.key])
      .map((need) => [need.key, credential[need.key]]),
  ),
  ...(signedIn(credential) ? { through: "sign-in" } : {}),
});

/** Enough of a key to recognise it by, and not enough to use. */
export const fingerprint = (credential: Credential, feed: Feed) => {
  const need = feed.needs.find((one) => one.secret);
  const value = need ? (credential[need.key] ?? "") : "";
  return value ? `ends ${value.slice(-4)}` : "";
};

/* --------------------------- what is stored --------------------------- */

export type Connection = {
  id: string;
  feed: string;
  /** What the owner calls it, or what the provider said it was. */
  label: string;
  /** The parts of the credential that are not secret, such as which
   *  environment. Shown, because they change what arrives. */
  open: Record<string, string>;
  fingerprint: string;
  /** The sheet the lines land on. */
  sheet: string;
  /** How often it goes and asks, in minutes. Zero means only by hand. */
  every: number;
  cursor: Cursor;
  status: "ready" | "working" | "failed" | "paused";
  lastAt: string | null;
  lastTook: number | null;
  /** How many lines the last run brought in, and how many were already
   *  there. Both, because "nothing new" and "it did not run" look the
   *  same from outside and mean very different things. */
  lastAdded: number | null;
  lastAgain: number | null;
  error: string | null;
  /** Runs that have failed in a row. Zero the moment one works. */
  failures: number;
  /** When it last actually brought something back, if it ever has. */
  lastOkAt: string | null;
  /** Set while a run is in progress, so a run nothing ever ended can be
   *  told from one that is still going. */
  workingSince: string | null;
  /** Whether it tells Tend when something happens, or only answers when
   *  asked. "unfinished" has an address and no way yet to check who rings;
   *  "waiting" is ready and has not been rung. */
  bell: "unfinished" | "waiting" | "on" | null;
  heardAt: string | null;
  door: string | null;
  createdAt: string;
  /** Something to know about its sheet, said for two weeks. */
  tell: string | null;
};

type Row = {
  id: string;
  feed: string;
  label: string;
  open: Record<string, string>;
  sheet: string;
  every_minutes: number;
  cursor: Cursor;
  status: Connection["status"];
  fingerprint: string;
  last_at: Date | null;
  last_took_ms: number | null;
  last_added: number | null;
  last_again: number | null;
  error: string | null;
  failures: number;
  last_ok_at: Date | null;
  working_since: Date | null;
  door: string | null;
  door_sealed: string | null;
  heard_at: Date | null;
  created_at: Date;
  tell: string | null;
  told_at: Date | null;
};

/** Names and nothing else: they are put behind a table's name elsewhere. */
const COLUMNS =
  "id,feed,label,open,sheet,every_minutes,cursor,status,fingerprint,last_at,last_took_ms,last_added,last_again,error,failures,last_ok_at,working_since,door,door_sealed,heard_at,created_at,tell,told_at";

/** Said for so long. Then whoever looks there has seen it. */
const TOLD_FOR = 14 * 86_400_000;
const shown = (row: Row): Connection => ({
  id: row.id,
  feed: row.feed,
  label: row.label,
  open: row.open ?? {},
  fingerprint: row.fingerprint ?? "",
  sheet: row.sheet,
  every: row.every_minutes,
  cursor: row.cursor ?? {},
  status: row.status,
  lastAt: row.last_at ? row.last_at.toISOString() : null,
  lastTook: row.last_took_ms,
  lastAdded: row.last_added,
  lastAgain: row.last_again,
  error: row.error,
  failures: row.failures ?? 0,
  lastOkAt: row.last_ok_at ? row.last_ok_at.toISOString() : null,
  workingSince: row.working_since ? row.working_since.toISOString() : null,
  bell: !row.door
    ? null
    : !row.door_sealed && row.feed !== plaidFeed.id
      ? "unfinished"
      : row.heard_at
        ? "on"
        : "waiting",
  heardAt: row.heard_at ? row.heard_at.toISOString() : null,
  door: row.door,
  createdAt: row.created_at.toISOString(),
  tell:
    row.told_at && Date.now() - row.told_at.getTime() < TOLD_FOR
      ? row.tell
      : null,
});

export async function migrateConnections() {
  await migrating(async (db) => {
    await db.query(
      `CREATE TABLE IF NOT EXISTS tend_connections(
        id uuid PRIMARY KEY,
        workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
        feed text NOT NULL,
        label text NOT NULL,
        sealed text NOT NULL,
        open jsonb NOT NULL DEFAULT '{}',
        fingerprint text NOT NULL DEFAULT '',
        sheet text NOT NULL,
        every_minutes int NOT NULL DEFAULT 0,
        cursor jsonb NOT NULL DEFAULT '{}',
        status text NOT NULL DEFAULT 'ready',
        last_at timestamptz,
        last_took_ms int,
        last_added int,
        last_again int,
        error text,
        created_at timestamptz NOT NULL DEFAULT now())`,
    );
    await db.query(
      "CREATE INDEX IF NOT EXISTS tend_connections_workspace ON tend_connections(workspace_id,created_at)",
    );
    // One connection per feed per workspace: connecting Stripe twice is
    // always a mistake, and it would double every line it brought.
    await db.query(
      "CREATE UNIQUE INDEX IF NOT EXISTS tend_connections_one_each ON tend_connections(workspace_id,feed)",
    );
    await db.query(`ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS failures int NOT NULL DEFAULT 0;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS last_ok_at timestamptz;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS working_since timestamptz;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS error_kind text;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS door text;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS door_sealed text;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS rung_at timestamptz;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS heard_at timestamptz;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS refill_since timestamptz;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS tell text;
       ALTER TABLE tend_connections ADD COLUMN IF NOT EXISTS told_at timestamptz;
       CREATE UNIQUE INDEX IF NOT EXISTS tend_connections_door ON tend_connections(door);`);
    // Where what they bring is kept. Nothing may arrive before it is there.
    await db.query(LEDGER_TABLE);
  });
}

export const MAX_CONNECTIONS = 12;

export async function listConnections(): Promise<Connection[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM tend_connections WHERE workspace_id=$1 ORDER BY created_at`,
    [currentWorkspaceId()],
  );
  return rows.map(shown);
}

export async function getConnection(id: string): Promise<Connection | null> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM tend_connections WHERE workspace_id=$1 AND id=$2`,
    [currentWorkspaceId(), id],
  );
  return rows[0] ? shown(rows[0]) : null;
}

/** The key itself, for the one thing that has to have it. */
export async function credentialOf(id: string): Promise<Credential> {
  const { rows } = await pool.query<{ sealed: string }>(
    "SELECT sealed FROM tend_connections WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), id],
  );
  if (!rows[0]) throw new Error("That connection is no longer here.");
  return unseal(rows[0].sealed);
}

export async function addConnection(input: {
  feed: string;
  label: string;
  credential: Credential;
  sheet: string;
  every: number;
}): Promise<Connection> {
  const feed = feedNamed(input.feed);
  if (!feed) throw new Error(`There is no ${input.feed} to connect to.`);
  const missing = lacking(feed, input.credential);
  if (missing.length)
    throw new Error(`${feed.title} needs ${missing.join(" and ")}.`);
  const { rows: count } = await pool.query<{ n: string }>(
    "SELECT count(*) n FROM tend_connections WHERE workspace_id=$1",
    [currentWorkspaceId()],
  );
  if (Number(count[0]?.n ?? 0) >= MAX_CONNECTIONS)
    throw new Error(
      `A workspace keeps up to ${MAX_CONNECTIONS} connections. Remove one first.`,
    );
  // What is not secret stays readable, so the owner can see at a glance
  // that they connected the sandbox rather than the real thing.
  const open = openParts(feed, input.credential);
  const id = randomUUID();
  const { rows } = await pool.query<Row>(
    `INSERT INTO tend_connections(id,workspace_id,feed,label,sealed,open,fingerprint,sheet,every_minutes)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${COLUMNS}`,
    [
      id,
      currentWorkspaceId(),
      feed.id,
      input.label.slice(0, 80),
      seal(input.credential),
      JSON.stringify(open),
      fingerprint(input.credential, feed),
      input.sheet.slice(0, 31),
      Math.max(0, Math.min(input.every, 7 * 24 * 60)),
    ],
  );
  return shown(rows[0]);
}

/**
 * A new key for a connection that already exists.
 *
 * Keys get revoked and rotated, and that is the commonest way a feed
 * stops. Without this the only way back is to disconnect and connect
 * again, which throws away where it had got to and what it was holding
 * for a signed month. Nothing else about the connection changes: same
 * sheet, same cadence, same place in the history, and the streak of
 * failures that the old key earned is over.
 */
export async function replaceCredential(id: string, credential: Credential) {
  const existing = await getConnection(id);
  if (!existing) throw new Error("That connection is no longer here.");
  const feed = feedNamed(existing.feed);
  if (!feed)
    throw new Error(
      `This workspace holds a connection to ${existing.feed}, which this version no longer knows how to read.`,
    );
  const missing = lacking(feed, credential);
  if (missing.length)
    throw new Error(`${feed.title} needs ${missing.join(" and ")}.`);
  const open = openParts(feed, credential);
  const { rows } = await pool.query<Row>(
    `UPDATE tend_connections
     SET sealed=$3, open=$4, fingerprint=$5, status='ready', error=NULL, failures=0
     WHERE workspace_id=$1 AND id=$2 RETURNING ${COLUMNS}`,
    [
      currentWorkspaceId(),
      id,
      seal(credential),
      JSON.stringify(open),
      fingerprint(credential, feed),
    ],
  );
  if (!rows.length) throw new Error("That connection is no longer here.");
  return shown(rows[0]);
}

/**
 * Where a connection lands its lines, changed.
 *
 * A sheet renamed in the grid leaves the connection pointing at a name
 * that is no longer there, and the next run makes a fresh empty sheet
 * under the old name beside the owner's renamed one. Nothing is lost,
 * and it is still two sheets where there should be one, with no way to
 * say which was meant.
 *
 * Only where it lands changes. The cursor stays, so nothing is asked
 * for twice, and what it has already brought stays where it is: those
 * rows are the owner's now and moving them is not this to decide.
 */
export async function changeSheet(id: string, sheet: string) {
  const name = sheet.trim().slice(0, 31);
  if (!name) throw new Error("Say which sheet it should land on.");
  const { rows } = await pool.query<Row>(
    `UPDATE tend_connections SET sheet=$3
     WHERE workspace_id=$1 AND id=$2 RETURNING ${COLUMNS}`,
    [currentWorkspaceId(), id, name],
  );
  if (!rows.length) throw new Error("That connection is no longer here.");
  return shown(rows[0]);
}

export async function removeConnection(id: string) {
  const { rowCount } = await pool.query(
    "DELETE FROM tend_connections WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), id],
  );
  if (!rowCount) throw new Error("That connection is no longer here.");
}

export async function pauseConnection(id: string, paused: boolean) {
  await pool.query(
    "UPDATE tend_connections SET status=$3 WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), id, paused ? "paused" : "ready"],
  );
}

/**
 * Taking a connection to work on. Only one run at a time may hold it, so
 * a scheduled run and a run the owner asked for cannot both be pulling
 * the same feed into the same sheet at once.
 */
/**
 * How long a run may be in progress before it is taken to be dead.
 *
 * A run says it is working and says so again when it stops. If the
 * process is killed between the two, nothing ever says it stopped: the
 * connection is marked as working for ever, is never its turn again,
 * and is not failed either, so nothing tells anybody. A deploy in the
 * middle of a sync would quietly end that feed.
 *
 * Long enough that no real run is interrupted. A run is capped at forty
 * pages, each waited on for thirty seconds at the outside, so half an
 * hour is beyond anything that is still alive.
 */
const STILL_ALIVE = "30 minutes";

export async function claim(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE tend_connections SET status='working', working_since=now()
     WHERE workspace_id=$1 AND id=$2
       AND (status<>'working' OR working_since IS NULL
            OR working_since < now() - interval '${STILL_ALIVE}')`,
    [currentWorkspaceId(), id],
  );
  return rowCount === 1;
}

/** Since when lines have to be put back, because somebody has gone to an
 *  earlier version. As the database writes it, to tell if it has moved. */
export async function refillSince(id: string): Promise<string | null> {
  const { rows } = await pool.query<{ since: string | null }>(
    "SELECT refill_since::text AS since FROM tend_connections WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), id],
  );
  return rows[0]?.since ?? null;
}

export async function release(
  id: string,
  outcome: {
    cursor: Cursor;
    /** Where the run began. If it has been moved since, because somebody
     *  went back to an earlier version while the run was away, that is where
     *  the next one has to begin, and this one's place is not written. */
    from?: Cursor;
    added: number;
    again: number;
    took: number;
    error?: string | null;
    /** How it failed, which is what decides what to tell the owner. The
     *  provider's own words say what went wrong to a developer; this
     *  says what to do about it to somebody who runs a shop. */
    kind?: Trouble["kind"] | null;
    /** It stopped with more still waiting. */
    more?: boolean;
    /** What it put back after somebody went to an earlier version. */
    refilled?: string | null;
    /** Something to know about the sheet for a while from now. */
    tell?: string;
  },
) {
  await pool.query(
    `UPDATE tend_connections
     SET cursor=CASE WHEN $10::jsonb IS NULL OR cursor=$10::jsonb THEN $3::jsonb ELSE cursor END,
         status=$4,last_at=now(),working_since=NULL,last_took_ms=$5,last_added=$6,last_again=$7,error=$8,error_kind=$9,
         -- Rung again while this was out: that one has not been answered.
         rung_at = CASE WHEN $8::text IS NULL AND NOT $11 AND rung_at <= working_since THEN NULL ELSE rung_at END,
         refill_since = CASE WHEN $8::text IS NULL AND refill_since::text=$12::text THEN NULL ELSE refill_since END,
         tell = coalesce($13,tell), told_at = CASE WHEN $13::text IS NULL THEN told_at ELSE now() END,
         failures = CASE WHEN $8::text IS NULL THEN 0 ELSE failures + 1 END,
         last_ok_at = CASE WHEN $8::text IS NULL THEN now() ELSE last_ok_at END
     WHERE workspace_id=$1 AND id=$2`,
    [
      currentWorkspaceId(),
      id,
      JSON.stringify(outcome.cursor),
      outcome.error ? "failed" : "ready",
      Math.round(outcome.took),
      outcome.added,
      outcome.again,
      outcome.error ?? null,
      outcome.error ? (outcome.kind ?? "other") : null,
      outcome.from ? JSON.stringify(outcome.from) : null,
      outcome.more ?? false,
      outcome.refilled ?? null,
      outcome.tell ?? null,
    ],
  );
}

/**
 * What is filling this workspace's workbook right now, by name.
 *
 * Asked when the workbook is about to be put away for another one:
 * connections belong to the workspace rather than to a workbook, so
 * they carry on into whatever is open next, and somebody who has just
 * started a new workbook should be able to find out why their takings
 * turned up in it.
 */
export async function fillingNow(): Promise<string[]> {
  const { rows } = await pool.query<{ label: string }>(
    `SELECT label FROM tend_connections
     WHERE workspace_id=$1 AND status<>'paused' ORDER BY created_at`,
    [currentWorkspaceId()],
  );
  return rows.map((row) => row.label);
}

/**
 * Whose turn it is, said once so both callers ask the same question.
 *
 * A connection that keeps failing waits longer each time, up to a day.
 * A key someone revoked will never work again, and asking a provider
 * for it every hour forever is how a business gets rate limited for
 * something it did not do. The owner is told separately; this is only
 * about not shouting at somebody else's service in the meantime.
 *
 * One that has rung goes as soon as it can. Twenty seconds apart, so that a
 * busy lunchtime at the till is a few visits and not one for every coffee.
 */
const DUE = `(status IN ('ready','failed')
        OR (status='working' AND working_since < now() - interval '${STILL_ALIVE}'))
   AND ((every_minutes>0 AND (last_at IS NULL OR last_at < now() - make_interval(
     mins => every_minutes * LEAST((2 ^ LEAST(failures, 5))::int, 24))))
     OR (rung_at IS NOT NULL AND (last_at IS NULL OR last_at < now() - make_interval(
     secs => 20 * (2 ^ LEAST(failures, 8))))))`;

/** The connections whose turn it is to go and ask, in this workspace. */
export async function dueConnections(): Promise<Connection[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM tend_connections
     WHERE workspace_id=$1 AND ${DUE}
     ORDER BY last_at NULLS FIRST`,
    [currentWorkspaceId()],
  );
  return rows.map(shown);
}

/** A connection and whose books it belongs to. */
export type Waiting = {
  workspace: string;
  userId: string;
  sample: boolean;
  connection: Connection;
};

/**
 * Whose turn it is anywhere, across every workspace on this server.
 *
 * The clock has no request behind it and so no workspace of its own,
 * and a question asked without one quietly answers for a workspace
 * nobody uses. Everything a person connected would then sit there
 * waiting for a run that was never going to come, which is the one
 * thing a connected account is for.
 *
 * Longest-waiting first, and a limit, so a tick is bounded work and
 * nobody is permanently at the back of the queue.
 */
export async function dueEverywhere(limit: number): Promise<Waiting[]> {
  const { rows } = await pool.query<
    Row & {
      workspace_id: string;
      user_id: string | null;
      sample: boolean | null;
    }
  >(
    `SELECT c.workspace_id, a.user_id, a.sample, ${COLUMNS.split(",")
      .map((name) => `c.${name}`)
      .join(",")}
     FROM tend_connections c
     LEFT JOIN tend_access a ON a.workspace_id = c.workspace_id
     WHERE ${DUE.replace(/\b(every_minutes|status|last_at|failures|working_since|rung_at)\b/g, "c.$1")}
     ORDER BY c.last_at NULLS FIRST
     LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    workspace: row.workspace_id,
    // A workspace with no access row is a single-owner install, which
    // has no user id of its own and does not need one.
    userId: row.user_id ?? "test",
    sample: row.sample ?? false,
    connection: shown(row),
  }));
}

/** A connection that has stopped working, and since when. */
export type Trouble = {
  id: string;
  feed: string;
  label: string;
  /** What the provider said, in its own words, with no key in it. Shown
   *  beside the connection, where somebody is already looking at it. */
  error: string;
  /**
   * How it failed, which is a different question from what went wrong.
   * A provider's message is written for whoever wrote the integration:
   * "Invalid API Key provided: rk_live_****9876" says nothing to
   * somebody who runs a shop and has no idea what a key is called.
   */
  kind: "refused" | "unreachable" | "other";
  /** What has actually happened, and what would mend it. */
  says: string;
  /** When it last brought anything back, or when it was connected. */
  since: string;
  failures: number;
};

/**
 * What to tell the owner, which depends on what they can do about it.
 *
 * It does not name the connection, because whatever says this has just
 * named it: "Alder Court till stopped bringing anything in. Square
 * sales would not answer" is one thing called two names in two
 * sentences, and the reader has to work out they are the same thing.
 */
const sayTrouble = (kind: Trouble["kind"]) =>
  kind === "refused"
    ? "Its key was refused, so it needs a new one."
    : kind === "unreachable"
      ? "It could not be reached."
      : "It would not answer.";

/**
 * How many runs must fail in a row before it is worth saying so.
 *
 * One is a blip: a provider having a moment, a network that came back.
 * Saying so on the first screen would be crying wolf, and a warning
 * that fires easily teaches people to stop reading warnings, which then
 * costs them the real one. Two in a row is a pattern, and with the
 * waiting between tries it means the second one has already been given
 * longer to work.
 */
const ENOUGH_TO_SAY = 2;

/**
 * What is no longer coming in.
 *
 * This is the one kind of trouble a person cannot see for themselves. A
 * missing sale looks like a quiet week; a feed that stopped three weeks
 * ago looks like a feed with nothing to say. Everything else in the
 * books is wrong in a way you can point at, and this is wrong by
 * absence, so it has to say so out loud or it says nothing at all.
 */
export async function troubled(): Promise<Trouble[]> {
  const { rows } = await pool.query<{
    id: string;
    feed: string;
    label: string;
    error: string;
    error_kind: string | null;
    failures: number;
    last_ok_at: Date | null;
    created_at: Date;
  }>(
    `SELECT id,feed,label,error,error_kind,failures,last_ok_at,created_at
     FROM tend_connections
     WHERE workspace_id=$1 AND status='failed' AND error IS NOT NULL
       AND failures >= $2
     ORDER BY coalesce(last_ok_at, created_at)`,
    [currentWorkspaceId(), ENOUGH_TO_SAY],
  );
  return rows.map((row) => {
    const kind = (row.error_kind ?? "other") as Trouble["kind"];
    return {
      id: row.id,
      feed: row.feed,
      label: row.label,
      error: row.error,
      kind,
      says: sayTrouble(kind),
      since: (row.last_ok_at ?? row.created_at).toISOString(),
      failures: row.failures ?? 0,
    };
  });
}
