import { unlink } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import pg from "pg";
if (!process.argv.includes("--confirm-local-data"))
  throw new Error(
    "This deletes the local Tend workspace and its uploaded originals. Stop Tend, take a backup if needed, and run with --confirm-local-data to proceed.",
  );
const connection =
  process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend";
const url = new URL(connection);
if (
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  url.port !== "55439" ||
  url.pathname !== "/tend"
)
  throw new Error(
    "Deletion is restricted to the Tend local database on port 55439.",
  );
let running = false;
try {
  const response = await fetch("http://127.0.0.1:4317/api/health", {
    signal: AbortSignal.timeout(1000),
  });
  running = response.ok;
} catch {}
if (running)
  throw new Error("Stop Tend’s server before deleting its local data.");
const client = new pg.Client({ connectionString: connection });
await client.connect();
try {
  const { rows } = await client.query(
    "SELECT path FROM tend_originals WHERE workspace_id=$1",
    ["local"],
  );
  const base = resolve(".data/originals");
  for (const r of rows)
    if (
      dirname(resolve(r.path)) !== base ||
      !/^[-a-f0-9]{36}$/.test(basename(r.path))
    )
      throw new Error(
        "Unexpected original-file location. Nothing was deleted.",
      );
  await client.query("DELETE FROM tend_workspaces WHERE id=$1", ["local"]);
  for (const r of rows)
    try {
      await unlink(r.path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  console.log(
    "Deleted local Tend workspace and " +
      rows.length +
      " uploaded originals. Existing backups were retained. Restart Tend to create a new fictional example.",
  );
} finally {
  await client.end();
}
