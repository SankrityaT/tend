import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build, preview } from "vite";
import { webkit, chromium, expect } from "@playwright/test";
import ExcelJS from "exceljs";
// Use only the already-installed bundle. Never download a browser from this QA script.
const browserKind = process.env.TEND_QA_BROWSER ?? "webkit";
assert.ok(
  ["webkit", "chromium"].includes(browserKind),
  "Choose an already-installed webkit or chromium browser.",
);
const expected = webkit.executablePath(),
  cache = dirname(dirname(expected));
const installed = existsSync(cache)
  ? readdirSync(cache)
      .filter((name) => /^webkit-\d+$/.test(name))
      .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)))
      .map((name) => join(cache, name, "pw_run.sh"))
  : [];
const executable =
  process.env.TEND_WEBKIT_EXECUTABLE ??
  [expected, ...installed].find((path) => existsSync(path));
if (browserKind === "webkit" && (!executable || !existsSync(executable)))
  throw new Error(
    "No installed WebKit launcher was found. This script does not download browsers.",
  );
const engineName = browserKind === "webkit" ? "WebKit" : "Chromium";
const launchExecutable =
  browserKind === "webkit" ? executable : chromium.executablePath();
const installedRevision =
  launchExecutable.match(/(?:webkit|chromium)-(\d+)/)?.[1] ?? "custom";
const screenshots = {
  desktop: join(tmpdir(), "tend-" + browserKind + "-desktop.png"),
  mobile: join(tmpdir(), "tend-" + browserKind + "-mobile.png"),
};
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
const apiPort = await freePort(),
  uiPort = await freePort();
const apiOrigin = "http://127.0.0.1:" + apiPort,
  origin = "http://127.0.0.1:" + uiPort;
const workspace = "sheet-webkit-" + crypto.randomUUID();
const output = await mkdtemp(join(tmpdir(), "tend-webkit-build-"));
let browser, ui, api;
const pageErrors = [],
  checks = [];
let diagnostics = "",
  clipboardMode;
