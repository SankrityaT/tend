import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { requestScope, currentWorkspaceId } from "../server/context.js";
import {
  Conflict,
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import {
  INGESTION_RECEIPT_LIMIT,
  INGESTION_LEASE_MS,
  ReceiptCapacityError,
  ReceiptReuseConflict,
  completeReceipt,
  failReceipt,
  getReceipt,
  listReceipts,
  migrateIngestionReceipts,
  renewReceiptLease,
  startReceipt,
  type IngestionReceipt,
  type StartReceiptInput,
} from "../server/ingestion-receipts.js";

const workspaceIds: string[] = [];
before(async () => {
  await migrate();
  await migrateIngestionReceipts();
  await migrateIngestionReceipts();
});
after(async () => {
  for (const id of workspaceIds)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});
function workspace() {
  const id = `ws-ingestion-receipt-test-${randomUUID()}`;
  workspaceIds.push(id);
  return id;
}
function scoped<T>(id: string, run: () => Promise<T>) {
  return requestScope.run(
    { id, userId: "fictional-receipt-owner", sample: false },
    run,
  );
}
function input(overrides: Partial<StartReceiptInput> = {}): StartReceiptInput {
  return {
    requestId: randomUUID(),
    sha256: createHash("sha256")
      .update("Explicitly fictional test file bytes")
      .digest("hex"),
    name: "fictional-workbook.xlsx",
    type: "workbook",
    period: null,
    baseRevision: 0,
    ...overrides,
  };
}
async function original(
  db: PoolClient,
  receipt: IngestionReceipt,
  changes: { name?: string; sha256?: string } = {},
) {
  const id = randomUUID();
  // Metadata-only test row. No actual file or customer content is written.
  await db.query(
    "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,$3,$4,$5,0)",
    [
      id,
      currentWorkspaceId(),
      changes.name ?? receipt.name,
      changes.sha256 ?? receipt.sha256,
      resolve(".data/originals", `receipt-test-no-file-${id}`),
    ],
  );
  return id;
}

test("claim creates its parent, concurrent replays get one operation, and fingerprints cannot be repurposed", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input();
    const claims = await Promise.all(
      Array.from({ length: 12 }, () => startReceipt(request)),
    );
    assert.equal(claims.filter((c) => c.claimed).length, 1);
    assert.equal(new Set(claims.map((c) => c.receipt.id)).size, 1);
    const receipt = claims[0].receipt;
    assert.equal(receipt.status, "processing");
    assert.equal(receipt.finishedAt, null);
    assert.equal(receipt.originalId, null);
    assert.equal(receipt.appliedRevision, null);
    assert.ok(Date.parse(receipt.leaseExpiresAt!) > Date.now());
    assert.equal((await getState()).revision, 0);
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM tend_ingestion_receipts WHERE workspace_id=$1",
          [id],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(INGESTION_LEASE_MS, 120000);
    assert.equal(
      (
        await startReceipt({
          ...request,
          requestId: request.requestId.toUpperCase(),
          sha256: request.sha256.toUpperCase(),
        })
      ).claimed,
      false,
    );
    for (const changed of [
      { sha256: "0".repeat(64) },
      { name: "different-file.xlsx" },
      { type: "records" as const, period: "2026-02" },
      { baseRevision: 1 },
    ])
      await assert.rejects(
        startReceipt({ ...request, ...changed }),
        ReceiptReuseConflict,
      );
    const records = input({ type: "records", period: "2026-02" });
    await startReceipt(records);
    await assert.rejects(
      startReceipt({ ...records, period: "2026-03" }),
      ReceiptReuseConflict,
    );
    assert.equal((await getReceipt(request.requestId))?.id, receipt.id);
  });
});

test("invalid keys and meaning headers are rejected before a workspace or receipt is written", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input();
    for (const invalid of [
      { requestId: "not-a-uuid" },
      { sha256: "not-a-hash" },
      { name: "\0secret" },
      { name: " " },
      { name: "x".repeat(181) },
      { baseRevision: -1 },
      { baseRevision: 0.5 },
      { period: "2026-02" },
      { type: "records" as const, period: null },
      { type: "records" as const, period: "2026-13" },
    ])
      await assert.rejects(startReceipt({ ...request, ...invalid }));
    assert.equal(
      (await pool.query("SELECT id FROM tend_workspaces WHERE id=$1", [id]))
        .rowCount,
      0,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT id FROM tend_ingestion_receipts WHERE workspace_id=$1",
          [id],
        )
      ).rowCount,
      0,
    );
  });
});

