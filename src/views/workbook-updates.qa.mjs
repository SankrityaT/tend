// Dedicated, read-only component checks. No database writes or model calls.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { newState, fixture, reconcile } from "../../server/domain.ts";
import { contrastIssues } from "../onboarding/qa/contrast.mjs";

const origin = process.env.TEND_QA_URL ?? "http://127.0.0.1:5177";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error("Use a local preview for component QA.");
const output = new URL("../../artifacts/workbook-updates-v4/", import.meta.url);
await mkdir(output, { recursive: true });
function dataFor(period) {
  const state = newState();
  state.period = period;
  state.rules.confirmed = true;
  state.records = period === "2026-01" ? [] : fixture("2026-01");
  state.pending = fixture(period);
  const result = reconcile(state);
  return {
    ...state,
    metrics: [],
    lineMetrics: [],
    lastImportAt: null,
    provider: { configured: false, model: "gpt-5.6-terra" },
    review: {
      accepted: result.accepted,
      duplicates: result.duplicates,
      exceptions: result.exceptions,
    },
  };
}
const january = dataFor("2026-01"),
  february = dataFor("2026-02");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.routeWebSocket(/.*/, (socket) => socket.close());
await page.route("**/src/main.tsx**", (route) =>
  route.fulfill({ contentType: "application/javascript", body: "" }),
);
await page.goto(origin);
await page.evaluate(async () => {
  await import("/src/style.css");
  const [{ default: React }, { default: ReactDOM }, { WorkbookUpdates }] =
    await Promise.all([
      import("/node_modules/.vite/deps/react.js"),
      import("/node_modules/.vite/deps/react-dom_client.js"),
      import("/src/views/WorkbookUpdates.tsx"),
    ]);
  window.updatesQA = {
    React,
    WorkbookUpdates,
    root: ReactDOM.createRoot(document.getElementById("root")),
    events: [],
    render: 0,
  };
});
let checks = 0;
async function mount(
  data,
  { projectId = "AC", busy = false, select = true } = {},
) {
  const token = await page.evaluate(
    ({ data, projectId, busy, select }) => {
      const q = window.updatesQA;
      q.events = [];
      q.render++;
      q.root.render(
        q.React.createElement(
          "main",
          {
            "data-qa-render": q.render,
            style: {
              width: "min(100%, 1048px)",
              padding: "24px",
              margin: "30px auto",
            },
          },
          q.React.createElement(q.WorkbookUpdates, {
            data,
            projectId,
            busy,
            onReview: (filter) => q.events.push({ type: "review", filter }),
            onSelect: select
              ? (row) => q.events.push({ type: "select", row })
              : undefined,
          }),
        ),
      );
      return q.render;
    },
    { data, projectId, busy, select },
  );
  await page
    .locator(`[data-qa-render="${token}"]`)
    .waitFor({ state: "attached" });
}
async function capture(name) {
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page
      .locator(".t-workbook-updates")
      .screenshot({ path: new URL(`${name}-${width}.png`, output).pathname });
    const layout = await page
      .locator(".t-workbook-updates")
      .evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        width: element.clientWidth,
        scroll: element.scrollWidth,
        body: document.documentElement.scrollWidth,
        viewport: innerWidth,
        primary: getComputedStyle(
          element.querySelector(".twu-vendor") ??
            element.querySelector("strong"),
        ).fontSize,
        secondary: getComputedStyle(
          element.querySelector(".twu-record") ??
            element.querySelector(".twu-footer"),
        ).fontSize,
      }));
    assert.ok(layout.height <= 240.1, `${name} exceeds240px`);
    assert.ok(
      layout.scroll <= layout.width + 1 && layout.body <= layout.viewport + 1,
      `${name} overflows`,
    );
    assert.ok(
      parseFloat(layout.primary) >= 13 && parseFloat(layout.secondary) >= 12,
      `${name} text too small`,
    );
    assert.deepEqual(await contrastIssues(page, ".t-workbook-updates"), []);
    checks += 4;
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
try {
  await mount(january);
  assert.equal(await page.locator(".twu-count").innerText(), "6");
  assert.equal(await page.locator("tbody tr").count(), 6);
  assert.equal(await page.locator(".twu-status--ready").count(), 6);
  checks += 3;
  await capture("baseline");
  await page.locator(".twu-scroll").focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => {
    const scroller = document.querySelector(".twu-scroll");
    return (
      scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
    );
  });
  assert.ok(
    await page
      .getByRole("button", { name: "Review P-001: Ready", exact: true })
      .isVisible(),
  );
  checks++;
  await mount(february);
  // Rendering a new period and settling the scroll position are separate
  // browser steps. Wait for the exact expected state, without a tolerance.
  await page.waitForFunction(
    () => document.querySelector(".twu-scroll").scrollTop === 0,
  );
  assert.equal(
    await page.locator(".twu-scroll").evaluate((element) => element.scrollTop),
    0,
  );
  await page.evaluate(() => document.activeElement?.blur());
  checks++;
  assert.equal(await page.locator(".twu-count").innerText(), "9");
  assert.deepEqual(
    await page
      .locator("tbody tr")
      .evaluateAll((rows) => rows.map((row) => row.dataset.recordId)),
    ["I-004", "B-002", "I-005", "I-099", "C-200", "I-003"],
  );
  assert.equal(await page.locator(".twu-status--held").count(), 4);
  assert.equal(
    await page.locator('[data-record-id="I-005"] .twu-amounts').innerText(),
    "Missing",
  );
  assert.equal(
    await page.locator('[data-record-id="C-200"] .twu-previous').innerText(),
    "$400,000",
  );
  assert.equal(
    await page
      .locator('[data-record-id="C-200"] .twu-amounts strong')
      .innerText(),
    "$425,000",
  );
  assert.match(
    await page
      .locator('[data-record-id="C-200"] .twu-amounts')
      .getAttribute("aria-label"),
    /Source-record revision/,
  );
  checks += 7;
  await capture("held-and-revision");
  await page.locator('[data-record-id="I-004"] .twu-kind').click();
  let events = await page.evaluate(() => window.updatesQA.events);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "select");
  assert.equal(events[0].row.record.id, "I-004");
  assert.equal(events[0].row.category, "exceptions");
  assert.equal(
    events[0].row.exception.reason,
    "Vendor mapping needs confirmation.",
  );
  checks += 5;
  await page.getByRole("button", { name: "View all", exact: true }).click();
  await page.getByRole("button", { name: "1 duplicate", exact: true }).click();
  events = await page.evaluate(() => window.updatesQA.events);
  assert.deepEqual(
    events
      .filter((event) => event.type === "review")
      .map((event) => event.filter),
    ["exceptions", "duplicates"],
  );
  checks++;
  await mount(february, { busy: true });
  assert.ok(
    await page
      .locator("button")
      .evaluateAll((buttons) => buttons.every((button) => button.disabled)),
  );
  await page.locator('[data-record-id="I-004"] .twu-kind').click();
  assert.equal(await page.evaluate(() => window.updatesQA.events.length), 0);
  checks += 2;
  const duplicatesOnly = {
    ...february,
    review: {
      accepted: [],
      exceptions: [],
      duplicates: february.review.duplicates,
    },
  };
  await mount(duplicatesOnly, { select: false });
  await page
    .getByRole("button", { name: "Review I-001: Duplicate", exact: true })
    .click();
  assert.deepEqual(await page.evaluate(() => window.updatesQA.events), [
    { type: "review", filter: "duplicates" },
  ]);
  checks++;
  await capture("duplicate");
  const noPrior = {
    ...february,
    records: [
      {
        ...fixture("2026-01")[0],
        project: "CH",
        id: "I-003",
        amount: 90000000,
      },
    ],
    review: {
      accepted: february.review.accepted.filter(
        (record) => record.id === "I-003" && record.project === "AC",
      ),
      exceptions: [],
      duplicates: [],
    },
  };
  await mount(noPrior);
  assert.equal(await page.locator(".twu-previous").count(), 0);
  assert.equal(
    await page.locator(".twu-amounts strong").innerText(),
    "$20,000",
  );
  checks += 2;
  const closed = {
    ...february,
    review: {
      accepted: [],
      duplicates: [],
      exceptions: [
        {
          ...february.review.exceptions[0],
          status: "closed",
          closure: "Explicitly excluded by the owner.",
        },
      ],
    },
  };
  await mount(closed);
  assert.equal(
    await page
      .getByRole("button", { name: "Review I-004: Excluded", exact: true })
      .count(),
    1,
  );
  assert.equal(await page.locator(".twu-status--held").count(), 0);
  checks += 2;
  const empty = {
    ...january,
    review: { accepted: [], exceptions: [], duplicates: [] },
    questions: [
      {
        id: "imported-question",
        text: "Unrelated imported question",
        assignee: "Owner",
        status: "open",
        sources: [],
        period: "2026-01",
        workbook: "imported",
      },
    ],
  };
  await mount(empty);
  assert.ok(
    await page
      .getByText("No new source records to review", { exact: true })
      .isVisible(),
  );
  assert.equal(await page.locator(".twu-count").innerText(), "0");
  await page.getByRole("button", { name: "Open review", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.updatesQA.events), [
    { type: "review", filter: "ready" },
  ]);
  checks += 3;
  await capture("empty");
  await mount({ ...january, reports: [{ period: january.period }] });
  assert.equal(await page.locator(".t-workbook-updates").count(), 0);
  await mount(january, { projectId: "not-a-project" });
  assert.equal(await page.locator(".t-workbook-updates").count(), 0);
  checks += 2;
  assert.deepEqual(errors, []);
  console.log(
    `WorkbookUpdates: ${checks} checks passed, no database writes or model calls. Screenshots: ${output.pathname}`,
  );
} finally {
  await browser.close();
}
