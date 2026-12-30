import { ORIGIN, WORKSPACE } from "./where";
import { createHash, randomUUID } from "node:crypto";
import {
  test,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import pg from "pg";
import type { AgentAnswer } from "../../server/agent";
import type { LoopResult, Proposal } from "../../server/agent-loop";
import type { Report } from "../../server/domain";
import type {
  AgentRun,
  IngestionReceipt,
  OriginalFile,
  WorkspaceData,
} from "../../src/types";

const E2E_ORIGIN = ORIGIN;
const headers = { Origin: E2E_ORIGIN, "X-Tend-Client": "local-ui" };
const database = "postgresql://tend@127.0.0.1:55439/tend";
const workspace = WORKSPACE;
const pageErrors = new WeakMap<Page, string[]>();
const csvHeader =
  "id,revision,project,code,vendor,kind,amount,period,reference,approved,attachment\n";

// Match workflow.spec's isolated workspace and file-aware deletion. Never run
// cleanup against a configurable production URL or delete another tenant's rows.
test.beforeEach(async ({ page, request }, testInfo) => {
  expect(testInfo.project.use.baseURL).toBe(E2E_ORIGIN);
  const identity = await json<{ test: boolean; user: { id: string } }>(
    request,
    "/api/me",
  );
  expect(identity.test).toBe(true);
  expect(identity.user.id).toBe("test");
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
  const db = new pg.Client({ connectionString: database });
  await db.connect();
  try {
    await db.query(
      "DELETE FROM tend_run_budget WHERE run_id IN (SELECT id FROM tend_runs WHERE workspace_id=$1)",
      [workspace],
    );
  } finally {
    await db.end();
  }
  const deletion = await request.post("/api/workspace/delete", {
    headers,
    data: { confirmation: "DELETE WORKSPACE" },
  });
  expect(deletion.ok(), await deletion.text()).toBeTruthy();
});

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

const state = (request: APIRequestContext) =>
  json<WorkspaceData>(request, "/api/state");
const originals = (request: APIRequestContext) =>
  json<OriginalFile[]>(request, "/api/originals");
const receipts = (request: APIRequestContext) =>
  json<IngestionReceipt[]>(request, "/api/ingestion/receipts");

function csv(id: string, amount: string, period = "2026-01") {
  return Buffer.from(
    csvHeader +
      `${id},1,AC,100,Terra Works,invoice,${amount},${period},,true,fictional-reference-only\n`,
  );
}

async function confirmRules(request: APIRequestContext) {
  const before = await state(request);
  const response = await request.post("/api/rules", {
    headers,
    data: { revision: before.revision, owner: "Morgan · fictional e2e owner" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<WorkspaceData>;
}

async function openWorkspace(page: Page) {
  await page.goto("/");
  const setup = page.getByRole("dialog", {
    name: "Set up your monthly review",
    exact: true,
  });
  await expect(setup).toBeVisible();
  await setup.getByRole("button", { name: "Continue", exact: true }).click();
  await setup
    .getByLabel("Accountable human")
    .fill("Morgan · fictional e2e owner");
  await setup
    .getByRole("button", { name: "Confirm these rules", exact: true })
    .click();
  await expect(setup).toHaveCount(0);
  await awaitAutoCheck(page);
  await page
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: /^Sheet/ })
    .click();
  await expect(page.getByRole("grid")).toBeVisible();
  // The check's completion refreshes the model; let that settle before typing.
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

function sidebar(page: Page) {
  return page.getByRole("complementary", {
    name: "Workspace navigation",
    exact: true,
  });
}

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

async function openSources(page: Page) {
  // There is no page for this. It is asked for, and opens over the rest.
  await sidebar(page).getByRole("button", { name: /^Home/ }).click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Show my accounts and files");
  await message.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Accounts & files", exact: true }),
  ).toBeVisible();
  return page.getByRole("region", { name: "Import history", exact: true });
}

async function openAgents(page: Page) {
  // Asking one is a button in the header, on every page but the conversation
  // itself, and it opens beside the work.
  await page
    .getByRole("button", { name: /^Open (Fin|Rey|Benji|Together)$/ })
    .click();
  await expect(
    page.getByRole("complementary", { name: "Context panel", exact: true }),
  ).toBeVisible();
}

async function openAgentHistory(page: Page) {
  await page.getByRole("button", { name: "Fin options", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Agent run history", exact: true })
    .click();
  const history = page.getByRole("region", {
    name: "Agent run history",
    exact: true,
  });
  await expect(history).toBeVisible();
  await expect(history).toHaveAttribute("aria-busy", "false");
  return history;
}

/** The conversation's agent picker: which agent is chosen, and each
 *  agent's option as listed (selected, or unavailable without a model). */
async function agentPicker(page: Page) {
  const button = page.getByRole("button", { name: /Choose agent$/ }).last();
  return {
    button,
    async option(name: RegExp) {
      if ((await button.getAttribute("aria-expanded")) !== "true")
        await button.click();
      return page
        .getByRole("listbox", { name: "Agents", exact: true })
        .getByRole("option", { name });
    },
    async close() {
      if ((await button.getAttribute("aria-expanded")) === "true")
        await page.keyboard.press("Escape");
    },
  };
}

async function importRecords(
  request: APIRequestContext,
  revision: number,
  name: string,
  contents: Buffer,
  requestId: string = randomUUID(),
  period = "2026-01",
) {
  return request.post("/api/import/records", {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "X-Tend-Revision": String(revision),
      "X-Tend-Request-Id": requestId,
      "X-File-Name": encodeURIComponent(name),
      "X-Period": period,
    },
    data: contents,
  });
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

test("manual CSV import replays one request without a second revision, original, or receipt", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const before = await state(request);
  const originalCount = (await originals(request)).length;
  const receiptCount = (await receipts(request)).length;
  const name = "fictional-january-manual.csv";
  const contents = csv("QA-MANUAL-INVOICE", "1250.50");
  await expandNav(page);
  await sidebar(page)
    .getByRole("button", { name: "Add records", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Add the next period’s records",
    exact: true,
  });
  await dialog
    .getByLabel("Choose cost records", { exact: true })
    .setInputFiles({
      name,
      mimeType: "text/csv",
      buffer: contents,
    });
  await pickMonth(page, "Reporting period", "2026-01", dialog);
  await dialog.getByRole("checkbox").check();
  const uploadResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/import/records" &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Stage records for review", exact: true })
    .click();
  const upload = await uploadResponse;
  expect(upload.ok(), await upload.text()).toBeTruthy();
  await expect(dialog).toHaveCount(0);
  const sent = upload.request();
  const requestId = sent.headers()["x-tend-request-id"];
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(sent.headers()["x-tend-revision"]).toBe(String(before.revision));
  expect(upload.headers()["x-tend-import-request"]).toBe(requestId);

  // The import is one revision; Fin's automatic check of the new records is
  // the next. Nothing else moves the revision.
  await awaitAutoCheck(page);
  const imported = await state(request);
  const uploadedOriginals = await originals(request);
  const recorded = await receipts(request);
  expect(imported.revision).toBe(before.revision + 2);
  expect(
    imported.pending.find((record) => record.id === "QA-MANUAL-INVOICE")
      ?.amount,
  ).toBe(125050);
  expect(uploadedOriginals).toHaveLength(originalCount + 1);
  expect(recorded).toHaveLength(receiptCount + 1);
  const receipt = recorded.find((item) => item.requestId === requestId)!;
  expect(receipt).toMatchObject({
    name,
    type: "records",
    period: "2026-01",
    status: "succeeded",
    baseRevision: before.revision,
    appliedRevision: before.revision + 1,
  });
  expect(receipt.originalId).toBe(
    uploadedOriginals.find((item) => item.name === name)?.id,
  );
  // Playwright does not expose every browser File upload body. Verify what the
  // server actually preserved, byte-for-byte, as well as its independent hash.
  const sha256 = createHash("sha256").update(contents).digest("hex");
  expect(uploadedOriginals.find((item) => item.name === name)?.sha256).toBe(
    sha256,
  );
  expect(receipt).toMatchObject({ sha256 });
  const firstOriginal = await request.get(
    `/api/originals/${receipt.originalId}`,
  );
  expect(firstOriginal.ok()).toBeTruthy();
  expect(await firstOriginal.body()).toEqual(contents);

  // Replay the original request, including its now-old base revision.
  const replay = await importRecords(
    request,
    before.revision,
    name,
    contents,
    requestId,
  );
  expect(replay.ok(), await replay.text()).toBeTruthy();
  expect(replay.headers()["x-tend-import-replayed"]).toBe("true");
  expect((await state(request)).revision).toBe(imported.revision);
  expect(await originals(request)).toEqual(uploadedOriginals);
  expect(await receipts(request)).toEqual(recorded);

  const conflict = await importRecords(
    request,
    before.revision,
    name,
    csv("QA-MANUAL-INVOICE", "9999.00"),
    requestId,
  );
  expect(conflict.status()).toBe(409);
  expect((await conflict.json()).error).toMatch(
    /already used for different file contents or settings/,
  );
  const afterConflict = await state(request);
  expect(afterConflict.revision).toBe(imported.revision);
  expect(afterConflict.metrics).toEqual(imported.metrics);
  expect(await originals(request)).toEqual(uploadedOriginals);
  expect(await receipts(request)).toEqual(recorded);

  // Fetched again and not remembered by the page.
  await page.reload();
  await openSources(page);
  const history = page.getByRole("region", {
    name: "Import history",
    exact: true,
  });
  const row = history.getByRole("listitem").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Imported");
  await expect(row).toContainText(`Saved version ${before.revision + 1}`);
  await expect(
    row.getByRole("link", { name: "Original file", exact: true }),
  ).toHaveAttribute("href", `/api/originals/${receipt.originalId}`);
  const original = await request.get(`/api/originals/${receipt.originalId}`);
  expect(original.ok()).toBeTruthy();
  expect(await original.body()).toEqual(contents);
});

test("invalid records persist a failed receipt after reload without changing saved data", async ({
  page,
  request,
}) => {
  const before = await confirmRules(request);
  const beforeOriginals = await originals(request);
  const name = "fictional-invalid-records.csv";
  const requestId = randomUUID();
  const contents = csv("QA-INVALID", "not-a-number");
  const failed = await importRecords(
    request,
    before.revision,
    name,
    contents,
    requestId,
  );
  expect(failed.status()).toBe(400);
  const entries = await receipts(request);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    requestId,
    name,
    type: "records",
    period: "2026-01",
    status: "failed",
    originalId: null,
    appliedRevision: null,
    errorCode: "UPLOAD_FAILED",
  });
  expect(entries[0].error).toBeTruthy();
  expect(entries[0].finishedAt).toBeTruthy();
  const after = await state(request);
  expect(after.revision).toBe(before.revision);
  expect(after.metrics).toEqual(before.metrics);
  expect(after.pending).toEqual(before.pending);
  expect(after.lastImportAt).toBe(before.lastImportAt);
  expect(await originals(request)).toEqual(beforeOriginals);
  const replay = await importRecords(
    request,
    before.revision,
    name,
    contents,
    requestId,
  );
  expect(replay.status()).toBe(409);
  expect((await replay.json()).code).toBe("IMPORT_NOT_COMPLETED");
  expect(await receipts(request)).toEqual(entries);

  await page.goto("/#sheet?project=AC");
  const warning = page
    .getByRole("status")
    .filter({ hasText: "Latest import did not complete." });
  await expect(warning).toContainText(
    "This view still uses the last saved data.",
  );
  const check = warning.getByRole("button", {
    name: "Check import history",
    exact: true,
  });
  await check.click();
  await expect(
    page.getByRole("dialog", { name: "Accounts & files", exact: true }),
  ).toBeVisible();
  await page.reload();
  await check.click();
  const history = page.getByRole("region", {
    name: "Import history",
    exact: true,
  });
  const row = history.getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("Failed");
  await expect(row).toContainText("Reload before starting a new attempt.");
  await expect(row).toContainText(
    "Check the file before submitting a new attempt.",
  );
  await expect(
    row.getByRole("link", { name: "Original file", exact: true }),
  ).toHaveCount(0);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    // Over the sheet, on a phone as well.
    await expect(row).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `artifacts/agents-and-ingestion/failed-import-history-${width}.png`,
      fullPage: true,
    });
  }
});

