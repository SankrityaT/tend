import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";

/**
 * A PostgreSQL of Tend's own, in `.data/postgres`: fetched once, checked, and
 * kept there. Nothing is installed on the computer, and it answers on this
 * computer only.
 */
export const PORT = Number(process.env.TEND_DB_PORT ?? 55439);
export const DATABASE = `postgresql://tend@127.0.0.1:${PORT}/tend`;
export const HOME = resolve(".data/postgres");
export const DATA = resolve(HOME, "data");
const VERSION = "17.12";

/* PostgreSQL as @embedded-postgres packs it for npm. The sums are of these
   exact files, so what arrives is what was tried here or it isn't opened. */
const PACKED = "17.12.0-beta.19";
const SUMS = {
  "windows-x64":
    "BAbR0nRsyJZs/4wO7b5fyF3HsrhTevEo74zUr5nmFS+zX1s7MbrIOVSos0fGQoLNmpP1Ljj+Jik0B3JDz6xx9w==",
  "darwin-arm64":
    "9JObUQ/ocZG31vGTi6dRppA98Y5SaYFs2xfyEtioMTs2V79aO+kb5l2U7ElnVNcmKr+/uXLzsVkAiNEwD81BMw==",
  "darwin-x64":
    "zHseOdcPUfHkbUfvqSzsblUZYucSdPGUxDLOHUX4yGVpyD5r4UcWceQNaRd66URZYjhPGguL2FBRLLIQbT4C2g==",
  "linux-x64":
    "8N6O9R9fadbb8Fnab2DUwhjVr4zKck8+Z1kTuEKiMdPvlzySv1vVNZLCttsv3ErkIkDwvHq0eWBNi9kAmfrPcw==",
  "linux-arm64":
    "bPk8zsRrSSTxWR8Hd2UMeurcEHVmebpA870mbHBkFLN8VoxRURrj3sZ0ab/KksI6AsBa0QTedHxjensGjyBokQ==",
};
const computer = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
export const canFetch = () => computer in SUMS;

/** Whether what is sent is what was asked for. */
export const isWhatWeTried = (bytes, name = computer) =>
  createHash("sha512").update(bytes).digest("base64") === SUMS[name];

export async function answers(database = "tend", port = PORT) {
  const db = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "tend",
    database,
    connectionTimeoutMillis: 1500,
  });
  try {
    await db.connect();
    await db.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await db.end().catch(() => {});
  }
}

/** One of its programs, from whichever copy is unpacked here. */
export function program(name) {
  if (!existsSync(HOME)) return null;
  for (const folder of readdirSync(HOME))
    for (const file of [`${name}.exe`, name]) {
      const path = resolve(HOME, folder, "bin", file);
      if (existsSync(path)) return path;
    }
  return null;
}

/** Books are kept here already. */
export const hasBooks = () => existsSync(resolve(DATA, "PG_VERSION"));

const must = (what, result) => {
  if (result.status === 0) return;
  throw new Error(
    `${what} did not work. ${result.error?.message ?? result.stderr ?? ""}`.trim(),
  );
};

async function fetchPrograms() {
  const url = `https://registry.npmjs.org/@embedded-postgres/${computer}/-/${computer}-${PACKED}.tgz`;
  console.log(
    "Fetching a database for Tend to keep your books in. This happens once.",
  );
  let bytes;
  try {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`It answered ${answer.status}.`);
    bytes = Buffer.from(await answer.arrayBuffer());
  } catch (error) {
    throw new Error(
      `The database could not be fetched. Check the internet connection and run this again. ${error.message}`,
      { cause: error },
    );
  }
  if (!isWhatWeTried(bytes))
    throw new Error(
      "What arrived is not the database that was asked for, so it was not opened.",
    );
  // Everything happens to one side, and the finished copy is moved into place:
  // stopped half way, the next run starts again instead of using half of one.
  const aside = resolve(HOME, "unpacking");
  rmSync(aside, { recursive: true, force: true });
  mkdirSync(aside, { recursive: true });
  writeFileSync(resolve(aside, "postgres.tgz"), bytes);
  must(
    "Unpacking the database",
    // Told where to work and not given a path: one tar on Windows takes the C
    // in "C:\…" for the name of another computer.
    spawnSync("tar", ["-xzf", "postgres.tgz"], {
      cwd: aside,
      encoding: "utf8",
    }),
  );
  const root = resolve(aside, "package"),
    list = resolve(root, "native/pg-symlinks.json");
  for (const { source, target } of existsSync(list)
    ? JSON.parse(readFileSync(list, "utf8"))
    : []) {
    const at = resolve(root, target);
    if (!existsSync(at))
      symlinkSync(relative(dirname(at), resolve(root, source)), at);
  }
  renameSync(resolve(root, "native"), resolve(HOME, VERSION));
  rmSync(aside, { recursive: true, force: true });
}

/** An empty set of books. Also made to one side, for the same reason. */
function makeBooks() {
  const aside = resolve(HOME, "making");
  rmSync(aside, { recursive: true, force: true });
  must(
    "Making the database",
    spawnSync(
      program("initdb"),
      [
        "-D",
        aside,
        "-U",
        "tend",
        "--auth=trust",
        "--encoding=UTF8",
        "--locale=C",
      ],
      { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] },
    ),
  );
  renameSync(aside, DATA);
}

export async function start(data = DATA, port = PORT) {
  // What it says goes to its log. Kept on our own output, the database would
  // hold this command open for as long as it runs. Each has a log beside it:
  // Windows lets only one write in a file, and a second would not start.
  const log = resolve(dirname(data), "server.log");
  // Started by an administrator of a Windows computer, the database lays those
  // rights down, and can then not open files that were copied with them.
  if (process.platform === "win32") {
    const { USERDOMAIN: domain } = process.env,
      { username } = userInfo();
    spawnSync(
      "icacls",
      [
        data,
        "/grant",
        `${domain ? `${domain}\\` : ""}${username}:(OI)(CI)F`,
        "/Q",
      ],
      { stdio: "ignore" },
    );
  }
  const told = resolve(dirname(data), "start.log"),
    out = openSync(told, "w");
  spawnSync(
    program("pg_ctl"),
    [
      "-D",
      data,
      "-l",
      log,
      "-o",
      `-p ${port} -c listen_addresses=127.0.0.1`,
      "start",
    ],
    { stdio: ["ignore", out, out] },
  );
  closeSync(out);
  for (let tries = 0; tries < 60; tries++) {
    if (await answers("postgres", port)) break;
    await wait(500);
  }
  if (await answers("tend", port)) return;
  const db = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "tend",
    database: "postgres",
  });
  try {
    await db.connect();
    await db.query("CREATE DATABASE tend");
  } catch (error) {
    throw new Error(
      `The database in ${data} did not start.\n${lastWords(told, log)}`,
      { cause: error },
    );
  } finally {
    await db.end().catch(() => {});
  }
}

export const stop = (data = DATA) =>
  must(
    "Stopping the database",
    spawnSync(program("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "pipe"],
    }),
  );

/** The end of what it wrote, for whoever has to find out what went wrong. */
const lastWords = (...files) =>
  files
    .filter((file) => existsSync(file))
    .map((file) =>
      readFileSync(file, "utf8").trim().split(/\r?\n/).slice(-6).join("\n"),
    )
    .join("\n");

/** From nothing to a database that answers. */
export async function make() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  if (!program("initdb")) await fetchPrograms();
  makeBooks();
  await start();
}
