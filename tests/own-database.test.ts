import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { isWhatWeTried } from "../scripts/postgres.mjs";

/** The database Tend makes for somebody who has none. */
test("a database that isn't the one asked for is never opened", () => {
  for (const name of [
    "windows-x64",
    "darwin-arm64",
    "darwin-x64",
    "linux-x64",
    "linux-arm64",
  ])
    assert.equal(isWhatWeTried(Buffer.from("something else"), name), false);
  assert.equal(isWhatWeTried(Buffer.from(""), "another-computer"), false);
});

test("books that can't be reached are never replaced with empty ones", () => {
  const folder = mkdtempSync(join(tmpdir(), "tend-books-"));
  try {
    mkdirSync(join(folder, ".data"));
    writeFileSync(join(folder, ".data/auth-secret"), "from before");
    const ran = spawnSync(process.execPath, [resolve("scripts/db.mjs")], {
      cwd: folder,
      encoding: "utf8",
      // Nothing answers there, and there is no Docker to ask.
      env: { ...process.env, TEND_DB_PORT: "55991", PATH: "", Path: "" },
      timeout: 30_000,
    });
    assert.equal(ran.status, 1);
    assert.match(ran.stderr, /Tend has been used here before/);
    assert.match(ran.stderr, /start Docker/);
    assert.equal(existsSync(join(folder, ".data/postgres")), false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
