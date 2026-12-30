import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  getState,
  mutate,
  pool,
  migrate,
  Conflict,
  archiveWorkspace,
} from "../server/store.js";
const ids: string[] = [];
after(async () => {
  for (const id of ids)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});
test("PostgreSQL rejects competing stale saves and rolls back failed mutations", async () => {
  await migrate();
  const id = "test-" + randomUUID();
  ids.push(id);
  const s = await getState(id);
  const results = await Promise.allSettled([
    mutate(
      s.revision,
      (s) => {
        s.rules.owner = "First";
      },
      id,
    ),
    mutate(
      s.revision,
      (s) => {
        s.rules.owner = "Second";
      },
      id,
    ),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const failure = results.find(
    (r) => r.status === "rejected",
  ) as PromiseRejectedResult;
  assert.ok(failure.reason instanceof Conflict);
  const before = await getState(id);
  await assert.rejects(
    mutate(
      before.revision,
      (s) => {
        s.period = "2099-12";
        throw new Error("abort");
      },
      id,
    ),
    /abort/,
  );
  const after = await getState(id);
  assert.equal(after.period, before.period);
  assert.equal(after.revision, before.revision);
});
test("database snapshots retain confirmed context on a fresh read", async () => {
  const id = "test-" + randomUUID();
  ids.push(id);
  const s = await getState(id);
  await mutate(
    s.revision,
    (s) => {
      s.rules.confirmed = true;
      s.rules.mappings["Alias"] = { vendor: "Frame & Co", code: "200" };
    },
    id,
  );
  const restored = await getState(id);
  assert.equal(restored.rules.confirmed, true);
  assert.equal(restored.rules.mappings.Alias.code, "200");
});

test("archive-count capacity rejects replacement atomically and retains the current saved copy", async () => {
  const id = "test-archive-" + randomUUID();
  ids.push(id);
  const original = await getState(id);
  const saved = await mutate(
    original.revision,
    async (s, client) => {
      s.importedWorkbook = s.workbook;
      s.importedName = "Current fictional working copy.xlsx";
      s.importedAt = "2026-01-01T00:00:00Z";
      for (let i = 0; i < 30; i++)
        await archiveWorkspace(client, s, "independent", id);
    },
    id,
  );
  await assert.rejects(
    mutate(
      saved.revision,
      async (s, client) => {
        await archiveWorkspace(client, s, "independent", id);
        s.importedName = "Must not replace";
      },
      id,
    ),
    /archive capacity/,
  );
  const restored = await getState(id);
  assert.equal(restored.revision, saved.revision);
  assert.equal(restored.importedName, saved.importedName);
  assert.equal(restored.importedWorkbook, saved.importedWorkbook);
  const copies = await pool.query(
    "SELECT state,size_bytes FROM tend_workbook_archives WHERE workspace_id=$1",
    [id],
  );
  assert.equal(copies.rows.length, 30);
  assert.ok(
    copies.rows.every(
      (r) =>
        Number(r.size_bytes) > 0 && r.state.workbook === saved.importedWorkbook,
    ),
  );
});

test("tracked archive byte capacity blocks growth without deleting retained copies", async () => {
  const id = "test-archive-bytes-" + randomUUID();
  ids.push(id);
  const original = await getState(id);
  const saved = await mutate(
    original.revision,
    async (s, client) => {
      s.importedWorkbook = s.workbook;
      s.importedName = "Fictional byte-budget fixture";
      await archiveWorkspace(client, s, "independent", id);
    },
    id,
  );
  // Exercise the tracked-usage branch without allocating128MB of synthetic data.
  await pool.query(
    "UPDATE tend_workbook_archives SET size_bytes=$2 WHERE workspace_id=$1",
    [id, 128 * 1024 * 1024],
  );
  await assert.rejects(
    mutate(
      saved.revision,
      (s, client) =>
        archiveWorkspace(client, s, "independent", id).then(() => {}),
      id,
    ),
    /archive capacity/,
  );
  assert.equal((await getState(id)).revision, saved.revision);
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM tend_workbook_archives WHERE workspace_id=$1",
        [id],
      )
    ).rows[0].n,
    1,
  );
});
