import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { currentWorkspaceId } from "./context.js";
import { Conflict, getState, migrating, pool } from "./store.js";

export const INGESTION_RECEIPT_LIMIT = 100;
export const INGESTION_LEASE_MS = 120_000;
export type IngestionType = "workbook" | "records";
export type IngestionStatus =
  "processing" | "succeeded" | "failed" | "interrupted";
export type StartReceiptInput = {
  requestId: string;
  sha256: string;
  name: string;
  type: IngestionType;
  period: string | null;
  baseRevision: number;
};
export type IngestionReceipt = StartReceiptInput & {
  id: string;
  status: IngestionStatus;
  originalId: string | null;
  appliedRevision: number | null;
  error: string | null;
  errorCode: "WORKSPACE_CHANGED" | "UPLOAD_FAILED" | "INTERRUPTED" | null;
  startedAt: string;
  finishedAt: string | null;
  leaseExpiresAt: string | null;
};
type ReceiptRow = {
  id: string;
  request_id: string;
  sha256: string;
  name: string;
  import_type: IngestionType;
  period: string | null;
  base_revision: number;
  status: IngestionStatus;
  original_id: string | null;
  applied_revision: number | null;
  safe_error: string | null;
  error_code: IngestionReceipt["errorCode"];
  started_at: Date;
  finished_at: Date | null;
  lease_expires_at: Date | null;
};
export class ReceiptReuseConflict extends Conflict {}
export class ReceiptCapacityError extends Error {}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const interruptedMessage =
  "This upload was interrupted before a completed update was recorded. Reload before starting a new attempt.";
const columns =
  "id,request_id,sha256,name,import_type,period,base_revision,status,original_id,applied_revision,safe_error,error_code,started_at,finished_at,lease_expires_at";

function validateId(value: string) {
  if (typeof value !== "string" || !uuid.test(value))
    throw new Error("An upload request identifier must be a UUID.");
  return value.toLowerCase();
}
function validateInput(input: StartReceiptInput): StartReceiptInput {
  const requestId = validateId(input.requestId);
  if (typeof input.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(input.sha256))
    throw new Error("A valid SHA-256 file fingerprint is required.");
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 180 ||
    [...input.name].some((character) => {
      const point = character.codePointAt(0)!;
      return point < 32 || point === 127;
    })
  )
    throw new Error(
      "An upload filename must contain 1 to 180 printable characters.",
    );
  if (input.type !== "workbook" && input.type !== "records")
    throw new Error("Choose a supported upload type.");
  if (input.type === "workbook" && input.period !== null)
    throw new Error("Workbook uploads do not take a reporting period.");
  if (
    input.type === "records" &&
    (typeof input.period !== "string" ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period))
  )
    throw new Error("Record uploads require a YYYY-MM reporting period.");
  if (
    !Number.isSafeInteger(input.baseRevision) ||
    input.baseRevision < 0 ||
    input.baseRevision > 2_147_483_646
  )
    throw new Error("A valid base workspace revision is required.");
  return { ...input, requestId, sha256: input.sha256.toLowerCase() };
}
function receipt(row: ReceiptRow): IngestionReceipt {
  return {
    id: row.id,
    requestId: row.request_id,
    sha256: row.sha256,
    name: row.name,
    type: row.import_type,
    period: row.period,
    baseRevision: row.base_revision,
    status: row.status,
    originalId: row.original_id,
    appliedRevision: row.applied_revision,
    error: row.safe_error,
    errorCode: row.error_code,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    leaseExpiresAt: row.lease_expires_at?.toISOString() ?? null,
  };
}
function matches(row: ReceiptRow, input: StartReceiptInput) {
  return (
    row.sha256 === input.sha256 &&
    row.name === input.name &&
    row.import_type === input.type &&
    row.period === input.period &&
    row.base_revision === input.baseRevision
  );
}

