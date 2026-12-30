import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build, preview, type PreviewServer } from "vite";
import { expect, type Browser, type Page } from "@playwright/test";
import { openBrowser } from "./open-browser.js";
import ExcelJS from "exceljs";
import { decode } from "../server/calculation.js";

// A frozen production build keeps parallel development/HMR out of lifecycle tests.
let apiServer: ChildProcess, uiServer: PreviewServer, browser: Browser;
let origin = "",
  apiOrigin = "",
  outputDir = "",
  serverErrors = "";
const workspace = `sheet-integration-${crypto.randomUUID()}`;
async function freePort(): Promise<number> {
  const socket = createNetServer();
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
before(
  async () => {
    const apiPort = await freePort(),
      uiPort = await freePort();
    apiOrigin = `http://127.0.0.1:${apiPort}`;
    origin = `http://127.0.0.1:${uiPort}`;
    apiServer = spawn(
      process.execPath,
      ["--import", "tsx", "server/index.ts"],
      {
        env: {
          ...process.env,
          PORT: String(apiPort),
          APP_ORIGIN: origin,
          TEND_WORKSPACE_ID: workspace,
          TEND_PUBLIC: "false",
          OPENAI_API_KEY: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    apiServer.stdout?.resume();
    apiServer.stderr?.on("data", (chunk) => {
      serverErrors += String(chunk).slice(0, 3000);
    });
    for (let attempt = 0; attempt < 600; attempt++) {
      if (apiServer.exitCode !== null)
        throw new Error("Isolated sheet API failed: " + serverErrors);
      try {
        if ((await fetch(apiOrigin + "/api/health")).ok) break;
      } catch {
        /* Startup can take a moment. */
      }
      await delay(100);
    }
    assert.equal((await fetch(apiOrigin + "/api/health")).status, 200);
    outputDir = await mkdtemp(join(tmpdir(), "tend-sheet-integration-"));
    await build({
      configFile: false,
      resolve: { tsconfigPaths: true },
      root: process.cwd(),
      logLevel: "error",
      build: { outDir: outputDir, emptyOutDir: true, target: "es2022" },
    });
    uiServer = await preview({
      configFile: false,
      root: process.cwd(),
      build: { outDir: outputDir },
      preview: {
        host: "127.0.0.1",
        port: uiPort,
        strictPort: true,
        proxy: { "/api": apiOrigin },
      },
      logLevel: "error",
    });
    browser = await openBrowser();
  },
  { timeout: 180000 },
);
after(async () => {
  await browser?.close();
  let cleanupError: Error | null = null;
  if (apiOrigin && apiServer?.exitCode === null) {
    // This endpoint is scoped by the unique test-only workspace override above.
    const deletion = await fetch(apiOrigin + "/api/workspace/delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "X-Tend-Client": "local-ui",
      },
      body: JSON.stringify({ confirmation: "DELETE WORKSPACE" }),
    }).catch(() => null);
    // A server that never came up has nothing to clean, and is still stopped
    // below: left running, it would keep this file waiting for ever.
    if (deletion && !deletion.ok)
      cleanupError = new Error(
        `Test workspace cleanup failed with HTTP ${deletion.status}.`,
      );
  }
  apiServer?.kill("SIGTERM");
  if (uiServer)
    await new Promise<void>((resolve) =>
      uiServer.httpServer.close(() => resolve()),
    );
  if (outputDir.startsWith(join(tmpdir(), "tend-sheet-integration-")))
    await rm(outputDir, { recursive: true, force: true });
  if (cleanupError) throw cleanupError;
});
async function state() {
  const result = await fetch(apiOrigin + "/api/state");
  assert.equal(result.status, 200);
  return result.json();
}
function compareBoundFixtureBytes(leftBytes: string, rightBytes: string) {
  const left = decode(leftBytes),
    right = decode(rightBytes);
  const differences: unknown[] = [];
  try {
    const metadata = (model: ReturnType<typeof decode>) => ({
      name: model.getName(),
      locale: model.getLocale(),
      language: model.getLanguage(),
      timezone: model.getTimezone(),
      selection: model.getSelectedView(),
      worksheets: model.getWorksheetsProperties(),
      theme: model.getTheme(),
      names: model.getDefinedNameList(),
    });
    if (JSON.stringify(metadata(left)) !== JSON.stringify(metadata(right)))
      differences.push({
        metadata: { submitted: metadata(left), acknowledged: metadata(right) },
      });
    for (
      let sheet = 0;
      sheet < left.getWorksheetsProperties().length;
      sheet++
    ) {
      const props = (model: ReturnType<typeof decode>) => ({
        frozenRows: model.getFrozenRowsCount(sheet),
        frozenColumns: model.getFrozenColumnsCount(sheet),
        widths: Array.from({ length: 60 }, (_, i) =>
          model.getColumnWidth(sheet, i + 1),
        ),
        heights: Array.from({ length: 25 }, (_, i) =>
          model.getRowHeight(sheet, i + 1),
        ),
        grid: model.getShowGridLines(sheet),
        conditional: model.getConditionalFormattingList(sheet),
      });
      if (JSON.stringify(props(left)) !== JSON.stringify(props(right)))
        differences.push({
          sheet,
          view: { submitted: props(left), acknowledged: props(right) },
        });
      const positions = new Set<string>();
      for (const model of [left, right])
        for (let column = 1; column <= 60; column++)
          for (const row of model.getRowsWithData(sheet, column))
            positions.add(row + ":" + column);
      for (const position of positions) {
        const [row, column] = position.split(":").map(Number);
        const cell = (model: ReturnType<typeof decode>) => ({
          content: model.getCellContent(sheet, row, column),
          value: model.getFormattedCellValue(sheet, row, column),
          type: model.getCellType(sheet, row, column),
          style: model.getCellStyle(sheet, row, column),
        });
        const a = cell(left),
          b = cell(right);
        if (JSON.stringify(a) !== JSON.stringify(b))
          differences.push({
            sheet,
            row,
            column,
            submitted: a,
            acknowledged: b,
          });
      }
    }
    return differences;
  } finally {
    left.free();
    right.free();
  }
}
async function address(page: Page, value: string) {
  const input = page.getByLabel("Cell or range address");
  await input.fill(value);
  await input.press("Enter");
}
async function navigate(page: Page, name: string) {
  if (name === "Spreadsheet") {
    await page
      .getByRole("navigation", { name: "Workspace views" })
      .getByRole("button", { name: "Sheet", exact: true })
      .click();
    return;
  }
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: new RegExp("^" + name) })
    .click();
}
async function open(recordWasm = false): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  if (recordWasm)
    await page.addInitScript(`(() => {
    window.__tendBenchmarkWasm = [];
    const remember = result => {
      const instance = result instanceof WebAssembly.Instance ? result : result.instance;
      if (instance) for (const value of Object.values(instance.exports)) {
        if (value instanceof WebAssembly.Memory && !window.__tendBenchmarkWasm.some(ref => ref.deref() === value)) window.__tendBenchmarkWasm.push(new WeakRef(value));
      }
      return result;
    };
    for (const name of ['instantiate', 'instantiateStreaming']) {
      const original = WebAssembly[name];
      if (original) WebAssembly[name] = async function(...args) { return remember(await Reflect.apply(original, WebAssembly, args)); };
    }
  })()`);
  // A bare visit opens the agent desk; these tests work in the grid.
  await page.goto(origin + "/#sheet");
  await expect(page.getByRole("grid")).toBeVisible();
  const setup = page.getByRole("button", {
    name: "Explore first",
    exact: true,
  });
  if (await setup.isVisible()) await setup.click();
  return page;
}
// The header keeps one primary action; Save and Export live in the "…" menu,
// and the desktop sidebar is an icon rail whose panel holds Import workbook.
async function saveWorkbook(page: Page) {
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Save workbook", exact: true })
    .click();
}
async function expandNav(page: Page) {
  const expand = page.getByRole("button", {
    name: "Expand navigation",
    exact: true,
  });
  if (await expand.count()) await expand.click();
}
async function importWorkbook(page: Page) {
  await expandNav(page);
  await page
    .getByRole("complementary", { name: "Workspace navigation", exact: true })
    .getByRole("button", { name: "Import workbook", exact: true })
    .click();
}
async function upload(page: Page, bytes: Buffer, name: string) {
  await importWorkbook(page);
  await page.getByLabel("Choose workbook", { exact: true }).setInputFiles({
    name,
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: bytes,
  });
  await page
    .getByRole("button", { name: "Open working copy", exact: true })
    .click();
  // As long as Tend itself allows a file. How fast it is depends on what else
  // the computer is doing, and is not what these tests are about.
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20000 });
  // The workbook that was brought in is the one that is open, on its own.
  await expect(page).toHaveURL(/workbook=imported/);
  await expect(
    page.getByRole("heading", { name, level: 1, exact: true }),
  ).toBeVisible();
}

