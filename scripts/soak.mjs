// Repeated fictional reporting cycles against an isolated frozen product build.
// Usage: node --import tsx scripts/soak.mjs [cycles=20] [interval-seconds=60] [--with-edits]
// No model calls, customer records, shared local workspace, or public hosting.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build, preview } from "vite";
import { chromium, expect } from "@playwright/test";
import { fixture } from "../server/domain.ts";
import { recordsCsv } from "../server/files.ts";
import { decode, numeric } from "../server/calculation.ts";

const cycles = Number(process.argv[2] ?? 20),
  interval = Number(process.argv[3] ?? 60) * 1000;
const withEdits = process.argv.includes("--with-edits"),
  artifacts = withEdits ? "artifacts/soak-with-edits" : "artifacts/soak";
assert.ok(
  Number.isInteger(cycles) && cycles >= 1 && cycles <= 20,
  "Use1–20 cycles within the40-original safety limit.",
);
assert.ok(Number.isFinite(interval) && interval >= 0 && interval <= 60000);
async function freePort() {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}
const apiPort = await freePort(),
  uiPort = await freePort(),
  origin = `http://127.0.0.1:${uiPort}`,
  apiOrigin = `http://127.0.0.1:${apiPort}`;
const workspace = "soak-" + crypto.randomUUID(),
  output = await mkdtemp(join(tmpdir(), "tend-soak-"));
const started = Date.now(),
  results = [],
  errors = [];
let browser,
  uiServer,
  apiReady = false,
  cleanupError;
