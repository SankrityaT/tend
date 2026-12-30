import { ORIGIN, WORKSPACE } from "./where";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import pg from "pg";
import ExcelJS from "exceljs";
import { decode } from "../../server/calculation.js";
import { readWorkbook } from "../../server/files.js";
import type { WorkspaceData, WorkbookArchive } from "../../src/types";

const headers = {
  Origin: ORIGIN,
  "X-Tend-Client": "local-ui",
};
const pageErrors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page, request }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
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
  try {
    await db.query(
      "DELETE FROM tend_run_budget WHERE run_id IN (SELECT id FROM tend_runs WHERE workspace_id=$1)",
      [WORKSPACE],
    );
    // What agents remember "about you" in this test workspace starts empty.
    await db.query("DELETE FROM tend_user_memory WHERE user_id=$1", [
      `test@${WORKSPACE}`,
    ]);
  } finally {
    await db.end();
  }
  // Match workflow.spec: only the dedicated e2e workspace is removed, through
  // the API that also cleans its retained original files.
  const deletion = await request.post("/api/workspace/delete", {
    headers,
    data: { confirmation: "DELETE WORKSPACE" },
  });
  expect(deletion.ok(), await deletion.text()).toBeTruthy();
});
test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function state(request: APIRequestContext): Promise<WorkspaceData> {
  const response = await request.get("/api/state");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
async function archiveList(
  request: APIRequestContext,
): Promise<WorkbookArchive[]> {
  const response = await request.get("/api/archives");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
async function originals(request: APIRequestContext) {
  const response = await request.get("/api/originals");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
async function go(page: Page, reference: string) {
  const address = page.getByLabel("Cell or range address", { exact: true });
  await address.fill(reference);
  await address.press("Enter");
}
async function edit(page: Page, reference: string, value: string) {
  await go(page, reference);
  const formula = page.getByLabel("Formula or cell value", { exact: true });
  await expect(formula).toBeEditable();
  await formula.fill(value);
  await formula.press("Enter");
}
// Desktop navigation is an icon rail; workbook rows and New workbook live in
// its expanded panel.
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
/** Nobody has to. Asked to all the same, it says so once everything typed
 *  has reached the server. */
async function save(page: Page) {
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Save workbook", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Everything is saved as you go" }),
  ).toBeVisible();
  await expect(page.locator(".t-save-status")).toHaveText("Saved");
}
async function createFromDialog(
  page: Page,
  name: string,
): Promise<WorkspaceData> {
  const dialog = page.getByRole("dialog", {
    name: "New workbook",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Workbook name", { exact: true }).fill(name);
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/workbook/create") &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Create workbook", exact: true })
    .click();
  const created = await response;
  expect(created.ok(), await created.text()).toBeTruthy();
  const result: WorkspaceData = await created.json();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  return result;
}
async function expectBlankSheet(page: Page) {
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Sheet1", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("");
  await expect(
    page.locator("#tend-cell-0-1-2 .tend-sheet-cell-text"),
  ).toHaveText("");
  await expect(page.getByRole("grid")).toHaveAttribute(
    "aria-readonly",
    "false",
  );
}
function expectCreatedOrigin(value: WorkspaceData) {
  expect(value.independentOrigin).toBe("created");
  expect(value.importedOriginalId).toBeNull();
  expect(value.importedAt).toBeNull();
  expect(value.importedFictional).toBe(false);
  expect(value.independentCreatedAt).toEqual(expect.any(String));
  expect(Number.isFinite(Date.parse(value.independentCreatedAt!))).toBe(true);
}