/** Run once at server startup, after the existing store migration. */
export async function migrateIngestionReceipts() {
  await migrating(async (db) => {
    await db.query(`CREATE TABLE IF NOT EXISTS tend_ingestion_receipts (
      id uuid PRIMARY KEY,
      workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
      request_id uuid NOT NULL,
      sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 180),
      import_type text NOT NULL CHECK (import_type IN ('workbook','records')),
      period text,
      base_revision integer NOT NULL CHECK (base_revision >= 0),
      status text NOT NULL CHECK (status IN ('processing','succeeded','failed','interrupted')),
      original_id uuid,
      applied_revision integer,
      safe_error text CHECK (char_length(safe_error) <= 256),
      error_code text CHECK (error_code IN ('WORKSPACE_CHANGED','UPLOAD_FAILED','INTERRUPTED')),
      started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      finished_at timestamptz,
      lease_expires_at timestamptz,
      UNIQUE(workspace_id,request_id),
      CHECK ((import_type='workbook' AND period IS NULL) OR (import_type='records' AND period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')),
      CHECK ((status='processing' AND finished_at IS NULL AND lease_expires_at IS NOT NULL) OR (status<>'processing' AND finished_at IS NOT NULL AND lease_expires_at IS NULL)),
      CHECK ((status='succeeded' AND original_id IS NOT NULL AND applied_revision=base_revision+1 AND safe_error IS NULL AND error_code IS NULL) OR (status<>'succeeded' AND original_id IS NULL AND applied_revision IS NULL)),
      CHECK ((status IN ('failed','interrupted') AND safe_error IS NOT NULL AND error_code IS NOT NULL) OR status IN ('processing','succeeded'))
    )`);
    await db.query(
      "CREATE INDEX IF NOT EXISTS tend_ingestion_receipts_recent ON tend_ingestion_receipts(workspace_id,started_at DESC,id DESC)",
    );
    // PostgreSQL CHECK accepts NULL. Keep these explicit presence checks on
    // installations which already created the initial table definition too.
    await db.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='tend_ingestion_receipts'::regclass AND conname='tend_receipt_period_present') THEN
        ALTER TABLE tend_ingestion_receipts ADD CONSTRAINT tend_receipt_period_present CHECK (import_type<>'records' OR period IS NOT NULL);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='tend_ingestion_receipts'::regclass AND conname='tend_receipt_success_revision_present') THEN
        ALTER TABLE tend_ingestion_receipts ADD CONSTRAINT tend_receipt_success_revision_present CHECK (status<>'succeeded' OR applied_revision IS NOT NULL);
      END IF;
    END $$`);
  });
}

async function expireStale(
  workspace: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  await db.query(
    `WITH stale AS (
      SELECT id FROM tend_ingestion_receipts
      WHERE workspace_id=$1 AND status='processing' AND lease_expires_at<=clock_timestamp()
      FOR UPDATE SKIP LOCKED
    ) UPDATE tend_ingestion_receipts AS receipt SET status='interrupted',safe_error=$2,error_code='INTERRUPTED',finished_at=clock_timestamp(),lease_expires_at=NULL
    FROM stale WHERE receipt.workspace_id=$1 AND receipt.id=stale.id AND receipt.status='processing'`,
    [workspace, interruptedMessage],
  );
}

/** Only claimed:true may start parsing or preservation. All replay statuses,
 * including failed/interrupted, are read-only; use a new key after reloading. */
export async function startReceipt(
  input: StartReceiptInput,
): Promise<{ claimed: boolean; receipt: IngestionReceipt }> {
  const valid = validateInput(input);
  const workspace = currentWorkspaceId();
  await getState(workspace);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // This existing parent row serializes same-tenant claim/capacity checks and
    // prevents a concurrent workspace deletion from leaving an orphan receipt.
    const parent = await db.query(
      "SELECT id FROM tend_workspaces WHERE id=$1 FOR UPDATE",
      [workspace],
    );
    if (!parent.rowCount)
      throw new Conflict("Workspace is unavailable. Reload before uploading.");
    await expireStale(workspace, db);
    const previous = await db.query<ReceiptRow>(
      `SELECT ${columns} FROM tend_ingestion_receipts WHERE workspace_id=$1 AND request_id=$2`,
      [workspace, valid.requestId],
    );
    if (previous.rows.length) {
      if (!matches(previous.rows[0], valid))
        throw new ReceiptReuseConflict(
          "This upload request identifier was already used for different file contents or settings. Reload and start a new attempt.",
        );
      await db.query("COMMIT");
      return { claimed: false, receipt: receipt(previous.rows[0]) };
    }
    const usage = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM tend_ingestion_receipts WHERE workspace_id=$1",
      [workspace],
    );
    if (usage.rows[0].n >= INGESTION_RECEIPT_LIMIT) {
      // The list is there to say how the last ones went. What is a month old
      // and off the end of it makes room, or the hundredth file somebody
      // brought in would be the last one they ever could.
      const { rowCount } = await db.query(
        `DELETE FROM tend_ingestion_receipts WHERE workspace_id=$1 AND status<>'processing' AND started_at<clock_timestamp()-interval '30 days'
        AND id NOT IN (SELECT id FROM tend_ingestion_receipts WHERE workspace_id=$1 ORDER BY started_at DESC,id DESC LIMIT 20)`,
        [workspace],
      );
      if (!rowCount)
        throw new ReceiptCapacityError(
          `Tend takes ${INGESTION_RECEIPT_LIMIT} files a month, and that many have been brought in already. This one was not.`,
        );
    }
    const inserted = await db.query<ReceiptRow>(
      `INSERT INTO tend_ingestion_receipts(id,workspace_id,request_id,sha256,name,import_type,period,base_revision,status,lease_expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'processing',clock_timestamp()+$9::integer*interval '1 millisecond') RETURNING ${columns}`,
      [
        randomUUID(),
        workspace,
        valid.requestId,
        valid.sha256,
        valid.name,
        valid.type,
        valid.period,
        valid.baseRevision,
        INGESTION_LEASE_MS,
      ],
    );
    await db.query("COMMIT");
    return { claimed: true, receipt: receipt(inserted.rows[0]) };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

/** Renew only the operation this process claimed. A lease cannot be revived
 * after expiration. Stop the heartbeat when completion/failure finishes. */
export async function renewReceiptLease(id: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE tend_ingestion_receipts SET lease_expires_at=clock_timestamp()+$3::integer*interval '1 millisecond'
    WHERE workspace_id=$1 AND id=$2 AND status='processing' AND lease_expires_at>clock_timestamp()`,
    [currentWorkspaceId(), validateId(id), INGESTION_LEASE_MS],
  );
  return result.rowCount === 1;
}