test(
  "real app protects source values, saves permitted formatting and names, and commits active inputs before navigation",
  { timeout: 60000 },
  async () => {
    const page = await open(),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await address(page, "D5");
      await expect(
        page.getByText("Source-linked", { exact: true }),
      ).toBeVisible();
      const formula = page.getByLabel("Formula or cell value");
      await expect(formula).toHaveAttribute("readonly", "");
      await page.getByRole("grid").press("Delete");
      await expect(page.getByRole("alert")).toContainText(
        "Correct its record in Monthly review",
      );
      await page.getByRole("button", { name: "Bold", exact: true }).click();
      await page.getByRole("button", { name: "Number", exact: true }).click();
      await page.getByRole("menuitemradio", { name: /Currency/ }).click();
      await saveWorkbook(page);
      await expect(
        page.getByRole("status").filter({ hasText: "Workbook saved." }),
      ).toBeVisible();
      let saved = await state(),
        model = decode(saved.workbook);
      try {
        assert.equal(model.getCellStyle(0, 5, 4).style.font.b, true);
        assert.equal(model.getCellContent(0, 5, 4), "120000");
        assert.equal(model.getFormattedCellValue(0, 5, 4), "$120,000.00");
      } finally {
        model.free();
      }
      await address(page, "B5");
      await formula.fill("Site works, revised label");
      // No Enter: the real toolbar's focus transition must apply the pending cell.
      await saveWorkbook(page);
      await expect
        .poll(async () => (await state()).projects[0].lines[0].name)
        .toBe("Site works, revised label");
      await navigate(page, "Overview");
      await expect(
        page.getByRole("region", { name: "Project overview" }),
      ).toContainText("Site works, revised label");
      await navigate(page, "Spreadsheet");
      await address(page, "G5");
      await formula.fill("31000");
      // No Enter here either: changing views must notice the just-committed edit.
      await navigate(page, "Overview");
      await expect(
        page.getByRole("dialog", { name: "Keep your workbook changes?" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Save and continue", exact: true })
        .click();
      await expect(page.locator(".tv-forecast-value")).toHaveText("$681,000");
      saved = await state();
      model = decode(saved.workbook);
      try {
        assert.equal(model.getCellContent(0, 5, 7), "31000");
        assert.equal(model.getCellContent(0, 5, 4), "120000");
      } finally {
        model.free();
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  },
);

test(
  "project worksheet tabs update app context without discarding dirty cells or engine undo history",
  { timeout: 60000 },
  async () => {
    const page = await open(),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await address(page, "G5");
      const formula = page.getByLabel("Formula or cell value");
      // Establish this test's own baseline, independent of test ordering.
      await formula.fill("31000");
      await formula.press("Enter");
      await saveWorkbook(page);
      await expect
        .poll(async () => (await state()).projects[0].lines[0].remaining)
        .toBe(3100000);
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await address(page, "G5");
      await formula.fill("32000");
      // The worksheet tab commits the active input, but must not reload the model.
      await page.getByRole("tab", { name: "CH", exact: true }).click();
      await expect(
        page.getByRole("grid", {
          name: "CH spreadsheet",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.locator(".t-header-title h1")).toHaveText(
        "Canal House",
      );
      await expect(
        page.getByRole("status").filter({ hasText: "Unsaved changes" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
      ).toBeEnabled();
      await page
        .getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Redo spreadsheet change",
          exact: true,
        }),
      ).toBeEnabled();
      await page.getByRole("tab", { name: "AC", exact: true }).click();
      await address(page, "G5");
      await expect(formula).toHaveValue("31000");
      await page
        .getByRole("button", {
          name: "Redo spreadsheet change",
          exact: true,
        })
        .click();
      await expect(formula).toHaveValue("32000");
      await page.getByRole("tab", { name: "CH", exact: true }).click();
      await navigate(page, "Overview");
      await expect(
        page.getByRole("dialog", {
          name: "Keep your workbook changes?",
        }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: "Save and continue",
          exact: true,
        })
        .click();
      await expect(page.locator(".t-header-title h1")).toHaveText(
        "Canal House",
      );
      await expect(page.locator(".tv-forecast-value")).toHaveText("$470,000");
      assert.equal((await state()).projects[0].lines[0].remaining, 3200000);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  },
);

test(
  "a project preference changed during cold calculation-engine startup opens the matching worksheet",
  { timeout: 20000 },
  async () => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    let release!: () => void, requested!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engineRequested = new Promise<void>((resolve) => {
      requested = resolve;
    });
    await page.route(/\.wasm(?:\?|$)/, async (route) => {
      requested();
      await gate;
      await route.continue();
    });
    try {
      await page.goto(origin + "/#sheet", { waitUntil: "domcontentloaded" });
      await engineRequested;
      const explore = page.getByRole("button", {
        name: "Explore first",
        exact: true,
      });
      if (await explore.isVisible()) await explore.click();
      await expandNav(page);
      await page
        .getByRole("button", { name: "Choose project workbook", exact: true })
        .click();
      await page.getByRole("menuitem", { name: /Canal House/ }).click();
      await expect(page.locator(".t-header-title h1")).toHaveText(
        "Canal House",
      );
      release();
      await expect(
        page.getByRole("grid", { name: "CH spreadsheet", exact: true }),
      ).toBeVisible();
    } finally {
      release();
      await page.close();
    }
  },
);

test(
  "real app imports an independent workbook and preserves formula edit history, save, reload, export, and originals",
  { timeout: 45000 },
  async () => {
    const page = await open(),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Custom");
      sheet.getCell("A1").value = 100;
      sheet.getCell("B1").value = 20;
      sheet.getCell("C1").value = 30;
      const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
      const transitions = await page.evaluateHandle(`(() => {
        const history = [];
        const capture = () => {
          const value = {
            grid: document.querySelector('[role="grid"]')?.getAttribute('aria-label') ?? null,
            independent: location.hash.includes('workbook=imported'),
            readOnly: document.querySelector('[aria-label="Formula or cell value"]')?.readOnly ?? null,
            dialog: Boolean(document.querySelector('dialog[open], [role="dialog"]'))
          };
          if (JSON.stringify(value) !== JSON.stringify(history.at(-1))) history.push(value);
        };
        const observer = new MutationObserver(capture);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true });
        capture();
        return { history, observer };
      })()`);
      for (let iteration = 0; iteration < 3; iteration++) {
        await upload(page, bytes, `custom-${iteration}.xlsx`);
        if (iteration === 0) {
          const seen = await transitions.evaluate((raw) => {
            const value = raw as {
              observer: MutationObserver;
              history: {
                grid: string | null;
                independent: boolean;
                readOnly: boolean | null;
                dialog: boolean;
              }[];
            };
            value.observer.disconnect();
            return value.history;
          });

          assert.equal(
            seen.some(
              (value) =>
                value.independent &&
                !value.dialog &&
                value.grid === "AC spreadsheet" &&
                value.readOnly === false,
            ),
            false,
            "The previous workbook must not remain editable at the imported workbook's address.",
          );
        }
        // Deliberately mirror the original test: do not add a sleep or wait for
        // the new model's worksheet name before editing the visible formula bar.
        const formula = page.getByLabel("Formula or cell value");
        await formula.fill("=SUM(B1:C1)");
        await formula.press("Enter");
        await expect(
          page.getByRole("button", {
            name: "Undo spreadsheet change",
            exact: true,
          }),
        ).toBeEnabled();
        await page
          .getByRole("button", { name: "Undo spreadsheet change", exact: true })
          .click();
        await expect(
          page.getByRole("button", {
            name: "Redo spreadsheet change",
            exact: true,
          }),
        ).toBeEnabled();
        await page
          .getByRole("button", { name: "Redo spreadsheet change", exact: true })
          .click();
        await saveWorkbook(page);
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: "Everything is saved as you go" }),
        ).toBeVisible();
        const saved = await state(),
          model = decode(saved.importedWorkbook);
        try {
          assert.equal(model.getCellContent(0, 1, 1), "=SUM(B1:C1)");
          assert.equal(model.getFormattedCellValue(0, 1, 1), "50");
        } finally {
          model.free();
        }
        await page.reload();
        await expect(
          page.getByRole("grid", { name: "Custom spreadsheet", exact: true }),
        ).toBeVisible();
        const originalRows = await (
          await fetch(apiOrigin + "/api/originals")
        ).json();
        const original = originalRows.find(
          (row: { name: string }) => row.name === `custom-${iteration}.xlsx`,
        );
        assert.ok(original);
        assert.deepEqual(
          Buffer.from(
            await (
              await fetch(apiOrigin + "/api/originals/" + original.id)
            ).arrayBuffer(),
          ),
          bytes,
        );
        const exported = await fetch(
          apiOrigin + "/api/export?independent=true",
        );
        assert.equal(exported.status, 200);
        const reopened = new ExcelJS.Workbook();
        await reopened.xlsx.load(
          Buffer.from(await exported.arrayBuffer()) as never,
        );
        assert.equal(
          reopened.worksheets[0].getCell("A1").formula,
          "SUM(B1:C1)",
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  },
);

test(
  "successful saves preserve current-session undo and redo across repeated value and formatting changes",
  { timeout: 60000 },
  async () => {
    const page = await open();
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Save history");
      sheet.getCell("A1").value = 100;
      await upload(
        page,
        Buffer.from(await workbook.xlsx.writeBuffer()),
        "save-history.xlsx",
      );
      const formula = page.getByLabel("Formula or cell value"),
        undo = page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
        redo = page.getByRole("button", {
          name: "Redo spreadsheet change",
          exact: true,
        });
      await formula.fill("125");
      await formula.press("Enter");
      await expect(undo).toBeEnabled();
      await saveWorkbook(page);
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      await expect(undo).toBeEnabled();
      await undo.click();
      await address(page, "A1");
      await expect(formula).toHaveValue("100");
      await redo.click();
      await expect(formula).toHaveValue("125");
      for (let cycle = 0; cycle < 3; cycle++) {
        await page.getByRole("button", { name: "Bold", exact: true }).click();
        const expected = cycle % 2 === 0 ? "600" : "400",
          prior = cycle % 2 === 0 ? "400" : "600";
        await saveWorkbook(page);
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: "Everything is saved as you go" }),
        ).toBeVisible();
        await expect(page.locator("#tend-cell-0-1-1")).toHaveCSS(
          "font-weight",
          expected,
        );
        await undo.click();
        await expect(page.locator("#tend-cell-0-1-1")).toHaveCSS(
          "font-weight",
          prior,
        );
        await redo.click();
        await expect(page.locator("#tend-cell-0-1-1")).toHaveCSS(
          "font-weight",
          expected,
        );
        await expect(formula).toHaveValue("125");
      }
      await saveWorkbook(page);
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      const saved = await state(),
        model = decode(saved.importedWorkbook);
      try {
        assert.equal(model.getCellContent(0, 1, 1), "125");
        assert.equal(model.getCellStyle(0, 1, 1).style.font.b, true);
      } finally {
        model.free();
      }
    } finally {
      await page.close();
    }
  },
);

