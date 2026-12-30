// Isolated browser checks for the presentational business views.
// No database writes or model calls. All data comes from the fictional fixture.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { contrastIssues } from "../onboarding/qa/contrast.mjs";
import {
  newState,
  fixture,
  reconcile,
  sourceImportedAt,
} from "../../server/domain.ts";
import {
  buildCostWorkbook,
  encode,
  metrics,
  layout,
  numeric,
  cellRef,
} from "../../server/calculation.ts";

/**
 * Picking from one of the app's own dropdowns: a listbox rather than a
 * browser's native select, which is the whole point of them, and which
 * is why selectOption does not reach them.
 */
async function choose(scope, label, choice) {
  await scope.getByRole("button", { name: label, exact: true }).click();
  const list = scope.getByRole("listbox", { name: label });
  await list.getByRole("option", { name: choice }).click();
}

const origin = process.env.TEND_QA_URL ?? "http://127.0.0.1:5177";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error("View QA must use an explicit local development server.");
const output = new URL("../../artifacts/business-views/", import.meta.url);
await mkdir(output, { recursive: true });
function present(state) {
  const review = reconcile(state);
  const model = buildCostWorkbook(state, review.records, state.workbook);
  const data = {
    ...state,
    workbook: encode(model),
    metrics: metrics(model, state),
    lineMetrics: state.projects.flatMap((project, index) => {
      const binding = layout(state, index);
      return project.lines.map((line) => {
        const row = binding.rows.find((entry) => entry.code === line.code).row;
        return {
          project: project.id,
          code: line.code,
          name: line.name,
          ...Object.fromEntries(
            [
              "budget",
              "committed",
              "invoiced",
              "paid",
              "remaining",
              "forecast",
              "variance",
              "outstanding",
            ].map((key) => [
              key,
              numeric(model, binding.sheetIndex, row, binding.columns[key]),
            ]),
          ),
          cell: cellRef(binding.sheet, row, binding.columns.forecast),
        };
      });
    }),
    lastImportAt: "2026-02-04T12:00:00.000Z",
    provider: { configured: false, model: "gpt-5.6-terra" },
    review: {
      accepted: review.accepted,
      duplicates: review.duplicates,
      exceptions: review.exceptions,
    },
  };
  model.free();
  return data;
}
const baseline = newState();
baseline.rules.confirmed = true;
baseline.rules.owner = "Morgan Lee";
baseline.rules.confirmedAt = "2026-01-31T12:00:00.000Z";
const baselineData = present(baseline);
const report = {
  id: "qa-january-report",
  period: "2026-01",
  at: "2026-01-31T12:00:00.000Z",
  owner: "Morgan Lee",
  workbook: baselineData.workbook,
  metrics: baselineData.metrics,
  exceptions: 0,
  recordIds: baseline.pending.map((r) => `${r.project}:${r.id}`),
  revision: 2,
  sourceRecords: baseline.pending,
  excludedRecords: [],
  rules: baseline.rules,
  lastImportAt: "2026-01-31T11:00:00.000Z",
};
const state = structuredClone(baseline);
state.records = fixture("2026-01");
state.pending = fixture("2026-02");
state.period = "2026-02";
state.revision = 4;
state.reports = [report];
state.questions = [
  {
    id: "qa-question",
    text: "Is the revised services rate approved for February?",
    assignee: "Morgan Lee",
    status: "open",
    sources: ["AC:I-003"],
    period: "2026-02",
  },
];
state.activity = [
  {
    id: "qa-activity",
    at: "2026-02-04T12:00:00.000Z",
    actor: "Morgan Lee",
    action: "Imported fictional February cost records",
    sources: ["AC:I-003"],
  },
];
const data = present(state);
// Match the lean /state boundary: list views must not depend on report binaries or source arrays.
data.reports = data.reports.map(
  ({
    id,
    period,
    at,
    owner,
    metrics,
    exceptions,
    revision,
    lastImportAt,
    sourceRecords,
  }) => ({
    id,
    period,
    at,
    owner,
    metrics,
    exceptions,
    revision,
    lastImportAt,
    sourceRecordCount: sourceRecords.length,
  }),
);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const failures = [];
page.on("pageerror", (error) => {
  failures.push(error.message);
  console.error("View runtime error:", error.message);
});
await page.routeWebSocket(/.*/, (socket) => socket.close());
await page.route("**/src/main.tsx**", (route) =>
  route.fulfill({ contentType: "application/javascript", body: "" }),
);
await page.goto(origin);
await page.evaluate(async () => {
  await import("/src/style.css");
  const [{ default: React }, { default: ReactDOM }, views, { Modal }] =
    await Promise.all([
      import("/node_modules/.vite/deps/react.js"),
      import("/node_modules/.vite/deps/react-dom_client.js"),
      import("/src/views/index.ts"),
      import("/src/Modal.tsx"),
    ]);
  window.viewQa = {
    React,
    views,
    Modal,
    root: ReactDOM.createRoot(document.getElementById("root")),
    events: [],
  };
});
let checks = 0;
async function mount(name, props, { inspect = true } = {}) {
  const renderToken = await page.evaluate(
    ({ name, props, inspect }) => {
      const { React, root, views, Modal } = window.viewQa;
      window.viewQa.events = [];
      const callbacks = Object.fromEntries(
        [
          "onInspect",
          "onReview",
          "onApprove",
          "onEditException",
          "onConfirmMapping",
          "onAnswerQuestion",
          "onOpenReport",
          "onTabChange",
          "onFilterChange",
          "onOpenArchive",
          "onAddRecords",
          "onClose",
          "onRetry",
          "close",
          "save",
          "closeException",
        ].map((action) => [
          action,
          (...values) => window.viewQa.events.push({ action, values }),
        ]),
      );
      if (!inspect) delete callbacks.onInspect;
      const renderToken = String(
        (window.viewQa.renderCount = (window.viewQa.renderCount ?? 0) + 1),
      );
      const content = React.createElement(views[name], {
        key:
          name +
          JSON.stringify([
            props.report?.id,
            props.initialFilter,
            props.initialTab,
            props.readOnly,
            props.loading,
            props.error,
          ]),
        ...props,
        ...callbacks,
      });
      root.render(
        React.createElement(
          "div",
          {
            "data-qa-render": renderToken,
            style: { background: "#fff", minHeight: "100vh" },
          },
          name === "ArchiveContextView"
            ? React.createElement(
                Modal,
                {
                  title: "Archived workbook",
                  wide: true,
                  onClose: callbacks.onClose,
                },
                content,
              )
            : content,
        ),
      );
      return renderToken;
    },
    { name, props, inspect },
  );
  await page
    .locator(`[data-qa-render="${renderToken}"]`)
    .waitFor({ state: "attached" });
  await page
    .locator(
      `.tend-${name === "OverviewView" ? "overview" : name === "HistoryView" || name === "ArchiveContextView" ? "history" : name === "EvidencePanel" ? "evidence" : "review"}`,
    )
    .first()
    .waitFor();
}
async function did(action) {
  assert.ok(
    await page.evaluate(
      (action) => window.viewQa.events.some((event) => event.action === action),
      action,
    ),
    `Expected callback ${action}`,
  );
  checks++;
}
async function captures(label) {
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 });
    await page.screenshot({
      path: new URL(`${label}-${width}.png`, output).pathname,
      fullPage: true,
    });
    const widthInfo = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    if (widthInfo.scroll > widthInfo.width + 1)
      console.log(
        await page.evaluate(() =>
          [...document.querySelectorAll("body *")]
            .filter(
              (element) =>
                element.getBoundingClientRect().right > innerWidth + 1,
            )
            .map((element) => ({
              tag: element.tagName,
              className: element.className,
              right: element.getBoundingClientRect().right,
              position: getComputedStyle(element).position,
              overflow: getComputedStyle(element).overflow,
            }))
            .slice(0, 20),
        ),
      );
    assert.ok(
      widthInfo.scroll <= widthInfo.width + 1,
      `${label} overflow at ${width}px: ${widthInfo.scroll}`,
    );
    checks++;
    const contrast = await contrastIssues(
      page,
      ".tend-overview,.tend-review,.tend-history,.tend-evidence",
    );
    assert.deepEqual(contrast, [], `${label} text contrast at ${width}px`);
    checks++;
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
try {
  await mount("OverviewView", { data, projectId: "AC" });
  await page.getByRole("button", { name: "View calculation" }).click();
  await did("onInspect");
  await page.getByRole("button", { name: "Review approval" }).click();
  await did("onApprove");
  await page.getByRole("button", { name: "Open monthly review" }).click();
  await did("onReview");
  await page
    .getByRole("button", { name: "Open prior report", exact: true })
    .click();
  await did("onOpenReport");
  assert.equal(
    await page.evaluate(
      () =>
        window.viewQa.events.find((event) => event.action === "onOpenReport")
          .values[0],
    ),
    "qa-january-report",
  );
  checks++;
  assert.ok(
    await page
      .getByRole("heading", { name: "What changed this month" })
      .isVisible(),
  );
  checks++;
  await captures("overview");
  await mount("ReviewView", { data, projectId: "AC" });
  await page
    .getByRole("button", { name: "Details for I-003", exact: true })
    .click();
  assert.ok(
    await page
      .getByRole("complementary", { name: "Record I-003 details" })
      .isVisible(),
  );
  checks++;
  await page.getByRole("button", { name: "Inspect source evidence" }).click();
  await did("onInspect");
  await captures("review-record");
  await page
    .getByRole("button", { name: "Close record details", exact: true })
    .click();
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute("aria-label") ===
      "Details for I-003",
  );
  checks++;
  await page
    .getByRole("button", { name: "Details for C-200", exact: true })
    .click();
  assert.ok(
    await page
      .locator(".tv-record-differences")
      .filter({ hasText: "$400,000.00" })
      .isVisible(),
  );
  assert.ok(
    await page
      .locator(".tv-record-differences")
      .filter({ hasText: "$425,000.00" })
      .isVisible(),
  );
  checks += 2;
  await captures("review-cost-correction");
  await page
    .getByRole("textbox", { name: "Search review records" })
    .fill("no-match-for-this-query");
  assert.ok(
    await page
      .getByRole("heading", { name: "No matching records" })
      .isVisible(),
  );
  checks++;
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await choose(page, "Filter record type", "Payment");
  assert.equal(await page.locator(".tv-record-table tbody tr").count(), 1);
  checks++;
  await page.getByRole("button", { name: /^Duplicates/ }).click();
  assert.ok(
    await page.getByText("Excluded from totals, safe to reimport").isVisible(),
  );
  checks++;
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await did("onFilterChange");
  await page
    .getByRole("button", { name: "Details for I-004", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm vendor → code 200", exact: true })
    .click();
  await did("onConfirmMapping");
  await page
    .getByRole("button", { name: "Review / correct", exact: true })
    .click();
  await did("onEditException");
  await captures("review-exception");
  await page.getByRole("button", { name: /^Questions/ }).click();
  await page
    .getByRole("button", { name: "Record answer", exact: true })
    .click();
  await did("onAnswerQuestion");
  await mount("ReviewView", { data, projectId: "AC", report, readOnly: true });
  assert.equal(
    await page
      .getByRole("button", { name: "Add next period", exact: true })
      .count(),
    0,
  );
  checks++;
  assert.equal(
    await page
      .getByRole("button", { name: "Review approval", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: /^Questions/ }).count(),
    0,
  );
  checks += 2;
  const currentApproved = {
    ...baselineData,
    revision: report.revision,
    records: report.sourceRecords,
    pending: [],
    reports: data.reports,
    review: { accepted: [], duplicates: [], exceptions: [] },
  };
  await mount("OverviewView", {
    data: currentApproved,
    projectId: "AC",
    report,
    readOnly: true,
  });
  await page
    .getByRole("button", { name: "Add next period", exact: true })
    .click();
  await did("onAddRecords");
  await captures("approved-next-period-overview");
  await mount("ReviewView", {
    data: currentApproved,
    projectId: "AC",
    report,
    readOnly: true,
  });
  await page
    .getByRole("button", { name: "Add next period", exact: true })
    .click();
  await did("onAddRecords");
  const originals = [
    {
      id: "qa-original",
      name: "Alder Court February records.csv",
      created_at: "2026-02-04T12:00:00.000Z",
    },
  ];
  const archives = [
    {
      id: "qa-archive",
      name: "Alder Court initial workbook",
      period: "2026-01",
      reports: 1,
    },
  ];
  await mount("HistoryView", { data, projectId: "AC", originals, archives });
  await page
    .getByRole("button", { name: "Open snapshot", exact: true })
    .click();
  await did("onOpenReport");
  await captures("history-reports");
  await mount("HistoryView", {
    data,
    projectId: "AC",
    originals,
    archives,
    initialTab: "sources",
  });
  assert.equal(
    await page
      .getByRole("link", { name: /Alder Court February records/ })
      .getAttribute("href"),
    "/api/originals/qa-original",
  );
  checks++;
  await captures("history-sources");
  assert.ok(
    await page
      .getByRole("heading", { name: "Source files", exact: true })
      .isVisible(),
  );
  await page.getByRole("button", { name: /^Reports/ }).click();
  await did("onTabChange");
  assert.ok(
    await page
      .getByRole("heading", { name: "Reporting history", exact: true })
      .isVisible(),
  );
  checks += 2;
  await page.getByRole("button", { name: /^Activity/ }).click();
  await page.getByRole("button", { name: "AC:I-003", exact: true }).click();
  await did("onInspect");
  const details = {
    address: "AC!H9",
    period: "2026-02",
    revision: 4,
    owner: "Morgan Lee",
    cells: [
      { address: "AC!H9", formula: "=SUM(H5:H7)", value: "$705,000" },
      { address: "AC!H5", formula: "=D5+G5", value: "$150,000" },
    ],
    records: [data.review.accepted.find((r) => r.id === "I-003")],
    lastImport: "2026-02-04T12:00:00.000Z",
    note: "Original fictional fixture used for presentation QA.",
  };
  await mount("EvidencePanel", { details });
  await page
    .getByRole("button", { name: "Open in sheet", exact: true })
    .click();
  await did("onInspect");
  await page.getByRole("button", { name: /^Sources/ }).click();
  assert.ok(await page.getByText("$20,000.00", { exact: true }).isVisible());
  checks++;
  await captures("evidence-sources");
  await mount("EvidencePanel", { details, embedded: true });
  assert.equal(await page.locator(".tv-evidence-header").count(), 0);
  checks++;
  await mount("EvidencePanel", {
    details: null,
    error: "The selected snapshot was not found.",
  });
  await page
    .getByRole("button", { name: "Retry evidence", exact: true })
    .click();
  await did("onRetry");
  const exception = data.review.exceptions.find((e) => e.record.id === "I-004");
  await mount("RecordEditor", { exception, busy: false });
  await page
    .getByLabel("Decision reason", { exact: true })
    .fill("Confirmed vendor and contract with the accountable owner.");
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await did("save");
  await page.getByLabel("Close without including", { exact: false }).check();
  await page.getByLabel("Assigned to", { exact: true }).fill("Morgan Lee");
  await page
    .getByRole("button", { name: "Close without including", exact: true })
    .click();
  await did("closeException");
  await captures("record-editor");
  await mount("RecordEditor", {
    exception,
    busy: false,
    error: "This workbook changed. Reload before saving your decision.",
  });
  assert.ok(await page.getByRole("alert").isVisible());
  assert.equal(
    await page
      .getByLabel("Decision reason", { exact: true })
      .getAttribute("maxlength"),
    "500",
  );
  await page.getByLabel("Close without including", { exact: false }).check();
  assert.equal(
    await page
      .getByLabel("Assigned to", { exact: true })
      .getAttribute("maxlength"),
    "80",
  );
  checks += 3;
  await captures("record-editor-error");
  const extreme = structuredClone(data);
  extreme.metrics[0].forecast = 705000.49;
  extreme.metrics[0].variance = 74999.51;
  extreme.projects[0].name = "LongUnbrokenProjectName".repeat(5);
  extreme.projects[0].lines[0].name = "LongUnbrokenWorkPackage".repeat(5);
  extreme.lineMetrics[0].name = "LongUnbrokenWorkPackage".repeat(5);
  extreme.rules.owner = "AccountableOwner".repeat(5);
  await mount("OverviewView", { data: extreme, projectId: "AC" });
  assert.ok(
    await page
      .locator(".tv-forecast-value")
      .filter({ hasText: "$705,000.49" })
      .isVisible(),
  );
  assert.ok(
    await page
      .locator(".tv-forecast-comparison")
      .filter({ hasText: "+$25,000.49" })
      .isVisible(),
  );
  checks += 2;
  await captures("overview-content-extremes");
  extreme.review.accepted[0].id = "RECORD".repeat(13);
  extreme.review.accepted[0].vendor = "LongUnbrokenVendorName".repeat(5);
  await mount("ReviewView", { data: extreme, projectId: "AC" });
  await captures("review-content-extremes");
  const closed = structuredClone(data);
  closed.review.exceptions.forEach((exception) => {
    exception.status = "closed";
    exception.closure =
      "Owner confirmed that this source remains outside the current report.";
  });
  await mount("OverviewView", { data: closed, projectId: "AC" });
  assert.ok(
    await page
      .getByText("4 records excluded by decision", { exact: true })
      .isVisible(),
  );
  checks++;
  await mount("ReviewView", {
    data: closed,
    projectId: "AC",
    initialFilter: "exceptions",
  });
  assert.ok(
    await page
      .getByRole("heading", { name: "No records need attention", exact: true })
      .isVisible(),
  );
  await choose(page, "Filter exception status", "Recorded exclusions");
  assert.equal(await page.locator(".tv-record-table tbody tr").count(), 4);
  checks += 2;
  await captures("review-recorded-exclusions");
  const conflictingState = structuredClone(state);
  conflictingState.pending.push({
    ...fixture("2026-01").find(
      (record) => record.project === "AC" && record.id === "C-100",
    ),
    amount: 13000000,
    source: "fictional-conflicting-records.csv",
  });
  const conflictingData = present(conflictingState);
  await mount("ReviewView", {
    data: conflictingData,
    projectId: "AC",
    initialFilter: "exceptions",
  });
  await choose(page, "Filter exception status", "Open decisions");
  await page
    .getByRole("button", { name: "Details for C-100", exact: true })
    .click();
  assert.ok(
    await page
      .locator(".tv-record-differences")
      .filter({ hasText: "$120,000.00" })
      .isVisible(),
  );
  assert.ok(
    await page
      .locator(".tv-record-differences")
      .filter({ hasText: "$130,000.00" })
      .isVisible(),
  );
  await page
    .getByRole("button", { name: "Inspect workbook record", exact: true })
    .click();
  await did("onInspect");
  checks += 2;
  await captures("review-same-revision-conflict");
  // Presentation stress data tests bounded DOM size, not financial outcomes.
  const stress = structuredClone(data);
  stress.review.accepted = Array.from({ length: 5000 }, (_, index) => ({
    ...data.review.accepted.find((record) => record.id === "I-003"),
    id: `STRESS-${String(index).padStart(4, "0")}`,
  }));
  const stressStart = performance.now();
  await mount("ReviewView", { data: stress, projectId: "AC" });
  assert.equal(await page.locator(".tv-record-table tbody tr").count(), 50);
  assert.ok((await page.locator(".tend-review *").count()) < 5000);
  await page.getByRole("button", { name: "Next record page" }).click();
  assert.ok(
    await page
      .getByRole("button", { name: "Details for STRESS-0050", exact: true })
      .isVisible(),
  );
  await page
    .getByRole("textbox", { name: "Search review records" })
    .fill("STRESS-4999");
  assert.equal(await page.locator(".tv-record-table tbody tr").count(), 1);
  assert.ok(
    await page
      .getByRole("button", { name: "Details for STRESS-4999", exact: true })
      .isVisible(),
  );
  checks += 5;
  console.log(
    `5,000-record view mounted, paged, and searched in ${Math.round(performance.now() - stressStart)} ms in local Chromium.`,
  );
  const sourceStress = {
    ...details,
    address: "AC!E9",
    records: stress.review.accepted,
  };
  await mount("EvidencePanel", { details: sourceStress });
  await page.getByRole("button", { name: /^Sources/ }).click();
  assert.equal(await page.locator(".tv-evidence-records article").count(), 25);
  await page.getByRole("button", { name: "Next source page" }).click();
  assert.ok(await page.getByText("STRESS-0025", { exact: true }).isVisible());
  await page
    .getByRole("textbox", { name: "Search evidence sources" })
    .fill("STRESS-4999");
  assert.equal(await page.locator(".tv-evidence-records article").count(), 1);
  checks += 3;
  await mount("RecordEditor", { exception, busy: true });
  assert.ok(
    await page
      .getByRole("button", { name: "Close Review I-004", exact: true })
      .isDisabled(),
  );
  await page.keyboard.press("Escape");
  assert.ok(
    await page
      .getByRole("dialog", { name: "Review I-004", exact: true })
      .isVisible(),
  );
  checks += 2;
  await mount("EvidencePanel", {
    details: { ...details, originalId: "qa-original" },
  });
  assert.equal(
    await page
      .getByRole("link", { name: "Download baseline original", exact: true })
      .getAttribute("href"),
    "/api/originals/qa-original",
  );
  checks++;
  await mount("HistoryView", {
    data,
    projectId: "AC",
    originals,
    archives,
    initialTab: "sources",
  });
  await page.getByRole("button", { name: "Open context", exact: true }).click();
  await did("onOpenArchive");
  const archived = {
    id: "qa-archive",
    name: "Alder Court, fictional archive",
    period: data.period,
    revision: data.revision,
    owner: data.rules.owner,
    rules: data.rules,
    questions: [
      ...data.questions,
      {
        id: "answered-qa-question",
        text: "Should this workbook retain its approved forecast formula?",
        assignee: data.rules.owner,
        status: "answered",
        answer: "Yes. Keep the approved workbook formula unchanged.",
        sources: ["AC!H9"],
        period: "2026-01",
      },
    ],
    exceptions: data.review.exceptions,
    reports: data.reports,
    originalId: "qa-original",
    lastImport: data.lastImportAt,
    readyUpdateCount: 4,
    duplicateCount: 1,
    fictional: true,
  };
  await mount("ArchiveContextView", { context: archived }, { inspect: false });
  assert.ok(
    await page
      .getByRole("heading", { name: archived.name, exact: true })
      .isVisible(),
  );
  assert.equal(
    await page
      .getByRole("link", { name: "Export archived workbook", exact: true })
      .getAttribute("href"),
    "/api/archives/qa-archive/export",
  );
  checks += 2;
  assert.ok(
    await page
      .locator(".tv-archive-identity")
      .filter({ hasText: "Fictional sample" })
      .isVisible(),
  );
  checks++;
  await captures("archive-rules");
  await page
    .getByRole("textbox", { name: "Search archived context" })
    .fill("Frame");
  assert.equal(
    await page.locator(".tv-archive-mapping-table tbody tr").count(),
    1,
  );
  checks++;
  await page.getByRole("button", { name: /^Questions/ }).click();
  assert.equal(
    await page
      .getByRole("button", { name: "Record answer", exact: true })
      .count(),
    0,
  );
  assert.equal(await page.locator(".tv-archive-reference").count(), 2);
  checks += 2;
  await captures("archive-questions");
  await page.getByRole("button", { name: /^Excluded records/ }).click();
  await page.locator(".tv-archive-source-details summary").first().click();
  assert.ok(
    await page
      .locator(".tv-archive-source-details[open] dl")
      .first()
      .isVisible(),
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Review / correct", exact: true })
      .count(),
    0,
  );
  checks += 2;
  await captures("archive-exclusions");
  await page.getByRole("button", { name: /^Reports/ }).click();
  assert.equal(
    await page
      .getByRole("link", {
        name: "Export archived January 2026 report",
        exact: true,
      })
      .getAttribute("href"),
    "/api/archives/qa-archive/export?report=qa-january-report",
  );
  checks++;
  await captures("archive-reports");
  const archivedLong = structuredClone(archived);
  archivedLong.id = "qa-archive-long";
  archivedLong.name = "UnbrokenArchivedWorkbookName".repeat(4);
  archivedLong.owner = "Owner".repeat(16);
  archivedLong.questions[0].text = "LongUnbrokenQuestion".repeat(15);
  archivedLong.questions[0].assignee = "Assignee".repeat(10);
  archivedLong.exceptions[0].record.id = "RECORD".repeat(13);
  archivedLong.exceptions[0].reason = "LongExcludedRecordReason".repeat(20);
  archivedLong.exceptions[0].record.source = "LongOriginalSourceName".repeat(
    10,
  );
  await mount(
    "ArchiveContextView",
    { context: archivedLong },
    { inspect: false },
  );
  await page.getByRole("button", { name: /^Questions/ }).click();
  await captures("archive-long-questions");
  await page.getByRole("button", { name: /^Excluded records/ }).click();
  await page.locator(".tv-archive-source-details summary").first().click();
  await captures("archive-long-exclusions");
  await mount(
    "ArchiveContextView",
    {
      context: {
        ...archived,
        id: "qa-archive-empty",
        rules: { ...archived.rules, mappings: {} },
        questions: [],
        exceptions: [],
        reports: [],
      },
    },
    { inspect: false },
  );
  await page.getByRole("button", { name: /^Questions/ }).click();
  assert.ok(
    await page
      .getByRole("heading", {
        name: "No questions in this archive",
        exact: true,
      })
      .isVisible(),
  );
  checks++;
  await captures("archive-empty");
  const independentArchive = {
    ...archived,
    id: "qa-independent-copy",
    name: "Saved planning workbook.xlsx",
    mode: "independent",
    fictional: false,
    lastImport: null,
    rules: { ...archived.rules, confirmed: false, mappings: {} },
    questions: [],
    exceptions: [],
    reports: [],
  };
  await mount(
    "ArchiveContextView",
    { context: independentArchive },
    { inspect: false },
  );
  assert.ok(
    await page
      .getByText("Saved independent workbook", { exact: true })
      .isVisible(),
  );
  assert.equal(
    await page
      .locator(".tv-archive-context")
      .getByText("February 2026", { exact: false })
      .count(),
    0,
  );
  assert.equal(
    await page
      .locator(".tv-archive-identity")
      .getByText(/Fictional sample/)
      .count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("columnheader", { name: "Approved vendor", exact: true })
      .count(),
    0,
  );
  assert.equal(await page.getByRole("button", { name: /^Reports/ }).count(), 0);
  assert.equal(
    await page.getByText("Responsibility confirmed", { exact: true }).count(),
    0,
  );
  checks += 6;
  await captures("archive-independent-copy");
  await page.locator(".tv-archive-provenance summary").click();
  assert.equal(
    await page
      .locator(".tv-archive-metadata")
      .getByText("Not confirmed", { exact: true })
      .count(),
    2,
  );
  assert.equal(
    await page
      .locator(".tv-archive-context")
      .getByText("Workbook baseline", { exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .locator(".tv-archive-context")
      .getByText(/valid proposed updates/)
      .count(),
    0,
  );
  checks += 3;
  await captures("archive-independent-details");
  await mount(
    "ArchiveContextView",
    { context: { ...independentArchive, fictional: true } },
    { inspect: false },
  );
  assert.ok(
    await page
      .locator(".tv-archive-identity")
      .getByText(/Fictional sample/)
      .isVisible(),
  );
  checks++;
  await mount(
    "ArchiveContextView",
    {
      context: {
        ...archived,
        id: "qa-unconfirmed-project",
        mode: "project",
        rules: { ...archived.rules, confirmed: false },
      },
    },
    { inspect: false },
  );
  assert.ok(
    await page
      .getByRole("columnheader", { name: "Recorded vendor", exact: true })
      .isVisible(),
  );
  assert.equal(
    await page
      .getByRole("columnheader", { name: "Approved vendor", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.locator(".tv-archive-confirmation .tv-status--approved").count(),
    0,
  );
  checks += 3;
  const pendingEmpty = {
    ...baselineData,
    pending: [],
    review: { accepted: [], duplicates: [], exceptions: [] },
  };
  await mount("ReviewView", { data: pendingEmpty, projectId: "AC" });
  await page.getByRole("button", { name: "Add records", exact: true }).click();
  await did("onAddRecords");
  await page
    .getByRole("textbox", { name: "Search review records" })
    .fill("missing");
  assert.equal(
    await page
      .getByRole("button", { name: "Add records", exact: true })
      .count(),
    0,
  );
  checks++;
  const independentQuestions = {
    ...independentArchive,
    id: "qa-independent-question",
    questions: [
      {
        id: "imported-question",
        text: "Which column identifies the approved unit costs?",
        assignee: "Workbook owner",
        status: "open",
        sources: ["Plan!C5"],
        period: "2026-02",
        workbook: "imported",
      },
    ],
  };
  await mount(
    "ArchiveContextView",
    { context: independentQuestions },
    { inspect: false },
  );
  await page.getByRole("button", { name: /^Questions/ }).click();
  assert.ok(
    await page
      .getByRole("heading", {
        name: "Which column identifies the approved unit costs?",
        exact: true,
      })
      .isVisible(),
  );
  assert.equal(
    await page
      .locator(".tv-archive-context")
      .getByText("February 2026", { exact: false })
      .count(),
    0,
  );
  assert.equal(await page.getByRole("button", { name: /^Reports/ }).count(), 0);
  checks += 3;
  await captures("archive-independent-questions");
  const historyStress = {
    ...data,
    reports: Array.from({ length: 120 }, (_, index) => {
      const period = new Date(Date.UTC(2016, index, 1, 12))
        .toISOString()
        .slice(0, 7);
      return {
        ...data.reports[0],
        id: `history-${String(index).padStart(3, "0")}`,
        period,
        at: `${period}-28T12:00:00Z`,
        lastImportAt: `${period}-27T12:00:00Z`,
        owner: "LongWorkbookOwner".repeat(4),
      };
    }),
  };
  await mount("HistoryView", {
    data: historyStress,
    projectId: "AC",
    originals: [],
    archives: [],
  });
  assert.equal(await page.locator(".tv-report-table tbody tr").count(), 120);
  await page.getByRole("textbox", { name: "Search reports" }).fill("2019-05");
  assert.equal(await page.locator(".tv-report-table tbody tr").count(), 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Open snapshot", exact: true })
    .click();
  await did("onOpenReport");
  assert.equal(
    await page.evaluate(
      () =>
        window.viewQa.events.find((event) => event.action === "onOpenReport")
          .values[0],
    ),
    "history-040",
  );
  checks += 3;
  await captures("history-long-periods");
  const sourceState = newState();
  sourceState.activity = [
    {
      id: "newer-unrelated",
      at: "2026-09-10T20:00:00Z",
      actor: "You",
      action: "Imported independent workbook: unrelated.xlsx",
      sources: [],
    },
    {
      id: "source-import",
      at: "2026-01-10T20:00:00Z",
      actor: "You",
      action: "Imported 6 source records for 2026-01",
      sources: [],
    },
  ];
  assert.equal(sourceImportedAt(sourceState), "2026-01-10T20:00:00Z");
  sourceState.lastSourceImportAt = "2026-01-09T20:00:00Z";
  sourceState.importedAt = "2026-09-10T20:00:00Z";
  assert.equal(sourceImportedAt(sourceState), "2026-01-09T20:00:00Z");
  checks += 2;
  await mount("EvidencePanel", { details: { ...details, lastImport: null } });
  assert.ok(
    await page
      .locator(".tv-evidence-responsibility")
      .getByText("Not recorded", { exact: true })
      .isVisible(),
  );
  checks++;
  const mixedQuestions = {
    ...data,
    questions: [
      ...data.questions,
      {
        ...data.questions[0],
        id: "independent-only-question",
        text: "This question belongs only to the independent workbook.",
        workbook: "imported",
        sources: ["Other!A1"],
      },
    ],
  };
  await mount("OverviewView", { data: mixedQuestions, projectId: "AC" });
  assert.ok(
    (await page.locator(".tv-attention-counts").innerText()).includes(
      "1 open question",
    ),
  );
  checks++;
  await mount("ReviewView", { data: mixedQuestions, projectId: "AC" });
  const projectQuestionsTab = page.getByRole("button", { name: /^Questions/ });
  assert.equal(await projectQuestionsTab.locator("b").innerText(), "1");
  await projectQuestionsTab.click();
  assert.equal(
    await page
      .getByText("This question belongs only to the independent workbook.", {
        exact: true,
      })
      .count(),
    0,
  );
  checks += 2;
  await mount("OverviewView", { data, projectId: "AC" });
  const metricText = await page
    .locator(
      ".tv-forecast-value,.tv-cost-strip strong,.tv-breakdown-row > strong,.tv-breakdown-row > span:nth-child(4)",
    )
    .allTextContents();
  await page.setViewportSize({ width: 794, height: 1400 });
  await page.emulateMedia({ media: "print" });
  assert.deepEqual(
    await page
      .locator(
        ".tv-forecast-value,.tv-cost-strip strong,.tv-breakdown-row > strong,.tv-breakdown-row > span:nth-child(4)",
      )
      .allTextContents(),
    metricText,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Review approval", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: "Inspect", exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .locator(".tv-table-scroll")
      .evaluate((element) => getComputedStyle(element).overflow),
    "visible",
  );
  assert.equal(
    await page
      .locator(".tv-comparison-table tbody tr")
      .first()
      .evaluate((element) => getComputedStyle(element).breakInside),
    "avoid",
  );
  assert.ok(
    (await page.locator(".tv-snapshot-line").innerText()).includes(
      "Morgan Lee",
    ),
  );
  checks += 6;
  await page.screenshot({
    path: new URL("overview-print-794.png", output).pathname,
    fullPage: true,
  });
  await page.emulateMedia({ media: "screen" });
  const independentEvidence = {
    ...details,
    independent: true,
    address: "Plan!C5",
    owner: "Main project owner",
    originalId: "qa-original",
    records: [],
    cells: [{ address: "Plan!C5", formula: "=SUM(C1:C4)", value: "42" }],
  };
  await mount("EvidencePanel", { details: independentEvidence, report });
  const independentScope = await page.locator(".tv-evidence-scope").innerText();
  assert.ok(
    independentScope.includes("Independent workbook") &&
      independentScope.includes("Meanings not confirmed"),
  );
  assert.ok(
    !independentScope.includes("February 2026") &&
      !independentScope.includes("Current draft") &&
      !independentScope.includes("Approved"),
  );
  assert.equal(
    await page.getByText("Main project owner", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("link", { name: "Download original workbook", exact: true })
      .getAttribute("href"),
    "/api/originals/qa-original",
  );
  assert.equal(await page.locator(".tv-evidence-value").innerText(), "42");
  checks += 5;
  await page.getByRole("button", { name: /^Sources/ }).click();
  assert.ok(
    await page
      .getByRole("heading", { name: "No linked source records", exact: true })
      .isVisible(),
  );
  checks++;
  await captures("independent-evidence");
  assert.deepEqual(failures, []);
  console.log(
    `Business-view QA: ${checks} checks passed. Screenshots: ${output.pathname}`,
  );
} finally {
  await browser.close();
}