const api = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
  env: {
    ...process.env,
    PORT: String(apiPort),
    APP_ORIGIN: origin,
    TEND_WORKSPACE_ID: workspace,
    TEND_PUBLIC: "false",
    OPENAI_API_KEY: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
api.stdout.resume();
api.stderr.on("data", (chunk) => {
  const line = String(chunk);
  if (!line.includes("Better Auth")) errors.push(line.slice(0, 1000));
});
const headers = {
  "Content-Type": "application/json",
  "X-Tend-Client": "local-ui",
  Origin: origin,
};
async function json(path, options) {
  const response = await fetch(apiOrigin + path, options);
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
const post = (path, data) =>
  json(path, { method: "POST", headers, body: JSON.stringify(data) });
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(apiOrigin + "/api/health")).ok) {
        apiReady = true;
        break;
      }
    } catch {}
    if (api.exitCode !== null) throw new Error("Isolated API exited.");
    await delay(100);
  }
  assert.ok(apiReady, "Isolated API did not start.");
  await build({
    configFile: false,
    root: process.cwd(),
    logLevel: "error",
    build: { outDir: output, emptyOutDir: true, target: "es2022" },
  });
  uiServer = await preview({
    configFile: false,
    root: process.cwd(),
    logLevel: "error",
    build: { outDir: output },
    preview: {
      host: "127.0.0.1",
      port: uiPort,
      strictPort: true,
      proxy: { "/api": apiOrigin },
    },
  });
  browser = await chromium.launch();
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  let state = await json("/api/state");
  state = await post("/api/rules", {
    revision: state.revision,
    owner: "Fictional soak-test owner",
  });
  state = await post("/api/approve", {
    revision: state.revision,
    acknowledgeExceptions: false,
  });
  const january = state.reports[0].id;
  for (let i = 1; i <= cycles; i++) {
    const cycleStart = Date.now(),
      period = new Date(Date.UTC(2026, i, 1)).toISOString().slice(0, 7);
    const rows = [
      {
        id: "SOAK-" + i,
        revision: 1,
        project: "AC",
        code: "300",
        vendor: "Flow Services",
        kind: "invoice",
        amount: 10000,
        period,
        reference: "",
        approved: true,
        attachment: "fictional-soak-" + i + ".pdf",
        source: "fictional-soak.csv",
      },
      {
        ...fixture("2026-01").find(
          (r) => r.project === "AC" && r.id === "I-001",
        ),
        source: "new-source.csv",
      },
    ];
    if (i % 5 === 0)
      rows.push({
        ...rows[0],
        id: "SOAK-1",
        revision: 1 + i / 5,
        period: "2026-02",
        amount: 10000 + (i / 5) * 2500,
        attachment: "fictional-soak-1.pdf",
      });
    const bytes = Buffer.from(recordsCsv(rows)),
      expectedInvoice = 80000 + i * 100 + Math.floor(i / 5) * 25;
    for (let repeat = 0; repeat < 2; repeat++) {
      state = await json("/api/import/records", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/octet-stream",
          "X-Tend-Revision": String(state.revision),
          "X-File-Name": `fictional-soak-${i}-${repeat}.csv`,
          "X-Period": period,
        },
        body: bytes,
      });
      assert.equal(state.metrics[0].invoiced, expectedInvoice);
      assert.equal(state.metrics[0].paid, 25000);
      assert.equal(state.metrics[0].forecast, 680000);
      assert.equal(state.review.exceptions.length, 0);
      assert.equal(state.review.duplicates.length, 1);
    }
    const reloaded = await json("/api/state");
    assert.deepEqual(reloaded.metrics, state.metrics);
    assert.deepEqual(reloaded.review, state.review);
    if (withEdits) {
      await page.goto(origin + "/#sheet?project=AC");
      await page.reload();
      await expect(
        page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
      ).toBeVisible();
      const address = page.getByLabel("Cell or range address"),
        formula = page.getByLabel("Formula or cell value");
      const locate = async () => {
        await address.fill("K15");
        await address.press("Enter");
      };
      await locate();
      await formula.fill("=SUM(C5:C7)+" + i);
      await formula.press("Enter");
      await page
        .getByRole("button", { name: "Save workbook", exact: true })
        .click();
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await page
        .getByRole("button", { name: "Undo spreadsheet change", exact: true })
        .click();
      await locate();
      await expect(formula).toHaveValue(
        i === 1 ? "" : "=SUM(C5:C7)+" + (i - 1),
      );
      await page
        .getByRole("button", { name: "Redo spreadsheet change", exact: true })
        .click();
      await locate();
      await expect(formula).toHaveValue("=SUM(C5:C7)+" + i);
      await page
        .getByRole("button", { name: "Save workbook", exact: true })
        .click();
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      state = await json("/api/state");
      const model = decode(state.workbook);
      try {
        assert.equal(model.getCellContent(0, 15, 11), "=SUM(C5:C7)+" + i);
        assert.equal(numeric(model, 0, 15, 11), 750000 + i);
      } finally {
        model.free();
      }
    }
    await page.goto(origin + "/#overview?project=AC");
    // A hash-only goto does not remount the app. These imports were made by the
    // test client, so explicitly reopen the current saved state as a user would.
    await page.reload();
    await expect(page.locator(".tv-forecast-value")).toHaveText("$680,000");
    await expect(
      page.locator(".tv-cost-strip").getByRole("button", { name: /^Invoiced/ }),
    ).toContainText("$" + expectedInvoice.toLocaleString("en-US"));
    await page
      .getByRole("navigation", { name: "Workspace views" })
      .getByRole("button", { name: /^Monthly review/ })
      .click();
    await expect(
      page.getByRole("region", { name: "Monthly review", exact: true }),
    ).toBeVisible();
    state = await post("/api/approve", {
      revision: state.revision,
      acknowledgeExceptions: false,
    });
    const snapshot = await json("/api/reports/" + january);
    assert.equal(snapshot.metrics[0].invoiced, 80000);
    assert.equal(snapshot.metrics[0].paid, 25000);
    for (const report of state.reports)
      assert.ok(!("workbook" in report) && !("sourceRecords" in report));
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Monthly review", exact: true }),
    ).toBeVisible();
    const memory = await page.evaluate(() => ({
      dom: document.querySelectorAll("*").length,
      heap: performance.memory?.usedJSHeapSize ?? null,
    }));
    const result = {
      cycle: i,
      period,
      revision: state.revision,
      expectedInvoice,
      reports: state.reports.length,
      elapsedMs: Date.now() - cycleStart,
      ...memory,
    };
    results.push(result);
    console.log(JSON.stringify(result));
    if (i < cycles)
      await delay(Math.max(0, interval - (Date.now() - cycleStart)));
  }
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(errors, []);
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({
    path: artifacts + "/final-review.png",
    fullPage: true,
  });
  const report = {
    status: "passed",
    fictional: true,
    cycles,
    withEdits,
    modelCalls: 0,
    elapsedMs: Date.now() - started,
    results,
    browserErrors,
    limits:
      "One isolated sequential operator. Not a concurrent capacity, leak-free, real-customer, or live-Astra claim.",
  };
  await writeFile(artifacts + "/result.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, results: undefined }));
} finally {
  await browser?.close();
  if (apiReady)
    try {
      await post("/api/workspace/delete", { confirmation: "DELETE WORKSPACE" });
    } catch (error) {
      cleanupError = error;
    }
  api.kill("SIGTERM");
  if (uiServer)
    await new Promise((resolve) => uiServer.httpServer.close(resolve));
  if (output.startsWith(join(tmpdir(), "tend-soak-")))
    await rm(output, { recursive: true, force: true });
}
if (cleanupError) throw cleanupError;
