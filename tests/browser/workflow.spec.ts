import { ORIGIN, WORKSPACE } from "./where";
import { test, expect, type Locator, type Page } from "@playwright/test";
import pg from "pg";
import ExcelJS from "exceljs";
import { decode, encode } from "../../server/calculation.js";
import { makePdf } from "../pdf-fixture.js";

const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, request }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      message.text().includes("ResizeObserver loop")
    )
      errors.push(message.text());
  });
  const db = new pg.Client({
    connectionString: "postgresql://tend@127.0.0.1:55439/tend",
  });
  await db.connect();
  await db.query(
    "DELETE FROM tend_run_budget WHERE run_id IN (SELECT id FROM tend_runs WHERE workspace_id=$1)",
    [WORKSPACE],
  );
  // What agents remember "about you" in this test workspace starts empty.
  await db.query("DELETE FROM tend_user_memory WHERE user_id=$1", [
    `test@${WORKSPACE}`,
  ]);
  await db.end();
  // Delete only the isolated test workspace through its file-aware cleanup path.
  const deleted = await request.post("/api/workspace/delete", {
    headers: { Origin: ORIGIN, "X-Tend-Client": "local-ui" },
    data: { confirmation: "DELETE WORKSPACE" },
  });
  expect(deleted.ok()).toBeTruthy();
});
test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});
async function openWorkspace(page: Page, confirm = true) {
  await page.goto("/");
  await expect(
    page.getByRole("dialog", { name: "Set up your monthly review" }),
  ).toBeVisible();
  if (!confirm) {
    await page.getByRole("button", { name: "Explore first" }).click();
    await nav(page, "Spreadsheet");
    // The grid, or the sheet's own failure state when the engine cannot load.
    await expect(
      page.getByRole("grid").or(
        page.getByRole("heading", {
          name: "The spreadsheet could not be opened",
          exact: true,
        }),
      ),
    ).toBeVisible();
    return;
  }
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Accountable human").fill("Morgan · fictional owner");
  await page
    .getByRole("button", { name: "Confirm these rules", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await awaitAutoCheck(page);
  await nav(page, "Spreadsheet");
  // The grid mounts after the workbook model loads, and the check's completion
  // refreshes it once more; let both settle before typing.
  await expect(page.getByRole("grid")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/* Agents act before being asked: a confirmed project starts Fin's local check
   on open and after imports. Tests that edit or ask right away wait for it. */
async function awaitAutoCheck(page: Page) {
  await expect
    .poll(
      async () => {
        const state = await (await page.request.get("/api/state")).json();
        const latest = await (
          await page.request.get("/api/agent/runs/latest")
        ).json();
        return latest &&
          latest.status !== "running" &&
          latest.base_revision >= state.revision - 1
          ? "settled"
          : "pending";
      },
      { timeout: 20000 },
    )
    .toBe("settled");
}
/* The same grid element for most of a second: no newer copy of the
   workbook is still arriving to rebuild it. */
async function steadyGrid(page: Page) {
  await expect
    .poll(
      async () => {
        const before = await page
          .locator(".tend-sheet-viewport")
          .elementHandle();
        await page.waitForTimeout(700);
        const after = await page
          .locator(".tend-sheet-viewport")
          .elementHandle();
        return (
          !!before &&
          !!after &&
          (await before.evaluate((a, b) => a === b, after))
        );
      },
      { timeout: 20000 },
    )
    .toBe(true);
}
/* Asks in the conversation (on the page or beside the sheet) and waits for
   the answer to that question. */
async function askInChat(page: Page, text: string) {
  const field = page
    .getByRole("textbox", { name: "Message", exact: true })
    .last();
  await field.fill(text);
  await field.press("Enter");
  const turn = page
    .locator(".chat-turn")
    .filter({ hasText: text })
    .filter({ has: page.locator(".chat-answer") });
  await expect(turn).toHaveCount(1, { timeout: 20000 });
  return turn;
}
async function nav(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1440) < 760)
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", {
      name: new RegExp("^" + (name === "Spreadsheet" ? "Sheet" : name)),
    })
    .click();
}
// The desktop sidebar is an icon rail by default; workbook and data tools
// live in its expanded panel. On phones the same panel opens as a drawer.
async function expandNav(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    return;
  }
  const expand = page.getByRole("button", {
    name: "Expand navigation",
    exact: true,
  });
  if (await expand.count()) await expand.click();
}
async function saveWorkbook(page: Page) {
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Save workbook", exact: true })
    .click();
}
async function exportWorkbook(page: Page) {
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Export XLSX", exact: true })
    .click();
}
async function sourceFiles(page: Page) {
  // Asked for in the conversation, and opens in a window over it.
  await nav(page, "Home");
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Show my accounts and files");
  await message.press("Enter");
}
async function records(page: Page) {
  await expandNav(page);
  await page
    .getByRole("complementary", { name: "Workspace navigation", exact: true })
    .getByRole("button", { name: "Add records", exact: true })
    .click();
}
/**
 * Picking from one of the app's own dropdowns. They are a listbox rather
 * than a browser's native select, so Playwright's selectOption does not
 * reach them: the point of them is that nothing about them is the
 * operating system's.
 */

async function choose(page: Page, label: string, choice: string | RegExp) {
  await page.getByRole("button", { name: label, exact: true }).click();
  const list = page.getByRole("listbox", { name: label });
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: choice }).click();
  await expect(list).toBeHidden();
}
async function period(page: Page, label: string) {
  await records(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp("^" + label) })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function approve(page: Page, incomplete = false) {
  await page
    .getByRole("button", { name: "Review approval", exact: true })
    .click();
  if (incomplete) await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Approve report", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: /report approved/i }),
  ).toBeVisible();
}
async function numbers(
  page: Page,
  forecast: string,
  invoiced: string,
  paid: string,
) {
  await nav(page, "Overview");
  await expect(page.locator(".tv-forecast-value")).toHaveText(forecast);
  await expect(
    page.locator(".tv-cost-strip").getByRole("button", { name: /^Invoiced/ }),
  ).toContainText(invoiced);
  await expect(
    page.locator(".tv-cost-strip").getByRole("button", { name: /^Paid/ }),
  ).toContainText(paid);
}
/** The workbook that was brought in is the one that is open, on its own. */
async function independentOpen(page: Page, file: string) {
  await expect(page).toHaveURL(/workbook=imported/);
  await expect(
    page.getByRole("heading", { name: file, level: 1, exact: true }),
  ).toBeVisible();
}
async function uploadWorkbook(page: Page, bytes: Buffer, name: string) {
  await expandNav(page);
  await page
    .getByRole("complementary", { name: "Workspace navigation", exact: true })
    .getByRole("button", { name: "Import workbook", exact: true })
    .click();
  await page.getByLabel("Choose workbook", { exact: true }).setInputFiles({
    name,
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: bytes,
  });
  await page
    .getByRole("button", { name: "Open working copy", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await independentOpen(page, name);
}

/** The app draws its own month field, so a period is chosen rather than
 *  typed: the year is stepped to, then the month picked out of the grid.
 *  The panel goes into the dialog it belongs to, and is named for the
 *  field, so it is found by that name wherever it opened. */
async function pickMonth(
  page: Page,
  label: string,
  value: string,
  within?: Locator,
) {
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const [year, month] = value.split("-").map(Number);
  await (within ?? page)
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .click();
  const panel = page.getByRole("dialog", { name: label, exact: true });
  await expect(panel).toBeVisible();
  const shown = panel.locator("strong");
  for (let i = 0; i < 60; i++) {
    const now = Number(await shown.innerText());
    if (now === year) break;
    await panel
      .getByRole("button", {
        name: now > year ? "The year before" : "The year after",
      })
      .click();
  }
  await expect(shown).toHaveText(String(year));
  await panel
    .getByRole("button", { name: names[month - 1], exact: true })
    .click();
  await expect(panel).toBeHidden();
}

test("three reporting cycles preserve calculations, approved context, and prior snapshots", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet" }),
  ).toBeVisible();
  await numbers(page, "$680,000", "$80,000", "$25,000");
  await approve(page);
  await period(page, "February 2026");
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await page
    .getByRole("button", { name: "Details for I-004", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm vendor → code 200", exact: true })
    .click();
  await numbers(page, "$705,000", "$160,000", "$30,000");
  await approve(page, true);
  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await numbers(page, "$705,000", "$160,000", "$30,000");
  await period(page, "March 2026");
  await numbers(page, "$705,000", "$205,000", "$80,000");
  await choose(page, "Reporting period", /January 2026/);
  await expect(
    page.locator(".tv-cost-strip").getByRole("button", { name: /^Invoiced/ }),
  ).toContainText("$80,000");
  await expect(page.getByText(/Preserved January 2026 report/)).toBeVisible();
  await page.screenshot({
    path: "test-results/v2-preserved-report.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Return to March 2026", exact: true })
    .click();
  await numbers(page, "$705,000", "$205,000", "$80,000");
  const state = await (await request.get("/api/state")).json();
  expect(state.reports[0].metrics[0].invoiced).toBe(80000);
  expect(state.reports[1].metrics[0].invoiced).toBe(160000);
  expect(state.review.exceptions).toHaveLength(4);
  expect(state.rules.mappings["Frame and Company"].code).toBe("200");
  await nav(page, "Monthly review");
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("navigation", { name: "Workspace views" }),
  ).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.screenshot({
    path: "test-results/v2-review-mobile.png",
    fullPage: true,
  });
});

test("workbook change drawer preserves source variants, scope and keyboard focus across a monthly review", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  await nav(page, "Monthly review");
  await approve(page);
  await period(page, "February 2026");
  await nav(page, "Spreadsheet");
  await page
    .getByRole("button", { name: "Open workbook changes", exact: true })
    .click();
  const updates = page.getByRole("region", {
    name: "Changes to review",
    exact: true,
  });
  await expect(updates).toBeVisible();
  expect((await updates.boundingBox())!.height).toBeLessThan(
    (await page
      .getByRole("complementary", { name: "Context panel", exact: true })
      .boundingBox())!.height,
  );
  const before = await (await request.get("/api/state")).json();
  await page.screenshot({
    path: "artifacts/studio/workbook-february-1440.png",
  });
  const mappingRecord = updates.getByRole("button", {
    name: "Review I-004: Held",
    exact: true,
  });
  await mappingRecord.click();
  const drawer = page.getByRole("dialog", {
    name: "Review I-004",
    exact: true,
  });
  await expect(drawer).toContainText("Frame and Company");
  await expect(drawer).toContainText("$60,000.00");
  await expect(drawer).toContainText("Vendor mapping");
  await expect(drawer).toContainText("Morgan · fictional owner");
  await page.screenshot({ path: "artifacts/studio/record-held-1440.png" });
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(mappingRecord).toBeFocused();
  const inspected = await (await request.get("/api/state")).json();
  expect(inspected.revision).toBe(before.revision);
  expect(inspected.metrics).toEqual(before.metrics);
  await expect(page).toHaveURL(/#sheet/);

  await updates
    .getByRole("button", { name: "Review C-200: Ready", exact: true })
    .click();
  const revision = page.getByRole("dialog", {
    name: "Review C-200",
    exact: true,
  });
  await expect(revision.locator(".tv-record-differences")).toContainText(
    "$400,000.00",
  );
  await expect(revision.locator(".tv-record-differences")).toContainText(
    "$425,000.00",
  );
  await page.screenshot({ path: "artifacts/studio/record-revision-1440.png" });
  await page.keyboard.press("Escape");

  await mappingRecord.click();
  await drawer
    .getByRole("button", { name: "Confirm vendor → code 200", exact: true })
    .click();
  await expect(drawer).toHaveCount(0);
  await expect(mappingRecord).toHaveCount(0);
  const mapped = await (await request.get("/api/state")).json();
  expect(mapped.metrics[0].invoiced).toBe(160000);
  expect(mapped.reports[0].metrics[0].invoiced).toBe(80000);

  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: `artifacts/studio/workbook-february-${width}.png`,
    });
    await page
      .getByRole("button", { name: "Open workbook changes", exact: true })
      .click();
    await updates
      .getByRole("button", { name: "Review I-005: Held", exact: true })
      .click();
    const missing = page.getByRole("dialog", {
      name: "Review I-005",
      exact: true,
    });
    await expect(missing).toContainText("Amount missing");
    await expect(missing).toContainText("Cost is missing");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: `artifacts/studio/record-missing-${width}.png`,
    });
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Close context panel", exact: true })
      .click();
  }
  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open workbook changes", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Changes to review", exact: true }),
  ).toBeVisible();
  const reloaded = await (await request.get("/api/state")).json();
  expect(reloaded.rules.mappings["Frame and Company"].code).toBe("200");
  expect(reloaded.metrics[0].invoiced).toBe(160000);
});

