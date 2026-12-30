import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import { expect, type Browser, type Page } from "@playwright/test";
import { openBrowser } from "./open-browser.js";

let server: ViteDevServer, browser: Browser, origin: string;
before(async () => {
  server = await createServer({
    configFile: false,
    resolve: { tsconfigPaths: true },
    root: process.cwd(),
    server: { host: "127.0.0.1", port: 5186 },
    logLevel: "error",
    plugins: [
      {
        name: "sheet-interaction-fixture",
        configureServer(vite) {
          vite.middlewares.use("/__sheet-test", async (_req, res) => {
            const html = await vite.transformIndexHtml(
              "/__sheet-test",
              '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Spreadsheet fixture</title><style>body{margin:0}</style></head><body><div id="root"></div><script type="module" src="/src/sheet/testing.tsx"></script></body></html>',
            );
            res.setHeader("Content-Type", "text/html");
            res.end(html);
          });
        },
      },
    ],
  });
  await server.listen();
  origin = server.resolvedUrls!.local[0];
  browser = await openBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
async function open(query = ""): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.goto(origin + "__sheet-test" + query);
  await expect(page.getByRole("grid")).toBeVisible();
  return page;
}
async function go(page: Page, address: string) {
  await page
    .getByRole("textbox", { name: "Cell or range address" })
    .fill(address);
  await page
    .getByRole("textbox", { name: "Cell or range address" })
    .press("Enter");
}

test("compact single spreadsheet omits presentation chrome and retains 28px rows, alignment, multiline values and navigation", async () => {
  const page = await open("?portal");
  try {
    const toolbar = page.getByRole("toolbar", { name: "Spreadsheet tools" });
    await expect(
      toolbar.getByRole("button", { name: "Cost table", exact: true }),
    ).toHaveCount(0);
    await expect(
      toolbar.getByRole("button", { name: "Workbook", exact: true }),
    ).toHaveCount(0);
    await expect(
      toolbar.locator(".tend-sheet-view-label,.tend-sheet-view-switch"),
    ).toHaveCount(0);
    assert.equal(
      await toolbar.locator(":scope > div").first().getAttribute("aria-label"),
      "Change history",
    );
    await expect(
      page.getByRole("columnheader", { name: "C", exact: true }),
    ).toHaveCSS("height", "28px");
    const cell = page.locator("#tend-cell-0-2-3");
    await expect(cell).toHaveCSS("height", "28px");
    await expect(cell).toHaveCSS("font-size", "13px");
    await expect(cell).toHaveCSS("line-height", "27px");
    const first = await cell.boundingBox(),
      next = await page.locator("#tend-cell-0-3-3").boundingBox();
    assert.ok(first && next);
    assert.equal(next.y - first.y, 28);
    await go(page, "B10");
    await page.getByRole("grid").press("Enter");
    const editor = page.getByLabel("Edit B10", { exact: true });
    await editor.fill("First line\nSecond line");
    // The cell's one-pixel bottom boundary sits outside its editor box.
    await expect(editor).toHaveCSS("height", "27px");
    await expect(editor).toHaveCSS("line-height", "18px");
    await expect(editor).toHaveCSS("overflow-y", "auto");
    assert.ok(
      await editor.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom) >=
          parseFloat(style.lineHeight)
        );
      }),
      "one complete text line must fit inside the compact editor",
    );
    await editor.press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 2),
      ),
      "First line\nSecond line",
    );
    await toolbar
      .getByRole("button", { name: "Undo spreadsheet change", exact: true })
      .click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 2),
      ),
      "",
    );
    await toolbar
      .getByRole("button", { name: "Redo spreadsheet change", exact: true })
      .click();
    await go(page, "J6");
    const total = page.locator("#tend-cell-0-6-10"),
      header = page.getByRole("columnheader", { name: "J", exact: true });
    await expect(total).toBeInViewport();
    await expect(total).toHaveText("55,000.00");
    assert.equal(
      (await total.boundingBox())?.x,
      (await header.boundingBox())?.x,
    );
    await go(page, "AB150");
    await expect(page.locator("#tend-cell-0-150-28")).toBeInViewport();
    await page.getByRole("grid").press("Shift+ArrowDown");
    await expect(page.getByLabel("Cell or range address")).toHaveValue(
      "AB150:AB151",
    );
    assert.ok((await page.getByRole("gridcell").count()) < 700);
  } finally {
    await page.close();
  }
});

test("worksheet requests use the existing commit/switch path, retain undo, and ignore repeated or invalid requests", async () => {
  const page = await open("?portal&sheet-requests");
  try {
    const status = page.getByTestId("sheet-fixture-status");
    await expect(
      page.getByRole("button", { name: "Cost table", exact: true }),
    ).toHaveCount(0);
    await go(page, "G2");
    await page.getByLabel("Formula or cell value").fill("17000");
    await page
      .getByRole("button", { name: "Request second worksheet", exact: true })
      .click();
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Vendor notes",
    );
    await expect(status).toHaveAttribute("data-sheet-activations", "1");
    assert.equal(
      await page.evaluate(() => window.__tendSheetFixture.getSelectedSheet()),
      1,
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "17000",
    );
    await page
      .getByRole("button", { name: "Request first worksheet", exact: true })
      .click();
    await expect(status).toHaveAttribute("data-sheet-activations", "2");
    await page
      .getByRole("button", { name: "Replay request nonce", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Request invalid worksheet", exact: true })
      .click();
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Project costs",
    );
    await expect(status).toHaveAttribute("data-sheet-activations", "2");
    await page
      .getByRole("button", { name: "Undo spreadsheet change", exact: true })
      .click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "10000",
    );
  } finally {
    await page.close();
  }
});