test("failed current-period imports do not contaminate an approved report's banner or figures", async ({
  page,
  request,
}) => {
  const ready = await confirmRules(request);
  const approval = await request.post("/api/approve", {
    headers,
    data: { revision: ready.revision, acknowledgeExceptions: false },
  });
  expect(approval.ok(), await approval.text()).toBeTruthy();
  const approved: WorkspaceData = await approval.json();
  const reportId = approved.reports[0].id;
  const saved = await json<Report>(request, `/api/reports/${reportId}`);
  expect(
    saved.metrics.find((metric) => metric.project === "AC")?.invoiced,
  ).toBe(80000);
  const success = await importRecords(
    request,
    approved.revision,
    "fictional-february.csv",
    csv("QA-FEB-INVOICE", "900.00", "2026-02"),
    randomUUID(),
    "2026-02",
  );
  expect(success.ok(), await success.text()).toBeTruthy();
  const february: WorkspaceData = await success.json();
  expect(
    february.metrics.find((metric) => metric.project === "AC")?.invoiced,
  ).toBe(80900);
  const failure = await importRecords(
    request,
    february.revision,
    "fictional-february-invalid.csv",
    csv("QA-FEB-BAD", "unknown", "2026-02"),
    randomUUID(),
    "2026-02",
  );
  expect(failure.status()).toBe(400);
  expect((await state(request)).revision).toBe(february.revision);
  expect((await state(request)).lastImportAt).toBe(february.lastImportAt);

  await page.goto("/#overview?project=AC");
  const warning = page
    .getByRole("status")
    .filter({ hasText: "Latest import did not complete." });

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
  await expect(warning).toBeVisible();
  const invoiced = page
    .locator(".tv-cost-strip")
    .getByRole("button", { name: /^Invoiced/ });
  await expect(invoiced).toContainText("$80,900");
  await choose(page, "Reporting period", /January 2026/);
  await expect(page.getByText(/Preserved January 2026 report/)).toBeVisible();
  await expect(invoiced).toContainText("$80,000");
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(invoiced).toContainText("$80,000");
  await expect(warning).toHaveCount(0);
  expect(await json<Report>(request, `/api/reports/${reportId}`)).toEqual(
    saved,
  );
  expect(
    (await receipts(request)).find(
      (item) => item.name === "fictional-february-invalid.csv",
    )?.status,
  ).toBe("failed");
});