test("source preview resumes after saving an edit against the new version and clears on navigation", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  await nav(page, "Overview");
  await nav(page, "Spreadsheet");
  const address = page.getByLabel("Cell or range address");
  await address.fill("G5");
  await address.press("Enter");
  const formula = page.getByLabel("Formula or cell value");
  await formula.fill("31000");
  await formula.press("Enter");
  await page
    .getByRole("button", { name: "Open workbook changes", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Review C-100: Ready", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", {
      name: "Keep your workbook changes?",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  const drawer = page.getByRole("dialog", {
    name: "Review C-100",
    exact: true,
  });
  await expect(drawer).toBeVisible();
  const state = await (await request.get("/api/state")).json();
  expect(state.metrics[0].forecast).toBe(681000);
  await expect(drawer).toContainText(`Draft version ${state.revision}`);
  await expect(drawer).toContainText("$120,000.00");
  await page.goBack();
  await expect(
    page.getByRole("region", { name: "Project overview", exact: true }),
  ).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await page.goForward();
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(drawer).toHaveCount(0);
});

test("all sidebar routes work and persist on reload, with explicit unsaved edit recovery", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  for (const [label, hash, region] of [
    ["Overview", "#overview", "Project overview"],
    ["Monthly review", "#review", "Monthly review"],
    ["History", "#history", "Reporting history"],
  ] as const) {
    await nav(page, label);
    await expect(page).toHaveURL(new RegExp(hash));
    await expect(
      page.getByRole("region", { name: region, exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("region", { name: region, exact: true }),
    ).toBeVisible();
  }
  await sourceFiles(page);
  await expect(page).toHaveURL(/#home/);
  // Over the conversation, and it leaves nothing behind in it.
  const files = page.getByRole("dialog", {
    name: "Accounts & files",
    exact: true,
  });
  await expect(files).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(files).toHaveCount(0);
  // An old address of it opens it too, and going elsewhere shuts it.
  await page.goto("/#history?tab=sources");
  await expect(files).toBeVisible();
  await page.goto("/#overview?project=AC");
  await expect(files).toHaveCount(0);
  await nav(page, "Home");
  await expect(
    page
      .locator(".chat-turn")
      .filter({ hasText: "Show my accounts and files" }),
  ).toHaveCount(0);
  // What does stand in the conversation is still there after a reload, and
  // it was not asked of an agent.
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("my agents");
  await message.press("Enter");
  const listed = page.getByRole("article", {
    name: "Your agents",
    exact: true,
  });
  await expect(listed).toBeVisible();
  await page.reload();
  await expect(listed).toBeVisible();
  await expect(
    page
      .locator(".chat-turn")
      .filter({ hasText: "my agents" })
      .filter({ has: page.locator(".chat-answer") }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Rules & assumptions", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Workbook responsibility" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close Workbook responsibility", exact: true })
    .click();
  await nav(page, "Spreadsheet");
  const address = page.getByLabel("Cell or range address");
  await address.fill("G5");
  await address.press("Enter");
  const formula = page.getByLabel("Formula or cell value");
  await formula.fill("31000");
  await formula.press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "Unsaved changes" }),
  ).toBeVisible();
  await nav(page, "Overview");
  await expect(
    page.getByRole("dialog", { name: "Keep your workbook changes?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stay here", exact: true }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  await nav(page, "Overview");
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Project overview" }),
  ).toBeVisible();
  await expect(page.locator(".tv-forecast-value")).toHaveText("$681,000");
  expect(
    (await (await request.get("/api/state")).json()).projects[0].lines[0]
      .remaining,
  ).toBe(3100000);
  await page.goBack();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await nav(page, "History");
  await expect(
    page.getByRole("region", { name: "Reporting history" }),
  ).toBeVisible();
  await sourceFiles(page);
  await expect(
    page.getByRole("dialog", { name: "Accounts & files", exact: true }),
  ).toBeVisible();
});

test("custom spreadsheet edits, undo/redo, independent save/export and original preservation", async ({
  page,
  request,
}) => {
  const wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet("Custom");
  sheet.getCell("A1").value = 100;
  sheet.getCell("B1").value = 20;
  sheet.getCell("C1").value = 30;
  const bytes = Buffer.from(await wb.xlsx.writeBuffer());
  await openWorkspace(page, false);
  await uploadWorkbook(page, bytes, "custom.xlsx");
  const formula = page.getByLabel("Formula or cell value");
  await formula.fill("=SUM(B1:C1)");
  await formula.press("Enter");
  await page
    .getByRole("button", { name: "Undo spreadsheet change", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Redo spreadsheet change", exact: true })
    .click();
  await saveWorkbook(page);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Everything is saved as you go" }),
  ).toBeVisible();
  await page.reload();
  await independentOpen(page, "custom.xlsx");
  const current = await (await request.get("/api/state")).json();
  expect(current.importedName).toBe("custom.xlsx");
  const originals = await (await request.get("/api/originals")).json();
  expect(
    await (await request.get("/api/originals/" + originals[0].id)).body(),
  ).toEqual(bytes);
  const out = await request.get("/api/export?independent=true");
  expect(out.ok()).toBeTruthy();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load((await out.body()) as never);
  expect(reopened.worksheets[0].getCell("A1").formula).toBe("SUM(B1:C1)");
  // The project-cost overview and review belong to a cost ledger; any other
  // workbook gets a dashboard when the owner asks for one.
  const views = page.getByRole("navigation", { name: "Workspace views" });
  await expect(views.getByRole("button", { name: /^Overview/ })).toHaveCount(0);
  await expect(
    views.getByRole("button", { name: /^Monthly review/ }),
  ).toHaveCount(0);
  await expect(page.locator(".tv-forecast-value")).toHaveCount(0);
});

test("full-height workbench shares one toolbar and sends the real selected range without losing its draft", async ({
  page,
}) => {
  await openWorkspace(page);
  // The automatic check's newer copy of the workbook has loaded and the
  // grid has stopped being rebuilt; then the range goes in.
  await steadyGrid(page);
  await expect(page.locator(".chat-about")).toContainText("AC!A1");
  await expect(
    page.getByRole("button", { name: "Workbook", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cost table", exact: true }),
  ).toHaveCount(0);
  expect(
    (await page.locator(".tend-sheet-cell").first().boundingBox())!.height,
  ).toBe(28);
  await expect(
    page.locator(".t-workbench-toolbar-host .tend-sheet-toolbar"),
  ).toHaveCount(1);
  expect(
    (await page.locator(".t-global-toolbar").boundingBox())!.height,
  ).toBeLessThan(70);
  await expect(
    page.locator(".t-workbook-surface .tend-sheet-toolbar"),
  ).toHaveCount(0);
  expect(
    (await page.locator(".t-workbook-surface").boundingBox())!.height,
  ).toBeGreaterThan(650);
  const address = page.getByLabel("Cell or range address");
  await address.fill("C5:F7");
  await address.press("Enter");
  // The conversation beside the sheet shows the range a question goes with.
  await expect(page.locator(".chat-about")).toContainText("AC!C5:F7", {
    timeout: 10000,
  });
  await page.screenshot({
    path: "artifacts/workbench/selection-ready-1440.png",
  });
  const field = page
    .getByRole("textbox", { name: "Message", exact: true })
    .last();
  const originalInput = await field.elementHandle();
  await field.fill("Explain these selected costs");
  let requestBody: Record<string, unknown> | undefined;
  let requests = 0;
  await page.route("**/api/agent/runs", async (route) => {
    if (route.request().method() === "POST") {
      requestBody = route.request().postDataJSON();
      requests++;
    }
    await route.continue();
  });
  await field.press("Enter");
  await expect(
    page
      .locator(".chat-turn")
      .filter({ hasText: "Explain these selected costs" })
      .filter({ hasText: "Local check" }),
  ).toHaveCount(1);
  expect(requests).toBe(1);
  expect(requestBody?.question).toBe("Explain these selected costs");
  expect(requestBody?.selection).toEqual({ sheet: "AC", range: "C5:F7" });
  expect(await originalInput!.evaluate((element) => element.isConnected)).toBe(
    true,
  );
  await expect(field).toHaveValue("");
  // The owner's words, without the range note the request carries.
  await expect(
    page.locator(".chat-ask p").getByText("Explain these selected costs", {
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/workbench/selection-response-1440.png",
  });
});

test("Fin run, evidence panel, and a generated overview share the current saved model", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  await nav(page, "Overview");
  await page
    .getByRole("button", { name: "View calculation", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "Source evidence", exact: true }),
  ).toContainText("AC!H9");
  const lineage = await (await request.get("/api/evidence?cell=AC!H9")).json();
  expect(
    lineage.cells.some(
      (c: { formula: string }) => c.formula === "=MAX(D5,E5)+G5",
    ),
  ).toBeTruthy();
  expect(
    lineage.records.some((r: { id: string }) => r.id === "C-100"),
  ).toBeTruthy();
  // Asked in the conversation beside the overview.
  await page.getByRole("button", { name: "Open Fin", exact: true }).click();
  const message = page
    .getByRole("textbox", { name: "Message", exact: true })
    .last();
  await message.fill("Create an overview dashboard for this project");
  await message.press("Enter");
  await page
    .getByRole("button", { name: "Create this overview", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("heading", { name: "Project cost overview", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".tv-forecast-value")).toHaveText("$680,000");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Project cost overview", exact: true }),
  ).toBeVisible();
  const state = await (await request.get("/api/state")).json();
  expect(state.metrics[0].forecast).toBe(680000);
  expect(state.dashboard.metrics).toEqual(["budget", "forecast", "variance"]);
});

test("Fin notes remain attached to the reviewed workbook across selection and reload", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Independent").getCell("A1").value = 27;
  await uploadWorkbook(
    page,
    Buffer.from(await book.xlsx.writeBuffer()),
    "independent-fin.xlsx",
  );
  // The workbook's conversation: the same chat on the page or beside it.
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("Inspect this workbook");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".chat-answer").last()).toContainText(
    "0 proposed updates",
  );
  const run = await (await request.get("/api/agent/runs/latest")).json();
  expect(run.target).toBe("imported");
  expect(run.output.target).toBe("imported");
  await page
    .getByRole("button", { name: "Choose project workbook", exact: true })
    .click();
  await page.getByRole("menuitem", { name: /^Alder Court/ }).click();
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".t-fin-answer")).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
  // Inspect the actual panel so the scope assertion cannot pass vacuously.
  await page.getByRole("button", { name: "Open Fin", exact: true }).click();
  await expect(
    page.getByRole("complementary", { name: "Context panel", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".t-fin-answer")).toHaveCount(0);
  await expandNav(page);
  await page
    .getByRole("button", { name: "Open independent-fin.xlsx", exact: true })
    .click();
  await expect(
    page.getByRole("grid", { name: "Independent spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".chat-answer").last()).toContainText(
    "0 proposed updates",
  );
});

test("a PDF rides with a message: attached in the chat, checked against the workbook, its page opened in place", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Bill");
  ["Invoice", "Value", "Commission"].forEach(
    (h, i) => (sheet.getCell(1, i + 1).value = h),
  );
  [
    ["INV-C3001", 50000],
    ["INV-C3002", 32000],
    ["INV-C3003", 18000],
  ].forEach(([invoice, value], i) => {
    sheet.getCell(i + 2, 1).value = invoice;
    sheet.getCell(i + 2, 2).value = value;
    sheet.getCell(i + 2, 3).value = { formula: `B${i + 2}*2%` };
  });
  sheet.getCell("A6").value = "Total";
  sheet.getCell("C6").value = { formula: "SUM(C2:C4)" };
  await uploadWorkbook(
    page,
    Buffer.from(await book.xlsx.writeBuffer()),
    "fictional-bill.xlsx",
  );
  const chat = page.locator(".chat-home");
  // Not a PDF, though named like one: refused, nothing attached.
  await chat.locator("input[type=file]").setInputFiles({
    name: "not-really.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("<html>hello</html>"),
  });
  await expect(page.locator(".chat-attach-error")).toContainText("not a PDF");
  // Pictures of pages with no text: asked about first, never sent on its
  // own. With no model set up here, it says how to bring it instead.
  await chat.locator("input[type=file]").setInputFiles({
    name: "photo-scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(makePdf([{ lines: [] }])),
  });
  const scan = page.getByRole("group", { name: "A picture with no text" });
  await expect(scan).toContainText(
    "photo-scan.pdf is a picture of a page with no text in it.",
  );
  await expect(scan).toContainText("Scan it with text recognition on");
  await expect(
    scan.getByRole("button", { name: "Read it with the model" }),
  ).toHaveCount(0);
  await scan.getByRole("button", { name: "Close" }).click();
  await expect(scan).toHaveCount(0);
  // A screenshot is a document too: it is asked about like a scan, and
  // never mistaken for a workbook to import.
  await chat.locator("input[type=file]").setInputFiles({
    name: "screenshot-of-a-bill.png",
    mimeType: "image/png",
    buffer: Buffer.from("\x89PNG\r\n\x1a\nfictional", "binary"),
  });
  await expect(scan).toContainText(
    "screenshot-of-a-bill.png is a picture. The words in it have to be read out",
  );
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await scan.getByRole("button", { name: "Close" }).click();
  // A file that is neither says what Tend does with what, rather than
  // opening the import on something nobody meant to import.
  await chat.locator("input[type=file]").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.locator(".chat-attach-error")).toContainText(
    "notes.txt is neither",
  );
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await chat.locator("input[type=file]").setInputFiles({
    name: "bill-as-sent.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(
      makePdf([
        {
          lines: [
            "INV-C3001 50,000.00 1,000.00",
            "INV-C3002 32,000.00 640.00",
            "Freight 750.00",
            "Total 1,640.00",
          ],
        },
      ]),
    ),
  });
  await expect(page.locator(".chat-attachment .chat-attached")).toContainText(
    "bill-as-sent.pdf",
  );
  await expect(page.locator(".chat-attachment .chat-attached")).toContainText(
    "1 page",
  );
  const listed = await (await request.get("/api/documents")).json();
  expect(listed.map((d: { name: string }) => d.name)).toContain(
    "bill-as-sent.pdf",
  );
  await page
    .getByRole("button", { name: "Check it against the workbook", exact: true })
    .click();
  const card = page.locator(".chat-doc").last();
  await expect(card).toContainText("bill-as-sent.pdf");
  // The freight is only on the bill; the third invoice only in the sheet.
  await expect(card.locator(".chat-doc-group.is-doc")).toContainText("750.00");
  await expect(card.locator(".chat-doc-group.is-book")).toContainText(
    "INV-C3003",
  );
  // The question keeps its document, and the composer lets it go.
  await expect(page.locator(".chat-ask .chat-attached").last()).toContainText(
    "bill-as-sent.pdf",
  );
  await expect(page.locator(".chat-attachment")).toHaveCount(0);
  // A line opens right there, marked.
  await card
    .locator(".chat-doc-group.is-doc .chat-chip.is-page")
    .first()
    .click();
  await expect(card.locator(".chat-doc-page li.is-marked")).toHaveText(
    "Freight 750.00",
  );
  // Removing it leaves nothing behind for this workspace.
  const removed = await request.post(`/api/documents/${listed[0].id}/remove`, {
    headers: { "X-Tend-Client": "local-ui" },
  });
  expect(removed.ok()).toBeTruthy();
  expect(await (await request.get("/api/documents")).json()).toHaveLength(0);
});

test("a request saved as a routine runs again with one click, from the chat or the sidebar, and can be renamed and removed", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Bill");
  sheet.getCell("A1").value = "MONTH: JULY'2026";
  sheet.getCell("A2").value = "Value";
  sheet.getCell("B2").value = "Commission";
  sheet.getCell("A3").value = 1000;
  sheet.getCell("B3").value = { formula: "A3*2%" };
  await uploadWorkbook(
    page,
    Buffer.from(await book.xlsx.writeBuffer()),
    "fictional-routine.xlsx",
  );
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Make next month's version of this workbook.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".chat-answer").last()).toBeVisible();
  // Saved right under the answer; "month" in the request makes it monthly.
  await page
    .getByRole("button", { name: "Save as a routine", exact: true })
    .last()
    .click();
  const form = page.getByRole("form", { name: "Save as a routine" });
  await expect(form.getByLabel("Name")).toHaveValue(
    "Make next month's version of this workbook",
  );
  await form.getByLabel("Name").fill("Next month's bill");
  await expect(form.getByLabel("Every month")).toBeChecked();
  await form.getByRole("button", { name: "Save routine" }).click();
  await expect(page.getByText("Saved as a routine.")).toBeVisible();
  let state = await (await request.get("/api/state")).json();
  expect(state.routines).toHaveLength(1);
  expect(state.routines[0]).toMatchObject({
    title: "Next month's bill",
    question: "Make next month's version of this workbook.",
    monthly: true,
  });
  // The answer it was saved from counts as this month's run: not due yet.
  expect(state.routines[0].lastRunId).toBeTruthy();
  // One click above the composer runs it, marked as the routine.
  const runs = (await (await request.get("/api/agent/runs")).json()).length;
  await page
    .locator(".chat-routines.is-inline")
    .getByRole("button", { name: /Next month's bill/ })
    .click();
  await expect(page.locator(".chat-ask-routine").last()).toHaveText(
    "Routine · Next month's bill",
  );
  await expect
    .poll(
      async () => (await (await request.get("/api/agent/runs")).json()).length,
    )
    .toBe(runs + 1);
  // And from the sidebar, under the workbook.
  await expandNav(page);
  const nav = page.getByRole("complementary", {
    name: "Workspace navigation",
    exact: true,
  });
  const row = nav.getByRole("button", {
    name: /^Run routine Next month's bill/,
  });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Rename routine Next month's bill").fill("August bill");
  await page.keyboard.press("Enter");
  await expect(
    nav.getByRole("button", { name: /^Run routine August bill/ }),
  ).toBeVisible();
  await nav.getByRole("button", { name: /^Run routine August bill/ }).click({
    button: "right",
  });
  await page.getByRole("menuitem", { name: "Delete routine" }).click();
  await expect(nav.getByRole("button", { name: /^Run routine/ })).toHaveCount(
    0,
  );
  state = await (await request.get("/api/state")).json();
  expect(state.routines).toEqual([]);
});

/* A fictional two-sheet ledger whose headers Tend recognizes: paid, invoiced
   and forecast before budget and contract, so column order is not assumed. */
async function meadowWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Read me").getCell("A1").value =
    "Independent fictional QA workbook";
  const ws = wb.addWorksheet("Project Ledger");
  [
    "Task",
    "Code",
    "Paid",
    "Invoice total",
    "Forecast",
    "Budget",
    "Contract",
    "To complete",
    "Variance",
    "Unpaid",
  ].forEach((v, c) => (ws.getCell(8, c + 1).value = v));
  for (const [row, code, name, budget, committed, invoiced, paid, etc] of [
    [10, "SURVEY", "Groundwork", 120000, 100000, 20000, 5000, 10000],
    [12, "FRAME", "Building shell", 180000, 140000, 40000, 10000, 20000],
  ] as const) {
    ws.getCell(row, 1).value = name;
    ws.getCell(row, 2).value = code;
    ws.getCell(row, 3).value = paid;
    ws.getCell(row, 4).value = invoiced;
    ws.getCell(row, 5).value = { formula: `MAX(G${row},D${row})+H${row}` };
    ws.getCell(row, 6).value = budget;
    ws.getCell(row, 7).value = committed;
    ws.getCell(row, 8).value = etc;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test("independent workbook mapping is followed by human responsibility, new-period records and approval", async ({
  page,
  request,
}) => {
  await openWorkspace(page, false);
  await uploadWorkbook(page, await meadowWorkbook(), "meadow.xlsx");
  // The conversation's card proposes the mapping; the wizard opens
  // prefilled from it.
  await page
    .getByRole("region", { name: "Cost report setup" })
    .getByRole("button", { name: "Adjust columns", exact: true })
    .click();
  await page.getByLabel("Project name", { exact: true }).fill("Meadow Works");
  await page.getByLabel("Project ID in future records").fill("MEADOW");
  await pickMonth(page, "Baseline period", "2026-01");
  await page.getByLabel("Total row", { exact: true }).fill("15");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Confirm and use this workbook" })
    .click();
  await expect(page.getByLabel("Accountable human")).toBeVisible();
  const beforeOwner = await (await request.get("/api/state")).json();
  expect(beforeOwner.rules.confirmed).toBe(false);
  expect(
    (
      await request.post("/api/approve", {
        headers: { "X-Tend-Client": "local-ui" },
        data: { revision: beforeOwner.revision, acknowledgeExceptions: false },
      })
    ).status(),
  ).toBe(400);
  await page.getByLabel("Accountable human").fill("Meadow owner");
  await page
    .getByRole("button", { name: "Update responsibility", exact: true })
    .click();
  await numbers(page, "$270,000", "$60,000", "$15,000");
  await approve(page);
  const csv =
    "id,revision,project,code,vendor,kind,amount,period,reference,approved,attachment\nINV-17,1,MEADOW,SURVEY,Field Team,invoice,10000,2026-02,,true,invoice-17.txt\nPAY-17,1,MEADOW,SURVEY,Field Team,payment,5000,2026-02,INV-17,true,payment-17.txt\n";
  await records(page);
  await page.getByLabel("Choose cost records", { exact: true }).setInputFiles({
    name: "meadow-feb.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await pickMonth(
    page,
    "Reporting period",
    "2026-02",
    page.getByRole("dialog"),
  );
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Stage records for review", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await page
    .getByRole("button", { name: "Details for INV-17", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm vendor → code SURVEY", exact: true })
    .click();
  await numbers(page, "$270,000", "$70,000", "$20,000");
  await approve(page);
  await page.reload();
  const state = await (await request.get("/api/state")).json();
  expect(state.projects[0].id).toBe("MEADOW");
  expect(state.rules.owner).toBe("Meadow owner");
  expect(state.rules.mappings["Field Team"].code).toBe("SURVEY");
  expect(state.reports[0].metrics[0].invoiced).toBe(60000);
  expect(state.reports[1].metrics[0].invoiced).toBe(70000);
  const output = await request.get("/api/export");
  expect(output.ok()).toBeTruthy();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load((await output.body()) as never);
  expect(reopened.getWorksheet("Project Ledger")!.getCell("E10").formula).toBe(
    "MAX(G10,D10)+H10",
  );
  expect(reopened.getWorksheet("Project Ledger")!.getCell("D10").value).toBe(
    30000,
  );
});

test("API rejects untrusted writes, stale approvals and unsafe import types", async ({
  request,
}) => {
  const s = await (await request.get("/api/state")).json();
  expect(
    (
      await request.post("/api/rules", {
        data: { revision: s.revision, owner: "Test" },
      })
    ).status(),
  ).toBe(403);
  const headers = { "X-Tend-Client": "local-ui" };
  expect(
    (
      await request.post("/api/rules", {
        headers,
        data: { revision: s.revision, owner: "Test" },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post("/api/approve", {
        headers,
        data: { revision: s.revision, acknowledgeExceptions: false },
      })
    ).status(),
  ).toBe(409);
  const next = await (await request.get("/api/state")).json();
  const bad = await request.post("/api/import/workbook", {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "X-Tend-Revision": String(next.revision),
      "X-File-Name": "macro.xlsm",
    },
    data: Buffer.from("fake"),
  });
  expect(bad.status()).toBe(400);
  const final = await (await request.get("/api/state")).json();
  expect(final.revision).toBe(next.revision);
  expect(final.reports).toHaveLength(0);
});

test("Save rejects real managed-cell and sub-cent normalization instead of acknowledging different values", async ({
  request,
}) => {
  const original = await (await request.get("/api/state")).json();
  for (const [row, column, value] of [
    [1, 1, "Unrelated label"],
    [5, 7, "30000.001"],
  ] as const) {
    const model = decode(original.workbook);
    model.setUserInput(0, row, column, value);
    const response = await request.post("/api/workbook/save", {
      headers: { "X-Tend-Client": "local-ui" },
      data: {
        revision: original.revision,
        bytes: encode(model),
        independent: false,
      },
    });
    model.free();
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toContain("during recalculation");
    const saved = await (await request.get("/api/state")).json();
    expect(saved.revision).toBe(original.revision);
    expect(saved.metrics).toEqual(original.metrics);
    expect(saved.projects).toEqual(original.projects);
  }
});

test("calculation-engine loading can fail and retry without replacing the saved workbook", async ({
  page,
  request,
}) => {
  await page.route("**/*.wasm", (route) => route.abort("failed"));
  await openWorkspace(page, false);
  await expect(
    page.getByRole("heading", {
      name: "The spreadsheet could not be opened",
      exact: true,
    }),
  ).toBeVisible();
  const before = await (await request.get("/api/state")).json();
  await page.unroute("**/*.wasm");
  await page
    .getByRole("button", { name: "Retry spreadsheet", exact: true })
    .click();
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
  const after = await (await request.get("/api/state")).json();
  expect(after.revision).toBe(before.revision);
  expect(after.metrics).toEqual(before.metrics);
});

test("the same sheet is handed out the same, so nobody in it is put back to the start", async ({
  page,
  request,
}) => {
  const sheet = async () =>
    (await (await request.get("/api/state")).json()).workbook as string;
  expect((await sheet()) === (await sheet())).toBe(true);
  await openWorkspace(page);
  const address = page.getByLabel("Cell or range address");
  await address.fill("G5");
  await address.press("Enter");
  // Come back to, the page asks for everything again.
  const again = page.waitForResponse((r) => r.url().endsWith("/api/state"));
  await page.evaluate(async () => {
    const { revision } = await (await fetch("/api/pulse")).json();
    await fetch("/api/agent/pause", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tend-Client": "local-ui",
      },
      body: JSON.stringify({ revision, paused: false }),
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await again;
  await page.waitForTimeout(600);
  await expect(address).toHaveValue("G5");
});

test("a half-typed message comes along from beside the sheet to home", async ({
  page,
}) => {
  await openWorkspace(page);
  await page
    .getByRole("button", { name: /^Open (Fin|Rey|Benji|Together)$/ })
    .click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("What changed since");
  await nav(page, "Home");
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(message).toHaveValue("What changed since");
});

test("an interrupted save stays recoverable in its dialog and export errors stay inside the app", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const address = page.getByLabel("Cell or range address");
  await address.fill("G5");
  await address.press("Enter");
  const formula = page.getByLabel("Formula or cell value");
  await formula.fill("31111");
  await formula.press("Enter");
  await page.route("**/api/workbook/save", (route) =>
    route.fulfill({
      status: 502,
      contentType: "text/html",
      body: "<html>upstream implementation details</html>",
    }),
  );
  await nav(page, "Overview");
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "server response could not be confirmed",
  );
  expect(
    (await (await request.get("/api/state")).json()).metrics[0].forecast,
  ).toBe(680000);
  await page.getByRole("button", { name: "Stay here", exact: true }).click();
  await address.fill("G5");
  await address.press("Enter");
  await expect(formula).toHaveValue("31111");
  await page.unroute("**/api/workbook/save");
  await saveWorkbook(page);
  await expect
    .poll(
      async () =>
        (await (await request.get("/api/state")).json()).metrics[0].forecast,
    )
    .toBe(681111);
  const location = page.url();
  await page.route("**/api/export?*", (route) =>
    route.fulfill({
      status: 400,
      json: { error: "Cannot export an unverified formula." },
    }),
  );
  await exportWorkbook(page);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Cannot export an unverified formula." }),
  ).toBeVisible();
  expect(page.url()).toBe(location);
  await expect(
    page.getByRole("grid", { name: "AC spreadsheet", exact: true }),
  ).toBeVisible();
});

test("Print report opens the complete overview from Review or History and preserves snapshot scope", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  await page.evaluate(() => {
    window.print = () =>
      document.documentElement.setAttribute(
        "data-printed-report",
        JSON.stringify({
          hash: location.hash,
          forecast: document.querySelector(".tv-forecast-value")?.textContent,
          heading: document.querySelector(".t-print-heading")?.textContent,
        }),
      );
  });
  await nav(page, "Monthly review");
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Print report", exact: true })
    .click();
  await expect(page).toHaveURL(/#overview/);
  await expect
    .poll(() => page.getAttribute("html", "data-printed-report"))
    .toContain("680,000");
  await approve(page);
  await period(page, "February 2026");
  const state = await (await request.get("/api/state")).json(),
    january = state.reports.find(
      (r: { period: string }) => r.period === "2026-01",
    );
  await page.goto("/#history?project=AC&report=" + january.id);
  await expect(
    page.getByRole("heading", { name: "Reporting history", exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    document.documentElement.removeAttribute("data-printed-report"),
  );
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Print report", exact: true })
    .click();
  await expect
    .poll(() => page.getAttribute("html", "data-printed-report"))
    .toContain("680,000");
  const printed = JSON.parse(
    (await page.getAttribute("html", "data-printed-report"))!,
  );
  expect(printed.hash).toContain("report=" + january.id);
  expect(printed.heading).toContain("January 2026");
  expect(printed.heading).toContain("Approved report");
});

test("replacing an independent workbook preserves saved edits, lineage and source-specific freshness", async ({
  request,
  page,
}) => {
  const headers = { "X-Tend-Client": "local-ui" };
  let state = await (await request.get("/api/state")).json();
  state = await (
    await request.post("/api/fixtures/2026-01", {
      headers,
      data: { revision: state.revision },
    })
  ).json();
  const sourceTime = state.lastImportAt;
  expect(sourceTime).toBeTruthy();
  const projectBefore = state.metrics;
  expect(projectBefore[0].invoiced).toBe(80000);
  expect(state.pending).toHaveLength(11);
  async function upload(name: string, value: number) {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Independent").getCell("A1").value = value;
    const response = await request.post("/api/import/workbook", {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "X-File-Name": name,
        "X-Tend-Revision": String(state.revision),
      },
      data: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    state = await response.json();
  }
  await upload("first-synthetic.xlsx", 10);
  const firstOriginal = state.importedOriginalId,
    firstTime = state.importedAt;
  const model = decode(state.importedWorkbook);
  model.setUserInput(0, 1, 1, "27");
  const saved = await request.post("/api/workbook/save", {
    headers,
    data: { revision: state.revision, independent: true, bytes: encode(model) },
  });
  model.free();
  expect(saved.ok(), await saved.text()).toBeTruthy();
  state = await saved.json();
  await upload("second-synthetic.xlsx", 91);
  expect(state.lastImportAt).toBe(sourceTime);
  expect(state.metrics).toEqual(projectBefore);
  const archives = await (await request.get("/api/archives")).json();
  const first = archives.find(
    (a: { name: string }) => a.name === "first-synthetic.xlsx",
  );
  expect(first).toBeTruthy();
  const context = await (
    await request.get("/api/archives/" + first.id + "/context")
  ).json();
  expect(context.mode).toBe("independent");
  expect(context.rules.confirmed).toBe(false);
  expect(context.reports).toEqual([]);
  expect(context.fictional).toBe(false);
  expect(context.originalId).toBe(firstOriginal);
  expect(context.lastImport).toBe(firstTime);
  const exported = await request.get("/api/archives/" + first.id + "/export");
  expect(exported.ok()).toBeTruthy();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load((await exported.body()) as never);
  expect(reopened.worksheets[0].getCell("A1").value).toBe(27);
  const original = await request.get("/api/originals/" + firstOriginal);
  expect(original.ok()).toBeTruthy();
  const unchanged = new ExcelJS.Workbook();
  await unchanged.xlsx.load((await original.body()) as never);
  expect(unchanged.worksheets[0].getCell("A1").value).toBe(10);
  const opened = await request.post("/api/archives/" + first.id + "/open", {
    headers,
    data: { revision: state.revision },
  });
  expect(opened.ok(), await opened.text()).toBeTruthy();
  state = await opened.json();
  const restored = decode(state.importedWorkbook);
  expect(restored.getCellContent(0, 1, 1)).toBe("27");
  restored.free();
  expect(state.lastImportAt).toBe(sourceTime);
  expect(state.importedAt).toBe(firstTime);
  expect(state.metrics).toEqual(projectBefore);
  const copies = await (await request.get("/api/archives")).json();
  expect(
    copies.some((a: { name: string }) => a.name === "second-synthetic.xlsx"),
  ).toBe(true);
  await page.goto("/#sheet?workbook=imported");
  if (
    await page
      .getByRole("button", { name: "Explore first", exact: true })
      .isVisible()
  )
    await page
      .getByRole("button", { name: "Explore first", exact: true })
      .click();
  await expect(
    page.getByRole("grid", { name: "Independent spreadsheet" }),
  ).toBeVisible();
  await expect(page.getByLabel("Formula or cell value")).toHaveValue("27");
});

test("report summaries stay lean and delayed snapshot loading never substitutes the draft", async ({
  request,
  page,
}) => {
  const headers = { "X-Tend-Client": "local-ui" };
  let state = await (await request.get("/api/state")).json();
  state = await (
    await request.post("/api/rules", {
      headers,
      data: { revision: state.revision, owner: "Fictional QA owner" },
    })
  ).json();
  const approved = await request.post("/api/approve", {
    headers,
    data: { revision: state.revision, acknowledgeExceptions: false },
  });
  expect(approved.ok(), await approved.text()).toBeTruthy();
  state = await approved.json();
  const report = state.reports[0];
  for (const key of [
    "workbook",
    "sourceRecords",
    "excludedRecords",
    "recordIds",
    "rules",
  ])
    expect(report).not.toHaveProperty(key);
  expect(report.sourceRecordCount).toBe(11);
  const snapshot = await (
    await request.get("/api/reports/" + report.id)
  ).json();
  expect(snapshot.workbook).toBeTruthy();
  expect(snapshot.sourceRecords).toHaveLength(11);
  expect(snapshot.metrics[0].invoiced).toBe(80000);
  const januaryExport = await request.get("/api/export?report=" + report.id);
  expect(januaryExport.headers()["content-disposition"]).toContain(
    "tend-2026-01-approved.xlsx",
  );
  state = await (
    await request.post("/api/fixtures/2026-02", {
      headers,
      data: { revision: state.revision },
    })
  ).json();
  expect(state.metrics[0].invoiced).toBe(100000);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/reports/" + report.id, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto("/#overview?project=AC&report=" + report.id);
  await expect(
    page
      .getByRole("region", { name: "Workbook workspace", exact: true })
      .getByText("Opening the preserved report", { exact: true }),
  ).toBeVisible();
  // Views other than the sheet open with the thread closed; open it to
  // check that it also waits for the snapshot rather than showing the draft.
  await page.getByRole("button", { name: "Open Fin", exact: true }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Context panel", exact: true })
      .getByText("Opening the preserved report", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".t-fin-answer,.fc-proposal")).toHaveCount(0);
  await expect(page.locator(".tv-forecast-value")).toHaveCount(0);
  release();
  await expect(
    page.locator(".tv-cost-strip").getByRole("button", { name: /^Invoiced/ }),
  ).toContainText("$80,000");
  await expect(page.getByText(/Preserved January 2026 report/)).toBeVisible();
});

test("a bound working copy is archived even before its accountable human is confirmed", async ({
  request,
}) => {
  const headers = { "X-Tend-Client": "local-ui" };
  let state = await (await request.get("/api/state")).json();
  async function bind(name: string) {
    const workbook = new ExcelJS.Workbook(),
      sheet = workbook.addWorksheet("Costs");
    [
      "Code",
      "Name",
      "Budget",
      "Committed",
      "Invoiced",
      "Paid",
      "Remaining",
      "Forecast",
      "Variance",
      "Outstanding",
    ].forEach((value, i) => {
      sheet.getCell(4, i + 1).value = value;
    });
    ["SITE", "Site works", 100000, 80000, 20000, 5000, 10000].forEach(
      (value, i) => {
        sheet.getCell(5, i + 1).value = value;
      },
    );
    sheet.getCell("H5").value = { formula: "MAX(D5,E5)+G5" };
    sheet.getCell("I5").value = { formula: "C5-H5" };
    sheet.getCell("J5").value = { formula: "E5-F5" };
    const upload = await request.post("/api/import/workbook", {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "X-File-Name": name + ".xlsx",
        "X-Tend-Revision": String(state.revision),
      },
      data: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    expect(upload.ok(), await upload.text()).toBeTruthy();
    state = await upload.json();
    const inspection = await (
      await request.get("/api/workbook/inspect")
    ).json();
    const bound = await request.post("/api/workbook/bind", {
      headers,
      data: {
        revision: state.revision,
        sourceDigest: inspection.sourceDigest,
        binding: {
          sheet: "Costs",
          headerRow: 4,
          totalRow: 9,
          projectId: "SITE",
          projectName: name,
          period: "2026-01",
          currency: "USD",
          columns: {
            code: 1,
            name: 2,
            budget: 3,
            committed: 4,
            invoiced: 5,
            paid: 6,
            remaining: 7,
            forecast: 8,
            variance: 9,
            outstanding: 10,
          },
        },
      },
    });
    expect(bound.ok(), await bound.text()).toBeTruthy();
    state = await bound.json();
  }
  await bind("First fictional site");
  expect(state.rules.confirmed).toBe(false);
  const model = decode(state.workbook);
  model.setUserInput(0, 5, 7, "12345");
  const save = await request.post("/api/workbook/save", {
    headers,
    data: {
      revision: state.revision,
      independent: false,
      bytes: encode(model),
    },
  });
  model.free();
  expect(save.ok(), await save.text()).toBeTruthy();
  state = await save.json();
  expect(state.metrics[0].forecast).toBe(92345);
  await bind("Second fictional site");
  expect(state.rules.confirmed).toBe(false);
  expect(state.metrics[0].forecast).toBe(90000);
  const archives = await (await request.get("/api/archives")).json(),
    first = archives.find(
      (item: { name: string }) => item.name === "First fictional site",
    );
  expect(first).toBeTruthy();
  const context = await (
    await request.get("/api/archives/" + first.id + "/context")
  ).json();
  expect(context.rules.confirmed).toBe(false);
  expect(context.mode).toBe("project");
  const file = await request.get("/api/archives/" + first.id + "/export");
  expect(file.ok(), await file.text()).toBeTruthy();
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load((await file.body()) as never);
  expect(restored.getWorksheet("Costs")!.getCell("G5").value).toBe(12345);
});

test("a cost report is offered as one card in the conversation, a sentence corrects it, and confirming binds it without the wizard", async ({
  page,
  request,
}) => {
  await openWorkspace(page, false);
  await uploadWorkbook(page, await meadowWorkbook(), "meadow.xlsx");
  const card = page.getByRole("region", { name: "Cost report setup" });
  await expect(card).toContainText(
    "Fin read “Project Ledger” as a cost report.",
  );
  await expect(card.locator('[data-field="budget"] strong')).toHaveText("F");
  await expect(card.locator('[data-field="paid"] strong')).toHaveText("C");
  await expect(card.locator('[data-field="variance"] strong')).toHaveText("I");
  await expect(card.locator('[data-field="variance"]')).toContainText(
    "Variance",
  );
  await expect(card.locator(".chat-setup-columns .is-missing")).toHaveCount(0);
  await expect(card).toContainText(
    "Headers on row 8, 2 cost rows above the total on row 13.",
  );
  await expect(card.locator(".chat-setup-facts")).toContainText(
    "Project Project Ledger",
  );

  // Explain it once, in a sentence, with no model provider configured.
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill(
    "This is the Meadow Works project, baseline January 2026, totals on row 15.",
  );
  await field.press("Enter");
  await expect(card.getByRole("status")).toHaveText(
    "Updated from your note: Total row → 15, Baseline → 2026-01, Project → Meadow Works (MEADOW-WORKS).",
  );
  await expect(card.locator(".chat-setup-facts")).toContainText(
    "Project Meadow Works",
  );
  await expect(card.locator(".chat-setup-facts")).toContainText("MEADOW-WORKS");
  await expect(card.locator(".chat-setup-facts")).toContainText("January 2026");
  // Anything that is not a correction is an ordinary question for Fin, and
  // the card stays in place above the answer.
  await field.fill("hello there");
  await field.press("Enter");
  await expect(page.locator(".chat-answer").last()).toBeVisible();
  await expect(card).toBeVisible();
  let current = await (await request.get("/api/state")).json();
  expect(current.binding ?? null).toBeNull();
  expect(
    current.projects.some((p: { id: string }) => p.id === "MEADOW-WORKS"),
  ).toBe(false);

  // The click is the approval; the wizard never opens.
  const bound = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/workbook/bind") &&
      response.request().method() === "POST",
  );
  await card
    .getByRole("button", { name: "Set it up as a cost report", exact: true })
    .click();
  expect((await bound).ok()).toBeTruthy();
  await expect(page.getByLabel("Accountable human")).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Confirm workbook meanings" }),
  ).toHaveCount(0);
  current = await (await request.get("/api/state")).json();
  expect(current.binding.sheet).toBe("Project Ledger");
  expect(current.binding.headerRow).toBe(8);
  expect(current.binding.totalRow).toBe(15);
  expect(current.binding.columns).toEqual({
    name: 1,
    code: 2,
    paid: 3,
    invoiced: 4,
    forecast: 5,
    budget: 6,
    committed: 7,
    remaining: 8,
    variance: 9,
    outstanding: 10,
  });
  expect(current.projects[0].id).toBe("MEADOW-WORKS");
  expect(current.projects[0].name).toBe("Meadow Works");
  expect(current.period).toBe("2026-01");
  await expect(card).toHaveCount(0);
});

test("agent presence marks the mapped cells the local check read, from the run's recorded events, and stays beside the answer", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  // Fin's automatic check on opening already marked what it read, once its
  // recorded events reach the page.
  await expect
    .poll(() => page.locator(".tend-sheet-cell.is-agent-fin").count())
    .toBeGreaterThan(0);
  await expect(page.locator(".tend-sheet-agent-label")).toHaveText("Fin read");
  // The tag carries Fin's avatar, not a letter.
  await expect(
    page.locator(".tend-sheet-agent-label .agent-avatar"),
  ).toHaveCount(1);
  const answer = await askInChat(page, "Check this month's numbers");
  const state = await (await request.get("/api/state")).json();
  const latest = await (await request.get("/api/agent/runs/latest")).json();
  const read = latest.events.filter(
    (e: { name: string }) => e.name === "read_range",
  );
  expect(read.length).toBe(state.projects.length);
  expect(read[0].agentId).toBe("fin");
  expect(read[0].sources.length).toBeGreaterThan(0);
  expect(read[0].sources.every((s: string) => s.includes("!"))).toBe(true);
  // Every cell the check read on the open sheet is marked (other projects'
  // sheets carry their own marks), and the newest carries Fin's label.
  const sheetName = (await page
    .getByRole("grid")
    .getAttribute("aria-label"))!.replace(/ spreadsheet$/, "");
  const onSheet = new Set(
    read
      .flatMap((e: { sources: string[] }) => e.sources)
      .filter((source: string) => source.startsWith(`${sheetName}!`)),
  );
  expect(onSheet.size).toBeGreaterThan(0);
  // Every rendered cell is marked exactly when the check read it. Columns
  // past the viewport are virtualized away, so compare against the DOM.
  const mismatched = await page.locator(".tend-sheet-cell").evaluateAll(
    (cells, [sources, sheet]) =>
      cells
        .filter((cell) => {
          const [, , , row, column] = cell.id.split("-");
          const address = `${sheet}!${String.fromCharCode(64 + Number(column))}${row}`;
          return (
            sources.includes(address) !==
            cell.classList.contains("is-agent-fin")
          );
        })
        .map((cell) => cell.id),
    [[...onSheet], sheetName] as [string[], string],
  );
  expect(mismatched).toEqual([]);
  expect(
    await page.locator(".tend-sheet-cell.is-agent-fin").count(),
  ).toBeGreaterThanOrEqual(12);
  if (process.env.TEND_CAPTURE)
    await page.screenshot({ path: "artifacts/presence/fin-read-1440.png" });
  await expect(page.locator(".tend-sheet-agent-label")).toHaveCount(1);
  await expect(page.locator(".tend-sheet-agent-label")).toHaveText("Fin read");
  // The tag carries Fin's avatar, not a letter.
  await expect(
    page.locator(".tend-sheet-agent-label .agent-avatar"),
  ).toHaveCount(1);
  await expect(page.locator(".tend-sheet-agent-label")).not.toHaveClass(
    /is-live/,
  );
  await expect(page.locator(".tend-sheet-cell.is-agent-reconcile")).toHaveCount(
    0,
  );
  // The thread's recorded events show the same read, so the marks are
  // traceable to a real tool call.
  await expect(answer).toContainText("No AI interpretation was used");
});

test("agents remember: the owner's words save at once without moving the version, and patterns Fin notices wait with their evidence to be kept, improved or dismissed", async ({
  page,
  request,
}) => {
  type Memory = {
    id: string;
    key?: string;
    text: string;
    kind: string;
    author: string;
    status: string;
    subject?: string;
    improved?: boolean;
    workbook?: string;
    history?: { text: string }[];
  };
  const headers = {
    Origin: ORIGIN,
    "X-Tend-Client": "local-ui",
  };
  const current = async () =>
    (await (await request.get("/api/state")).json()) as {
      revision: number;
      memory?: Memory[];
      youMemory?: Memory[];
    };
  await openWorkspace(page);
  let state = await current();
  // Naming the accountable human is remembered as the owner's own decision.
  expect(state.memory?.find((item) => item.key === "owner")).toMatchObject({
    author: "you",
    status: "confirmed",
    workbook: "project",
  });

  // Tell Fin something from the composer. It is saved at once, filed under
  // the vendor it mentions, announced with an Undo, does not open the
  // thread, and does not move the workspace version.
  const field = page
    .getByRole("textbox", { name: "Message", exact: true })
    .last();
  const before = state.revision;
  await field.fill(
    "Remember that Flow Services invoices always arrive after the 5th",
  );
  await field.press("Enter");
  const remembered = page.getByRole("group", { name: "Fin will remember" });
  await expect(remembered).toContainText(
    "Flow Services invoices always arrive after the 5th",
  );
  await expect(remembered.getByRole("button", { name: /^Undo/ })).toBeVisible();
  // Saved, not asked: nothing in the conversation waits for an answer.
  await expect(
    page
      .locator(".chat-turn")
      .filter({ hasText: "Remember that Flow Services" }),
  ).toHaveCount(0);
  await expect(field).toHaveValue("");
  state = await current();
  expect(state.revision).toBe(before);
  const note = state.memory!.find((item) => item.kind === "note")!;
  expect(note).toMatchObject({
    author: "you",
    status: "confirmed",
    subject: "Flow Services",
    workbook: "project",
    text: "Flow Services invoices always arrive after the 5th",
  });

  // Build real history: approve January, stage and approve February, then
  // stage March. Frame and Company comes in unmapped in both later months.
  for (const period of ["2026-02", "2026-03"]) {
    const approved = await request.post("/api/approve", {
      headers,
      data: { revision: state.revision, acknowledgeExceptions: true },
    });
    expect(approved.ok(), await approved.text()).toBeTruthy();
    state = await approved.json();
    const staged = await request.post(`/api/fixtures/${period}`, {
      headers,
      data: { revision: state.revision },
    });
    expect(staged.ok(), await staged.text()).toBeTruthy();
    state = await staged.json();
  }

  // Opening the desk after an import starts Fin's own check; it notices the
  // repeating vendor and keeps it as a suggestion, not a fact.
  await page.goto("/#home?project=AC");
  // The API staged records behind the page's back; load them.
  await page.reload();
  await awaitAutoCheck(page);
  // Fin's own check stays out of the way: the thread does not open for it.
  await expect(
    page.getByRole("complementary", { name: "Context panel", exact: true }),
  ).toHaveCount(0);
  // The owner's words about a vendor held today come first in the brief.
  await expect(page.locator(".chat-status-recall")).toHaveText(
    "You told me: Flow Services invoices always arrive after the 5th",
  );

  // Everything waits on the memory page, with the records each suggestion
  // rests on shown before it can be kept.
  await page
    .locator(".chat-status-memory")
    .getByRole("button", { name: /^See (all|everything)/ })
    .click();
  const memoryPage = page.getByRole("region", { name: "What Fin remembers" });
  const waiting = memoryPage.getByRole("region", { name: "Waiting for you" });
  const frame = waiting.locator(".desk-memory-item.is-suggested").filter({
    hasText: "Frame and Company records were held in February and March.",
  });
  await expect(frame).toBeVisible();
  await expect(frame).toContainText("Fin noticed · not confirmed");
  await expect(frame.locator(".desk-memory-evidence")).toContainText(
    "Based on I-004 in February",
  );

  // Improve Fin's suggestion: it becomes the owner's, in their words.
  const revisionBeforeEdits = (await current()).revision;
  await frame.getByRole("button", { name: /^Improve: / }).click();
  await memoryPage
    .getByRole("textbox", { name: "Improve this memory" })
    .fill(
      "Frame and Company is Frame & Co. Their invoices arrive under the long name; map them to cost code 200.",
    );
  await memoryPage.getByRole("button", { name: "Save", exact: true }).click();
  const aboutProject = memoryPage.getByRole("region", {
    name: "About Alder Court",
  });
  await expect(
    aboutProject
      .locator(".desk-memory-item")
      .filter({ hasText: "Frame and Company is Frame & Co." }),
  ).toContainText("Fin noticed · improved by you");

  // Dismiss another suggestion; it is not suggested again.
  const other = waiting.locator(".desk-memory-item.is-suggested").first();
  const otherText = (await other.locator("p").first().innerText()).trim();
  await other.getByRole("button", { name: /^Dismiss: / }).click();
  await expect(
    memoryPage.locator(".desk-memory-item").filter({ hasText: otherText }),
  ).toHaveCount(0);
  await expect(memoryPage.locator(".memory-footnote")).toContainText(
    "dismissed",
  );
  state = await current();
  expect(state.revision).toBe(revisionBeforeEdits);
  const improved = state.memory!.find((item) =>
    item.text.startsWith("Frame and Company is Frame & Co."),
  )!;
  expect(improved).toMatchObject({
    author: "fin",
    status: "confirmed",
    improved: true,
  });
  expect(improved.history?.[0].text).toBe(
    "Frame and Company records were held in February and March. Most often: Vendor mapping needs confirmation.",
  );
  const dismissed = state.memory!.find((item) => item.text === otherText)!;
  expect(dismissed.status).toBe("dismissed");

  // Fin's next answer uses what it remembers, in the owner's words.
  const answer = await askInChat(page, "What should I look at first?");
  await expect(answer).toContainText(
    "You told me: Flow Services invoices always arrive after the 5th.",
  );
  await expect(answer).toContainText(
    "You told me: Frame and Company is Frame & Co.",
  );
  state = await current();
  expect(
    state.memory!.filter((item) => item.key === dismissed.key),
  ).toHaveLength(1);
  expect(state.memory!.find((item) => item.key === dismissed.key)?.status).toBe(
    "dismissed",
  );

  // Forgetting the owner's note removes it outright.
  await memoryPage
    .getByRole("button", {
      name: "Forget: Flow Services invoices always arrive after the 5th",
    })
    .click();
  await expect(
    memoryPage.getByText("Flow Services invoices always arrive after the 5th", {
      exact: true,
    }),
  ).toHaveCount(0);
  state = await current();
  expect(state.memory!.some((item) => item.id === note.id)).toBe(false);
});

test("memory acts: standing requests about you fire on the desk and in Fin's answer, duplicates merge with history, Undo and the off switch are honoured", async ({
  page,
  request,
}) => {
  type Memory = {
    id: string;
    text: string;
    kind: string;
    status: string;
    scope?: string;
    rule?: { type: string };
    history?: { text: string }[];
  };
  const current = async () =>
    (await (await request.get("/api/state")).json()) as {
      revision: number;
      memoryOff?: boolean;
      memory?: Memory[];
      youMemory?: Memory[];
    };
  await openWorkspace(page);
  // Said in the conversation on the home page.
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: /^Home/ })
    .click();
  const field = page
    .getByRole("textbox", { name: "Message", exact: true })
    .last();
  // This one, and not the one before it on its way out.
  const news = (text: string) =>
    page
      .getByRole("group", { name: "Fin will remember" })
      .filter({ hasText: text });
  const say = async (text: string) => {
    await field.fill(text);
    await field.press("Enter");
    await expect(news(text.slice(-24))).toBeVisible();
  };

  // A standing request is about the owner: it follows them, and it acts.
  await say(
    "Remember that I'd like you to tell me if unpaid invoices go over $1,000",
  );
  let state = await current();
  const request1 = state.youMemory!.find((item) => item.rule)!;
  expect(request1).toMatchObject({
    scope: "you",
    status: "confirmed",
    rule: { type: "unpaid-over" },
  });
  expect(state.memory!.some((item) => item.id === request1.id)).toBe(false);
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: /^Home/ })
    .click();
  await expect(page.locator(".chat-status-findings")).toContainText(
    "above the $1,000 you asked me to watch.",
  );
  await expect(await askInChat(page, "What needs me?")).toContainText(
    "Because you asked: Unpaid invoices on Alder Court are",
  );

  // Undo takes a note straight back out.
  await say("Remember that Terra Works is the site contractor");
  // Just after one toast has made way for another a press is taken for an
  // accident, so it is pressed as a person would: again, if it is still there.
  const undone = news("Terra Works is the site contractor");
  await expect(async () => {
    if (await undone.count())
      await undone.getByRole("button", { name: /^Undo/ }).click();
    await expect(undone).toHaveCount(0, { timeout: 1500 });
  }).toPass();
  await expect
    .poll(async () =>
      (await current()).memory!.some((item) =>
        item.text.startsWith("Terra Works is the site contractor"),
      ),
    )
    .toBe(false);

  // Two notes that say the same thing become one merge suggestion; merging
  // keeps the newer wording and the older one as history.
  await say("Remember that Flow Services invoices arrive after the 5th");
  await say(
    "Remember that Flow Services invoices always arrive after the 5th of the month",
  );
  await askInChat(page, "Anything I should tidy?");
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: /^Home/ })
    .click();
  await page
    .getByRole("region", { name: "What Fin knows" })
    .getByRole("button", { name: /^See (all|everything)/ })
    .click();
  const memoryPage = page.getByRole("region", { name: "What Fin remembers" });
  const merge = memoryPage
    .getByRole("region", { name: "Waiting for you" })
    .locator(".desk-memory-item")
    .filter({ hasText: "These two say nearly the same thing" });
  await expect(merge).toContainText("Fin noticed a duplicate");
  await merge.getByRole("button", { name: /^Merge: / }).click();
  const merged = memoryPage
    .getByRole("region", { name: "About Alder Court" })
    .locator(".desk-memory-item")
    .filter({
      hasText:
        "Flow Services invoices always arrive after the 5th of the month",
    });
  await expect(merged).toBeVisible();
  await merged.getByRole("button", { name: /^Earlier versions of: / }).click();
  await expect(
    merged.getByRole("list", { name: "Earlier versions" }),
  ).toContainText("Flow Services invoices arrive after the 5th");
  state = await current();
  expect(
    state.memory!.filter(
      (item) =>
        item.status === "confirmed" &&
        item.text.startsWith("Flow Services invoices"),
    ),
  ).toHaveLength(1);

  // Move the merged note into "about you", then back.
  await merged
    .getByRole("button", { name: "Make this about me, in every workbook" })
    .click();
  await expect(
    memoryPage
      .getByRole("region", { name: "About you" })
      .getByText(
        "Flow Services invoices always arrive after the 5th of the month",
        { exact: true },
      ),
  ).toBeVisible();
  state = await current();
  expect(
    state.youMemory!.some((item) =>
      item.text.startsWith("Flow Services invoices always"),
    ),
  ).toBe(true);

  // The off switch: nothing is used or saved until memory is on again.
  await memoryPage.getByRole("switch").click();
  await expect(memoryPage.getByRole("switch")).not.toBeChecked();
  expect((await current()).memoryOff).toBe(true);
  await field.fill("Remember that this should not be saved");
  await field.press("Enter");
  await expect(page.getByRole("alert").first()).toContainText(
    "Memory is off for this workspace.",
  );
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: /^Home/ })
    .click();
  await expect(page.locator(".chat-status-findings")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "What Fin knows" }),
  ).toContainText("Memory is off for this workspace.");
  await expect(await askInChat(page, "What needs me now?")).not.toContainText(
    "Because you asked",
  );
  await page
    .getByRole("region", { name: "What Fin knows" })
    .getByRole("button", { name: "Turn memory on" })
    .click();
  await memoryPage.getByRole("switch").click();
  await expect(memoryPage.getByRole("switch")).toBeChecked();
  expect((await current()).memoryOff).toBe(false);
});