test("worksheet requests do not switch or report acceptance for invalid drafts, and only a fresh nonce retries", async () => {
  const page = await open("?portal&sheet-requests");
  try {
    const status = page.getByTestId("sheet-fixture-status"),
      formula = page.getByLabel("Formula or cell value");
    await go(page, "G2");
    await formula.fill('=WEBSERVICE("https://example.invalid")');
    await page
      .getByRole("button", { name: "Request second worksheet", exact: true })
      .click();
    await expect(status).toHaveAttribute("data-sheet-activations", "0");
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Project costs",
    );
    await expect(status).toHaveAttribute("data-draft", "true");
    assert.equal(
      await page.evaluate(() => window.__tendSheetFixture.getSelectedSheet()),
      0,
    );
    await formula.press("Escape");
    await page
      .getByRole("button", { name: "Replay request nonce", exact: true })
      .click();
    await expect(status).toHaveAttribute("data-sheet-activations", "0");
    await page
      .getByRole("button", { name: "Request second worksheet", exact: true })
      .click();
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Vendor notes",
    );
    await expect(status).toHaveAttribute("data-sheet-activations", "1");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "10000",
    );
  } finally {
    await page.close();
  }
});

test("workbench portal retains a single live toolbar, full workbook initial mode, and canonical committed selection events", async () => {
  const page = await open("?portal");
  try {
    const host = page.getByTestId("sheet-toolbar-host"),
      status = page.getByTestId("sheet-fixture-status");
    await expect(
      host.getByRole("toolbar", { name: "Spreadsheet tools" }),
    ).toBeVisible();
    await expect(
      page.getByRole("toolbar", { name: "Spreadsheet tools" }),
    ).toHaveCount(1);
    await expect(
      page
        .getByRole("region", { name: "Spreadsheet workspace" })
        .getByRole("toolbar"),
    ).toHaveCount(0);
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Project costs",
    );
    await expect(status).toHaveAttribute("data-selection-range", "C2");
    const address = page.getByLabel("Cell or range address");
    await address.fill("D4:B2");
    await expect(status).toHaveAttribute("data-selection-range", "C2");
    await address.press("Enter");
    await expect(status).toHaveAttribute("data-selection-range", "B2:D4");
    await expect(status).toHaveAttribute("data-changes", "0");
    await go(page, "G2");
    const formula = page.getByLabel("Formula or cell value");
    await formula.fill("17000");
    await expect(status).toHaveAttribute("data-selection-range", "G2");
    await host.getByRole("button", { name: "Bold", exact: true }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "17000",
    );
    assert.equal(
      await page.evaluate(() =>
        Boolean(window.__tendSheetFixture.getCellStyle(0, 2, 7).style.font.b),
      ),
      true,
    );
    await host
      .getByRole("button", { name: "Undo spreadsheet change", exact: true })
      .click();
    assert.equal(
      await page.evaluate(() =>
        Boolean(window.__tendSheetFixture.getCellStyle(0, 2, 7).style.font.b),
      ),
      false,
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "17000",
    );
    await host.getByRole("button", { name: "Number", exact: true }).click();
    await page.getByRole("menuitemradio", { name: /Currency/ }).press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 7),
      ),
      "$17,000.00",
    );
    await host
      .getByRole("button", { name: "Bold", exact: true })
      .press("ControlOrMeta+s");
    await expect(status).toHaveAttribute("data-saves", "1");
    await page.getByRole("tab", { name: "Vendor notes", exact: true }).click();
    await expect(status).toHaveAttribute(
      "data-selection-sheet",
      "Vendor notes",
    );
    await expect(status).toHaveAttribute("data-selection-range", "A1");
    await page
      .getByRole("button", { name: "Hide spreadsheet", exact: true })
      .click();
    await expect(host.getByRole("toolbar")).toHaveCount(0);
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "17000",
    );
  } finally {
    await page.close();
  }
});

