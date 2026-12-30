import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import ExcelJS from "exceljs";
import pg from "pg";
import { tsImport } from "tsx/esm/api";

// Run only against a separately started local Next + real-auth API pair.
// No authentication or business responses are intercepted. Model POSTs are
// blocked defensively. This script never loads a user's browser profile.
const target = new URL(process.env.TEND_QA_ORIGIN ?? "http://127.0.0.1:5179");
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
assert.ok(
  ["http:", "https:"].includes(target.protocol) &&
    loopback.has(target.hostname) &&
    !target.username &&
    !target.password &&
    ["", "/"].includes(target.pathname) &&
    !target.search &&
    !target.hash,
  "TEND_QA_ORIGIN must be a credential-free loopback HTTP(S) origin.",
);
const origin = target.origin;
const runId = randomUUID();
const artifacts = resolve("artifacts", "next-entry", runId);
const databaseUrl = process.env.TEND_QA_DATABASE_URL;
if (databaseUrl) {
  assert.ok(
    URL.canParse(databaseUrl),
    "TEND_QA_DATABASE_URL must be a valid local database URL.",
  );
  const database = new URL(databaseUrl);
  assert.ok(
    ["postgres:", "postgresql:"].includes(database.protocol) &&
      loopback.has(database.hostname) &&
      !["host", "hostaddr", "service"].some((key) =>
        database.searchParams.has(key),
      ),
    "Optional account cleanup requires an explicit loopback TEND_QA_DATABASE_URL.",
  );
}

const accounts = [];
const checks = [];
const failures = [];
const modelRequests = [];
const pageErrors = [];
const cleanup = [];
const screenshots = [];
let browser;

function observeResponse(page, path, timeout = 20000) {
  // Settle rejection immediately too, so an earlier failed assertion and page
  // cleanup cannot leave an unhandled response-wait promise behind.
  return page
    .waitForResponse(
      (result) =>
        new URL(result.url()).pathname === path &&
        result.request().method() === "POST",
      { timeout },
    )
    .then(
      (response) => ({ response }),
      (error) => ({ error }),
    );
}
async function observed(wait) {
  const value = await wait;
  if (value.error) throw value.error;
  return value.response;
}

async function json(response, label) {
  assert.equal(
    response.ok(),
    true,
    `${label} returned HTTP ${response.status()}.`,
  );
  return response.json();
}

async function newAccountCase(label) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) =>
    pageErrors.push({ label, message: error.message }),
  );
  await page.route("**/api/agent/**", (route) => {
    if (route.request().method() === "POST") {
      modelRequests.push(new URL(route.request().url()).pathname);
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
  const account = {
    label,
    context,
    page,
    email: `qa-next-entry-${label}-${runId}@example.invalid`,
    password: `${randomUUID()}-FictionalQA`,
    userId: null,
  };
  accounts.push(account);
  const before = await json(
    await page.request.get("/api/me"),
    "Initial session check",
  );
  assert.ok(!before?.test, "Use real auth, not a TEND_WORKSPACE_ID bypass.");
  assert.equal(
    before,
    null,
    "A fresh QA context must not contain an existing session.",
  );
  // A first visit opens the sign-up page at its own address.
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Create your workspace",
      exact: true,
    }),
  ).toBeVisible({ timeout: 60000 });
  assert.equal(new URL(page.url()).pathname, "/sign-up");
  return account;
}