test("owners make their own agents: create one, it joins the composer, rename it, remove it", async ({
  page,
}) => {
  await openWorkspace(page, false);
  await page.goto("/#home?project=AC");
  // "Create agent" sits at the foot of the conversation's agent picker.
  await page
    .getByRole("button", { name: /Choose agent$/ })
    .last()
    .click();
  await page
    .getByRole("listbox", { name: "Agents", exact: true })
    .getByRole("option", { name: /Create agent/ })
    .click();
  // Over what was being done, and not squeezed in beside it.
  const making = page.getByRole("dialog", { name: "New agent" });
  const job = making.getByLabel("What should it do?");
  const called = making.getByLabel("What’s it called?");
  await expect(job).toBeFocused();
  // A job fills it in, and pressed again gives back what was there.
  await job.fill("Checks commissions.");
  const owes = making.getByRole("button", { name: "Who owes me money" });
  await owes.click();
  await expect(job).toHaveValue(/hasn’t paid me yet/);
  await expect(called).toHaveValue("Penny");
  await owes.click();
  await expect(job).toHaveValue("Checks commissions.");
  await expect(called).toHaveValue("");
  await expect(
    making.getByRole("button", { name: "Create agent" }),
  ).toBeDisabled();
  await called.fill("Billing clerk");
  // Shut by mistake, it is all there when opened again.
  await page.keyboard.press("Escape");
  await expect(making).toHaveCount(0);
  await page
    .getByRole("button", { name: /Choose agent$/ })
    .last()
    .click();
  await page.getByRole("option", { name: /Create agent/ }).click();
  await expect(called).toHaveValue("Billing clerk");
  await expect(job).toHaveValue("Checks commissions.");
  await making.getByText("More choices").click();
  await making
    .getByLabel("Rules to follow")
    .fill("Commission is 1.6% of material value.");
  // Looks are dealt, not picked: a shuffle deals a plainly different one.
  const look = making.locator("[data-look]");
  const dealt = await look.textContent();
  await making.getByRole("button", { name: "Shuffle look" }).click();
  await expect(look).not.toHaveText(dealt ?? "");
  // This one may check the workbook but not suggest changes to it.
  await making.getByLabel(/Suggest changes to the sheet/).uncheck();
  await making.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByText("Billing clerk is ready.")).toBeVisible();
  await expect(making).toHaveCount(0);
  const state = await (await page.request.get("/api/state")).json();
  const clerk = state.agents.find(
    (agent: { name: string }) => agent.name === "Billing clerk",
  );
  expect(clerk.id).toMatch(/^a-[a-f0-9]{12}$/);
  expect(clerk.can).toEqual({ edit: false, sources: false });
  expect(["blob", "pebble", "arch", "hex"]).toContain(clerk.avatar.shape);
  expect(["orange", "blue"]).not.toContain(clerk.avatar.color);
  expect(clerk.instructions).toBe("Commission is 1.6% of material value.");
  expect(clerk.description).toBe("Checks commissions.");
  // It joins the conversation's picker beside Fin and Rey.
  const pick = page.getByRole("button", { name: /Choose agent$/ }).last();
  const listed = async (name: RegExp) => {
    if ((await pick.getAttribute("aria-expanded")) !== "true")
      await pick.click();
    const option = page
      .getByRole("listbox", { name: "Agents", exact: true })
      .getByRole("option", { name });
    return option;
  };
  await expect(await listed(/Billing clerk/)).toBeVisible();
  await page.keyboard.press("Escape");
  // Renamed, then removed; its chip goes with it.
  const ask = page.getByRole("textbox", { name: "Message", exact: true });
  await ask.fill("my agents");
  await ask.press("Enter");
  const listing = page.getByRole("article", {
    name: "Your agents",
    exact: true,
  });
  await listing.getByRole("button", { name: /Billing clerk/ }).click();
  await page.getByLabel("What’s it called?").fill("Bills");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved Bills.")).toBeVisible();
  await expect(await listed(/^Bills/)).toBeVisible();
  await page.keyboard.press("Escape");
  await listing.getByRole("button", { name: /^Bills/ }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Remove Bills" }).click();
  await expect(page.getByText("Removed Bills.")).toBeVisible();
  await expect(await listed(/^Bills/)).toHaveCount(0);
  // Fin and Rey remain; the last agent can never be removed.
  await expect(await listed(/^Fin/)).toBeVisible();
});