test(
  "30,000-cell production workbook keeps DOM bounded through sustained scroll/edit cycles",
  // Hundreds of steps. What it asks is that the page stays small, not that
  // the computer it runs on is quick.
  { timeout: 300000 },
  async () => {
    const page = await open(true),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const protocol = await page.context().newCDPSession(page);
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Dense 30k");
      for (let row = 1; row <= 1000; row++)
        for (let column = 1; column <= 30; column++)
          sheet.getCell(row, column).value =
            column === 1
              ? `PKG-${row}`
              : column === 2
                ? `Fictional work package ${row}`
                : column === 4
                  ? { formula: `C${row}*2` }
                  : row * 100 + column;
      sheet.getColumn(1).width = 10;
      sheet.getColumn(2).width = 28;
      for (let column = 3; column <= 30; column++)
        sheet.getColumn(column).width = 14;
      const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
      let responseFinished = 0;
      page.on("response", (response) => {
        if (response.url().endsWith("/api/import/workbook"))
          void response.finished().then(() => {
            responseFinished = performance.now();
          });
      });
      await importWorkbook(page);
      await page.getByLabel("Choose workbook", { exact: true }).setInputFiles({
        name: "fictional-30000-cells.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: bytes,
      });
      const importStarted = performance.now();
      await page
        .getByRole("button", { name: "Open working copy", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toHaveCount(0, {
        timeout: 20000,
      });
      await expect(
        page.getByRole("grid", { name: "Dense 30k spreadsheet", exact: true }),
      ).toBeVisible();
      await expect(
        page.locator("#tend-cell-0-1-4 .tend-sheet-cell-text"),
      ).toHaveText("206");
      const gridReady = performance.now();
      await expect(
        page.getByText("30,000 cells filled in", { exact: true }),
      ).toBeVisible();
      let maxCells = await page.getByRole("gridcell").count();
      const connectedNodes = () =>
        page.evaluate(() => {
          const walker = document.createTreeWalker(
            document,
            NodeFilter.SHOW_ALL,
          );
          let count = 0;
          while (walker.nextNode()) count++;
          return count;
        });
      const wasmBytes = () =>
        page.evaluate<number[]>(
          "window.__tendBenchmarkWasm.map(ref => ref.deref()?.buffer.byteLength ?? 0)",
        );
      await protocol.send("Performance.enable");
      await protocol.send("HeapProfiler.collectGarbage");
      const baseline = {
        heap: await protocol.send("Runtime.getHeapUsage"),
        dom: await protocol.send("Memory.getDOMCounters"),
        connectedNodes: await connectedNodes(),
        wasmLinearBufferBytes: await wasmBytes(),
      };
      console.info(
        "TEND_BENCH_PHASE",
        "mounted",
        baseline.connectedNodes,
        baseline.wasmLinearBufferBytes,
      );
      const scrollTimes: number[] = [],
        editTimes: number[] = [],
        samples: {
          edits: number;
          heap: object;
          dom: object;
          cells: number;
          connectedNodes: number;
          wasmLinearBufferBytes: number[];
        }[] = [];
      const workloadStarted = performance.now();
      const formula = page.getByLabel("Formula or cell value");
      for (let block = 0; block < 3; block++) {
        for (let offset = 0; offset < 40; offset++) {
          const iteration = block * 40 + offset,
            row = ((iteration * 37) % 970) + 1;
          const scrollStarted = performance.now();
          await address(page, `AD${row}`);
          await expect(page.locator(`#tend-cell-0-${row}-30`)).toBeVisible();
          scrollTimes.push(performance.now() - scrollStarted);
          await address(page, `C${row}`);
          await formula.fill(String(100000 + iteration));
          const editStarted = performance.now();
          await formula.press("Enter");
          await expect(
            page.locator(`#tend-cell-0-${row}-4 .tend-sheet-cell-text`),
          ).toHaveText(String(200000 + iteration * 2));
          editTimes.push(performance.now() - editStarted);
          maxCells = Math.max(
            maxCells,
            await page.getByRole("gridcell").count(),
          );
        }
        await protocol.send("HeapProfiler.collectGarbage");
        samples.push({
          edits: (block + 1) * 40,
          heap: await protocol.send("Runtime.getHeapUsage"),
          dom: await protocol.send("Memory.getDOMCounters"),
          cells: await page.getByRole("gridcell").count(),
          connectedNodes: await connectedNodes(),
          wasmLinearBufferBytes: await wasmBytes(),
        });
        console.info("TEND_BENCH_PHASE", "edited", (block + 1) * 40);
      }
      const workloadMs = performance.now() - workloadStarted;
      console.info("TEND_BENCH_PHASE", "checking detached DOM");
      await protocol.send("DOM.enable");
      const detached = await protocol.send("DOM.getDetachedDomNodes");
      const detachedSummary = detached.detachedNodes.map((value) => ({
        name: value.treeNode.nodeName,
        attributes: value.treeNode.attributes?.filter(
          (_, i, all) => all[i - 1] === "class" || all[i] === "class",
        ),
        retained: value.retainedNodeIds.length,
      }));
      await protocol.send("DOM.disable");
      console.info(
        "TEND_BENCH_PHASE",
        "detached DOM checked",
        detachedSummary.length,
      );
      await delay(500);
      await protocol.send("HeapProfiler.collectGarbage");
      const afterIdleGc = {
        heap: await protocol.send("Runtime.getHeapUsage"),
        dom: await protocol.send("Memory.getDOMCounters"),
        connectedNodes: await connectedNodes(),
        wasmLinearBufferBytes: await wasmBytes(),
      };
      assert.ok(
        maxCells < 1200,
        `Virtualization rendered ${maxCells} cells, not a bounded viewport.`,
      );
      await saveWorkbook(page);
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      const saved = await state(),
        model = decode(saved.importedWorkbook);
      try {
        assert.equal(model.getCellContent(0, 1, 3), "100000");
        assert.equal(model.getFormattedCellValue(0, 1, 4), "200000");
        assert.equal(
          model.getCellContent(0, ((119 * 37) % 970) + 1, 3),
          "100119",
        );
      } finally {
        model.free();
      }
      const cold = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
      });
      let coldOpenMs: number;
      try {
        const started = performance.now();
        await cold.goto(origin + "/#sheet?workbook=imported");
        await expect(
          cold.getByRole("grid", {
            name: "Dense 30k spreadsheet",
            exact: true,
          }),
        ).toBeVisible();
        coldOpenMs = performance.now() - started;
      } finally {
        await cold.close();
      }
      const sortedScroll = [...scrollTimes].sort((a, b) => a - b),
        sortedEdit = [...editTimes].sort((a, b) => a - b);
      await protocol.send("HeapProfiler.collectGarbage");
      const nativeControlBefore = await protocol.send("Memory.getDOMCounters");
      await page.evaluate(() => {
        const input = document.createElement("input");
        input.setAttribute("aria-label", "Native input memory control");
        input.spellcheck = false;
        input.style.cssText =
          "position:fixed;top:4px;left:4px;z-index:99999;width:80px;height:24px";
        document.body.append(input);
        const focus = document.createElement("input");
        focus.setAttribute("aria-label", "Native focus memory control");
        focus.style.cssText =
          "position:fixed;top:4px;left:88px;z-index:99999;width:80px;height:24px";
        document.body.append(focus);
      });
      for (let iteration = 0; iteration < 120; iteration++) {
        await page
          .getByLabel("Native input memory control", { exact: true })
          .fill(String(iteration));
        await page
          .getByLabel("Native focus memory control", { exact: true })
          .focus();
      }
      await protocol.send("HeapProfiler.collectGarbage");
      const nativeControlAfter = await protocol.send("Memory.getDOMCounters");
      await page
        .getByLabel("Native input memory control", { exact: true })
        .evaluate((input) => input.remove());
      await page
        .getByLabel("Native focus memory control", { exact: true })
        .evaluate((input) => input.remove());
      await protocol.send("HeapProfiler.collectGarbage");
      const nativeControlAfterRemoval = await protocol.send(
        "Memory.getDOMCounters",
      );
      console.info(
        "TEND_30000_CELL_BENCHMARK",
        JSON.stringify({
          browser: browser.version(),
          host: `${process.platform}/${process.arch}`,
          viewport: [1440, 1000],
          populatedCells: 30000,
          formulas: 1000,
          xlsxBytes: bytes.length,
          warmEngineImportToGridMs: Math.round(gridReady - importStarted),
          responseToGridMs: responseFinished
            ? Math.round(gridReady - responseFinished)
            : null,
          coldPageOpenMs: Math.round(coldOpenMs),
          edits: 120,
          scrollJumps: 240,
          workloadMs: Math.round(workloadMs),
          maxRenderedCells: maxCells,
          automationInclusiveScrollMedianMs: Math.round(sortedScroll[60]),
          automationInclusiveScrollP95Ms: Math.round(sortedScroll[114]),
          enterToObservedRecalculationMedianMs: Math.round(sortedEdit[60]),
          enterToObservedRecalculationP95Ms: Math.round(sortedEdit[114]),
          baselinePostGc: baseline,
          afterBlocksPostGc: samples,
          detachedDomTreeCount: detachedSummary.length,
          detachedDomTreeSummary: detachedSummary.slice(0, 8),
          afterIdleGc,
          nativeInputControl: {
            fills: 120,
            before: nativeControlBefore,
            after: nativeControlAfter,
            afterRemoval: nativeControlAfterRemoval,
          },
          note: "Timings include Playwright observation overhead. Heap numbers are CDP isolate/GC/backing-storage counters, not full process RSS or a claim about arbitrary files.",
        }),
      );
      assert.deepEqual(errors, []);
    } finally {
      await protocol.detach();
      await page.close();
    }
  },
);

