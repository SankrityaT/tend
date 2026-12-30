import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import net from "node:net";

/**
 * Tend, from a cold machine to something you can show, in one command.
 *
 * Everything below is a thing that has actually gone wrong on this laptop,
 * and every one of them looks like the product being broken rather than
 * the stack being asleep:
 *
 * - The container runtime here is colima, not Docker Desktop, so the
 *   obvious `open -a Docker` does nothing at all and reports nothing.
 * - Postgres answers its port before it will accept a connection, so a
 *   server started too early dies on ECONNREFUSED and everything after it
 *   looks like a database with no data in it.
 * - scripts/server.mjs deliberately ignores .env when TEND_WORKSPACE_ID is
 *   set, because an isolated workspace should use only what it is given.
 *   That is right, and it means a demo launched with a workspace id has no
 *   model key: the agent then answers "The model's key was refused" in
 *   front of whoever you are showing it to. So the key and the database
 *   are passed in explicitly here.
 * - A workspace whose periods have all been closed shows a preserved
 *   report, and the composer is disabled with nothing to click. The
 *   workbook is there, the agent is there, and you cannot ask it anything.
 *
 * It says what it is doing and it says what is ready, because the failure
 * this is guarding against is finding out in front of an audience.
 */

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};
const fresh = process.argv.includes("--fresh");
const workspace = arg(
  "workspace",
  fresh
    ? `demo-${new Date().toISOString().slice(0, 16).replace(/\D/g, "")}`
    : "demo",
);
// In account mode server.mjs reads .env, and .env carries its own PORT
// which overrides anything passed here: the server then listens somewhere
// else and the wait below times out against a server that is running
// perfectly well. So the port is taken from the same place the server
// will take it from.
const envFile = existsSync(".env")
  ? parseEnv(readFileSync(".env", "utf8"))
  : {};
const account = process.argv.includes("--account");
const apiPort = arg("api", account ? (envFile.PORT ?? "4360") : "4360");
// And the same trap again, one layer up. Better Auth only trusts the
// origins built from .env's APP_ORIGIN, so serving the app anywhere else
// makes sign-up answer 403 Forbidden, which reads like a broken database
// and is nothing of the kind. In account mode the app is served on the
// port .env already trusts.
const uiPort = arg(
  "ui",
  account && envFile.APP_ORIGIN
    ? new URL(envFile.APP_ORIGIN).port || "5180"
    : "5180",
);

const say = (mark, text) => console.log(`${mark} ${text}`);
const die = (text, fix) => {
  console.log(`\n  STOPPED: ${text}`);
  if (fix) console.log(`  Try: ${fix}`);
  process.exit(1);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A port that answers is not the same as a service that works, so this is
 *  only ever the first half of a check. */
const listening = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port: Number(port), host: "127.0.0.1" });
    s.setTimeout(700);
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
    s.once("timeout", () => (s.destroy(), resolve(false)));
  });

async function until(what, check, seconds, fix) {
  const deadline = Date.now() + seconds * 1000;
  process.stdout.write(`  ... ${what}`);
  for (;;) {
    if (await check()) {
      process.stdout.write("\r");
      say("ok  ", what);
      return;
    }
    if (Date.now() > deadline) {
      process.stdout.write("\r");
      die(`${what}: gave up after ${seconds}s`, fix);
    }
    process.stdout.write(".");
    await wait(1000);
  }
}

// 1. The container runtime.
const dockerUp = () =>
  spawnSync("docker", ["ps"], { stdio: "ignore" }).status === 0;
if (dockerUp()) say("ok  ", "container runtime already running");
else {
  say("....", "starting colima (this takes a minute on a cold machine)");
  const started = spawnSync("colima", ["start"], { stdio: "inherit" });
  if (started.status !== 0)
    die(
      "colima would not start",
      "colima start --verbose, and check Docker Desktop is not fighting it",
    );
  await until("container runtime", async () => dockerUp(), 90);
}

// 2. Postgres, and not merely its port.
say("....", "starting the database");
const db = spawnSync("node", ["scripts/db.mjs"], { encoding: "utf8" });
if (db.status !== 0)
  die("the database container would not start", db.stderr?.trim());

const env = envFile;
const url =
  process.env.DATABASE_URL ??
  env.DATABASE_URL ??
  "postgresql://tend@127.0.0.1:55439/tend";
const { default: pg } = await import("pg");
await until(
  "database accepting connections",
  async () => {
    const c = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 1500,
    });
    try {
      await c.connect();
      await c.query("select 1");
      return true;
    } catch {
      return false;
    } finally {
      await c.end().catch(() => {});
    }
  },
  90,
  "npm run db:up, then check docker ps for tend-postgres",
);

// 3. The key. Passed in by hand, because a workspace id turns .env off.
const key = process.env.OPENAI_API_KEY ?? env.OPENAI_API_KEY ?? "";
if (!key)
  die(
    "no OPENAI_API_KEY in .env or the shell",
    "put the project key in .env; without it Fin cannot answer anything",
  );

// 4. Both servers.
const shared = {
  ...process.env,
  DATABASE_URL: url,
  NEXT_TELEMETRY_DISABLED: "1",
};
const children = [
  spawn(process.execPath, ["--import", "tsx", "scripts/server.mjs"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...shared,
      PORT: apiPort,
      ...(account ? {} : { TEND_WORKSPACE_ID: workspace }),
      OPENAI_API_KEY: key,
      APP_ORIGIN: `http://127.0.0.1:${uiPort}`,
    },
  }),
  spawn(process.execPath, ["scripts/next.mjs", "dev"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...shared,
      TEND_UI_PORT: uiPort,
      TEND_API_PORT: apiPort,
      TEND_NEXT_DIST_DIR: ".next-demo",
    },
  }),
];

const api = `http://127.0.0.1:${apiPort}`;
const answering = async (path) => {
  try {
    const r = await fetch(api + path, {
      headers: { "X-Tend-Client": "local-ui" },
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
};
// /api/state answers 401 until somebody signs in, which in account mode
// is the server working correctly rather than the server being down.
await until(
  "Tend's API",
  async () => {
    try {
      return (await fetch(`${api}/api/health`)).ok;
    } catch {
      return false;
    }
  },
  60,
);
await until("the app", async () => listening(uiPort), 120);

// 5. What is actually ready, said out loud, because the thing this guards
//    against is finding out in front of an audience.
const state = account ? null : await answering("/api/state");
const model = account
  ? "from .env (no workspace is forced, so .env is read)"
  : state?.provider?.configured
    ? `ready (${state.provider.model})`
    : "NOT CONFIGURED, Fin cannot answer";
const book =
  state?.importedName ?? state?.binding?.name ?? "the starter workbook";

console.log(`
  Tend is up.

  Open       ${`http://127.0.0.1:${uiPort}`}
  Workspace  ${account ? "whatever the account you sign up with owns" : workspace}
  Workbook   ${book}
  Model      ${model}

  ${account ? "Sign up with any email; it is a local database and nothing is sent.\n" : ""}  If the composer says "This is a preserved report", that period is
  closed: run this again with --fresh for a workspace that can be asked
  questions. Ctrl+C here stops both servers.
`);
if (!account && !state?.provider?.configured)
  console.log("  The model is not configured. Do not start the demo.\n");

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
    process.exit(0);
  }, 3000);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);
for (const child of children) child.on("exit", stop);