try {
  api = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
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
  api.stderr.on("data", (data) => {
    diagnostics += String(data).slice(0, 2000);
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (api.exitCode !== null)
      throw new Error("Isolated API failed: " + diagnostics);
    try {
      if ((await fetch(apiOrigin + "/api/health")).ok) break;
    } catch {
      /* Wait only for the local startup. */
    }
    await delay(100);
  }
  assert.equal((await fetch(apiOrigin + "/api/health")).status, 200);
  await build({
    configFile: false,
    root: process.cwd(),
    logLevel: "error",
    build: { outDir: output, emptyOutDir: true, target: "es2022" },
  });
  ui = await preview({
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
  browser =
    browserKind === "chromium"
      ? await chromium.launch()
      : await webkit.launch({ executablePath: executable, timeout: 15000 });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  let submittedSnapshot = "",
    acknowledgedSnapshot = "";
  page.on("request", (request) => {
    if (request.url().endsWith("/api/workbook/save"))
      submittedSnapshot = request.postDataJSON().bytes;
  });
  page.on("response", (response) => {
    if (response.url().endsWith("/api/workbook/save"))
      void response.json().then((value) => {
        acknowledgedSnapshot = value.importedWorkbook ?? value.workbook;
      });
  });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(origin);
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
  const explore = page.getByRole("button", {
    name: "Explore first",
    exact: true,
  });
  if (await explore.isVisible()) await explore.click();
  checks.push("real calculation engine opens");
  await expect(
    page.getByRole("button", { name: "Workbook", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cost table", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("#tend-cell-0-5-2")).toHaveText("Site works");
  await expect(page.locator("#tend-cell-0-5-2")).toHaveCSS("height", "28px");
  await expect(page.locator("#tend-cell-0-5-2")).toHaveCSS("font-size", "13px");
  await expect(
    page.getByRole("columnheader", { name: "B", exact: true }),
  ).toHaveCSS("height", "28px");
  await expect(page.getByRole("tablist", { name: "Worksheets" })).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "CH", exact: true }),
  ).toBeVisible();
  checks.push(
    "one compact spreadsheet preserves actual cells and worksheet tabs",
  );
  {
    const location = page.getByLabel("Cell or range address"),
      edit = page.getByLabel("Formula or cell value");
    for (const reference of ["L15", "K15"]) {
      await location.fill(reference);
      await location.press("Enter");
      await edit.fill("=SUM(C5:C7)");
      await edit.press("Enter");
      await page
        .getByRole("button", { name: "Save workbook", exact: true })
        .click();
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
    }
    await expect(
      page.getByRole("button", {
        name: "Undo spreadsheet change",
        exact: true,
      }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Undo spreadsheet change", exact: true })
      .click();
    await location.fill("K15");
    await location.press("Enter");
    await expect(edit).toHaveValue("");
    await location.fill("L15");
    await location.press("Enter");
    await expect(edit).toHaveValue("=SUM(C5:C7)");
    await page
      .getByRole("button", { name: "Redo spreadsheet change", exact: true })
      .click();
    await location.fill("K15");
    await location.press("Enter");
    await expect(edit).toHaveValue("=SUM(C5:C7)");
    await page
      .getByRole("button", { name: "Save workbook", exact: true })
      .click();
    await expect(page.locator(".t-save-status")).toHaveText("Saved");
    checks.push("bound repeated-formula Save retains undo/redo");
  }
  const workbook = new ExcelJS.Workbook(),
    sheet = workbook.addWorksheet("Browser QA fictional");
  sheet.getCell("A1").value = 100;
  sheet.getCell("B1").value = 20;
  sheet.getCell("C1").value = 30;
  sheet.getCell("D1").value = { formula: "SUM(B1:C1)" };
  const original = Buffer.from(await workbook.xlsx.writeBuffer());
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Open a workbook", exact: true })
    .click();
  await page.getByLabel("Choose workbook", { exact: true }).setInputFiles({
    name: "webkit-fictional.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: original,
  });
  await page
    .getByRole("button", { name: "Open working copy", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("grid", {
      name: "Browser QA fictional spreadsheet",
      exact: true,
    }),
  ).toBeVisible();
  const address = page.getByLabel("Cell or range address"),
    formula = page.getByLabel("Formula or cell value");
  async function go(value) {
    await address.fill(value);
    await address.press("Enter");
  }
  async function save() {
    await page
      .getByRole("button", { name: "Save workbook", exact: true })
      .click();
    await expect(page.locator(".t-save-status")).toHaveText("Saved");
  }
  await expect(
    page.locator("#tend-cell-0-1-4 .tend-sheet-cell-text"),
  ).toHaveText("50");
  await go("A1");
  await formula.fill("=SUM(B1:C1)");
  await formula.press("Enter");
  await save();
  const firstSnapshotBytesIdentical =
    submittedSnapshot === acknowledgedSnapshot;
  await expect(
    page.getByRole("button", { name: "Undo spreadsheet change", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Undo spreadsheet change", exact: true })
    .click();
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("100");
  await page
    .getByRole("button", { name: "Redo spreadsheet change", exact: true })
    .click();
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("50");
  checks.push("independent import, formula edit, Save, undo/redo after Save");
  await go("A1:D1");
  await page.getByRole("grid").press("Meta+C");
  await go("A4");
  await page.getByRole("grid").press("Meta+V");
  await expect(
    page.locator("#tend-cell-0-4-1 .tend-sheet-cell-text"),
  ).toHaveText("50");
  await go("A4");
  await expect(formula).toHaveValue("=SUM(B4:C4)");
  checks.push("native range clipboard retains relative formulas");
  try {
    await page.evaluate(() => navigator.clipboard.writeText("7\t8"));
    await go("B7");
    await page.getByRole("grid").press("Meta+V");
    await expect(
      page.locator("#tend-cell-0-7-2 .tend-sheet-cell-text"),
    ).toHaveText("7");
    await expect(
      page.locator("#tend-cell-0-7-3 .tend-sheet-cell-text"),
    ).toHaveText("8");
    clipboardMode = "native internal and external plain text";
  } catch (error) {
    if (
      !String(error).includes("NotAllowedError") &&
      !String(error).includes("denied")
    )
      throw error;
    clipboardMode =
      "native internal range verified; async external clipboard write not permitted by " +
      engineName;
  }
  const resize = page.getByRole("separator", {
    name: "Resize column C",
    exact: true,
  });
  await resize.focus();
  await resize.press("ArrowRight");
  await save();
  await page.reload();
  await expect(
    page.getByRole("grid", {
      name: "Browser QA fictional spreadsheet",
      exact: true,
    }),
  ).toBeVisible();
  await go("A4");
  await expect(formula).toHaveValue("=SUM(B4:C4)");
  const originals = await (await fetch(apiOrigin + "/api/originals")).json();
  assert.deepEqual(
    Buffer.from(
      await (
        await fetch(apiOrigin + "/api/originals/" + originals[0].id)
      ).arrayBuffer(),
    ),
    original,
  );
  const exported = await fetch(apiOrigin + "/api/export?independent=true");
  assert.equal(exported.status, 200);
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(Buffer.from(await exported.arrayBuffer()));
  assert.equal(reopened.worksheets[0].getCell("A4").formula, "SUM(B4:C4)");
  checks.push("reload, original preservation and supported export");
  await page.screenshot({ path: screenshots.desktop });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await go("C7");
  await expect(address).toHaveValue("C7");
  await expect
    .poll(async () => {
      const cell = await page.locator("#tend-cell-0-7-3").boundingBox();
      return Boolean(cell && cell.x >= 0 && cell.x + cell.width <= 390);
    })
    .toBe(true);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.screenshot({ path: screenshots.mobile });
  checks.push("column resizing and narrow viewport selection");
  assert.deepEqual(pageErrors, []);
  console.info(
    JSON.stringify(
      {
        browser: engineName + " " + browser.version(),
        installedRevision,
        firstSnapshotBytesIdentical,
        checks,
        clipboardMode,
        pageErrors,
        screenshots: [screenshots.desktop, screenshots.mobile],
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  if (api?.exitCode === null) {
    const result = await fetch(apiOrigin + "/api/workspace/delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "X-Tend-Client": "local-ui",
      },
      body: JSON.stringify({ confirmation: "DELETE WORKSPACE" }),
    });
    if (!result.ok) {
      process.exitCode = 1;
      console.error(
        "Fictional browser QA workspace cleanup failed:",
        result.status,
      );
    }
  }
  api?.kill("SIGTERM");
  if (ui) await new Promise((resolve) => ui.httpServer.close(resolve));
  if (output.startsWith(join(tmpdir(), "tend-webkit-build-")))
    await rm(output, { recursive: true, force: true });
}
