import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

// A versioned local engine asset works in Next and the isolated test harness.
// Uploaded business files are never placed in public/.
const target = resolve("public/wasm");
await mkdir(target, { recursive: true });
await copyFile(
  resolve("node_modules/@ironcalc/wasm/wasm_bg.wasm"),
  resolve(target, "ironcalc-0.8.4.wasm"),
);