test("right-click a workbook or sheet: rename, add and delete, from the mouse or the keyboard", async ({
  page,
}) => {
  await openWorkspace(page);
  // On a wide screen the navigator is already open and the workbooks are
  // there; on a narrow one it is the rail, where Workbooks opens them.
  const rail = page.getByRole("button", { name: "Workbooks", exact: true });
  if (
    await rail
      .first()
      .isVisible()
      .catch(() => false)
  )
    await rail.first().click();
  const row = page
    .getByRole("button", { name: /^Open .*\.xlsx$|^Open Project workbook$/ })
    .first();
  const original = (await row.getAttribute("aria-label"))!.replace(
    /^Open /,
    "",
  );
  await row.click({ button: "right" });
  const menu = page.getByRole("menu", { name: `${original} actions` });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Open",
    "Rename",
    /Download a copy/,
  ]);
  // The keyboard reaches the same menu, and Escape hands focus back.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await row.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: `Rename ${original}` });
  await field.fill("Alder Court costs");
  await field.press("Enter");
  await expect(
    page.getByRole("button", { name: "Open Alder Court costs" }),
  ).toBeVisible();
  const state = await (await page.request.get("/api/state")).json();
  expect(state.workbookName).toBe("Alder Court costs");

  // Sheets: add one from the sidebar, then delete it from its tab.
  const tabs = page.getByRole("tab");
  const before = await tabs.count();
  const firstSheet = page.getByRole("button", { name: /^Open sheet / }).first();
  await firstSheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add a sheet" }).click();
  // A new sheet opens its tab for naming, as adding one from the tabs does.
  await expect(
    page.getByRole("textbox", { name: /^Rename sheet / }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tabs).toHaveCount(before + 1);
  await tabs.last().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete sheet" }).click();
  await expect(tabs).toHaveCount(before);
});

