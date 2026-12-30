import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

/**
 * Sets Tend up the way a stranger does, on a computer that has never had it:
 * starts it, asks it something, stops it, makes a backup and opens that.
 * For a new clone only. It makes a database in this folder.
 */
const ui = process.env.TEND_UI_PORT ?? "5173";
const run = (...args) => {
  const ran = spawnSync(process.execPath, args, { stdio: "inherit" });
  assert.equal(ran.status, 0, `${args[0]} stopped with ${ran.status}`);
};
const tend = spawn(process.execPath, ["scripts/start.mjs"], {
  stdio: ["ignore", "pipe", "inherit"],
});
let said = "";
tend.stdout.on("data", (words) => {
  said += words;
  process.stdout.write(words);
});
for (let i = 0; i < 1200 && !said.includes("Tend is ready"); i++) {
  assert.equal(tend.exitCode, null, "Tend stopped before it was ready");
  await wait(500);
}
assert.match(said, /Fetching a database/);
assert.match(said, /Tend is ready/);
for (const path of ["/", "/welcome", "/api/health"])
  assert.equal((await fetch(`http://127.0.0.1:${ui}${path}`)).status, 200);
if (process.platform === "win32")
  spawnSync("taskkill", ["/pid", String(tend.pid), "/t", "/f"]);
else tend.kill("SIGINT");
await wait(5000);
run("scripts/backup.mjs");
const [made] = readdirSync(".data/backups");
run("scripts/check-backup.mjs", `.data/backups/${made}`);
run("scripts/db.mjs", "--stop");
console.log("Set up, used, backed up and stopped.");