test("portaled controls preserve rejected drafts and read-only permissions", async () => {
  const page = await open("?portal");
  try {
    const host = page.getByTestId("sheet-toolbar-host"),
      status = page.getByTestId("sheet-fixture-status");
    await go(page, "G2");
    const formula = page.getByLabel("Formula or cell value");
    await formula.fill('=WEBSERVICE("https://example.invalid")');
    await host.getByRole("button", { name: "Bold", exact: true }).click();
    await expect(status).toHaveAttribute("data-draft", "true");
    await expect(formula).toHaveValue('=WEBSERVICE("https://example.invalid")');
    await expect(status).toHaveAttribute("data-selection-range", "G2");
    await expect(status).toHaveAttribute("data-changes", "0");
    assert.equal(
      await page.evaluate(() =>
        Boolean(window.__tendSheetFixture.getCellStyle(0, 2, 7).style.font.b),
      ),
      false,
    );
    await formula.press("Escape");
    await page
      .getByRole("button", { name: "Switch to read-only", exact: true })
      .click();
    await expect(
      host.getByRole("button", { name: "Bold", exact: true }),
    ).toBeDisabled();
    await expect(
      host.getByRole("button", {
        name: "Undo spreadsheet change",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(status).toHaveAttribute("data-changes", "0");
  } finally {
    await page.close();
  }
});

test("workbench toolbar wraps within its allocated host without clipping controls", async () => {
  const page = await open("?portal");
  try {
    const host = page.getByTestId("sheet-toolbar-host");
    await host.evaluate((element) => {
      element.style.width = "520px";
    });
    await expect
      .poll(async () =>
        host.getByRole("toolbar").evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return [...element.querySelectorAll<HTMLButtonElement>("button")]
            .filter((button) => button.getBoundingClientRect().width)
            .every((button) => {
              const box = button.getBoundingClientRect();
              return box.left >= bounds.left && box.right <= bounds.right;
            });
        }),
      )
      .toBe(true);
    await expect(
      host.getByRole("group", { name: "Filter and sort", exact: true }),
    ).toContainText("FilterSort");
    await host.getByRole("button", { name: "Number", exact: true }).click();
    await expect(
      host.getByRole("menu", { name: "Number format", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      host.getByRole("button", { name: "Number", exact: true }),
    ).toBeFocused();
    await expect(page.getByTestId("sheet-fixture-status")).toHaveAttribute(
      "data-changes",
      "0",
    );
  } finally {
    await page.close();
  }
});

test("custom grid supports actual editing, formula recalculation, undo/redo, persistence, and read-only enforcement", async () => {
  const page = await open();
  try {
    await go(page, "G2");
    await page.getByRole("grid").press("Enter");
    await page.getByRole("textbox", { name: "Edit G2" }).fill("15000");
    await page.getByRole("textbox", { name: "Edit G2" }).press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 8),
      ),
      "115,000.00",
    );
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 8),
      ),
      "110,000.00",
    );
    await page.getByRole("button", { name: "Redo spreadsheet change" }).click();
    await page
      .getByRole("button", { name: "Save fixture", exact: true })
      .click();
    page.on("dialog", async (dialog) => dialog.accept());
    await page.reload();
    await expect(page.getByRole("grid")).toBeVisible();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 8),
      ),
      "115,000.00",
    );
    await page.getByRole("button", { name: "Switch to read-only" }).click();
    await go(page, "G2");
    await page.getByRole("grid").press("Delete");
    await page.getByRole("grid").press("1");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "15000",
    );
    await expect(
      page.getByRole("textbox", { name: "Formula or cell value" }),
    ).toHaveAttribute("readonly", "");
    await expect(
      page.getByRole("button", { name: "Undo spreadsheet change" }),
    ).toBeDisabled();
  } finally {
    await page.close();
  }
});

test("sorted and filtered presentation preserves record coordinates and copies visible rows in their displayed order", async () => {
  const page = await open();
  try {
    await go(page, "B2:B4");
    await page.getByRole("button", { name: "Sort", exact: true }).click();
    await page.getByRole("menuitem", { name: /Ascending/ }).click();
    const shell = await page.locator("#tend-cell-0-3-2").boundingBox(),
      ground = await page.locator("#tend-cell-0-2-2").boundingBox();
    assert.ok(shell && ground && shell.y < ground.y);
    await go(page, "B3:B4");
    const copied = await page.getByRole("grid").evaluate((element) => {
      const clipboardData = new DataTransfer();
      element.dispatchEvent(
        new ClipboardEvent("copy", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
      return clipboardData.getData("text/plain");
    });
    assert.equal(copied, "Building shell\nGroundwork\nPlumbing & services");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 8),
      ),
      "=MAX(D2,E2)+G2",
    );
    await page.getByRole("button", { name: "Clear view", exact: true }).click();
    await go(page, "B2:B4");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Contains", exact: true })
      .fill("shell");
    await page
      .getByRole("button", { name: "Apply filter", exact: true })
      .click();
    await expect(page.locator("#tend-cell-0-2-2")).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("B3");
    await page.getByRole("grid").evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "Changed");
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(page.getByRole("alert")).toContainText(
      "Clear the sorted or filtered view",
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 3, 2),
      ),
      "Building shell",
    );
    await page.getByRole("button", { name: "Clear view", exact: true }).click();
    await expect(page.locator("#tend-cell-0-2-2")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("formula editing recovers from rejected input, custom format menus work by keyboard, and empty clipboard does not erase cells", async () => {
  const page = await open();
  try {
    await go(page, "C2");
    const formula = page.getByRole("textbox", {
      name: "Formula or cell value",
    });
    await formula.fill('+WEBSERVICE("https://example.com")');
    await formula.press("Enter");
    await expect(page.getByRole("alert")).toContainText("not supported");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "120000",
    );
    await formula.fill("=100000+20000");
    await formula.press("Enter");
    await go(page, "C2");
    await page.getByRole("button", { name: "Number", exact: true }).click();
    await page.getByRole("menuitemradio", { name: /Currency/ }).focus();
    await page.getByRole("menuitemradio", { name: /Currency/ }).press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 3),
      ),
      "$120,000.00",
    );
    await page.getByRole("grid").evaluate((element) => {
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: new DataTransfer(),
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "=100000+20000",
    );
  } finally {
    await page.close();
  }
});

test("dense sheet remains virtualized through 1,000 rows and 50 columns, including narrow viewport navigation", async () => {
  const page = await open("?dense=1");
  try {
    await go(page, "AX1000");
    await expect(page.locator("#tend-cell-0-1000-50")).toBeVisible();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 1000, 50),
      ),
      "200006",
    );
    assert.ok((await page.getByRole("gridcell").count()) < 1000);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(async () => {
        const selected = await page
          .locator("#tend-cell-0-1000-50")
          .boundingBox();
        return Boolean(
          selected && selected.x >= 44 && selected.x + selected.width <= 390,
        );
      })
      .toBe(true);
    await go(page, "D2");
    await expect(page.locator("#tend-cell-0-2-4")).toBeVisible();
    const bounds = await page.locator("#tend-cell-0-2-4").boundingBox();
    assert.ok(
      bounds && bounds.x >= 44 && bounds.x + bounds.width <= 390,
      "selected cell stays usable beside responsive frozen panes",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
  } finally {
    await page.close();
  }
});

