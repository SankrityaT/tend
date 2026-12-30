import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  answers,
  canFetch,
  DATA,
  hasBooks,
  make,
  PORT,
  start,
  stop,
} from "./postgres.mjs";

/**
 * Tend's own PostgreSQL, on this computer and nowhere else.
 *
 *   npm run db:up               whatever is there already, or a new one
 *   npm run db:up -- --docker   a new one in Docker
 *   npm run db:up -- --new      a new one, though there was another before
 *   npm run db:down             stops the one in .data/postgres
 *
 * What already answers is used as it is. Then the copy in `.data/postgres`,
 * then the Docker container, if Tend was started with it before. Only when
 * there is none of those is a new one made: somebody whose Docker is off must
 * never be shown an empty Tend where their books were.
 */
const asked = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const docker = (args) => spawnSync("docker", args, { encoding: "utf8" });

/** "none" when Docker says so. Off or missing, it can't say. */
function inDocker() {
  const container = docker([
    "inspect",
    "--format",
    "{{.Config.Labels.app}}",
    "tend-postgres",
  ]);
  if (container.status === 0) {
    if (container.stdout.trim() !== "tend")
      fail(
        "Another program already has a Docker container called tend-postgres.",
      );
    return "container";
  }
  if (docker(["volume", "inspect", "tend-postgres"]).status === 0)
    return "volume";
  return docker(["info"]).status === 0 ? "none" : "unknown";
}

function startContainer(there) {
  const result =
    there === "container"
      ? docker(["start", "tend-postgres"])
      : docker([
          "run",
          "-d",
          "--name",
          "tend-postgres",
          "--label",
          "app=tend",
          "-e",
          "POSTGRES_DB=tend",
          "-e",
          "POSTGRES_USER=tend",
          "-e",
          "POSTGRES_HOST_AUTH_METHOD=trust",
          "-p",
          `127.0.0.1:${PORT}:5432`,
          "-v",
          "tend-postgres:/var/lib/postgresql/data",
          "postgres:17.11-alpine",
        ]);
  if (result.status !== 0)
    fail(
      result.error?.code === "ENOENT"
        ? "Docker is not installed."
        : `${result.stderr.trim()}\n\nStart Docker and try again.`,
    );
  console.log(
    `Tend's database is starting on 127.0.0.1:${PORT}. Your books are in the Docker volume tend-postgres.`,
  );
}

async function up() {
  if (await answers())
    return console.log(
      `Tend's database is already running on 127.0.0.1:${PORT}.`,
    );
  if (hasBooks()) await start();
  else {
    const there = inDocker();
    if (
      there === "container" ||
      there === "volume" ||
      asked.includes("--docker")
    )
      return startContainer(there);
    // Tend has run here before, and what it kept is not where we can see it.
    if (existsSync(resolve(".data/auth-secret")) && !asked.includes("--new"))
      return fail(
        there === "unknown"
          ? "Tend has been used here before, and its database isn't running. If it was in Docker, start Docker and try again.\nTo begin again with an empty one: npm run db:up -- --new"
          : "Tend has been used here before, with a database that isn't running now. Start that one and try again.\nTo begin again with an empty one: npm run db:up -- --new",
      );
    if (!canFetch())
      fail(
        "There is no ready-made database for this kind of computer. With Docker installed, run: npm run db:up -- --docker",
      );
    await make();
  }
  console.log(
    `Tend's database is running on 127.0.0.1:${PORT}. Your books are in ${DATA}.`,
  );
}

try {
  if (asked.includes("--stop")) {
    if (!hasBooks()) fail("There is no database in .data/postgres to stop.");
    if (await answers("postgres")) stop();
    console.log("Tend's database is stopped. Your books are still there.");
  } else await up();
} catch (error) {
  fail(error.message);
}