test(
  "actual app preserves composed Unicode, multiline and literal text through keyboard editing, save and export",
  { timeout: 60000 },
  async () => {
    const page = await open(),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Keyboard checks");
      sheet.getCell("A1").value = 7;
      sheet.getCell("B1").value = "Initial text";
      sheet.getCell("C1").value = 11;
      await upload(
        page,
        Buffer.from(await workbook.xlsx.writeBuffer()),
        "keyboard-checks.xlsx",
      );
      let sent = 0;
      page.on("request", (request) => {
        if (
          request.url().endsWith("/api/live/edits") &&
          request.method() === "POST"
        )
          sent++;
      });
      await address(page, "B1");
      await page.getByRole("grid").press("Enter");
      const editor = page.getByRole("textbox", {
        name: "Edit B1",
        exact: true,
      });
      await editor.evaluate((element) =>
        element.dispatchEvent(
          new CompositionEvent("compositionstart", { bubbles: true }),
        ),
      );
      await editor.fill("第一批 😀\nFreight & duty");
      await editor.evaluate((element) =>
        element.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            isComposing: true,
            bubbles: true,
          }),
        ),
      );
      // Half a word is not sent to anybody.
      await delay(300);
      assert.equal(sent, 0);
      await editor.evaluate((element) =>
        element.dispatchEvent(
          new CompositionEvent("compositionend", {
            bubbles: true,
            data: "第一批 😀",
          }),
        ),
      );
      await editor.press("Enter");
      await expect.poll(() => sent).toBeGreaterThan(0);
      const formula = page.getByLabel("Formula or cell value");
      await address(page, "D1");
      await formula.fill('=IF("😀"="😀",A1,C1)');
      await formula.evaluate((element) => {
        const input = element as HTMLInputElement,
          start = input.value.indexOf("A1");
        input.setSelectionRange(start, start + 2);
      });
      await formula.press("F4");
      await expect(formula).toHaveValue('=IF("😀"="😀",$A$1,C1)');
      await formula.press("Enter");
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      await page.evaluate(() =>
        navigator.clipboard.writeText("'=1+1\tRésumé\n汉字\t=1+2"),
      );
      await address(page, "B2");
      await page.getByRole("grid").press("ControlOrMeta+V");
      await expect(
        page.locator("#tend-cell-0-3-3 .tend-sheet-cell-text"),
      ).toHaveText("3");
      await address(page, "BH3000");
      await expect(page.locator("#tend-cell-0-3000-60")).toBeVisible();
      await page.getByRole("grid").press("ControlOrMeta+Home");
      await expect(page.getByLabel("Cell or range address")).toHaveValue("A1");
      await page.getByRole("grid").press("ControlOrMeta+End");
      await expect(page.getByLabel("Cell or range address")).toHaveValue("D3");
      await page.getByRole("grid").press("Shift+ArrowLeft");
      await expect(page.getByLabel("Cell or range address")).toHaveValue(
        "C3:D3",
      );
      await page.getByRole("grid").press("Escape");
      await saveWorkbook(page);
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      await address(page, "B1");
      await formula.fill("x".repeat(8193));
      await formula.press("Enter");
      await expect(page.getByRole("alert")).toContainText("8,192");
      await formula.press("Escape");
      const saved = await state(),
        model = decode(saved.importedWorkbook);
      try {
        assert.equal(
          model.getFormattedCellValue(0, 1, 2),
          "第一批 😀\nFreight & duty",
        );
        assert.equal(model.getCellType(0, 2, 2), 2);
        assert.equal(model.getFormattedCellValue(0, 2, 2), "=1+1");
        assert.equal(model.getFormattedCellValue(0, 3, 2), "汉字");
        assert.equal(model.getFormattedCellValue(0, 1, 4), "7");
      } finally {
        model.free();
      }
      const exported = await fetch(apiOrigin + "/api/export?independent=true");
      assert.equal(exported.status, 200);
      const reopened = new ExcelJS.Workbook();
      await reopened.xlsx.load(
        Buffer.from(await exported.arrayBuffer()) as never,
      );
      assert.equal(
        reopened.worksheets[0].getCell("B1").value,
        "第一批 😀\nFreight & duty",
      );
      assert.equal(reopened.worksheets[0].getCell("B2").value, "=1+1");
      assert.equal(reopened.worksheets[0].getCell("B2").formula, undefined);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  },
);