test("a rendering failure is contained inside the sheet and can recover without replacing workbook values", async () => {
  const page = await open();
  try {
    await page.evaluate(() => {
      const model = window.__tendSheetFixture,
        original = model.getCellStyle.bind(model);
      (
        window as unknown as { restoreTestDisplay: () => void }
      ).restoreTestDisplay = () => {
        model.getCellStyle = original;
      };
      model.getCellStyle = () => {
        throw new Error("Intentional test-only render failure");
      };
    });
    await page.getByRole("button", { name: "Switch to read-only" }).click();
    await expect(
      page.getByRole("heading", { name: "The sheet couldn’t be displayed." }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save fixture", exact: true }),
    ).toBeVisible();
    await page.evaluate(() =>
      (
        window as unknown as { restoreTestDisplay: () => void }
      ).restoreTestDisplay(),
    );
    await page
      .getByRole("button", { name: "Retry display", exact: true })
      .click();
    await expect(page.getByRole("grid")).toBeVisible();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "120000",
    );
  } finally {
    await page.close();
  }
});

test("formula editing inserts clicked cells and dragged ranges without changing the source records", async () => {
  const page = await open("?protected=1");
  try {
    await go(page, "G10");
    await page.getByRole("grid").press("Enter");
    await page
      .getByRole("textbox", { name: "Edit G10", exact: true })
      .fill("=SUM(");
    const first = await page.locator("#tend-cell-0-2-3").boundingBox(),
      last = await page.locator("#tend-cell-0-4-3").boundingBox();
    assert.ok(first && last);
    await page.mouse.move(first.x + 70, first.y + 16);
    await page.mouse.down();
    await page.mouse.move(last.x + 70, last.y + 16, { steps: 8 });
    await page.mouse.up();
    const formula = page.getByRole("textbox", {
      name: "Formula or cell value",
    });
    await expect(formula).toHaveValue("=SUM(C2:C4");
    await expect(
      page.getByText("SUM · Argument 1", { exact: true }),
    ).toBeVisible();
    await formula.pressSequentially(")");
    await formula.press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 10, 7),
      ),
      "750,000.00",
    );
    await go(page, "G11");
    await formula.fill("=");
    await page.locator("#tend-cell-0-2-4").click();
    await expect(formula).toHaveValue("=D2");
    await page.locator("#tend-cell-0-2-5").click();
    await expect(formula).toHaveValue("=E2");
    await formula.press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 11, 7),
      ),
      "20,000.00",
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 4),
      ),
      "100000",
    );
  } finally {
    await page.close();
  }
});

test("source-linked inputs explain their protection and reject whole range edits before touching any cell", async () => {
  const page = await open("?protected=1");
  try {
    await go(page, "D2");
    await expect(
      page.getByText("Source-linked", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Formula or cell value" }),
    ).toHaveAttribute("readonly", "");
    await page.getByRole("grid").press("Delete");
    await expect(page.getByRole("alert")).toContainText(
      "Correct its record in Monthly review",
    );
    await go(page, "C2");
    await page.getByRole("grid").evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "999\t888");
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "120000",
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 4),
      ),
      "100000",
    );
    await go(page, "D2");
    await page.getByRole("button", { name: "Bold", exact: true }).click();
    assert.equal(
      await page.evaluate(
        () => window.__tendSheetFixture.getCellStyle(0, 2, 4).style.font.b,
      ),
      true,
    );
    await page.getByRole("button", { name: "Switch to read-only" }).click();
    await page.getByRole("grid").focus();
    await page.getByRole("grid").press("Enter");
    await expect(page.getByRole("alert")).toContainText(
      "Review in progress. Stop Fin to make changes.",
    );
  } finally {
    await page.close();
  }
});

test("pending cell edits commit before save focus, composition Enter does not apply prematurely, and resize undo updates the visible width", async () => {
  const page = await open();
  try {
    await go(page, "G2");
    await page.getByRole("grid").press("Enter");
    const editor = page.getByRole("textbox", { name: "Edit G2", exact: true });
    await editor.fill("17000");
    await editor.evaluate((element) =>
      element.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          bubbles: true,
          isComposing: true,
        }),
      ),
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "10000",
    );
    await page
      .getByRole("button", { name: "Save fixture", exact: true })
      .click();
    await page.reload();
    await expect(page.getByRole("grid")).toBeVisible();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "17000",
    );
    await go(page, "C2");
    const handle = page.getByRole("separator", {
      name: "Resize column C",
      exact: true,
    });
    await handle.focus();
    await handle.press("ArrowRight");
    await expect(page.locator("#tend-cell-0-2-3")).toHaveCSS("width", "161px");
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    await expect(page.locator("#tend-cell-0-2-3")).toHaveCSS("width", "145px");
    await go(page, "G14");
    const formula = page.getByRole("textbox", {
      name: "Formula or cell value",
    });
    await formula.fill('=IF("😀"="😀",C2,D2)');
    await formula.evaluate((element) => {
      const input = element as HTMLInputElement,
        start = input.value.indexOf("C2");
      input.setSelectionRange(start, start + 2);
    });
    await formula.press("F4");
    await expect(formula).toHaveValue('=IF("😀"="😀",$C$2,D2)');
    await formula.press("Escape");
  } finally {
    await page.close();
  }
});

test("native keyboard clipboard pastes external text and retains relative formulas for a copied Tend range", async () => {
  const page = await open();
  try {
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.evaluate(() => navigator.clipboard.writeText("9\t=C10*3"));
    await go(page, "C10");
    await page.getByRole("grid").press("ControlOrMeta+V");
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__tendSheetFixture.getFormattedCellValue(0, 10, 4),
        ),
      )
      .toBe("27");
    await go(page, "C10:D10");
    await page.getByRole("grid").press("ControlOrMeta+C");
    await go(page, "C12");
    await page.getByRole("grid").press("ControlOrMeta+V");
    await expect
      .poll(() =>
        page.evaluate(() => window.__tendSheetFixture.getCellContent(0, 12, 4)),
      )
      .toBe("=C12*3");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 12, 4),
      ),
      "27",
    );
  } finally {
    await page.close();
  }
});