// A new account always opens into an empty workbook; bringing a file is one
// of the first-run choices after that.
async function signup(account) {
  const { page } = account;
  const form = page.getByRole("main");
  await form
    .getByLabel("Full name", { exact: true })
    .fill("Fictional Next QA owner");
  await form.getByLabel("Email", { exact: true }).fill(account.email);
  await form.getByLabel("Password", { exact: true }).fill(account.password);
  let result;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = observeResponse(page, "/api/auth/sign-up/email");
    const submit = form.getByRole("button", {
      name: "Create account",
      exact: true,
    });
    await expect(submit).toBeEnabled();
    await submit.click();
    result = await observed(response);
    if (result.status() !== 429 || attempt === 2) break;
    const retry = result.headers()["retry-after"];
    const seconds =
      retry && /^\d+$/.test(retry)
        ? Number(retry)
        : retry && Number.isFinite(Date.parse(retry))
          ? Math.max(0, (Date.parse(retry) - Date.now()) / 1000)
          : 60;
    assert.ok(
      seconds <= 120,
      "Auth retry window is too long for this bounded QA run.",
    );
    console.log(
      `Auth rate limit reached for ${account.label}; retrying the same fictional signup after ${Math.ceil(seconds + 1)} seconds.`,
    );
    await delay((seconds + 1) * 1000);
  }
  const body = await json(result, "Fictional account signup");
  if (body?.user?.email === account.email && typeof body.user.id === "string")
    account.userId = body.user.id;
  const session = await json(
    await page.request.get("/api/me"),
    "Signed-in session check",
  );
  assert.equal(session?.test, undefined);
  assert.equal(session?.sample, false);
  assert.equal(session?.user?.email, account.email);
  assert.equal(typeof session?.user?.id, "string");
  if (account.userId) assert.equal(session.user.id, account.userId);
  account.userId = session.user.id;
  checks.push(`${account.label}: real private signup`);
}

async function screenshot(page, filename) {
  const path = resolve(artifacts, filename);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  screenshots.push(path);
}

async function readExport(page, revision) {
  const result = await page.request.get(
    `/api/export?independent=true&revision=${revision}`,
  );
  assert.equal(result.ok(), true, "Independent XLSX export must succeed.");
  const workbook = new ExcelJS.Workbook();
  const bytes = await result.body();
  await workbook.xlsx.load(bytes);
  return { workbook, bytes };
}

async function verifyCreate() {
  const account = await newAccountCase("create");
  const { page } = account;
  await screenshot(page, "entry-desktop.png");
  // A real auth429 retry can precede creation. Observe early without expiring
  // while the bounded signup retry respects the server's cooldown.
  const createdResponse = observeResponse(page, "/api/workbook/create", 300000);
  await signup(account);
  const response = await observed(createdResponse);
  const created = await json(response, "Create workbook");
  assert.equal(created.independentOrigin, "created");
  assert.equal(created.importedName, "Untitled workbook");
  assert.equal(created.importedOriginalId, null);
  assert.equal(created.importedAt, null);
  assert.equal(created.importedFictional, false);
  assert.equal(created.projectWorkbookHidden, true);
  assert.ok(Number.isFinite(Date.parse(created.independentCreatedAt)));
  assert.equal(
    created.provider.configured,
    false,
    "Use the no-key isolated QA API.",
  );
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Sheet1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Alder Court", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("tend:entry-intent")),
    null,
  );
  const originalFiles = await json(
    await page.request.get("/api/originals"),
    "Original file inventory",
  );
  assert.equal(
    originalFiles.length,
    0,
    "An in-app workbook must not invent an uploaded original.",
  );
  const { workbook: blank } = await readExport(page, created.revision);
  assert.equal(blank.worksheets.length, 1);
  assert.equal(blank.worksheets[0].name, "Sheet1");
  const populated = [];
  blank.worksheets[0].eachRow((row) =>
    row.eachCell((cell) => {
      if (cell.value !== null && cell.value !== "")
        populated.push(cell.address);
    }),
  );
  assert.deepEqual(
    populated,
    [],
    "The newly created sheet must actually be blank.",
  );
  checks.push(
    "create: blank Sheet1, created provenance, no fabricated original or sample project UI",
  );
  await screenshot(page, "created-blank-desktop.png");

  const address = page.getByLabel("Cell or range address", { exact: true });
  const formula = page.getByLabel("Formula or cell value", { exact: true });
  for (const [cell, value] of [
    ["A1", "40"],
    ["B1", "2"],
    ["C1", "=A1+B1"],
  ]) {
    await address.fill(cell);
    await address.press("Enter");
    await formula.fill(value);
    await formula.press("Enter");
  }
  await expect(page.locator("#tend-cell-0-1-3")).toHaveText("42");
  const saveResponse = observeResponse(page, "/api/workbook/save");
  // Save lives in the workbook actions menu since the calm-shell header.
  await page
    .getByRole("button", { name: "Workbook actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Save workbook" }).click();
  const savedResponse = await observed(saveResponse);
  assert.equal(savedResponse.request().postDataJSON().independent, true);
  const saved = await json(savedResponse, "Save independent workbook");
  await expect(page.locator(".t-save-status")).toHaveText("Saved");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#tend-cell-0-1-3")).toHaveText("42");
  await expect(page.getByText("Alder Court", { exact: true })).toHaveCount(0);
  await page.getByLabel("Cell or range address", { exact: true }).fill("C1");
  await page
    .getByLabel("Cell or range address", { exact: true })
    .press("Enter");
  await expect(
    page.getByLabel("Formula or cell value", { exact: true }),
  ).toHaveValue("=A1+B1");
  const { workbook: reopened, bytes } = await readExport(page, saved.revision);
  assert.equal(reopened.worksheets[0].getCell("A1").value, 40);
  assert.equal(reopened.worksheets[0].getCell("B1").value, 2);
  assert.equal(reopened.worksheets[0].getCell("C1").formula, "A1+B1");
  // Existing exports omit cached formula results. ExcelJS only reads that cache;
  // it does not calculate. Reopen the actual bytes through the supported engine
  // and require the independently specified answer, rather than skipping it.
  const { readWorkbook } = await tsImport(
    "../server/files.ts",
    import.meta.url,
  );
  const roundTrip = await readWorkbook(
    bytes,
    "fictional-created-roundtrip.xlsx",
  );
  try {
    assert.deepEqual(roundTrip.report.errors, []);
    assert.equal(roundTrip.model.getCellContent(0, 1, 3), "=A1+B1");
    assert.equal(roundTrip.model.getFormattedCellValue(0, 1, 3), "42");
  } finally {
    roundTrip.model.free();
  }
  checks.push(
    "create: deterministic formula 40+2=42, independent save, reload, XLSX reopening",
  );
  await screenshot(page, "created-saved-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("grid", { name: "Sheet1 spreadsheet", exact: true }),
  ).toBeVisible();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await screenshot(page, "created-saved-mobile.png");
}