test(
  "actual save shortcut reports unapplied drafts honestly and never submits rejected or composing input",
  { timeout: 60000 },
  async () => {
    const page = await open();
    // What is typed goes by itself. The shortcut finishes the cell that is
    // open, and says when everything is in.
    let sent = 0;
    page.on("request", (request) => {
      if (
        request.url().endsWith("/api/live/edits") &&
        request.method() === "POST"
      )
        sent++;
    });
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Save shortcuts");
      sheet.getCell("A1").value = 7;
      sheet.getCell("B1").value = 11;
      await upload(
        page,
        Buffer.from(await workbook.xlsx.writeBuffer()),
        "save-shortcuts.xlsx",
      );
      const formula = page.getByLabel("Formula or cell value");
      await formula.fill("9");
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      const held = async () => {
        const m = decode((await state()).importedWorkbook);
        try {
          return m.getCellContent(0, 1, 1);
        } finally {
          m.free();
        }
      };
      await formula.press("ControlOrMeta+S");
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      assert.equal(await held(), "9");
      const before = sent;
      await formula.fill('+WEBSERVICE("https://example.com")');
      await formula.press("ControlOrMeta+S");
      await expect(page.getByRole("alert")).toContainText("not supported");
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      assert.equal(await held(), "9");
      assert.equal(
        await page.evaluate(() => {
          const event = new Event("beforeunload", { cancelable: true });
          window.dispatchEvent(event);
          return event.defaultPrevented;
        }),
        true,
      );
      await formula.press("Escape");
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await formula.evaluate((element) =>
        element.dispatchEvent(
          new CompositionEvent("compositionstart", { bubbles: true }),
        ),
      );
      await formula.fill("10");
      await formula.press("ControlOrMeta+S");
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      assert.equal(sent, before);
      assert.equal(await held(), "9");
      await formula.evaluate((element) =>
        element.dispatchEvent(
          new CompositionEvent("compositionend", { bubbles: true }),
        ),
      );
      await formula.press("Escape");
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await formula.fill("10");
      await formula.press("Enter");
      const outsideGrid = page.getByRole("button", {
        name: "Workbook actions",
        exact: true,
      });
      await outsideGrid.focus();
      await outsideGrid.press("ControlOrMeta+S");
      await expect.poll(held).toBe("10");
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await address(page, "B1");
      await formula.fill("=1/0");
      await formula.press("ControlOrMeta+S");
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Everything is saved as you go" }),
      ).toBeVisible();
      await expect(
        page.getByText("Calculation needs attention", { exact: true }),
      ).toBeVisible();
      const saved = await state(),
        model = decode(saved.importedWorkbook);
      try {
        assert.equal(model.getCellContent(0, 1, 1), "10");
        assert.equal(model.getCellType(0, 1, 2), 16);
      } finally {
        model.free();
      }
    } finally {
      await page.close();
    }
  },
);