test("custom grid navigates virtualized distant cells, searches, resizes, and switches real worksheets", async () => {
  const page = await open();
  try {
    await go(page, "BH2500");
    await expect(page.locator("#tend-cell-0-2500-60")).toBeVisible();
    assert.ok(
      (await page.getByRole("gridcell").count()) < 1000,
      "viewport must not render 150,000 cells",
    );
    await go(page, "C2");
    await page
      .getByRole("separator", { name: "Resize column C", exact: true })
      .focus();
    await page
      .getByRole("separator", { name: "Resize column C", exact: true })
      .press("ArrowRight");
    assert.equal(
      await page.evaluate(() => window.__tendSheetFixture.getColumnWidth(0, 3)),
      161,
    );
    await page
      .getByRole("button", { name: "Find in sheet", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Find text in sheet" })
      .fill("plumbing");
    await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("B4");
    await page.getByRole("button", { name: "Close find" }).click();
    await page.getByRole("tab", { name: "Vendor notes" }).click();
    await expect(
      page.getByRole("grid", { name: "Vendor notes spreadsheet" }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Project costs" }).click();
    await expect(
      page.getByRole("grid", { name: "Project costs spreadsheet" }),
    ).toBeVisible();
  } finally {
    await page.close();
  }
});

test("custom grid range clipboard keeps formulas relative and rejects unsafe external paste atomically", async () => {
  const page = await open();
  try {
    await go(page, "C10");
    await page.getByRole("grid").evaluate((element) => {
      const data = new DataTransfer();
      data.setData("text/plain", "12\t=C10*2\n24\t=C11*2");
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 4),
      ),
      "=C10*2",
    );
    await go(page, "C10:D11");
    const data = await page.getByRole("grid").evaluate((element) => {
      const clipboardData = new DataTransfer();
      element.dispatchEvent(
        new ClipboardEvent("copy", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
      return {
        plain: clipboardData.getData("text/plain"),
        token: clipboardData.getData("application/x-tend-range"),
      };
    });
    await go(page, "F10");
    await page.getByRole("grid").evaluate((element, payload) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", payload.plain);
      clipboardData.setData("application/x-tend-range", payload.token);
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, data);
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 7),
      ),
      "=F10*2",
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 11, 7),
      ),
      "48",
    );
    await go(page, "C10");
    await page.getByRole("grid").evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(
        "text/plain",
        '999\t=WEBSERVICE("https://example.com")',
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(page.getByRole("alert")).toContainText("not supported");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 3),
      ),
      "12",
    );
  } finally {
    await page.close();
  }
});

test("save shortcut commits first and changed-draft callbacks stay truthful through invalid input, IME and Cancel", async () => {
  const page = await open();
  try {
    await page.evaluate(
      "window.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') setTimeout(() => { window.__sheetSavePrevented = event.defaultPrevented; }, 0); }, {capture:true})",
    );
    const status = page.getByTestId("sheet-fixture-status"),
      formula = page.getByRole("textbox", { name: "Formula or cell value" });
    await formula.focus();
    await expect(status).toHaveAttribute("data-draft", "false");
    await formula.fill("130000");
    await expect(status).toHaveAttribute("data-draft", "true");
    await expect(status).toHaveAttribute("data-changes", "0");
    await formula.press("ControlOrMeta+S");
    await expect(status).toHaveAttribute("data-saves", "1");
    await expect(status).toHaveAttribute("data-draft", "false");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "130000",
    );
    assert.equal(
      await page.evaluate(
        () =>
          (window as unknown as { __sheetSavePrevented: boolean })
            .__sheetSavePrevented,
      ),
      true,
    );
    await formula.fill('+WEBSERVICE("https://example.com")');
    await formula.press("ControlOrMeta+S");
    await expect(page.getByRole("alert")).toContainText("not supported");
    await expect(status).toHaveAttribute("data-draft", "true");
    await expect(status).toHaveAttribute("data-saves", "1");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 3),
      ),
      "130000",
    );
    await formula.press("Escape");
    await expect(status).toHaveAttribute("data-draft", "false");
    await formula.evaluate((element) =>
      element.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      ),
    );
    await formula.fill("140000");
    await formula.press("ControlOrMeta+S");
    await expect(status).toHaveAttribute("data-saves", "1");
    await expect(status).toHaveAttribute("data-draft", "true");
    await formula.evaluate((element) =>
      element.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      ),
    );
    await formula.press("Escape");
    await expect(status).toHaveAttribute("data-draft", "false");
    await expect(status).toHaveAttribute("data-saves", "1");
    await go(page, "L2");
    await formula.fill("=1/0");
    await formula.press("ControlOrMeta+S");
    await expect(status).toHaveAttribute("data-saves", "2");
    await expect(status).toHaveAttribute("data-draft", "false");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellType(0, 2, 12),
      ),
      16,
    );
    await expect(
      page.getByText("Calculation needs attention", { exact: true }),
    ).toBeVisible();
  } finally {
    await page.close();
  }
});

