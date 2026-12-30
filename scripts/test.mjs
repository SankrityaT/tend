import { spawn } from "node:child_process";

/**
 * The unit tests, the same way on every computer. `NAME=value command` is
 * something a Mac's shell understands and Windows does not, so what they need
 * to be told is told here.
 *
 *   npm test                          all of them
 *   npm test -- tests/store.test.ts   only these
 *
 * Two of them open real pages. Where Playwright's own browser is not there,
 * TEND_TEST_BROWSER=chrome (or msedge) uses the one that is.
 */
const files = process.argv.slice(2);
const child = spawn(
  process.execPath,
  [
    "--import",
    "tsx",
    "--test",
    "--test-timeout=180000",
    ...(files.length ? files : ["tests/*.test.ts"]),
  ],
  {
    stdio: "inherit",
    env: { ...process.env, TEND_DAILY_RUN_LIMIT: "100" },
  },
);
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