test("the app's own dropdowns: keyboard, typing, and one inside a dialog", async ({
  page,
}) => {
  await openWorkspace(page);
  // Nothing native is left: a browser's own dropdown is drawn by the
  // operating system, in a typeface and a blue that belong to another
  // application entirely.
  await expect(page.locator("select")).toHaveCount(0);

  const period = page.getByRole("button", { name: "Reporting period" });
  await period.click();
  const list = page.getByRole("listbox", { name: "Reporting period" });
  await expect(list).toBeVisible();
  // Escape leaves it as it was, and gives the keyboard back to the trigger.
  const was = await period.innerText();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(period).toBeFocused();
  await expect(period).toHaveText(was);

  // Arrow keys move, Enter takes. Opening again starts on what is chosen.
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  const choices = await list.getByRole("option").allInnerTexts();
  if (choices.length > 1) {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    await expect(period).not.toHaveText(was);
  }

  // And one inside a modal dialog, which puts itself in the browser's
  // top layer: a list sent to the body would open out of sight.
  await page.goto(`${page.url().split("#")[0]}#history?tab=sources`);
  const card = page
    .locator(".tc-offer-card")
    .filter({ hasText: "Square deposits" })
    .first();
  await card.click();
  const often = page.getByRole("button", { name: "How often to go and ask" });
  await often.click();
  const inside = page.getByRole("listbox", {
    name: "How often to go and ask",
  });
  await expect(inside).toBeVisible();
  // Typing the first letters picks, the way a native list does.
  await page.keyboard.press("O");
  await page.keyboard.press("Enter");
  await expect(inside).toBeHidden();
  await expect(often).toHaveText(/Once a day|Only when I ask/);
});