test("create intent opens one blank editable Sheet1, then browser editing, save, reload and export retain formulas", async ({
  page,
  request,
}) => {
  const before = await state(request);
  const createRequests: string[] = [],
    importRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (request.url().endsWith("/api/workbook/create"))
      createRequests.push(request.url());
    if (request.url().includes("/api/import/"))
      importRequests.push(request.url());
  });
  await page.addInitScript(() => {
    // Seed the same intent produced by the entry flow only once. Reload must
    // not inject a fresh create intent or accidentally create a second book.
    if (!sessionStorage.getItem("tend-test:create-intent-seeded")) {
      sessionStorage.setItem("tend-test:create-intent-seeded", "true");
      sessionStorage.setItem("tend:entry-intent", "create");
    }
  });
  await page.goto("/");
  await expectBlankSheet(page);
  await expect(
    page.getByRole("dialog", { name: "Set up your monthly review" }),
  ).toHaveCount(0);
  const created = await state(request);
  expectCreatedOrigin(created);
  expect(created.importedName).toBe("Untitled workbook");
  expect(created.projectWorkbookHidden).toBe(true);
  expect(created.projects).toEqual(before.projects);
  expect(created.rules).toEqual(before.rules);
  expect(created.metrics).toEqual(before.metrics);
  expect(created.pending).toEqual(before.pending);
  expect(created.reports).toEqual(before.reports);
  await expandNav(page);
  const files = page.getByRole("list", {
    name: "Saved workbooks",
    exact: true,
  });
  await expect(
    files.getByRole("button", { name: "Open Untitled workbook", exact: true }),
  ).toBeVisible();
  await expect(
    files.getByRole("button", { name: "Open Project workbook", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => sessionStorage.getItem("tend:entry-intent")),
  ).toBeNull();
  expect(await originals(request)).toEqual([]);
  expect(await archiveList(request)).toEqual([]);
  const blank = decode(created.importedWorkbook!);
  try {
    expect(blank.getWorksheetsProperties().map((sheet) => sheet.name)).toEqual([
      "Sheet1",
    ]);
    expect(blank.getCellContent(0, 1, 1)).toBe("");
    expect(blank.getCellContent(0, 1, 2)).toBe("");
  } finally {
    blank.free();
  }

  await edit(page, "A1", "12.5");
  await edit(page, "B1", "=A1*2");
  await expect(
    page.locator("#tend-cell-0-1-2 .tend-sheet-cell-text"),
  ).toHaveText("25");
  await save(page);
  const saved = await state(request);
  expectCreatedOrigin(saved);
  expect(saved.independentCreatedAt).toBe(created.independentCreatedAt);
  const savedModel = decode(saved.importedWorkbook!);
  try {
    expect(savedModel.getCellContent(0, 1, 1)).toBe("12.5");
    expect(savedModel.getCellContent(0, 1, 2)).toBe("=A1*2");
    expect(savedModel.getFormattedCellValue(0, 1, 2)).toBe("25");
  } finally {
    savedModel.free();
  }

  await page.reload();
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("#tend-cell-0-1-2 .tend-sheet-cell-text"),
  ).toHaveText("25");
  expect(createRequests).toHaveLength(1);
  expect(importRequests).toEqual([]);
  expect(await archiveList(request)).toEqual([]);
  const afterReload = await state(request);
  expectCreatedOrigin(afterReload);
  expect(afterReload.independentCreatedAt).toBe(created.independentCreatedAt);
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Export XLSX", exact: true })
    .click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const stream = await download.createReadStream();
  expect(stream).toBeTruthy();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks),
    exported = new ExcelJS.Workbook();
  await exported.xlsx.load(new Uint8Array(bytes).buffer);
  expect(exported.worksheets.map((sheet) => sheet.name)).toEqual(["Sheet1"]);
  expect(exported.getWorksheet("Sheet1")!.getCell("A1").value).toBe(12.5);
  expect(exported.getWorksheet("Sheet1")!.getCell("B1").value).toEqual({
    formula: "A1*2",
  });
  const reopened = await readWorkbook(bytes, "created-browser-export.xlsx");
  try {
    expect(reopened.report.errors).toEqual([]);
    expect(reopened.model.getFormattedCellValue(0, 1, 2)).toBe("25");
  } finally {
    reopened.model.free();
  }
  expect(await originals(request)).toEqual([]);
});