async function verifyImport() {
  const account = await newAccountCase("import");
  const { page } = account;
  await signup(account);
  await page.getByRole("button", { name: /^Bring a file/ }).click();
  const dialog = page.getByRole("dialog", {
    name: "Open a workbook",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("tend:entry-intent")),
    null,
  );
  const fileChooserEvent = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: /^Choose a workbook/ }).click();
  const chooser = await fileChooserEvent;
  assert.equal(chooser.isMultiple(), false);
  assert.equal(
    await chooser.element().getAttribute("aria-label"),
    "Choose workbook",
  );
  assert.equal(await chooser.element().getAttribute("accept"), ".xlsx,.csv");
  await chooser.setFiles([]);
  checks.push(
    "import: a new account's first-run file choice opens the real XLSX/CSV file picker",
  );
  await screenshot(page, "import-picker-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeVisible();
  await screenshot(page, "import-picker-mobile.png");
}

async function verifySampleCannotCreate() {
  const account = await newAccountCase("sample");
  account.sample = true;
  const { page } = account;
  const signedIn = observeResponse(page, "/api/auth/sign-in/anonymous");
  await page
    .getByRole("button", { name: "Explore a sample workbook", exact: true })
    .click();
  const body = await json(await observed(signedIn), "Fictional sample signup");
  assert.equal(typeof body?.user?.id, "string");
  assert.equal(typeof body?.user?.email, "string");
  account.userId = body.user.id;
  account.databaseEmail = body.user.email;
  const session = await json(
    await page.request.get("/api/me"),
    "Sample identity check",
  );
  assert.equal(session.user.id, account.userId);
  assert.equal(session.sample, true);
  assert.equal(session.user.email, null);
  const before = await json(
    await page.request.get("/api/state"),
    "Sample state before forbidden create",
  );
  const rejected = await page.request.post("/api/workbook/create", {
    headers: { "X-Tend-Client": "local-ui", Origin: origin },
    data: {
      revision: before.revision,
      name: "Fictional forbidden sample workbook",
    },
  });
  assert.equal(rejected.status(), 403);
  assert.equal((await rejected.json()).code, "PRIVATE_WORKSPACE_REQUIRED");
  const after = await json(
    await page.request.get("/api/state"),
    "Sample state after forbidden create",
  );
  assert.equal(after.revision, before.revision);
  assert.equal(after.importedWorkbook, before.importedWorkbook);
  assert.equal(after.independentOrigin, before.independentOrigin);
  checks.push(
    "sample: create endpoint rejects anonymous access without changing its workbook",
  );
}