/** Must run on mutate's client, after preserving the original and before that
 * transaction commits. Never use a separate pool query to record success. */
export async function completeReceipt(
  db: PoolClient,
  id: string,
  appliedRevision: number,
  originalId: string,
): Promise<IngestionReceipt> {
  const workspace = currentWorkspaceId();
  const receiptId = validateId(id);
  const sourceId = validateId(originalId);
  if (!Number.isSafeInteger(appliedRevision) || appliedRevision < 1)
    throw new Conflict("The upload completion revision is invalid.");
  const selected = await db.query<ReceiptRow>(
    `SELECT ${columns},lease_expires_at>clock_timestamp() AS active FROM tend_ingestion_receipts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`,
    [workspace, receiptId],
  );
  const row = selected.rows[0] as
    (ReceiptRow & { active: boolean }) | undefined;
  if (!row || row.status !== "processing" || !row.active)
    throw new Conflict(
      "This upload is no longer active. Reload before starting a new attempt.",
    );
  if (appliedRevision !== row.base_revision + 1)
    throw new Conflict(
      "The upload completion does not match its base workspace revision.",
    );
  const original = await db.query<{ name: string; sha256: string }>(
    "SELECT name,sha256 FROM tend_originals WHERE workspace_id=$1 AND id=$2",
    [workspace, sourceId],
  );
  if (
    !original.rows.length ||
    original.rows[0].name !== row.name ||
    original.rows[0].sha256 !== row.sha256
  )
    throw new Conflict(
      "The preserved original does not match this upload receipt.",
    );
  const done = await db.query<ReceiptRow>(
    `UPDATE tend_ingestion_receipts SET status='succeeded',original_id=$3,applied_revision=$4,finished_at=clock_timestamp(),lease_expires_at=NULL,safe_error=NULL,error_code=NULL
    WHERE workspace_id=$1 AND id=$2 AND status='processing' AND lease_expires_at>clock_timestamp() RETURNING ${columns}`,
    [workspace, receiptId, sourceId, appliedRevision],
  );
  if (!done.rows.length)
    throw new Conflict(
      "This upload’s lease expired before completion. Reload before retrying.",
    );
  return receipt(done.rows[0]);
}