test(
  "browser Back protects an unapplied editor draft rather than unmounting and losing it",
  { timeout: 60000 },
  async () => {
    const page = await open();
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Back guard");
      sheet.getCell("A1").value = 100;
      await upload(
        page,
        Buffer.from(await workbook.xlsx.writeBuffer()),
        "back-guard.xlsx",
      );
      await navigate(page, "Home");
      await navigate(page, "Spreadsheet");
      const formula = page.getByLabel("Formula or cell value");
      await formula.fill("125");
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      // It is finished and kept on the way out, and nobody is asked.
      await page.goBack();
      await expect(
        page.getByRole("textbox", { name: "Message", exact: true }),
      ).toBeVisible();
      const after = decode((await state()).importedWorkbook);
      try {
        assert.equal(after.getCellContent(0, 1, 1), "125");
      } finally {
        after.free();
      }
      await navigate(page, "Spreadsheet");
      await address(page, "A1");
      const rejected = '+WEBSERVICE("https://example.com")';
      await formula.fill(rejected);
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      await page.goBack();
      await expect(
        page.getByRole("grid", { name: "Back guard spreadsheet", exact: true }),
      ).toBeVisible();
      await expect(formula).toHaveValue(rejected);
      await expect(page.locator(".t-save-status")).toHaveText("Editing");
      await expect(page).toHaveURL(/#sheet/);
      const unchanged = decode((await state()).importedWorkbook);
      try {
        assert.equal(unchanged.getCellContent(0, 1, 1), "125");
      } finally {
        unchanged.free();
      }
      await formula.press("Escape");
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
    } finally {
      await page.close();
    }
  },
);

