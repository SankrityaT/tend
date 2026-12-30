import { spawn } from "node:child_process";
await import("./prepare-assets.mjs");
const mode = process.argv[2] ?? "dev";
if (!["dev", "start"].includes(mode)) throw new Error("Use dev or start.");
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    mode,
    "--hostname",
    // Online, this is the door. The API behind it is never opened.
    mode === "start" && process.env.TEND_PUBLIC === "true"
      ? "0.0.0.0"
      : "127.0.0.1",
    "--port",
    process.env.TEND_UI_PORT ?? "5173",
  ],
  {
    stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  process.exitCode = code ?? 0;
});
