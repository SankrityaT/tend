import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { answers, DATA, DATABASE, hasBooks, start, stop } from "./postgres.mjs";

/** Everything Tend keeps, copied into `.data/backups`. */
const destination = resolve(
  ".data/backups",
  new Date().toISOString().replaceAll(":", "-"),
);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

/** The one in .data/postgres is stopped, copied whole and started again: a
 *  copy of files somebody is writing in may not open. */
async function copyOurs() {
  const running = await answers();
  if (running) {
    const db = new pg.Client({ connectionString: DATABASE });
    await db.connect();
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname='tend' AND pid<>pg_backend_pid()",
    );
    await db.end();
    if (rows[0].n)
      fail("Tend is running. Stop it with Ctrl+C, then run this again.");
    stop();
  }
  try {
    await mkdir(destination, { recursive: true, mode: 0o700 });
    // Left behind when the computer went off with it running. It says the
    // database is running, and in a copy that is never so.
    await cp(DATA, resolve(destination, "postgres"), {
      recursive: true,
      filter: (path) => !path.endsWith("postmaster.pid"),
    });
  } finally {
    if (running) await start();
  }
}

async function dumpDocker() {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  const dump = spawn(
    "docker",
    [
      "exec",
      "tend-postgres",
      "pg_dump",
      "-U",
      "tend",
      "--no-owner",
      "--no-acl",
      "tend",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  dump.stderr.on("data", (s) => (stderr += s));
  const result = new Promise((done, reject) => {
    dump.on("error", reject);
    dump.on("exit", (code) =>
      code === 0
        ? done()
        : reject(new Error("Database backup failed: " + stderr)),
    );
  });
  await Promise.all([
    pipeline(
      dump.stdout,
      createWriteStream(destination + "/database.sql", { mode: 0o600 }),
    ),
    result,
  ]);
}

const ours = hasBooks();
if (ours) await copyOurs();
else await dumpDocker();
try {
  await cp(resolve(".data/originals"), destination + "/originals", {
    recursive: true,
  });
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
await writeFile(
  destination + "/README.txt",
  "Tend private local backup. The database includes account password hashes and session material, plus business records and originals. Keep this directory private. Server environment keys and the auth signing secret are not included.\n" +
    (ours
      ? "To put it back: stop Tend, run npm run db:down, move .data/postgres/data and .data/originals somewhere else, copy postgres here to .data/postgres/data and originals to .data/originals, and run npm start.\n"
      : "Stop the application before restoring into a new local database.\n"),
);
console.log("Backup created: " + destination);