test("nothing is left for the operating system to draw", async ({ page }) => {
  // A native dialog would be caught here rather than seen in a
  // screenshot: Playwright has to dismiss one, and the app should never
  // open one.
  const native: string[] = [];
  page.on("dialog", (d) => {
    native.push(d.message());
    void d.dismiss();
  });
  await openWorkspace(page);

  // The controls the platform used to draw. appearance:none is what
  // takes its shape, its corners and its tick away; accent-color only
  // tints what it still draws.
  const drawnByUs = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(
      'input[type="checkbox"], input[type="radio"], input[type="number"]',
    )) {
      const how = getComputedStyle(el).appearance;
      if (how !== "none" && how !== "textfield")
        out.push(`${el.getAttribute("type")}: appearance ${how}`);
    }
    // And the disclosure triangle.
    for (const el of document.querySelectorAll<HTMLElement>("summary"))
      if (getComputedStyle(el).listStyleType !== "none")
        out.push("summary keeps its marker");
    return out;
  });
  expect(drawnByUs).toEqual([]);

  // A form that leans on the browser to validate gets the browser's
  // wording, in the browser's bubble, instead of the app's own message.
  const unguarded = await page.evaluate(() =>
    [...document.querySelectorAll("form")]
      .filter(
        (f) =>
          !f.noValidate &&
          f.querySelector("[required], [pattern], [min], [max], [minlength]"),
      )
      .map((f) => f.className || "a form"),
  );
  expect(unguarded).toEqual([]);

  expect(native).toEqual([]);
});