test("headers and frozen panes are CSS-sticky under native scroll, and the scroll extent stays fixed while walking the selection", async () => {
  const page = await open();
  try {
    const viewport = page.locator(".tend-sheet-viewport");
    const heightBefore = await viewport.evaluate((el) => el.scrollHeight);
    // 1,000 rows of 28px plus the 28px header row: a fixed working extent.
    assert.equal(heightBefore, 28 + 1000 * 28);
    await viewport.evaluate((el) => {
      el.scrollTop = 700;
      el.scrollLeft = 420;
    });
    await page.waitForTimeout(150);
    const bounds = await viewport.boundingBox();
    const corner = await page
      .getByRole("columnheader", { name: "Select populated range" })
      .boundingBox();
    const header = await page
      .locator(".tend-sheet-column-header")
      .last()
      .boundingBox();
    const rowHeader = await page
      .locator(".tend-sheet-row-header")
      .last()
      .boundingBox();
    assert.ok(bounds && corner && header && rowHeader);
    assert.equal(Math.round(corner.y), Math.round(bounds.y));
    assert.equal(Math.round(corner.x), Math.round(bounds.x));
    assert.equal(Math.round(header.y), Math.round(bounds.y));
    assert.equal(Math.round(rowHeader.x), Math.round(bounds.x));
    // Headers do not carry the scroll offset in inline styles any more.
    assert.equal(
      await page
        .locator(".tend-sheet-column-header")
        .first()
        .evaluate((el) => el.style.top),
      "",
    );
    await go(page, "A1");
    for (let i = 0; i < 40; i++)
      await page.getByRole("grid").press("ArrowDown");
    assert.equal(
      await viewport.evaluate((el) => el.scrollHeight),
      heightBefore,
    );
    await expect(page.locator("#tend-cell-0-41-1")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("right-click menu inserts and deletes rows and columns with undo, and refuses to move source-linked cells", async () => {
  const page = await open();
  try {
    const value = (row: number, column: number) =>
      page.evaluate(
        ([r, c]) => window.__tendSheetFixture.getCellContent(0, r, c),
        [row, column],
      );
    assert.equal(await value(2, 3), "120000");
    await page.locator("#tend-cell-0-2-3").click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Cell actions", exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveCount(10);
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await menu.getByRole("menuitem", { name: "Insert row above" }).click();
    await expect(menu).toHaveCount(0);
    assert.equal(await value(2, 3), "");
    assert.equal(await value(3, 3), "120000");
    // Formulas followed their rows.
    assert.equal(await value(3, 9), "=C3-H3");
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("C2");
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(await value(2, 3), "120000");
    // Column header menu: deleting B shifts C into B.
    await page
      .getByRole("columnheader", { name: "B", exact: true })
      .click({ button: "right" });
    const columnMenu = page.getByRole("menu", { name: "Column actions" });
    await expect(columnMenu).toBeVisible();
    await columnMenu.getByRole("menuitem", { name: "Delete column B" }).click();
    assert.equal(await value(2, 2), "120000");
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(await value(2, 3), "120000");
    // Row header menu selects the row; the fixture already has frozen panes,
    // so it offers to unfreeze. Escape closes without acting.
    await page.locator('[data-row="2"]').click({ button: "right" });
    const rowMenu = page.getByRole("menu", { name: "Row actions" });
    await expect(
      rowMenu.getByRole("menuitem", { name: "Unfreeze panes" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("A2:J2");
    await page.keyboard.press("Escape");
    await expect(rowMenu).toHaveCount(0);
    await expect(page.getByRole("grid")).toBeFocused();
    // Clear contents from the menu.
    await page.locator("#tend-cell-0-2-3").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Clear contents" }).click();
    assert.equal(await value(2, 3), "");
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(await value(2, 3), "120000");
  } finally {
    await page.close();
  }
  const guarded = await open("?protected=1");
  try {
    await guarded.locator("#tend-cell-0-2-3").click({ button: "right" });
    await guarded
      .getByRole("menu", { name: "Cell actions", exact: true })
      .getByRole("menuitem", { name: "Insert row below" })
      .click();
    await expect(guarded.getByRole("alert")).toContainText(
      "source-linked cells",
    );
    assert.equal(
      await guarded.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 3, 3),
      ),
      "380000",
    );
  } finally {
    await guarded.close();
  }
});

test("dragging the fill handle fills adjacent cells as one undoable change", async () => {
  const page = await open();
  try {
    await go(page, "L2");
    await page.getByRole("grid").press("Enter");
    await page.getByRole("textbox", { name: "Edit L2" }).fill("=C2*2");
    await page.getByRole("textbox", { name: "Edit L2" }).press("Enter");
    await go(page, "L2");
    const dot = page.locator(".tend-sheet-selection-dot");
    await expect(dot).toHaveCount(1);
    const from = await dot.boundingBox(),
      to = await page.locator("#tend-cell-0-4-12").boundingBox();
    assert.ok(from && to);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 12, { steps: 6 });
    await expect(page.locator(".tend-sheet-cell.is-fill-target")).toHaveCount(
      2,
    );
    await page.mouse.up();
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("L2:L4");
    assert.deepEqual(
      await page.evaluate(() => [
        window.__tendSheetFixture.getCellContent(0, 3, 12),
        window.__tendSheetFixture.getCellContent(0, 4, 12),
      ]),
      ["=C3*2", "=C4*2"],
    );
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 3, 12),
      ),
      "",
    );
    // Read-only sheets show no handle.
    await page.getByRole("button", { name: "Switch to read-only" }).click();
    await expect(dot).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("worksheet tabs rename on double-click and add a sheet that opens ready to name", async () => {
  const page = await open();
  try {
    await page
      .getByRole("tab", { name: "Project costs", exact: true })
      .dblclick();
    const rename = page.getByRole("textbox", {
      name: "Rename sheet Project costs",
    });
    await expect(rename).toBeFocused();
    await rename.fill("Costs 2026");
    await rename.press("Enter");
    await expect(
      page.getByRole("tab", { name: "Costs 2026", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("grid")).toHaveAttribute(
      "aria-label",
      "Costs 2026 spreadsheet",
    );
    assert.equal(
      await page.evaluate(
        () => window.__tendSheetFixture.getWorksheetsProperties()[0].name,
      ),
      "Costs 2026",
    );
    // A duplicate name is refused inside the grid and the tab keeps its name.
    await page.getByRole("tab", { name: "Costs 2026", exact: true }).dblclick();
    await page
      .getByRole("textbox", { name: "Rename sheet Costs 2026" })
      .fill("Vendor notes");
    await page
      .getByRole("textbox", { name: "Rename sheet Costs 2026" })
      .press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Costs 2026", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add sheet", exact: true }).click();
    // The new sheet opens in its name box, in place of its tab.
    const naming = page.getByRole("textbox", { name: "Rename sheet Sheet1" });
    await expect(naming).toBeFocused();
    await naming.fill("Notes");
    await naming.press("Enter");
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(
      page.getByRole("tab", { name: "Notes", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("grid")).toHaveAttribute(
      "aria-label",
      "Notes spreadsheet",
    );
    await page.getByRole("button", { name: "Switch to read-only" }).click();
    await expect(
      page.getByRole("button", { name: "Add sheet", exact: true }),
    ).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("agent presence marks the cells each agent read, labels the newest per agent, and never moves the selection", async () => {
  const page = await open(
    "?presence=fin:Project costs!C3,Project costs!C4;reconcile:Project costs!H2:H3&live",
  );
  try {
    await expect(page.locator(".tend-sheet-cell.is-agent-fin")).toHaveCount(2);
    await expect(
      page.locator(".tend-sheet-cell.is-agent-reconcile"),
    ).toHaveCount(2);
    await expect(page.locator("#tend-cell-0-3-3")).toHaveClass(
      /is-agent-fin is-agent-latest/,
    );
    await expect(page.locator("#tend-cell-0-4-3")).not.toHaveClass(
      /is-agent-latest/,
    );
    await expect(
      page.locator("#tend-cell-0-3-3 .tend-sheet-agent-label"),
    ).toHaveText("Fin read");
    await expect(
      page.locator("#tend-cell-0-2-8 .tend-sheet-agent-label"),
    ).toHaveText("Rey traced");
    // Each tag carries its agent's avatar, not a letter.
    await expect(
      page.locator(".tend-sheet-agent-label .agent-avatar"),
    ).toHaveCount(2);
    await expect(page.locator(".tend-sheet-agent-label.is-live")).toHaveCount(
      2,
    );
    await expect(page.locator("#tend-cell-0-3-3")).toHaveAttribute(
      "aria-label",
      /Fin read$/,
    );
    // The selection is the owner's (the fixture opens on C2); presence only
    // scrolls.
    await expect(
      page.getByRole("textbox", { name: "Cell or range address" }),
    ).toHaveValue("C2");
    // Other sheets show none of these marks.
    await page.getByRole("tab", { name: "Vendor notes", exact: true }).click();
    await expect(
      page.locator(".tend-sheet-cell[class*='is-agent-']"),
    ).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("find and replace changes the cells that hold the text and leaves formula results alone", async () => {
  const page = await open();
  try {
    // ⌘H is the shortcut people arrive with; it opens find with replace.
    await page.getByRole("grid").press("ControlOrMeta+h");
    const find = page.getByRole("textbox", { name: "Find text in sheet" });
    const replace = page.getByRole("textbox", { name: "Replace with" });
    await find.fill("Plumbing");
    await expect(page.getByText("1 of 1")).toBeVisible();
    await replace.fill("Mechanical");
    await page.getByRole("button", { name: "Replace all" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 4, 2),
      ),
      "Mechanical & services",
    );
    // The cell shows 250,000.00 and holds 250000: the number under it is
    // what is found and what is replaced.
    await find.fill("250000");
    await expect(page.getByText("1 of 1")).toBeVisible();
    await replace.fill("260000");
    await page.getByRole("button", { name: "Replace all" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 4, 3),
      ),
      "260000",
    );
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 6, 3),
      ),
      "760,000.00",
    );
    // A total shows its result; it does not hold it, so it is left alone
    // and the sheet says so.
    await find.fill("760,000.00");
    await expect(page.getByText("1 of 1")).toBeVisible();
    await replace.fill("1");
    await page.getByRole("button", { name: "Replace all" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 6, 3),
      ),
      "=SUM(C2:C4)",
    );
    await expect(
      page.getByText(
        "0 cells replaced. 1 cell shows it rather than holding it and stayed as it is.",
      ),
    ).toBeAttached();
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 4, 3),
      ),
      "250000",
    );
  } finally {
    await page.close();
  }
});

test("a cell with entry rules offers its values and refuses anything else", async () => {
  const page = await open("?rules");
  try {
    await go(page, "K2");
    // The chevron is Excel's affordance, and Alt+Down is its shortcut.
    await page.getByRole("grid").press("Alt+ArrowDown");
    const list = page.getByRole("listbox", { name: "Values for K2" });
    await expect(list).toBeVisible();
    assert.deepEqual(await list.getByRole("option").allInnerTexts(), [
      "Approved",
      "On hold",
      "Rejected",
    ]);
    await list.getByRole("option", { name: "Rejected" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 11),
      ),
      "Rejected",
    );
    // Typing something outside the rule is refused, and says what fits.
    await go(page, "K3");
    await page.getByRole("grid").press("Enter");
    await page.getByRole("textbox", { name: "Edit K3" }).fill("Maybe");
    await page.getByRole("textbox", { name: "Edit K3" }).press("Enter");
    await expect(
      page.getByText(
        "K3 takes one of Approved, On hold or Rejected. Maybe is not one of Approved, On hold or Rejected.",
      ),
    ).toBeVisible();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 3, 11),
      ),
      "On hold",
    );
    // The draft stays in the cell to be corrected, as any refused edit does.
    await page.getByRole("textbox", { name: "Edit K3" }).press("Escape");
    // A cell with no rule takes whatever it is given.
    await go(page, "B10");
    await page.getByRole("grid").press("Enter");
    await page.getByRole("textbox", { name: "Edit B10" }).fill("Anything");
    await page.getByRole("textbox", { name: "Edit B10" }).press("Enter");
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 10, 2),
      ),
      "Anything",
    );
  } finally {
    await page.close();
  }
});

