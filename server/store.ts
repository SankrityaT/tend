import type { MemoryItem } from "./memory.js";
import pg from "pg";
import type { DocumentText } from "./documents.js";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { currentWorkspaceId, guest } from "./context.js";
import { closeAll, tell } from "./live.js";
import {
  anew,
  arrival,
  arrived,
  EDITS_TABLE,
  editsOf,
  forgetBook,
  inTurn,
  keepEdit,
  openIfOwed,
  withEdits,
  writeDown,
} from "./live-books.js";
import { MEMBERS_TABLES } from "./members-tables.js";
import { OWN_AGENTS_TABLE } from "./own-agents.js";
import { newState, type State } from "./domain.js";
import { buildCostWorkbook, decode, encode } from "./calculation.js";
import type { Taken } from "./edit-marks.js";
import { following, workedOut } from "./follow.js";
import { MAX_ARCHIVE_BYTES, MAX_ARCHIVES, mb } from "./limits.js";
import {
  beforeChange,
  bookOf,
  keepVersion,
  VERSIONS_TABLE,
  type Doer,
} from "./versions.js";
export const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
  max: 4,
  connectionTimeoutMillis: 5000,
});
export const workspaceId = process.env.TEND_WORKSPACE_ID ?? "local";
export class Conflict extends Error {}

/**
 * One lock for every schema change in the product, not one per module.
 *
 * Each part of this that owns a table used to guard its own migration
 * with its own lock, which reads like carefulness and is not. Almost
 * every table here points at tend_workspaces, and pointing at a table
 * takes a lock on it. So two servers starting a second apart could hold
 * different locks, each having already begun rewriting its own table,
 * each now waiting on the workspaces table the other is holding. That
 * is a deadlock, and Postgres resolves it by killing one of them: a
 * server that fails to start, at the moment a deploy is going out,
 * reported as something unrelated.
 *
 * Schema changes are rare, quick, and only happen at startup. There is
 * nothing to gain by letting two of them run at once, so none ever do.
 */
const SCHEMA_LOCK = 1793406208;

/**
 * How long a schema change will wait for a table somebody else is using.
 * Under the second Postgres waits before it goes looking for a deadlock,
 * so a migration that is about to be in one gives up first instead.
 */
const WAIT = "700ms";
/** How many times to come back and try again, and how long to leave it. */
const TRIES = 8;
const REST = 400;

/** Postgres for "somebody else had the table" and "we were in a deadlock". */
const BUSY = new Set(["55P03", "40P01", "40001"]);
const codeOf = (e: unknown) =>
  typeof e === "object" && e && "code" in e ? String(e.code) : "";

const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

/**
 * Run a schema change: once at a time, and never at somebody else's cost.
 *
 * Two things go wrong when tables change under a running server, and they
 * need different answers.
 *
 * The first is two servers migrating at once. Almost every table here
 * points at tend_workspaces, and pointing at a table takes a lock on it,
 * so two migrations each holding what the other wants is a real shape and
 * not a hypothetical. One lock for every schema change, everywhere, ends
 * that: schema changes are rare, quick, and only happen at startup, so
 * there is nothing to gain by letting two of them run at once.
 *
 * The second is a migration against ordinary traffic, and no amount of
 * locking between migrations helps with it. A deploy going out while
 * somebody is reading their own books is two transactions wanting the
 * same two tables in opposite orders, and Postgres breaks that tie by
 * killing whichever it noticed first. It should never be the person's
 * request. So the migration is the one that gives up: it waits only
 * briefly for any table, backs all the way out, waits, and tries again.
 * Startup takes a moment longer and nobody's page fails.
 */
export async function migrating(
  change: (db: pg.PoolClient) => Promise<void>,
): Promise<void> {
  const db = await pool.connect();
  try {
    for (let go = 1; ; go++) {
      try {
        await db.query("BEGIN");
        // Taken before the timeout is set, because waiting behind another
        // server's migration is the system working, not a problem.
        await db.query(`SELECT pg_advisory_xact_lock(${SCHEMA_LOCK})`);
        await db.query(`SET LOCAL lock_timeout = '${WAIT}'`);
        await change(db);
        await db.query("COMMIT");
        return;
      } catch (e) {
        // The rollback itself can fail if the connection is already gone.
        // What matters is the original failure, so that is what is kept.
        await db.query("ROLLBACK").catch(() => {});
        if (!BUSY.has(codeOf(e)) || go >= TRIES) throw e;
        await pause(REST * go);
      }
    }
  } finally {
    db.release();
  }
}