test("a file dragged anywhere over the conversation is offered a place to land", async ({
  page,
}) => {
  await openWorkspace(page);
  const chat = page.locator(".chat-home");
  await expect(chat).toBeVisible();

  const carrying = async () =>
    page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(
        new File(["fictional"], "alder-court-bill.pdf", {
          type: "application/pdf",
        }),
      );
      return dt;
    });

  const dt = await carrying();
  await chat.dispatchEvent("dragenter", { dataTransfer: dt });
  await chat.dispatchEvent("dragover", { dataTransfer: dt });
  const drop = page.locator(".chat-drop");
  await expect(drop).toBeVisible();
  await expect(drop).toContainText("Drop it here");

  // Crossing into a child fires dragleave on the way. Counted rather
  // than toggled, or it would flicker off over every word it passed.
  await page
    .locator(".chat-layout")
    .first()
    .dispatchEvent("dragenter", { dataTransfer: dt });
  await chat.dispatchEvent("dragleave", { dataTransfer: dt });
  await expect(drop).toBeVisible();

  // Leaving for real puts it away.
  await chat.dispatchEvent("dragleave", { dataTransfer: dt });
  await chat.dispatchEvent("dragleave", { dataTransfer: dt });
  await expect(drop).toBeHidden();

  // And something that is not a file is not a drop at all: dragging a
  // selection across the thread must leave it alone.
  const words = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "some selected words");
    return dt;
  });
  await chat.dispatchEvent("dragenter", { dataTransfer: words });
  await expect(drop).toBeHidden();
});