test("request IDs and every receipt operation are tenant-scoped", async () => {
  const a = workspace(),
    b = workspace(),
    request = input();
  const first = await scoped(a, () => startReceipt(request));
  const second = await scoped(b, () => startReceipt(request));
  assert.notEqual(first.receipt.id, second.receipt.id);
  const unique = input();
  await scoped(b, () => startReceipt(unique));
  await scoped(a, async () => {
    assert.equal((await getReceipt(request.requestId))?.id, first.receipt.id);
    assert.equal(await getReceipt(unique.requestId), null);
    assert.equal(await renewReceiptLease(second.receipt.id), false);
    assert.equal(
      await failReceipt(second.receipt.id, new Error("foreign failure")),
      null,
    );
    await assert.rejects(
      mutate(0, async (_s, db) => {
        const originalId = await original(db, first.receipt);
        await completeReceipt(db, second.receipt.id, 1, originalId);
      }),
      /no longer active/,
    );
    assert.deepEqual(
      (await listReceipts()).map((r) => r.id),
      [first.receipt.id],
    );
  });
  await scoped(b, async () => {
    assert.equal((await getReceipt(request.requestId))?.status, "processing");
    assert.equal((await listReceipts()).length, 2);
  });
});

test("rollback restores processing and model state; failed keys never silently rerun or retain unsafe errors", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const claimed = await startReceipt(input());
    const before = await getState();
    let originalId = "";
    await assert.rejects(
      mutate(0, async (state, db) => {
        state.rules.owner = "Uncommitted fictional owner";
        originalId = await original(db, claimed.receipt);
        const complete = await completeReceipt(
          db,
          claimed.receipt.id,
          1,
          originalId,
        );
        assert.equal(complete.status, "succeeded");
        throw new Error("Injected transaction failure");
      }),
      /Injected transaction failure/,
    );
    assert.equal((await getState()).revision, 0);
    assert.equal((await getState()).rules.owner, before.rules.owner);
    assert.equal(
      (await getReceipt(claimed.receipt.requestId))?.status,
      "processing",
    );
    assert.equal(
      (
        await pool.query("SELECT id FROM tend_originals WHERE id=$1", [
          originalId,
        ])
      ).rowCount,
      0,
    );
    const failed = await failReceipt(
      claimed.receipt.id,
      new Error(
        "Fake test secret sk-project-DO-NOT-RETAIN and entire cell content",
      ),
    );
    assert.equal(failed?.status, "failed");
    assert.equal(failed?.errorCode, "UPLOAD_FAILED");
    assert.doesNotMatch(
      JSON.stringify(failed),
      /DO-NOT-RETAIN|entire cell content/,
    );
    assert.equal(failed?.leaseExpiresAt, null);
    assert.ok(failed?.finishedAt);
    const replay = await startReceipt(claimed.receipt);
    assert.equal(replay.claimed, false);
    assert.equal(replay.receipt.status, "failed");
    const next = await startReceipt(input());
    assert.equal(next.claimed, true);
    const conflict = await failReceipt(
      next.receipt.id,
      new Conflict("Fake sensitive workbook text"),
    );
    assert.equal(conflict?.errorCode, "WORKSPACE_CHANGED");
    assert.doesNotMatch(JSON.stringify(conflict), /sensitive workbook text/);
  });
});

test("success commits with the model and survives concurrent or late failure and stale-revision replay", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input(),
      claimed = await startReceipt(request);
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let originalId = "";
    const committing = mutate(0, async (state, db) => {
      state.rules.owner = "Committed fictional owner";
      originalId = await original(db, claimed.receipt);
      await completeReceipt(db, claimed.receipt.id, 1, originalId);
      entered();
      await gate;
    });
    await ready;
    const late = failReceipt(
      claimed.receipt.id,
      new Error("Injected response transport failure"),
    );
    release();
    await committing;
    const recorded = await late;
    assert.equal(recorded?.status, "succeeded");
    assert.equal(recorded?.originalId, originalId);
    assert.equal(recorded?.appliedRevision, 1);
    assert.equal(recorded?.error, null);
    assert.equal(recorded?.leaseExpiresAt, null);
    assert.equal((await getState()).revision, 1);
    assert.equal((await getState()).rules.owner, "Committed fictional owner");
    assert.deepEqual(
      await failReceipt(claimed.receipt.id, new Error("Another late failure")),
      recorded,
    );
    const repeated = await startReceipt(request);
    assert.equal(repeated.claimed, false);
    assert.deepEqual(repeated.receipt, recorded);
    await assert.rejects(
      mutate(1, async (_state, db) => {
        await completeReceipt(db, claimed.receipt.id, 2, originalId);
      }),
      /no longer active/,
    );
    assert.equal((await getState()).revision, 1);
  });
});