/** A late network/cleanup error can never rewrite an already committed success.
 * Do not persist arbitrary exception messages: parsers may include cell data. */
export async function failReceipt(
  id: string,
  error: unknown,
): Promise<IngestionReceipt | null> {
  const workspace = currentWorkspaceId(),
    receiptId = validateId(id);
  const changed = error instanceof Conflict;
  const safeError = changed
    ? "The workspace changed before this upload could finish. Reload before starting a new attempt."
    : "This upload could not be completed. Reload before starting a new attempt.";
  await pool.query(
    `WITH stamp AS MATERIALIZED (SELECT clock_timestamp() AS at) UPDATE tend_ingestion_receipts SET
    status=CASE WHEN lease_expires_at>stamp.at THEN 'failed' ELSE 'interrupted' END,
    safe_error=CASE WHEN lease_expires_at>stamp.at THEN $3 ELSE $5 END,
    error_code=CASE WHEN lease_expires_at>stamp.at THEN $4 ELSE 'INTERRUPTED' END,
    finished_at=clock_timestamp(),lease_expires_at=NULL
    FROM stamp WHERE workspace_id=$1 AND id=$2 AND status='processing'`,
    [
      workspace,
      receiptId,
      safeError,
      changed ? "WORKSPACE_CHANGED" : "UPLOAD_FAILED",
      interruptedMessage,
    ],
  );
  const found = await pool.query<ReceiptRow>(
    `SELECT ${columns} FROM tend_ingestion_receipts WHERE workspace_id=$1 AND id=$2`,
    [workspace, receiptId],
  );
  return found.rows[0] ? receipt(found.rows[0]) : null;
}

/** Request keys, not receipt IDs, are the idempotent HTTP lookup identity. */
export async function getReceipt(
  requestId: string,
): Promise<IngestionReceipt | null> {
  const key = validateId(requestId),
    workspace = currentWorkspaceId();
  await expireStale(workspace);
  const found = await pool.query<ReceiptRow>(
    `SELECT ${columns} FROM tend_ingestion_receipts WHERE workspace_id=$1 AND request_id=$2`,
    [workspace, key],
  );
  return found.rows[0] ? receipt(found.rows[0]) : null;
}
export async function listReceipts(): Promise<IngestionReceipt[]> {
  const workspace = currentWorkspaceId();
  await expireStale(workspace);
  const found = await pool.query<ReceiptRow>(
    `SELECT ${columns} FROM tend_ingestion_receipts WHERE workspace_id=$1 ORDER BY started_at DESC,id DESC LIMIT 20`,
    [workspace],
  );
  // A file deleted since is not offered: the link would go nowhere.
  const wanted = found.rows.map((row) => row.original_id).filter(Boolean);
  const kept = wanted.length
    ? await pool.query<{ id: string }>(
        "SELECT id FROM tend_originals WHERE workspace_id=$1 AND id=ANY($2)",
        [workspace, wanted],
      )
    : { rows: [] };
  const here = new Set(kept.rows.map((row) => row.id));
  return found.rows.map((row) =>
    receipt({
      ...row,
      original_id:
        row.original_id && here.has(row.original_id) ? row.original_id : null,
    }),
  );
}