export async function migrate() {
  await migrating(async (db) => {
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_deletions(workspace_id text PRIMARY KEY,paths jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query(`CREATE TABLE IF NOT EXISTS tend_workspaces (id text PRIMARY KEY, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS tend_originals (id uuid PRIMARY KEY, workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE, name text NOT NULL, sha256 text NOT NULL, path text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());`);
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_workbook_archives(id uuid PRIMARY KEY,workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query(
      "ALTER TABLE tend_originals ADD COLUMN IF NOT EXISTS size_bytes bigint NOT NULL DEFAULT 0",
    );
    await db.query(
      "ALTER TABLE tend_workbook_archives ADD COLUMN IF NOT EXISTS size_bytes bigint NOT NULL DEFAULT 0",
    );
    await db.query(
      "UPDATE tend_workbook_archives SET size_bytes=octet_length(state::text) WHERE size_bytes=0",
    );
    // Documents brought to a workbook: their text only, never the file.
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_documents(id uuid PRIMARY KEY,workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,name text NOT NULL,sha256 text NOT NULL,size_bytes bigint NOT NULL,pages int NOT NULL,chars int NOT NULL,content jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query(
      "CREATE INDEX IF NOT EXISTS tend_documents_workspace ON tend_documents(workspace_id,created_at DESC)",
    );
    // What agents remember about a person follows them into every workbook.
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_user_memory(user_id text PRIMARY KEY,memory jsonb NOT NULL DEFAULT '[]',updated_at timestamptz NOT NULL DEFAULT now())",
    );
    // Whose workspace is whose. This is ours rather than the sign-in
    // library's, and anything running without a request behind it needs
    // it to know who a workspace belongs to.
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_access (user_id text PRIMARY KEY, workspace_id text NOT NULL UNIQUE, sample boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query(VERSIONS_TABLE);
    await db.query(MEMBERS_TABLES);
    await db.query(EDITS_TABLE);
    await db.query(OWN_AGENTS_TABLE);
  });
}
/**
 * Whether a path is really inside a folder. Asked of the path itself rather
 * than of its spelling: Windows writes these with a backslash, so a check
 * for "folder/" at the front said no to every file on it, and a workspace
 * being deleted there could never finish and could never be opened again.
 */
export function inside(folder: string, path: string) {
  const way = relative(resolve(folder), resolve(path));
  return !!way && !isAbsolute(way) && way.split(/[\\/]/)[0] !== "..";
}
export async function loadUserMemory(userId: string): Promise<MemoryItem[]> {
  const { rows } = await pool.query(
    "SELECT memory FROM tend_user_memory WHERE user_id=$1",
    [userId],
  );
  return (rows[0]?.memory as MemoryItem[] | undefined) ?? [];
}
/** Change the user's "about you" memory under a row lock. */
export async function updateUserMemory(
  userId: string,
  fn: (holder: { memory: MemoryItem[] }) => void,
): Promise<MemoryItem[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO tend_user_memory(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING",
      [userId],
    );
    const { rows } = await client.query(
      "SELECT memory FROM tend_user_memory WHERE user_id=$1 FOR UPDATE",
      [userId],
    );
    const holder = { memory: (rows[0]?.memory as MemoryItem[]) ?? [] };
    fn(holder);
    await client.query(
      "UPDATE tend_user_memory SET memory=$2,updated_at=now() WHERE user_id=$1",
      [userId, JSON.stringify(holder.memory)],
    );
    await client.query("COMMIT");
    return holder.memory;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export async function archiveWorkspace(
  client: pg.PoolClient,
  state: State,
  mode: "project" | "independent" = "project",
  workspace = currentWorkspaceId(),
) {
  const copy = structuredClone(state);
  copy.archiveMode = mode;
  if (mode === "independent") {
    if (!copy.importedWorkbook) return;
    copy.archivedName = copy.importedName ?? "Saved workbook";
    copy.workbook = copy.importedWorkbook;
    copy.workbookOriginalId = copy.importedOriginalId ?? null;
    copy.workbookName = copy.importedName;
    copy.workbookCompatibility = copy.compatibility;
    copy.lastSourceImportAt = copy.importedAt ?? null;
    copy.fictional = copy.importedFictional ?? false;
    copy.projects = [];
    copy.binding = undefined;
    copy.records = [];
    copy.pending = [];
    copy.exceptions = [];
    copy.reports = [];
    copy.rules = { ...copy.rules, confirmed: false, mappings: {} };
    copy.questions = (copy.questions ?? []).filter(
      (q) => q.workbook === "imported",
    );
    copy.memory = (copy.memory ?? []).filter(
      (item) => item.workbook === "imported",
    );
  }
  copy.importedWorkbook = null;
  copy.importedOriginalId = null;
  copy.importedAt = null;
  const serialized = JSON.stringify(copy),
    size = Buffer.byteLength(serialized),
    usage = await client.query(
      "SELECT count(*)::int AS n,coalesce(sum(size_bytes),0)::bigint AS bytes FROM tend_workbook_archives WHERE workspace_id=$1",
      [workspace],
    );
  if (
    usage.rows[0].n >= MAX_ARCHIVES ||
    Number(usage.rows[0].bytes) + size > MAX_ARCHIVE_BYTES
  )
    throw new Error(
      `There is no room to put another workbook away: this workspace is at its archive capacity of ${MAX_ARCHIVES} copies or ${mb(MAX_ARCHIVE_BYTES)}. Nothing was changed. Delete one you no longer need under Accounts & files, then try again.`,
    );
  const id = randomUUID();
  await client.query(
    "INSERT INTO tend_workbook_archives(id,workspace_id,state,size_bytes) VALUES($1,$2,$3,$4)",
    [id, workspace, serialized, size],
  );
  return id;
}
/** The owner's most recent saved workbooks, newest first, such as last
 *  month's bill beside this one, for checks that compare them. */
export async function otherWorkbooks(
  workspace = currentWorkspaceId(),
  limit = 3,
) {
  const { rows } = await pool.query(
    "SELECT coalesce(state->>'archivedName','Saved workbook') AS name,state->>'workbook' AS workbook FROM tend_workbook_archives WHERE workspace_id=$1 AND state->>'archiveMode'='independent' AND state->>'workbook' IS NOT NULL ORDER BY created_at DESC LIMIT $2",
    [workspace, limit],
  );
  return rows.map((row) => ({
    name: String(row.name).replace(/\.(xlsx|csv)$/i, ""),
    workbook: String(row.workbook),
  }));
}
/**
 * The workbooks an agent can be pointed at: the owner's saved ones,
 * newest first, by name. Names only, so a list is cheap; the bytes are
 * loaded for the few a question actually names.
 */
export async function reachableWorkbooks(
  workspace = currentWorkspaceId(),
  limit = 24,
) {
  const { rows } = await pool.query(
    "SELECT id,created_at,coalesce(state->>'archivedName','Saved workbook') AS name FROM tend_workbook_archives WHERE workspace_id=$1 AND state->>'archiveMode'='independent' AND state->>'workbook' IS NOT NULL ORDER BY created_at DESC LIMIT $2",
    [workspace, limit],
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name).replace(/\.(xlsx|csv)$/i, ""),
    savedAt: new Date(row.created_at).toISOString(),
  }));
}

/** The workbooks a question named, with their contents. */
export async function workbooksByIds(
  ids: string[],
  workspace = currentWorkspaceId(),
  limit = 3,
) {
  if (!ids.length) return [];
  const { rows } = await pool.query(
    "SELECT id,coalesce(state->>'archivedName','Saved workbook') AS name,state->>'workbook' AS workbook FROM tend_workbook_archives WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND state->>'workbook' IS NOT NULL ORDER BY created_at DESC LIMIT $3",
    [workspace, ids.slice(0, limit), limit],
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name).replace(/\.(xlsx|csv)$/i, ""),
    workbook: String(row.workbook),
  }));
}