test("completion rejects wrong revisions and originals before model commit", async () => {
  const id = workspace();
  let foreignOriginal = "";
  await scoped(workspace(), async () => {
    const other = await startReceipt(input());
    await mutate(0, async (_state, db) => {
      foreignOriginal = await original(db, other.receipt);
      await completeReceipt(db, other.receipt.id, 1, foreignOriginal);
    });
  });
  await scoped(id, async () => {
    const claimed = await startReceipt(input());
    for (const variant of [
      "revision",
      "filename",
      "fingerprint",
      "missing",
      "foreign",
    ] as const) {
      await assert.rejects(
        mutate(0, async (state, db) => {
          state.rules.owner = "Must not commit";
          const source =
            variant === "foreign"
              ? foreignOriginal
              : variant === "missing"
                ? randomUUID()
                : await original(
                    db,
                    claimed.receipt,
                    variant === "filename"
                      ? { name: "wrong.xlsx" }
                      : variant === "fingerprint"
                        ? { sha256: "0".repeat(64) }
                        : {},
                  );
          await completeReceipt(
            db,
            claimed.receipt.id,
            variant === "revision" ? 2 : 1,
            source,
          );
        }),
        Conflict,
      );
    }
    assert.equal((await getState()).revision, 0);
    assert.equal(
      (await getReceipt(claimed.receipt.requestId))?.status,
      "processing",
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM tend_originals WHERE workspace_id=$1",
          [id],
        )
      ).rows[0].n,
      0,
    );
  });
});

test("unexpired active leases survive old start times; expired work is interrupted and fenced from completion", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input(),
      claimed = await startReceipt(request);
    await pool.query(
      "UPDATE tend_ingestion_receipts SET started_at=clock_timestamp()-interval '5 minutes',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE workspace_id=$1 AND id=$2",
      [id, claimed.receipt.id],
    );
    assert.equal((await getReceipt(request.requestId))?.status, "processing");
    assert.equal(await renewReceiptLease(claimed.receipt.id), true);
    const renewed = await getReceipt(request.requestId);
    assert.ok(Date.parse(renewed!.leaseExpiresAt!) > Date.now() + 110000);
    await pool.query(
      "UPDATE tend_ingestion_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE workspace_id=$1 AND id=$2",
      [id, claimed.receipt.id],
    );
    assert.equal(await renewReceiptLease(claimed.receipt.id), false);
    const interrupted = (await listReceipts())[0];
    assert.equal(interrupted.status, "interrupted");
    assert.equal(interrupted.errorCode, "INTERRUPTED");
    assert.equal(interrupted.leaseExpiresAt, null);
    assert.ok(interrupted.finishedAt);
    await assert.rejects(
      mutate(0, async (_state, db) => {
        const source = await original(db, claimed.receipt);
        await completeReceipt(db, claimed.receipt.id, 1, source);
      }),
      /no longer active/,
    );
    assert.deepEqual(
      await failReceipt(claimed.receipt.id, new Error("Late error")),
      interrupted,
    );
    assert.equal((await startReceipt(request)).claimed, false);
    assert.equal((await getState()).revision, 0);
    assert.equal((await startReceipt(input())).claimed, true);
    const expiresOnFailure = await startReceipt(input());
    await pool.query(
      "UPDATE tend_ingestion_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE workspace_id=$1 AND id=$2",
      [id, expiresOnFailure.receipt.id],
    );
    const lateFailure = await failReceipt(
      expiresOnFailure.receipt.id,
      new Error("Late parsing failure"),
    );
    assert.equal(lateFailure?.status, "interrupted");
    assert.equal(lateFailure?.errorCode, "INTERRUPTED");
  });
});