test("Agents opens the real picker and a local Fin request remains in history after reload", async ({
  page,
  request,
}) => {
  await openWorkspace(page);
  const before = await state(request);
  expect(before.provider.configured).toBe(false);
  await openAgents(page);
  const picker = await agentPicker(page);
  await expect(picker.button).toHaveAccessibleName("Agent: Fin. Choose agent");
  await expect(await picker.option(/^Fin/)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(await picker.option(/^Fin/)).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // Without a model, the others are listed with why, and cannot be chosen.
  await expect(await picker.option(/^Rey/)).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(await picker.option(/^Together/)).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(await picker.option(/^Rey/)).toContainText("Needs a model");
  await picker.close();
  await expect(page.locator(".chat-local-note").first()).toContainText(
    "Fin can run local checks",
  );

  const question =
    "Fictional e2e request: explain the current saved cost workbook.";
  const creation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/agent/runs" &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .last()
    .fill(question);
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .last()
    .press("Enter");
  const response = await creation;
  expect(response.status()).toBe(202);
  expect(response.request().postDataJSON()).toMatchObject({
    agentId: "fin",
    target: "project",
    question,
  });
  const started: { id: string } = await response.json();
  await expect
    .poll(
      async () =>
        (await json<AgentRun>(request, `/api/agent/runs/${started.id}`)).status,
      { timeout: 15000 },
    )
    .toBe("completed");
  const completed = await json<AgentRun>(
    request,
    `/api/agent/runs/${started.id}`,
  );
  expect(completed.agent_id).toBe("fin");
  expect(completed.question).toContain(question);
  expect(completed.output?.answer.mode).toBe("deterministic");
  expect(completed.output?.answer.tokens).toBe(0);
  expect(completed.events.length).toBeGreaterThan(0);
  await expect(
    page.locator(".chat-turn").filter({ hasText: question }),
  ).toContainText("Local check");
  expect((await state(request)).metrics).toEqual(before.metrics);

  // Reload/history selection may fetch the saved run, but must not start it again.
  const newRuns: string[] = [];
  page.on("request", (entry) => {
    if (
      entry.method() === "POST" &&
      new URL(entry.url()).pathname === "/api/agent/runs"
    )
      newRuns.push(entry.url());
  });
  await page.reload();
  await openAgents(page);
  await expect(page.locator(".chat-ask").last()).toContainText(question);
  const history = await openAgentHistory(page);
  const row = history.getByRole("button").filter({ hasText: question });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Fin");
  await expect(row).toContainText("Completed");
  await row.click();
  await expect(
    page.locator(".chat-turn").filter({ hasText: question }),
  ).toContainText("Local check");
  const persisted = await json<AgentRun[]>(
    request,
    "/api/agent/runs?target=project",
  );
  // Fin's own automatic check sits beside the owner's request in history.
  expect(
    persisted.filter((entry) => entry.question?.startsWith(question)),
  ).toHaveLength(1);
  expect(
    persisted.filter((entry) =>
      entry.question?.startsWith("Automatic check of the saved workbook"),
    ),
  ).toHaveLength(1);
  expect(persisted).toHaveLength(2);
  expect(persisted[0].id).toBe(started.id);
  expect(persisted[0].question).toContain(question);
  expect(newRuns).toEqual([]);
});

// Only persisted-display fixtures below are seeded. They do not call a provider,
// impersonate a live model response, or test whether coordinated reasoning works.
// Every visible question, finding and rationale says it is a fictional seed.
async function seedAgentDisplay(revision: number) {
  const ids = {
    fin: randomUUID(),
    reconcile: randomUUID(),
    team: randomUUID(),
  };
  const proposalIds = [randomUUID(), randomUUID()];
  const conflictKey = "mapping:fictional-contested-alias";
  const questions: Record<"fin" | "reconcile" | "team", string> = {
    fin: "Fictional seeded Fin request, no provider call.",
    reconcile: "Fictional seeded Rey request, no provider call.",
    team: "Fictional seeded Together request, no provider call.",
  };
  const answer = (summary: string): AgentAnswer => ({
    summary,
    sources: ["AC:C-100"],
    questions: [],
    mappings: [],
    workbookMapping: null,
    dashboard: null,
    mode: "openai",
    tokens: 0,
  });
  const finAnswer = answer(
    "Fictional seeded Fin finding: one mapping alternative needs human review. No provider call was made.",
  );
  const reyAnswer = answer(
    "Fictional seeded Rey finding: the source mapping has a different alternative. No provider call was made.",
  );
  const proposals: Proposal[] = [
    {
      id: proposalIds[0],
      agentId: "reconcile",
      conflictKey,
      kind: "mapping",
      payload: {
        alias: "fictional-contested-alias",
        vendor: "Terra Works",
        code: "100",
      },
      rationale: "Fictional seeded Rey proposal, not a live model result.",
      sources: ["AC:C-100"],
    },
    {
      id: proposalIds[1],
      agentId: "fin",
      conflictKey,
      kind: "mapping",
      payload: {
        alias: "fictional-contested-alias",
        vendor: "Frame & Co",
        code: "200",
      },
      rationale: "Fictional seeded Fin proposal, not a live model result.",
      sources: ["AC:C-100"],
    },
  ];
  const model = "fictional-e2e-display-seed-no-provider";
  const outputs: Record<
    "fin" | "reconcile" | "team",
    LoopResult & { baseRevision: number; target: "project" }
  > = {
    fin: {
      answer: finAnswer,
      proposals: [],
      events: [],
      inputTokens: 0,
      outputTokens: 0,
      model,
      baseRevision: revision,
      target: "project",
    },
    reconcile: {
      answer: reyAnswer,
      proposals: [],
      events: [],
      inputTokens: 0,
      outputTokens: 0,
      model,
      baseRevision: revision,
      target: "project",
    },
    team: {
      answer: answer(
        "Fictional seeded coordinated finding: the alternatives conflict and require human review. No provider call was made.",
      ),
      proposals,
      events: [],
      inputTokens: 0,
      outputTokens: 0,
      model,
      baseRevision: revision,
      target: "project",
      participants: [
        {
          agentId: "reconcile",
          answer: reyAnswer,
          proposals: [proposals[0]],
          inputTokens: 0,
          outputTokens: 0,
          model,
        },
        {
          agentId: "fin",
          answer: finAnswer,
          proposals: [proposals[1]],
          inputTokens: 0,
          outputTokens: 0,
          model,
        },
      ],
      conflicts: [{ key: conflictKey, proposalIds }],
    },
  };
  const db = new pg.Client({ connectionString: database });
  await db.connect();
  try {
    await db.query("BEGIN");
    // Seeded after the rules were confirmed, on the app's clock: the
    // database's clock can run a few milliseconds behind it, which would
    // make these runs look older than the confirmation.
    // One second apart, in this order, so the joint run reads last.
    const at = { fin: 1000, reconcile: 2000, team: 3000 };
    for (const agent of ["fin", "reconcile", "team"] as const)
      await db.query(
        "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question,events,output,created_at,finished_at) VALUES($1,$2,$3,$4,'completed','project',$5,$6,'[]'::jsonb,$7::jsonb,$8,$8)",
        [
          ids[agent],
          workspace,
          randomUUID(),
          revision,
          agent,
          questions[agent],
          JSON.stringify(outputs[agent]),
          new Date(Date.now() + at[agent]).toISOString(),
        ],
      );
    for (const proposal of proposals)
      await db.query(
        "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,status,agent_id,conflict_key) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,'pending',$9,$10)",
        [
          proposal.id,
          workspace,
          ids.team,
          revision,
          proposal.kind,
          JSON.stringify(proposal.payload),
          proposal.rationale,
          JSON.stringify(proposal.sources),
          proposal.agentId,
          conflictKey,
        ],
      );
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
  return { ids, questions, proposalIds };
}

test("fictional persisted multi-agent findings and conflicts are inspectable without starting agents", async ({
  page,
  request,
}) => {
  const before = await confirmRules(request);
  expect(before.provider.configured).toBe(false);
  const seed = await seedAgentDisplay(before.revision);
  // A persisted mode is used only to inspect existing completed test rows. The
  // real no-provider UI must continue to disallow starting Rey or Together.
  await page.addInitScript(() =>
    sessionStorage.setItem("tend:agent:test", "team"),
  );
  const startedRuns: string[] = [];
  page.on("request", (entry) => {
    if (
      entry.method() === "POST" &&
      new URL(entry.url()).pathname === "/api/agent/runs"
    )
      startedRuns.push(entry.url());
  });
  await page.goto("/#sheet?project=AC");
  await openAgents(page);
  const picker = await agentPicker(page);
  await expect(picker.button).toHaveAccessibleName(
    "Agent: Together. Choose agent",
  );
  await expect(await picker.option(/^Together/)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(await picker.option(/^Together/)).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await picker.close();
  // Nothing can be asked of an agent that needs a model here.
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }).last(),
  ).toBeDisabled();
  await expect(page.locator(".chat-reply").last()).toContainText(
    "Fictional seeded coordinated finding",
  );
  const findings = page.getByRole("region", {
    name: "Individual agent findings",
    exact: true,
  });
  await expect(
    findings.getByRole("heading", { name: "Rey", exact: true }),
  ).toBeVisible();
  await expect(
    findings.getByRole("heading", { name: "Fin", exact: true }),
  ).toBeVisible();
  await expect(findings).toContainText("Fictional seeded Rey finding");
  await expect(findings).toContainText("Fictional seeded Fin finding");
  const proposals = page.locator(".chat-turn").filter({
    hasText: "Fictional seeded coordinated finding",
  });
  await expect(proposals.locator(".chat-proposal")).toHaveCount(2);
  for (const actor of ["Fin", "Rey"]) {
    const alternative = proposals
      .locator(".chat-proposal")
      .filter({ hasText: `${actor} suggests` });
    await expect(
      alternative.getByRole("button", { name: "Approve change", exact: true }),
    ).toBeDisabled();
    await expect(
      alternative.getByRole("button", { name: "Not now", exact: true }),
    ).toBeEnabled();
    await expect(alternative).toContainText(
      "The agents proposed different changes to this target.",
    );
    await expect(alternative.locator(".chat-proposal-stale")).toHaveCount(0);
  }
  const loaded = await json<AgentRun>(
    request,
    `/api/agent/runs/${seed.ids.team}`,
  );
  expect(loaded.agent_id).toBe("team");
  expect(
    loaded.output?.participants?.map((participant) => participant.agentId),
  ).toEqual(["reconcile", "fin"]);
  expect(loaded.output?.model).toBe("fictional-e2e-display-seed-no-provider");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    // Crossing into the mobile drawer closes desktop context. Reopen it using
    // the actual navigation instead of assuming it remains on screen.
    if (width < 760) await openAgents(page);
    await expect(findings).toBeVisible();
    await findings
      .getByRole("heading", { name: "Each agent's findings", exact: true })
      .scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `artifacts/agents-and-ingestion/fictional-seeded-no-live-ai-findings-${width}.png`,
      fullPage: true,
    });
    await proposals
      .getByRole("button", { name: "Approve change", exact: true })
      .first()
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `artifacts/agents-and-ingestion/fictional-seeded-no-live-ai-conflicts-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await openAgents(page);
  await expect(page.locator(".chat-reply").last()).toContainText(
    "Fictional seeded coordinated finding",
  );
  const history = await openAgentHistory(page);
  await expect(history.getByRole("button")).toHaveCount(3);
  for (const agent of ["fin", "reconcile", "team"] as const)
    await expect(
      history.getByRole("button").filter({ hasText: seed.questions[agent] }),
    ).toContainText("Completed");
  await history
    .getByRole("button")
    .filter({ hasText: seed.questions.reconcile })
    .click();
  await expect(picker.button).toHaveAccessibleName("Agent: Rey. Choose agent");
  await expect(await picker.option(/^Rey/)).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await picker.close();
  await expect(
    page.locator(".chat-turn").filter({ hasText: seed.questions.reconcile }),
  ).toContainText("Fictional seeded Rey finding");
  expect(startedRuns).toEqual([]);
  const after = await state(request);
  expect(after.provider.configured).toBe(false);
  expect(after.revision).toBe(before.revision);
  expect(after.metrics).toEqual(before.metrics);
});