test(
  "saving an independently edited multi-formula workbook retains undo despite serialization ordering",
  { timeout: 20000 },
  async () => {
    const page = await open();
    try {
      const workbook = new ExcelJS.Workbook(),
        sheet = workbook.addWorksheet("Formula ordering");
      sheet.getCell("A1").value = 100;
      sheet.getCell("B1").value = 20;
      sheet.getCell("C1").value = 30;
      sheet.getCell("D1").value = { formula: "SUM(B1:C1)" };
      await upload(
        page,
        Buffer.from(await workbook.xlsx.writeBuffer()),
        "formula-ordering.xlsx",
      );
      await address(page, "A1");
      const formula = page.getByLabel("Formula or cell value");
      await formula.fill("=SUM(B1:C1)");
      await formula.press("Enter");
      await expect(
        page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
      ).toBeEnabled();
      await saveWorkbook(page);
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await expect(
        page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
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
      await expect(
        page.locator("#tend-cell-0-1-4 .tend-sheet-cell-text"),
      ).toHaveText("50");
    } finally {
      await page.close();
    }
  },
);

test(
  "bound workbook Save retains undo when auxiliary formulas introduce a new serialization order",
  { timeout: 25000 },
  async () => {
    const page = await open();
    try {
      const formula = page.getByLabel("Formula or cell value");
      await address(page, "L15");
      await formula.fill("=SUM(C5:C7)");
      await formula.press("Enter");
      await saveWorkbook(page);
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      await address(page, "K15");
      await formula.fill("=SUM(C5:C7)");
      await formula.press("Enter");
      await expect(
        page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
      ).toBeEnabled();
      const saveResponse = page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/workbook/save") &&
          response.request().method() === "POST",
      );
      await saveWorkbook(page);
      await expect(page.locator(".t-save-status")).toHaveText("Saved");
      const response = await saveResponse,
        acknowledged = await response.json(),
        submitted = response.request().postDataJSON().bytes;
      const changed = compareBoundFixtureBytes(
        submitted,
        acknowledged.workbook,
      );
      console.info("BOUND_FORMULA_SAVE_COMPARISON", {
        equalBytes: submitted === acknowledged.workbook,
        changedFields: changed,
      });
      assert.deepEqual(changed, []);
      await expect(
        page.getByRole("button", {
          name: "Undo spreadsheet change",
          exact: true,
        }),
      ).toBeEnabled();
      await page
        .getByRole("button", { name: "Undo spreadsheet change", exact: true })
        .click();
      await address(page, "K15");
      await expect(formula).toHaveValue("");
      await address(page, "L15");
      await expect(formula).toHaveValue("=SUM(C5:C7)");
      await page
        .getByRole("button", { name: "Redo spreadsheet change", exact: true })
        .click();
      await address(page, "K15");
      await expect(formula).toHaveValue("=SUM(C5:C7)");
    } finally {
      await page.close();
    }
  },
);
