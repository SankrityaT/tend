import { spawn } from "node:child_process";
const children = [
  spawn(process.execPath, ["--import", "tsx", "scripts/server.mjs"], {
    stdio: "inherit",
  }),
  spawn(process.execPath, ["scripts/next.mjs", "dev"], {
    stdio: "inherit",
  }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  children.forEach((c) => c.kill("SIGTERM"));
  process.exitCode = code;
}
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