/** A document's text, for a run or the viewer; only this workspace's. */
export async function loadDocument(
  id: string,
  workspace = currentWorkspaceId(),
) {
  const { rows } = await pool.query(
    "SELECT id,name,pages,chars,content,created_at FROM tend_documents WHERE workspace_id=$1 AND id=$2",
    [workspace, id],
  );
  if (!rows.length) throw new Error("That document is no longer here.");
  const row = rows[0];
  return {
    id: String(row.id),
    name: String(row.name),
    text: row.content as DocumentText,
  };
}
export async function getState(id = currentWorkspaceId()): Promise<State> {
  await finishDeletion(id);
  let result = await pool.query(
    "SELECT state FROM tend_workspaces WHERE id=$1",
    [id],
  );
  if (!result.rows.length) {
    const s = newState();
    if (id.startsWith("ws-")) {
      s.projects = s.projects.slice(0, 1);
      s.pending = s.pending.filter((r) => r.project === s.projects[0].id);
    }
    const m = buildCostWorkbook(s, []);
    s.workbook = encode(m);
    m.free();
    await pool.query(
      "INSERT INTO tend_workspaces(id,state) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [id, JSON.stringify(s)],
    );
    result = await pool.query("SELECT state FROM tend_workspaces WHERE id=$1", [
      id,
    ]);
  }
  return withEdits(id, result.rows[0].state);
}
/** Lets go of files that were written down to be deleted. Until it is done
 *  the note stays, so a stop in between is finished next time. */
