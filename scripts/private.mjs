import { spawn } from "node:child_process";

/**
 * A private, offline Tend for confidential workbooks.
 *
 * - Its own workspace ("private") and ports (API 4340, app 5190), separate
 *   from the design preview and the test runs.
 * - Offline: the server strips every model key before it starts, so no cell
 *   ever reaches a model provider, even if a key is set in .env or the shell.
 * - Local only: both servers listen on 127.0.0.1; the database is local.
 * - No telemetry from Next.js or auth.
 *
 * Originals are kept in .data/originals (git-ignored, owner-only) and the
 * workbook in the local database. Delete the workspace from the app, or run
 * `npm run data:delete`, to remove them.
 */
const shared = {
  ...process.env,
  TEND_OFFLINE: "1",
  TEND_PUBLIC: "false",
  NEXT_TELEMETRY_DISABLED: "1",
};
delete shared.OPENAI_API_KEY;
delete shared.ANTHROPIC_API_KEY;
const children = [
  spawn(process.execPath, ["--import", "tsx", "scripts/server.mjs"], {
    stdio: "inherit",
    env: {
      ...shared,
      PORT: "4340",
      TEND_WORKSPACE_ID: "private",
      APP_ORIGIN: "http://127.0.0.1:5190",
    },
  }),
  spawn(process.execPath, ["scripts/next.mjs", "dev"], {
    stdio: "inherit",
    env: {
      ...shared,
      TEND_UI_PORT: "5190",
      TEND_API_PORT: "4340",
      TEND_NEXT_DIST_DIR: ".next-private",
    },
  }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  children.forEach((child) => child.kill("SIGTERM"));
  process.exitCode = code;
}
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
console.log(
  "Private Tend: http://127.0.0.1:5190  (offline: no model provider, local only)",
);
