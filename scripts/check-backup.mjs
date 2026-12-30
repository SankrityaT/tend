import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve, relative } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { start, stop } from "./postgres.mjs";
const directory = resolve(process.argv[2] ?? "");
const path = relative(resolve(".data/backups"), directory);
if (!path || path.startsWith(".."))
  throw new Error("Pass a timestamped directory inside .data/backups.");
// A copy of the database in .data/postgres opens on a port of its own. It is a
// copy of the copy that is opened, because opening one writes in it.
if (existsSync(directory + "/postgres")) {
  const trying = mkdtempSync(resolve(".data/backups", ".trying-"));
  const port = 55000 + Math.floor(Math.random() * 400);
  let opened = false;
  try {
    cpSync(directory + "/postgres", trying + "/data", { recursive: true });
    await start(trying + "/data", port);
    opened = true;
    const db = new pg.Client({
      connectionString: `postgresql://tend@127.0.0.1:${port}/tend`,
    });
    await db.connect();
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM tend_workspaces",
    );
    await db.end();
    console.log(`Backup opens. Workspaces in it: ${rows[0].n}`);
  } finally {
    if (opened) stop(trying + "/data");
    rmSync(trying, { recursive: true, force: true });
  }
  process.exit(0);
}
const sql = readFileSync(directory + "/database.sql");
const database = "tend_restore_" + randomBytes(6).toString("hex");
const run = (args, input) => {
  const r = spawnSync(
    "docker",
    ["exec", ...(input ? ["-i"] : []), "tend-postgres", ...args],
    { input, encoding: "utf8", maxBuffer: 5 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
let created = false;
try {
  run(["createdb", "-U", "tend", database]);
  created = true;
  run(["psql", "-v", "ON_ERROR_STOP=1", "-U", "tend", "-d", database], sql);
  const state = run([
    "psql",
    "-At",
    "-U",
    "tend",
    "-d",
    database,
    "-c",
    "SELECT (state->>'period') || ':' || jsonb_array_length(state->'pending') FROM tend_workspaces WHERE id='local'",
  ]);
  if (!state) throw new Error("Restored database has no local workspace.");
  console.log("Backup restore verified in isolated database: " + state);
} finally {
  if (created) run(["dropdb", "-U", "tend", database]);
}
