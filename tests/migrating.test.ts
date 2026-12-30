import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { migrate, migrating, pool } from "../server/store.js";
import { migrateRuns } from "../server/runs.js";
import { migrateConnections } from "../server/connections.js";
import { migrateHeld } from "../server/held.js";

/**
 * Schema changes hold one another off.
 *
 * Almost every table in here points at tend_workspaces, and pointing at
 * a table takes a lock on it. When each module guarded its own migration
 * with its own lock, two servers starting a second apart could each be
 * holding the table the other was waiting for, and Postgres would break
 * the tie by killing one of them. A server that fails to start during a
 * deploy is expensive to understand, so it is worth a test that the one
 * lock is really one lock.
 */

after(async () => {
  await pool.end();
});

test("every migration can run at the same moment as every other", async () => {
  // All four at once, from four connections, which is what a deploy of
  // several servers looks like from the database's side.
  await Promise.all([
    migrate(),
    migrateRuns(),
    migrateConnections(),
    migrateHeld(),
  ]);
  // Again, because a migration that only works on an empty database is
  // a migration that works once.
  await Promise.all([
    migrate(),
    migrateHeld(),
    migrateConnections(),
    migrateRuns(),
  ]);
  const { rows } = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'tend_%'",
  );
  const there = new Set(rows.map((row) => row.table_name));
  for (const name of [
    "tend_workspaces",
    "tend_connections",
    "tend_held",
    "tend_runs",
    "tend_ingestion_receipts",
  ])
    assert.ok(there.has(name), `${name} was created`);
});

test("a schema change waits for the one already running", async () => {
  await migrate();
  const holder = await pool.connect();
  let finished = false;
  try {
    await holder.query("BEGIN");
    // The same lock every migration takes, held by somebody else.
    await holder.query("SELECT pg_advisory_xact_lock(1793406208)");
    const waiting = migrating(async (db) => {
      await db.query("SELECT 1");
    }).then(() => {
      finished = true;
    });
    // Long enough that a migration which was not waiting would be done.
    await new Promise((go) => setTimeout(go, 250));
    assert.equal(finished, false, "it is still waiting its turn");
    await holder.query("COMMIT");
    await waiting;
    assert.equal(finished, true, "and goes through once the lock is free");
  } finally {
    holder.release();
  }
});

test("a migration gives way to somebody's request rather than killing it", async () => {
  await migrating(async (db) => {
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_test_yield(id text PRIMARY KEY)",
    );
  });
  const traffic = await pool.connect();
  let done = false;
  let failed: unknown = null;
  try {
    // An ordinary request, mid-transaction, holding the table.
    await traffic.query("BEGIN");
    await traffic.query("INSERT INTO tend_test_yield(id) VALUES('one')");
    const waiting = migrating(async (db) => {
      await db.query(
        "ALTER TABLE tend_test_yield ADD COLUMN IF NOT EXISTS two text",
      );
    }).then(
      () => {
        done = true;
      },
      (e) => {
        failed = e;
      },
    );
    // Long enough for it to have wanted the table twice and let go twice.
    await delay(1600);
    assert.equal(done, false, "it has not taken the table");
    assert.equal(failed, null, "and it has not given up on the change");
    await traffic.query("COMMIT");
    await waiting;
    assert.equal(done, true, "it goes through once the request is finished");
    assert.equal(failed, null);
  } finally {
    traffic.release();
    await pool.query("DROP TABLE IF EXISTS tend_test_yield");
  }
});

test("a schema change that fails leaves nothing half done", async () => {
  await migrate();
  await assert.rejects(
    migrating(async (db) => {
      await db.query(
        "CREATE TABLE tend_test_halfway(id text PRIMARY KEY, one text)",
      );
      await db.query("THIS IS NOT SQL");
    }),
  );
  const { rows } = await pool.query(
    "SELECT 1 FROM information_schema.tables WHERE table_name='tend_test_halfway'",
  );
  assert.equal(rows.length, 0, "the table it got as far as is gone too");
  // And the lock it was holding went with the transaction, which is
  // shown by the next change going straight through rather than by
  // reading the lock table: every other test file is migrating too.
  let after = false;
  await migrating(async (db) => {
    await db.query("SELECT 1");
    after = true;
  });
  assert.equal(after, true, "and the lock is not stuck on");
});
