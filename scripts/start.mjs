import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseEnv } from "node:util";
import { DATABASE } from "./postgres.mjs";

/**
 * Everything Tend needs, in one go: its database, the built pages, the API
 * and the web server. The first time takes a few minutes; after that it
 * builds again only when the code has changed.
 */
// The API reads .env too, except in a test workspace.
const local =
  !process.env.TEND_WORKSPACE_ID && existsSync(".env")
    ? parseEnv(readFileSync(".env", "utf8"))
    : {};
const env = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
};
const setting = (name) => process.env[name] || local[name];
const run = (args, extra = {}) =>
  spawnSync(process.execPath, args, {
    stdio: "inherit",
    env: { ...env, ...extra },
  }).status === 0;

// A database somewhere else is started by whoever runs it.
const database = setting("DATABASE_URL");
const ours = "postgresql://tend@127.0.0.1:55439/tend";
if (!database || database === ours || database === DATABASE) {
  if (!run(["scripts/db.mjs"])) process.exit(1);
  // Said here so that the API asks the port the database was started on.
  if (process.env.TEND_DB_PORT) env.DATABASE_URL = DATABASE;
}

// A host says in PORT where it will send visitors. That is for the web server;
// the API stays on the port the pages are built for.
const online = setting("TEND_PUBLIC") === "true";
const apiPort =
  local.PORT ||
  setting("TEND_API_PORT") ||
  (!online && process.env.PORT) ||
  "4317";
const built = resolve(process.env.TEND_NEXT_DIST_DIR ?? ".next");
const mark = resolve(built, "tend-built-for");
/** When any of what the pages are made from last changed. */
function newest(path) {
  if (!existsSync(path)) return 0;
  const at = statSync(path);
  if (!at.isDirectory()) return at.mtimeMs;
  return Math.max(
    0,
    ...readdirSync(path).map((name) => newest(resolve(path, name))),
  );
}
const isBuilt =
  existsSync(resolve(built, "BUILD_ID")) &&
  (!existsSync(mark) || readFileSync(mark, "utf8") === apiPort) &&
  statSync(resolve(built, "BUILD_ID")).mtimeMs >=
    Math.max(
      ...["src", "server", "package-lock.json", "next.config.ts"].map((path) =>
        newest(resolve(path)),
      ),
    );
if (!isBuilt) {
  console.log("Getting Tend's pages ready. This takes a minute or two.");
  if (
    !run(["scripts/prepare-assets.mjs"]) ||
    !run(["node_modules/next/dist/bin/next", "build"], {
      TEND_API_PORT: apiPort,
    })
  )
    process.exit(1);
  writeFileSync(mark, apiPort);
}

if (online) env.TEND_PUBLIC = "true";
const uiPort = env.TEND_UI_PORT ?? (online ? env.PORT : undefined) ?? "5173";
// Changes are only taken from Tend's own address, wherever that is today.
if (!online && !setting("APP_ORIGIN"))
  env.APP_ORIGIN = `http://127.0.0.1:${uiPort}`;

const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  children.forEach((child) => child.kill("SIGTERM"));
  process.exitCode = code;
}
function begin(args, extra) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: { ...env, ...extra },
  });
  child.on("exit", (code) => stop(code ?? 0));
  children.push(child);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
async function answers(port) {
  for (let tries = 0; tries < 480 && !stopping; tries++) {
    const up = await fetch(`http://127.0.0.1:${port}/api/health`)
      .then((answer) => answer.ok)
      .catch(() => false);
    if (up) return true;
    await wait(250);
  }
  return false;
}

begin(["--import", "tsx", "scripts/server.mjs"], { PORT: apiPort });
// The pages ask the API for everything. Opened before it, they only complain.
if (await answers(apiPort)) {
  begin(["scripts/next.mjs", "start"], { TEND_UI_PORT: uiPort });
  if ((await answers(uiPort)) && !online)
    console.log(
      `\n  Tend is ready: http://127.0.0.1:${uiPort}\n  Leave this window open. Ctrl+C stops it.\n`,
    );
} else if (!stopping) {
  console.error("Tend's API did not start.");
  stop(1);
}