export async function finishDeletion(id: string) {
  const { rows } = await pool.query(
    "SELECT paths FROM tend_deletions WHERE workspace_id=$1",
    [id],
  );
  if (!rows.length) return;
  const root = resolve(".data/originals");
  for (const path of rows[0].paths as string[]) {
    if (!inside(root, path))
      throw new Error(
        "Deletion is pending operator review of an invalid original-file path.",
      );
    try {
      await unlink(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT")
        throw new Error(
          "Workspace deletion is pending file cleanup. Retry the connection to finish safely.",
          { cause: e },
        );
    }
  }
  await pool.query("DELETE FROM tend_deletions WHERE workspace_id=$1", [id]);
}
/** Every deletion that was written down and never finished: Tend was stopped
 *  in between, or another program had the file open. Done as it starts. */
export async function finishPendingDeletions() {
  const { rows } = await pool.query<{ workspace_id: string }>(
    "SELECT workspace_id FROM tend_deletions",
  );
  for (const { workspace_id } of rows)
    await finishDeletion(workspace_id).catch((e) =>
      console.error(
        `A deleted file is still on the disk: ${(e as Error).message}`,
      ),
    );
}
export async function deleteWorkspace(id = currentWorkspaceId()) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT id FROM tend_workspaces WHERE id=$1 FOR UPDATE",
      [id],
    );
    const files = await client.query(
      "SELECT path FROM tend_originals WHERE workspace_id=$1",
      [id],
    );
    await client.query(
      "INSERT INTO tend_deletions(workspace_id,paths) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [id, JSON.stringify(files.rows.map((f) => f.path))],
    );
    await client.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  forgetBook(id);
  closeAll(id);
  await finishDeletion(id);
}
/** Writes down that a file goes, with the change that lets it go. What it
 *  returns is for finishDeletion, once that change is saved. */
export async function forgetFile(
  db: Pick<pg.PoolClient, "query">,
  path: string,
) {
  const id = "orphan-" + randomUUID();
  await db.query(
    "INSERT INTO tend_deletions(workspace_id,paths) VALUES($1,$2)",
    [id, JSON.stringify([path])],
  );
  return id;
}
export async function cleanFailedUpload(path: string) {
  await finishDeletion(await forgetFile(pool, path));
}
/**
 * Change the workspace, once, against the version the caller was looking at.
 *
 * What `fn` returns is who did the work, where that was not the owner: an
 * agent whose proposal was approved, or a connected account. It goes with
 * the version of the workbook this change makes.
 */