test("a sheet prints as a page: what is selected, which way round, and the headings repeated", async () => {
  const page = await open();
  try {
    // Printing is the browser's job, so it is caught and read instead.
    await page.evaluate(() => {
      const w = window as unknown as {
        print: () => void;
        __printed?: { text: string; page: string; heading: string };
      };
      w.print = () => {
        const sheet = document.querySelector(".tend-print");
        w.__printed = {
          text: sheet?.textContent ?? "",
          page: sheet?.querySelector("style")?.textContent ?? "",
          heading: sheet?.querySelector("thead")?.textContent ?? "",
        };
      };
    });
    await go(page, "A1:C4");
    await page
      .getByRole("button", { name: "Spreadsheet view settings" })
      .click();
    await page.getByRole("menuitem", { name: "Print this sheet…" }).click();
    const dialog = page.getByRole("dialog", { name: "Print this sheet" });
    await expect(dialog).toBeVisible();
    await dialog.getByText("What is selected").click();
    await dialog.getByText("On its side").click();
    await dialog.getByText("Put the sheet's name at the top").click();
    await dialog.getByRole("button", { name: "Print", exact: true }).click();
    const printed = await page.evaluate(
      () =>
        (
          window as unknown as {
            __printed?: { text: string; page: string; heading: string };
          }
        ).__printed,
    );
    assert.ok(printed, "nothing was handed to the printer");
    // The page is set up as asked, and holds the selected cells only.
    assert.match(printed.page, /size: A4 landscape/);
    assert.match(printed.text, /Groundwork/);
    assert.match(printed.text, /120,000\.00/);
    assert.doesNotMatch(printed.text, /PROJECT TOTAL/);
    // The frozen heading row repeats at the top of each page.
    assert.match(printed.heading, /Work package/);
  } finally {
    await page.close();
  }
});