test("New workbook keeps what was just typed when archiving the prior created copy, and archive reopening restores its origin", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("dialog", { name: "Set up your monthly review" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Explore first", exact: true })
    .click();
  await expandNav(page);
  await page.getByRole("button", { name: "New workbook", exact: true }).click();
  const newDialog = page.getByRole("dialog", {
    name: "New workbook",
    exact: true,
  });
  await newDialog.getByLabel("Workbook name", { exact: true }).fill("   ");
  await expect(
    newDialog.getByRole("button", { name: "Create workbook", exact: true }),
  ).toBeDisabled();
  const first = await createFromDialog(page, "First created plan");
  expectCreatedOrigin(first);
  await expectBlankSheet(page);
  await edit(page, "A1", "91");
  await edit(page, "B1", "=A1+9");
  await expect(
    page.locator("#tend-cell-0-1-2 .tend-sheet-cell-text"),
  ).toHaveText("100");

  await expandNav(page);
  await page.getByRole("button", { name: "New workbook", exact: true }).click();
  // What was typed is kept already, so nothing is asked about it.
  await expect(
    page.getByRole("dialog", { name: "New workbook", exact: true }),
  ).toBeVisible();
  const firstSaved = await state(request);
  const second = await createFromDialog(page, "Second created plan");
  await expectBlankSheet(page);
  expectCreatedOrigin(second);
  expect(second.importedName).toBe("Second created plan");
  const copies = await archiveList(request);
  expect(copies).toHaveLength(1);
  expect(copies[0].name).toBe("First created plan");
  const archive = copies[0];
  const contextResponse = await request.get(
    `/api/archives/${archive.id}/context`,
  );
  expect(contextResponse.ok()).toBeTruthy();
  const context = await contextResponse.json();
  expect(context.mode).toBe("independent");
  expect(context.originalId).toBeNull();
  expect(context.lastImport).toBeNull();
  const exportResponse = await request.get(
    `/api/archives/${archive.id}/export`,
  );
  expect(exportResponse.status()).toBe(200);
  const archivedFile = new ExcelJS.Workbook();
  await archivedFile.xlsx.load(
    new Uint8Array(await exportResponse.body()).buffer,
  );
  expect(archivedFile.getWorksheet("Sheet1")!.getCell("A1").value).toBe(91);
  expect(archivedFile.getWorksheet("Sheet1")!.getCell("B1").value).toEqual({
    formula: "A1+9",
  });

  const opened = await request.post(`/api/archives/${archive.id}/open`, {
    headers,
    data: { revision: second.revision },
  });
  expect(opened.ok(), await opened.text()).toBeTruthy();
  const restored: WorkspaceData = await opened.json();
  expectCreatedOrigin(restored);
  expect(restored.importedName).toBe("First created plan");
  expect(restored.independentCreatedAt).toBe(first.independentCreatedAt);
  expect(restored.importedWorkbook).toBe(firstSaved.importedWorkbook);
  expect((await archiveList(request)).map((item) => item.name).sort()).toEqual([
    "First created plan",
    "Second created plan",
  ]);
  await page.reload();
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("#tend-cell-0-1-2 .tend-sheet-cell-text"),
  ).toHaveText("100");
  expect(await originals(request)).toEqual([]);
});