export async function mutate(
  expected: number,
  fn: (s: State, client: pg.PoolClient) => Promise<Doer | void> | Doer | void,
  id = currentWorkspaceId(),
): Promise<State> {
  return inTurn(id, async () => {
    // What people are typing goes in first, as theirs, and nothing they type
    // from here on is taken until this is done.
    await openIfOwed(id);
    await writeDown(id);
    return change(expected, fn, id);
  });
}
async function change(
  expected: number,
  fn: (s: State, client: pg.PoolClient) => Promise<Doer | void> | Doer | void,
  id: string,
): Promise<State> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT state FROM tend_workspaces WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!rows.length)
      throw new Error("Workspace is unavailable. Reload first.");
    const s: State = rows[0].state;
    if (s.revision !== expected)
      throw new Conflict(
        "This workspace changed. Reload the latest state before applying your edit.",
      );
    const before = beforeChange(s),
      quietSince = s.answersSince;
    delete s.answersSince;
    const editsBefore = s.edits;
    const { doer, told } = await following(async () => {
      const doer = await fn(s, client);
      return {
        doer,
        // Told as what was done to it, if that can be, so that nobody who has
        // it open is given another copy and loses what they could take back.
        told:
          before.workbook &&
          s.importedWorkbook &&
          before.workbook !== s.importedWorkbook &&
          before.book === bookOf(s)
            ? workedOut(before.workbook, s.importedWorkbook, decode)
            : null,
      };
    });
    // Said by an answer, and then it goes on from where that began.
    if (s.answersSince !== undefined)
      s.answersSince = quietSince ?? s.answersSince;
    s.revision++;
    const replaced =
      before.workbook !== s.importedWorkbook || before.book !== bookOf(s);
    let edit: Taken | null = null;
    if (told) {
      s.edits = editsOf({
        edits: editsBefore,
        importedWorkbook: before.workbook,
      });
      if (told.change.diffs.length) {
        edit = arrival(s.edits, told.change, doer ?? null);
        const { seq } = edit;
        s.edits = {
          doc: s.edits.doc,
          seq,
          shifted: edit.shifts.length ? seq : s.edits.shifted,
          arrived: {
            ...s.edits.arrived,
            ...Object.fromEntries(told.sheets.map((name) => [name, seq])),
          },
        };
        await keepEdit(client, id, s.edits.doc, edit);
      }
    } else if (replaced) s.edits = anew();
    const landed = s.sinceHand?.landed.at(-1);
    if (landed?.revision === s.revision) landed.edits = s.edits;
    // Somebody's hand in the workbook, and not merely in what is around it: an
    // answer an agent gave one person must not cost another what they typed.
    if (!(doer && "feed" in doer) && replaced)
      s.sinceHand = { revision: s.revision, landed: [], edits: s.edits };
    s.explanationRevision =
      s.explanationRevision === expected ? null : s.explanationRevision;
    const serialized = JSON.stringify(s);
    if (Buffer.byteLength(serialized) > 16 * 1024 * 1024)
      throw new Error(
        "This workspace has grown past the 16 MB Tend can save in one piece. That change was not saved, and everything before it is as it was.",
      );
    await client.query(
      "UPDATE tend_workspaces SET state=$2,updated_at=now() WHERE id=$1",
      [id, serialized],
    );
    // Nobody named is whoever is asking, and the owner goes without saying.
    const by = guest();
    await keepVersion(
      client,
      id,
      before,
      s,
      doer ?? (by ? { person: by.id, name: by.name } : null),
    );
    await client.query("COMMIT");
    if (edit) arrived(id, s.edits!.doc, edit);
    else if (replaced && !told) forgetBook(id);
    tell(id, { type: "moved", revision: s.revision });
    return s;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Change what the agents remember without moving the workspace version.
 * Memory is not workbook data: a note to Fin must not make an analysis look
 * stale or collide with unsaved sheet edits. The row lock still serializes
 * writers, so no memory change is lost.
 */
export async function updateMemoryState(
  fn: (s: State, client: pg.PoolClient) => Promise<void> | void,
  id = currentWorkspaceId(),
): Promise<State> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT state FROM tend_workspaces WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!rows.length)
      throw new Error("Workspace is unavailable. Reload first.");
    const s: State = rows[0].state;
    await fn(s, client);
    const serialized = JSON.stringify(s);
    if (Buffer.byteLength(serialized) > 16 * 1024 * 1024)
      throw new Error(
        "This workspace has grown past the 16 MB Tend can save in one piece. That change was not saved, and everything before it is as it was.",
      );
    await client.query(
      "UPDATE tend_workspaces SET state=$2,updated_at=now() WHERE id=$1",
      [id, serialized],
    );
    await client.query("COMMIT");
    return withEdits(id, s);
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