test("working back from a total finds the number that gets there, and puts it in", async () => {
  const page = await open();
  try {
    // H2 is =MAX(D2,E2)+G2, which rests on G2. Bring it to 150,000.
    await go(page, "H2");
    await page
      .getByRole("button", { name: "Spreadsheet view settings" })
      .click();
    await page.getByRole("menuitem", { name: /Work back from H2/ }).click();
    const dialog = page.getByRole("dialog", { name: "Work back from H2" });
    await dialog.getByLabel("The number to reach").fill("150,000");
    await dialog.getByLabel("The cell to change").fill("G2");
    await dialog.getByRole("button", { name: "Work it out" }).click();
    await expect(dialog.getByRole("status")).toContainText(
      "G2 would have to be 50000",
    );
    // Nothing has changed until it is put in.
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "10000",
    );
    await dialog.getByRole("button", { name: "Put it in" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getFormattedCellValue(0, 2, 8),
      ),
      "150,000.00",
    );
    await page.getByRole("button", { name: "Undo spreadsheet change" }).click();
    assert.equal(
      await page.evaluate(() =>
        window.__tendSheetFixture.getCellContent(0, 2, 7),
      ),
      "10000",
    );
  } finally {
    await page.close();
  }
});

test("the menus and tools of an ordinary spreadsheet do what they do there", async () => {
  const page = await open();
  try {
    const cell = (row: number, column: number) =>
      page.locator(`#tend-cell-0-${row}-${column}`);
    const type = async (at: string, value: string) => {
      await go(page, at);
      await page.getByLabel("Formula or cell value").fill(value);
      await page.getByLabel("Formula or cell value").press("Enter");
    };
    await type("L30", "10");
    await type("L31", "20");
    await go(page, "L30:L31");
    await expect(page.getByText("Sum 30 · Average 15 · Count 2")).toBeVisible();
    // Σ writes the total under what is selected.
    await page.getByRole("button", { name: "Functions", exact: true }).click();
    await page.getByRole("menuitem", { name: /^SUM/ }).click();
    await expect(cell(32, 12)).toHaveText("30");
    await go(page, "L32");
    await page.getByRole("button", { name: "Show as money" }).click();
    await page.getByRole("button", { name: "Fewer decimals" }).click();
    await expect(cell(32, 12)).toHaveText("$30.0");
    // Merging, from the menu this time, and taking it apart again.
    await go(page, "N30:O31");
    await page.getByRole("button", { name: "Format", exact: true }).click();
    await page.getByRole("menuitem", { name: "Merge cells" }).click();
    await expect(
      page.getByRole("gridcell", { name: /part of merged N30:O31/ }).first(),
    ).toBeAttached();
    await page.getByRole("button", { name: "Merge cells" }).click();
    await expect(
      page.getByRole("gridcell", { name: /part of merged N30:O31/ }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Borders", exact: true }).click();
    await page.getByRole("menuitem", { name: "Around the outside" }).click();
    // A menu inside a menu, for what would make one too long.
    await page.getByRole("button", { name: "Format", exact: true }).click();
    await page.getByRole("menuitem", { name: "Align" }).click();
    await page.getByRole("menuitemradio", { name: "Center" }).click();
    await expect(cell(30, 14)).toHaveCSS("text-align", "center");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Undo/ }).click();
  } finally {
    await page.close();
  }
});