test("creation API rejects missing, blank, oversized and non-string names without mutation", async ({
  request,
}) => {
  const before = await state(request);
  const invalid: Record<string, unknown>[] = [
    {},
    { name: null },
    { name: 7 },
    { name: "" },
    { name: " \t " },
    { name: "x".repeat(121) },
  ];
  for (const body of invalid) {
    const response = await request.post("/api/workbook/create", {
      headers,
      data: { revision: before.revision, ...body },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toEqual(expect.any(String));
  }
  const after = await state(request);
  expect(after.revision).toBe(before.revision);
  expect(after.importedWorkbook).toBeNull();
  expect(after.independentOrigin).toBeUndefined();
  expect(after.projectWorkbookHidden).toBeUndefined();
  expect(after.projects).toEqual(before.projects);
  expect(after.rules).toEqual(before.rules);
  expect(after.metrics).toEqual(before.metrics);
  expect(after.activity).toEqual(before.activity);
  expect(await originals(request)).toEqual([]);
  expect(await archiveList(request)).toEqual([]);
});

test("stale creation requests cannot replace or archive the saved workbook", async ({
  request,
}) => {
  const before = await state(request),
    name = "n".repeat(120);
  const createdResponse = await request.post("/api/workbook/create", {
    headers,
    data: { revision: before.revision, name: ` ${name} ` },
  });
  expect(createdResponse.ok(), await createdResponse.text()).toBeTruthy();
  const created: WorkspaceData = await createdResponse.json();
  expect(created.importedName).toBe(name);
  expectCreatedOrigin(created);
  const stale = await request.post("/api/workbook/create", {
    headers,
    data: { revision: before.revision, name: "Must not replace" },
  });
  expect(stale.status()).toBe(409);
  expect((await stale.json()).error).toMatch(/changed/i);
  const after = await state(request);
  expect(after.revision).toBe(created.revision);
  expect(after.importedWorkbook).toBe(created.importedWorkbook);
  expect(after.importedName).toBe(name);
  expect(after.independentCreatedAt).toBe(created.independentCreatedAt);
  expect(after.activity).toEqual(created.activity);
  expect(await archiveList(request)).toEqual([]);
  expect(await originals(request)).toEqual([]);
});

test("first run: Fin opens an empty created workbook with starters, a chosen starter previews before it is written, and a description resolves to a starter", async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("tend-test:create-intent-seeded")) {
      sessionStorage.setItem("tend-test:create-intent-seeded", "true");
      sessionStorage.setItem("tend:entry-intent", "create");
    }
  });
  await page.goto("/");
  await expectBlankSheet(page);
  const card = page.getByRole("region", {
    name: "Start this workbook",
    exact: true,
  });
  await expect(card).toBeVisible();
  await expect(
    card.getByRole("heading", {
      name: "What should this sheet keep track of?",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Ask Fin", exact: true }),
  ).toHaveAttribute(
    "placeholder",
    "Describe what this sheet should keep track of…",
  );

  // Choosing a starter previews it; nothing is written yet.
  await card.getByRole("button", { name: /^Project costs by vendor/ }).click();
  const preview = card.getByRole("group", {
    name: "Preview: Project costs by vendor",
    exact: true,
  });
  await expect(preview).toBeVisible();
  await expect(preview.getByRole("columnheader").first()).toHaveText(
    "Cost code",
  );
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("");
  expect((await state(request)).activity.some((a) => a.actor === "Fin")).toBe(
    false,
  );

  // "Not now" returns to the starters; picking again and approving writes.
  await preview.getByRole("button", { name: "Not now", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await card.getByRole("button", { name: /^Project costs by vendor/ }).click();
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/workbook/starter") &&
      response.request().method() === "POST",
  );
  await preview
    .getByRole("button", { name: "Write to sheet", exact: true })
    .click();
  const written = await response;
  expect(written.ok(), await written.text()).toBeTruthy();
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("Cost code");
  await expect(
    page.getByRole("tab", { name: "Project costs", exact: true }),
  ).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.locator(".t-save-status")).toHaveText("Saved");

  // The write is a saved revision attributed to Fin, and survives reload.
  const after = await state(request);
  expectCreatedOrigin(after);
  const entry = after.activity.find((a) => a.actor === "Fin");
  expect(entry?.action).toContain("Project costs by vendor");
  await page.reload();
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("Cost code");
  await expect(
    page.locator("#tend-cell-0-5-4 .tend-sheet-cell-text"),
  ).toHaveText("780,000.00");
  await expect(card).toHaveCount(0);

  // A second created workbook: describing it in the composer resolves to a
  // starter preview in local-checks mode, and an unmatched description says so.
  await expandNav(page);
  await page.getByRole("button", { name: "New workbook", exact: true }).click();
  await createFromDialog(page, "Described workbook");
  await expect(card).toBeVisible();
  const finEntries = (await state(request)).activity.filter(
    (a) => a.actor === "Fin",
  ).length;
  const field = page.getByRole("textbox", { name: "Ask Fin", exact: true });
  await field.fill("rent received from tenants across my properties");
  await field.press("Enter");
  await expect(
    card.getByRole("group", {
      name: "Preview: Rental income and expenses",
      exact: true,
    }),
  ).toBeVisible();
  await field.fill("hello there");
  await field.press("Enter");
  await expect(page.getByRole("alert").first()).toContainText(
    "Pick a starter below, or bring a file.",
  );
  // Neither the preview nor the unmatched description wrote anything.
  expect(
    (await state(request)).activity.filter((a) => a.actor === "Fin").length,
  ).toBe(finEntries);
  await expect(
    page.locator("#tend-cell-0-1-1 .tend-sheet-cell-text"),
  ).toHaveText("");
});