async function cleanupAccount(account) {
  const session = await json(
    await account.page.request.get("/api/me"),
    "Cleanup identity check",
  );
  if (!session)
    return {
      label: account.label,
      email: account.email,
      workspace: "No signed-in account was created",
    };
  assert.equal(
    session.test,
    undefined,
    "Never clean a test-override workspace.",
  );
  assert.equal(session.sample, !!account.sample);
  assert.equal(
    session.user.email,
    account.sample ? null : account.email,
    "Cleanup refused: the session is not this run's generated identity.",
  );
  if (account.userId) assert.equal(session.user.id, account.userId);
  account.userId = session.user.id;
  const deleted = await json(
    await account.page.request.post("/api/workspace/delete", {
      headers: { "X-Tend-Client": "local-ui", Origin: origin },
      data: { confirmation: "DELETE WORKSPACE" },
    }),
    "Exact QA workspace cleanup",
  );
  assert.equal(deleted.deleted, true);
  let authAccount =
    "Retained; set TEND_QA_DATABASE_URL for exact local account cleanup";
  if (databaseUrl) {
    const db = new pg.Client({ connectionString: databaseUrl });
    await db.connect();
    try {
      await db.query("BEGIN");
      const identityEmail = account.sample
        ? account.databaseEmail
        : account.email;
      assert.equal(typeof identityEmail, "string");
      const found = await db.query(
        'SELECT id,email,"isAnonymous" FROM "user" WHERE id=$1 AND email=$2 FOR UPDATE',
        [account.userId, identityEmail],
      );
      assert.equal(
        found.rowCount,
        1,
        "Optional cleanup DB must contain the exact generated identity.",
      );
      assert.equal(!!found.rows[0].isAnonymous, !!account.sample);
      const access = await db.query(
        "SELECT workspace_id FROM tend_access WHERE user_id=$1",
        [account.userId],
      );
      assert.ok(
        access.rows.every((row) => row.workspace_id === `ws-${account.userId}`),
      );
      const workspace = await db.query(
        "SELECT id FROM tend_workspaces WHERE id=$1",
        [`ws-${account.userId}`],
      );
      assert.equal(
        workspace.rowCount,
        0,
        "The authenticated delete must finish before account cleanup.",
      );
      await db.query(
        "DELETE FROM tend_access WHERE user_id=$1 AND workspace_id=$2",
        [account.userId, `ws-${account.userId}`],
      );
      const removed = await db.query(
        'DELETE FROM "user" WHERE id=$1 AND email=$2',
        [account.userId, identityEmail],
      );
      assert.equal(removed.rowCount, 1);
      await db.query("COMMIT");
      authAccount = "Exact generated identity deleted";
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      await db.end();
    }
  }
  return {
    label: account.label,
    email: account.sample ? null : account.email,
    userId: account.userId,
    workspace: "Deleted through authenticated API",
    authAccount,
  };
}

try {
  await mkdir(artifacts, { recursive: true });
  browser = await chromium.launch();
  await verifyCreate();
  await verifyImport();
  await verifySampleCannotCreate();
  assert.deepEqual(
    modelRequests,
    [],
    "This QA path must not request model execution.",
  );
  assert.deepEqual(
    pageErrors,
    [],
    "The real Next entry flow must not throw browser errors.",
  );
} catch (error) {
  failures.push(error);
} finally {
  for (const account of accounts) {
    try {
      cleanup.push(await cleanupAccount(account));
    } catch (error) {
      failures.push(error);
      cleanup.push({
        label: account.label,
        email: account.sample ? null : account.email,
        userId: account.userId,
        workspace: "Cleanup failed; exact account retained for investigation",
      });
    } finally {
      await account.context.close().catch((error) => failures.push(error));
    }
  }
  await browser?.close().catch((error) => failures.push(error));
}
console.log(
  JSON.stringify(
    {
      origin,
      runId,
      checks,
      screenshots,
      cleanup,
      modelRequests: modelRequests.length,
      browserErrors: pageErrors,
      passed: failures.length === 0,
      limitations: [
        "XLSX exports omit cached formula results. This check requires IronCalc reopening/recalculation when it reaches the export stage.",
      ],
    },
    null,
    2,
  ),
);
if (failures.length)
  throw new AggregateError(
    failures,
    "Next entry QA did not complete every verification and cleanup gate.",
  );
