import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test, { after, before } from "node:test";
import { requestScope } from "../server/context.js";
import { createWorkbook } from "../server/create-workbook.js";
import { event } from "../server/domain.js";
import { letGoOfFile, letGoOfWorkbook } from "../server/let-go.js";
import { decode, encode } from "../server/calculation.js";
import {
  archiveWorkspace,
  Conflict,
  deleteWorkspace,
  finishPendingDeletions,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import { listVersions } from "../server/versions.js";

/**
 * Deleting for good is the one thing here with no way back, so what is
 * tested is mostly what it does not take with it.
 */

before(() => migrate());
after(() => pool.end());

async function inWorkspace(fn: (id: string) => Promise<void>) {
  const id = `ws-let-go-${randomUUID()}`;
  await requestScope.run({ id, userId: id, sample: false }, async () => {
    try {
      await getState();
      await fn(id);
    } finally {
      await deleteWorkspace(id);
    }
  });
}
const now = async () => (await getState()).revision;
const start = async (name: string) =>
  mutate(await now(), (s, db) => createWorkbook(s, db, name));
const type = async (value: string) =>
  mutate(await now(), (s) => {
    const m = decode(s.importedWorkbook!);
    try {
      m.setUserInput(0, 1, 1, value);
      m.evaluate();
      s.importedWorkbook = encode(m);
    } finally {
      m.free();
    }
    event(s, "Saved independent workbook edits");
  });
const kept = async (id: string) =>
  (
    await pool.query<{ id: string; name: string }>(
      "SELECT id,state->>'archivedName' AS name FROM tend_workbook_archives WHERE workspace_id=$1 ORDER BY created_at",
      [id],
    )
  ).rows;
const books = async (id: string) =>
  (
    await pool.query<{ n: number }>(
      "SELECT count(DISTINCT book)::int AS n FROM tend_versions WHERE workspace_id=$1",
      [id],
    )
  ).rows[0].n;
async function file(id: string, name: string) {
  const file = randomUUID(),
    folder = resolve(".data/originals"),
    path = resolve(folder, file);
  await mkdir(folder, { recursive: true });
  await writeFile(path, "fictional");
  await pool.query(
    "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,$3,$4,$5,9)",
    [file, id, name, "0".repeat(64), path],
  );
  return { id: file, path };
}
const there = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

test("a saved workbook goes with its versions, and nothing else does", async () => {
  await inWorkspace(async (id) => {
    await start("October");
    await type("october");
    await start("November");
    await type("november");
    const [october] = await kept(id);
    assert.equal(october.name, "October");
    assert.equal(await books(id), 2);
    const before = await getState();

    const after = await letGoOfWorkbook(october.id);
    assert.deepEqual(await kept(id), []);
    assert.equal(await books(id), 1, "its versions went with it");
    assert.equal(after.importedWorkbook, before.importedWorkbook);
    assert.equal(after.revision, before.revision, "nothing open went stale");
    assert.match(after.activity[0].action, /^Deleted October for good$/);
    // The one still open has every version it had.
    assert.ok((await listVersions(pool, id, after)).length >= 2);
    await assert.rejects(letGoOfWorkbook(october.id), /not here any more/);
  });
});

test("versions stay while the same workbook is still there somewhere", async () => {
  await inWorkspace(async (id) => {
    await start("Wages");
    await type("one");
    // Put away as it was, while the same workbook goes on being used.
    await mutate(await now(), async (s, db) => {
      await archiveWorkspace(db, s, "independent");
    });
    const [copy] = await kept(id);
    const before = (await listVersions(pool, id, await getState())).length;
    assert.ok(before >= 2);
    await letGoOfWorkbook(copy.id);
    const list = await listVersions(pool, id, await getState());
    assert.equal(list.length, before, "the open workbook keeps its history");
  });
});

test("a file goes from the list and from the disk", async () => {
  await inWorkspace(async (id) => {
    const one = await file(id, "bank.csv");
    assert.equal(await there(one.path), true);
    const state = await letGoOfFile(one.id);
    assert.equal(await there(one.path), false);
    assert.equal(
      (
        await pool.query("SELECT 1 FROM tend_originals WHERE workspace_id=$1", [
          id,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM tend_deletions WHERE paths::text LIKE '%' || $1 || '%'",
          [one.id],
        )
      ).rowCount,
      0,
      "nothing is left waiting to be cleaned up",
    );
    assert.match(state.activity[0].action, /bank\.csv for good/);
  });
});

test("a file something still rests on is kept, and says what", async () => {
  await inWorkspace(async (id) => {
    const one = await file(id, "books.xlsx");
    await start("Books");
    await mutate(await now(), (s) => {
      s.independentOrigin = "imported";
      s.importedAt = "2026-10-01T09:00:00.000Z";
      s.importedOriginalId = one.id;
    });
    await assert.rejects(
      letGoOfFile(one.id),
      (error: Error) =>
        error instanceof Conflict &&
        /workbook you have open/.test(error.message),
    );
    // Put away, it is the saved copy that needs it.
    await start("Another");
    const [copy] = await kept(id);
    await assert.rejects(letGoOfFile(one.id), /Books came from this file/);
    assert.equal(await there(one.path), true);
    await letGoOfWorkbook(copy.id);
    await letGoOfFile(one.id);
    assert.equal(await there(one.path), false);
  });
});

test("nobody can delete what is in somebody else's workspace", async () => {
  let theirs = { id: "", path: "" };
  await inWorkspace(async (other) => {
    theirs = await file(other, "private.csv");
    await inWorkspace(async () => {
      await assert.rejects(letGoOfFile(theirs.id), /not here any more/);
    });
    assert.equal(await there(theirs.path), true);
  });
});

test("the file a cost record came from is kept, in this workbook and in one put away", async () => {
  await inWorkspace(async (id) => {
    const one = await file(id, "february.csv");
    // A record remembers the file it was read from, and its evidence opens it.
    await mutate(await now(), (s) => {
      s.pending = [
        { ...structuredClone(s.pending[0]), sourceId: one.id },
        ...s.pending.slice(1),
      ];
    });
    await assert.rejects(
      letGoOfFile(one.id),
      (e) => e instanceof Conflict && /february\.csv/.test(e.message),
    );
    await mutate(await now(), async (s, db) => {
      await archiveWorkspace(db, s, "project");
      s.pending = [];
    });
    await assert.rejects(
      letGoOfFile(one.id),
      (e) =>
        e instanceof Conflict && /Delete that workbook first/.test(e.message),
    );
    assert.equal(await there(one.path), true);
    const [copy] = await kept(id);
    await letGoOfWorkbook(copy.id);
    await letGoOfFile(one.id);
    assert.equal(await there(one.path), false);
  });
});

test("a file that could not be deleted at the time is deleted later, and said to be there until then", async () => {
  await inWorkspace(async (id) => {
    const one = await file(id, "held.csv");
    // Another program has it open, as far as this can tell: a folder is a
    // thing on the disk that cannot be deleted as a file.
    await rm(one.path);
    await mkdir(one.path);
    await assert.rejects(letGoOfFile(one.id), /still on this computer/);
    const { rows } = await pool.query(
      "SELECT 1 FROM tend_originals WHERE id=$1",
      [one.id],
    );
    assert.equal(rows.length, 0, "it is off the list");
    await rm(one.path, { recursive: true });
    await writeFile(one.path, "fictional");
    await finishPendingDeletions();
    assert.equal(await there(one.path), false);
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM tend_deletions WHERE paths::text LIKE $1",
          [`%${one.id}%`],
        )
      ).rowCount,
      0,
    );
  });
});