test("the month field is the app's own, and the keyboard reaches all of it", async ({
  page,
}) => {
  // Every defect in the first version of this control was in the keyboard
  // and focus path, and none of them was visible to a test that clicked:
  // the panel did not exist yet on the first open so nothing was focused,
  // Escape tore down the dialog around it, and Enter on a month took a
  // different month.
  await openWorkspace(page);
  await records(page);
  const dialog = page.getByRole("dialog", { name: /records/ });
  await expect(dialog).toBeVisible();
  await dialog
    .getByLabel("Choose cost records", { exact: true })
    .setInputFiles({
      name: "fictional-keyboard.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "id,revision,project,cost_code,vendor,kind,amount,date\nKB-1,1,Alder Court,100,Terra Works,invoice,1000,2026-02-02\n",
      ),
    });

  const field = dialog.getByRole("button", { name: /^Reporting period/ });
  await field.focus();
  // Opened from the keyboard, the first time: the panel is there, and has
  // the focus, so the keys that follow go to it.
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", {
    name: "Reporting period",
    exact: true,
  });
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();

  const year = panel.locator("strong");
  const was = await year.innerText();
  await page.keyboard.press("PageDown");
  await expect(year).not.toHaveText(was);
  await page.keyboard.press("PageUp");
  await expect(year).toHaveText(was);

  // Escape belongs to this panel, not to the dialog it opened inside.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(field).toBeFocused();

  // And what the cursor is on is what Enter takes.
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const wanted = await panel
    .locator('.t-month-one[data-at="true"]')
    .innerText();
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect(field).toHaveAccessibleName(new RegExp(wanted));
});

test("the person can set a look by hand, not only the agent", async ({
  page,
}) => {
  // Fin could colour a cell, size it, wrap it, underline it and strike it
  // through; the person sitting in front of the sheet could do none of
  // those. An assistant that formats your workbook better than you can is
  // a strange thing to be handed.
  const wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet("Custom");
  sheet.getCell("A1").value = "Total owed to suppliers this month";
  sheet.getCell("B1").value = 1250;
  const bytes = Buffer.from(await wb.xlsx.writeBuffer());
  await openWorkspace(page, false);
  await uploadWorkbook(page, bytes, "look.xlsx");

  await page.getByLabel("Cell or range address").fill("A1");
  await page.getByLabel("Cell or range address").press("Enter");

  // The two that were missing beside bold and italic.
  await page.getByRole("button", { name: "Underline", exact: true }).click();
  await page
    .getByRole("button", { name: "Struck through", exact: true })
    .click();

  await page.getByRole("button", { name: "Fill colour", exact: true }).click();
  const look = page.getByRole("menu", { name: "Fill colour" });
  await expect(look).toBeVisible();
  // The five are the agent's own, so a sheet marked by hand and one marked
  // by Fin read as one workbook.
  await expect(look.getByRole("menuitem", { name: /background$/ })).toHaveCount(
    6,
  );
  await look.getByRole("menuitem", { name: "Amber background" }).click();

  const wrap = page.getByRole("button", { name: "Wrap text", exact: true });
  await wrap.click();
  const size = page.getByRole("button", { name: "Font size", exact: true });
  await size.click();
  await page.getByRole("menuitemradio", { name: "14" }).click();

  await expect(
    page.getByRole("button", { name: "Underline", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Struck through", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // Wrapping and the size survive a save and a reload, which is the engine
  // holding them rather than the page remembering.
  await saveWorkbook(page);
  await page.reload();
  await page.getByLabel("Cell or range address").fill("A1");
  await page.getByLabel("Cell or range address").press("Enter");
  await expect(size).toHaveText("14");
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
});

test("renaming a workbook never takes the sheet out from under somebody typing", async ({
  page,
  request,
}) => {
  const book = async (value: string) => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Shop").getCell("A1").value = value;
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  await openWorkspace(page, false);
  await uploadWorkbook(page, await book("Opening"), "shop.xlsx");
  const address = page.getByLabel("Cell or range address");
  await address.fill("B2");
  await address.press("Enter");
  const formula = page.getByLabel("Formula or cell value");
  await formula.fill("Just typed");
  await formula.press("Enter");
  // Meanwhile the workbook has moved on underneath, as it does when a
  // payment arrives.
  const headers = { Origin: ORIGIN, "X-Tend-Client": "local-ui" };
  const before = await (await request.get("/api/state")).json();
  // A page that doesn't say what its copy was made from can't put it over
  // what somebody has typed.
  const blind = await request.post("/api/workbook/save", {
    headers,
    data: {
      revision: before.revision,
      independent: true,
      bytes: before.workbook,
    },
  });
  expect(blind.status()).toBe(409);
  const moved = await request.post("/api/workbook/save", {
    headers,
    data: {
      revision: before.revision,
      independent: true,
      bytes: before.importedWorkbook,
      edits: before.edits,
    },
  });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  await page
    .getByRole("button", { name: "Open shop.xlsx", exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const field = page.getByRole("textbox", { name: "Rename shop.xlsx" });
  await field.fill("Corner shop");
  await field.press("Enter");
  await expect(
    page.getByRole("button", { name: "Open Corner shop", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#tend-cell-0-2-2")).toHaveText("Just typed");
  // Nobody pressed Save, and it is there when the page is opened again.
  await expect(
    page.getByRole("status").filter({ hasText: /^Saved$/ }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("#tend-cell-0-2-2")).toHaveText("Just typed");
});