test("100-record capacity is atomic per tenant, retains successful history, and lists only the most recent20", async () => {
  const id = workspace();
  await scoped(id, async () => {
    assert.equal(INGESTION_RECEIPT_LIMIT, 100);
    const first = await startReceipt(input());
    await mutate(0, async (_state, db) => {
      const source = await original(db, first.receipt);
      await completeReceipt(db, first.receipt.id, 1, source);
    });
    for (let index = 0; index < 98; index++) {
      const next = await startReceipt(
        input({ baseRevision: 1, name: `fictional-${index}.xlsx` }),
      );
      await failReceipt(next.receipt.id, new Error("Fictional import failed"));
    }
    const last = await Promise.allSettled([
      startReceipt(input({ baseRevision: 1 })),
      startReceipt(input({ baseRevision: 1 })),
    ]);
    assert.equal(
      last.filter((result) => result.status === "fulfilled").length,
      1,
    );
    const rejected = last.find((result) => result.status === "rejected");
    assert.ok(
      rejected?.status === "rejected" &&
        rejected.reason instanceof ReceiptCapacityError,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM tend_ingestion_receipts WHERE workspace_id=$1",
          [id],
        )
      ).rows[0].n,
      100,
    );
    const latest = await listReceipts();
    assert.equal(latest.length, 20);
    assert.equal(latest[0].status, "processing");
    assert.ok(
      latest.every(
        (r, index) => index === 0 || r.startedAt <= latest[index - 1].startedAt,
      ),
    );
    assert.equal(
      (await getReceipt(first.receipt.requestId))?.status,
      "succeeded",
    );
    assert.equal((await startReceipt(first.receipt)).claimed, false);
  });
  await scoped(workspace(), async () =>
    assert.equal((await startReceipt(input())).claimed, true),
  );
});

test("workspace deletion cascades receipts and read-only history lookup does not recreate it", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input(),
      claimed = await startReceipt(request);
    await mutate(0, async (_state, db) => {
      const source = await original(db, claimed.receipt);
      await completeReceipt(db, claimed.receipt.id, 1, source);
    });
    await deleteWorkspace();
    assert.equal(
      (
        await pool.query(
          "SELECT id FROM tend_ingestion_receipts WHERE workspace_id=$1",
          [id],
        )
      ).rowCount,
      0,
    );
    assert.deepEqual(await listReceipts(), []);
    assert.equal(await getReceipt(request.requestId), null);
    assert.equal(
      (await pool.query("SELECT id FROM tend_workspaces WHERE id=$1", [id]))
        .rowCount,
      0,
    );
  });
});

test("expiry checks do not block on an active transaction and interrupt once its lock is released", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const request = input(),
      claimed = await startReceipt(request);
    await pool.query(
      "UPDATE tend_ingestion_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE workspace_id=$1 AND id=$2",
      [id, claimed.receipt.id],
    );
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query(
        "SELECT id FROM tend_ingestion_receipts WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
        [id, claimed.receipt.id],
      );
      const visible = await Promise.race([
        listReceipts(),
        delay(2000).then(() => {
          throw new Error("History lookup blocked on an active transaction");
        }),
      ]);
      assert.equal(visible[0].status, "processing");
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
    assert.equal((await getReceipt(request.requestId))?.status, "interrupted");
  });
});

test("database constraints cannot accept NULL period or applied revision as a successful CHECK", async () => {
  const id = workspace();
  await scoped(id, async () => {
    const records = await startReceipt(
      input({ type: "records", period: "2026-02" }),
    );
    await assert.rejects(
      pool.query(
        "UPDATE tend_ingestion_receipts SET period=NULL WHERE workspace_id=$1 AND id=$2",
        [id, records.receipt.id],
      ),
      /tend_receipt_period_present/,
    );
    await mutate(0, async (_state, db) => {
      const source = await original(db, records.receipt);
      await completeReceipt(db, records.receipt.id, 1, source);
    });
    await assert.rejects(
      pool.query(
        "UPDATE tend_ingestion_receipts SET applied_revision=NULL WHERE workspace_id=$1 AND id=$2",
        [id, records.receipt.id],
      ),
      /tend_receipt_success_revision_present/,
    );
    assert.equal(
      (await getReceipt(records.receipt.requestId))?.appliedRevision,
      1,
    );
  });
});
