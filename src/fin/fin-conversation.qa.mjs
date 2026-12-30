// Isolated, fictional component fixtures. No business-data or model requests.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { newState, reconcile } from "../../server/domain.ts";
import { contrastIssues } from "../onboarding/qa/contrast.mjs";

const origin = process.env.TEND_QA_URL ?? "http://127.0.0.1:5177";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error("Use a local QA preview.");
const output = new URL("../../artifacts/fin-conversation/", import.meta.url);
await mkdir(output, { recursive: true });
const state = newState();
state.revision = 12;
state.rules.confirmed = true;
state.rules.owner = "Fictional owner";
const review = reconcile(state);
const data = {
  ...state,
  review,
  metrics: [],
  lineMetrics: [],
  lastImportAt: null,
  provider: { configured: true, model: "fictional QA provider, never called" },
  questions: [],
};
const answer = {
  scopeRunId: "qa-run",
  scopeWorkbook: "project",
  scopeReportId: null,
  scopeRevision: 12,
  mode: "deterministic",
  tokens: 0,
  summary:
    "The saved forecast follows the workbook's approved formula. Commitments and invoices remain separate from payments. Check the source references before approving a change.\n\nThis is fictional UI text, not an actual model result.",
  sources: ["AC!H9", "AC!D5"],
  questions: [],
  mappings: [],
  dashboard: { title: "Fictional cost overview", metrics: ["forecast"] },
  workbookMapping: null,
};
const events = [
  {
    name: "trace_dependencies",
    status: "completed",
    detail: "Fictional event: read the saved formula and its referenced cells.",
    sources: ["AC!H9"],
    at: "2026-01-30T12:00:00Z",
  },
  {
    name: "read_source_record",
    status: "completed",
    detail:
      "Fictional event: read the source record retained with this workbook.",
    sources: ["AC:C-100"],
    at: "2026-01-30T12:00:01Z",
  },
];
const run = {
  id: "qa-run",
  status: "completed",
  target: "project",
  base_revision: 12,
  events,
};
const submittedQuestion = {
  runId: "qa-run",
  question: "Explain the saved forecast and show its sources.",
};
const proposal = {
  id: "qa-proposal",
  kind: "formula",
  payload: { cell: "AC!H5", formula: "=MAX(D5,E5)+G5" },
  rationale:
    "Fictional proposal for testing approval controls. This does not describe a real saved change.",
  sources: ["AC!H5"],
  status: "pending",
  base_revision: 12,
};
const report = {
  id: "qa-report",
  period: "2025-12",
  revision: 5,
  owner: "Fictional report owner",
  rules: { ...data.rules, owner: "Fictional report owner" },
  metrics: [{ project: "AC" }],
  sourceRecords: data.review.accepted,
  excludedRecords: [],
  at: "2026-01-02T12:00:00Z",
  lastImportAt: null,
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [],
  consoleErrors = [],
  requests = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
await page.routeWebSocket(/.*/, (socket) => {
  const server = socket.connectToServer();
  server.onMessage((message) => {
    let type;
    try {
      type = JSON.parse(String(message)).type;
    } catch {
      /* Not a Vite message. */
    }
    if (type !== "update" && type !== "full-reload") socket.send(message);
  });
});
await page.route("**/src/main.tsx**", (route) =>
  route.fulfill({ contentType: "application/javascript", body: "" }),
);
await page.route("**/api/**", (route) => {
  requests.push(route.request().url());
  return route.abort();
});
await page.goto(origin);
await page.evaluate(async () => {
  await import("/src/style.css");
  const [{ default: React }, { default: ReactDOM }, { FinConversation }] =
    await Promise.all([
      import("/node_modules/.vite/deps/react.js"),
      import("/node_modules/.vite/deps/react-dom_client.js"),
      import("/src/fin/FinConversation.tsx"),
    ]);
  window.finConversationQA = {
    React,
    FinConversation,
    root: ReactDOM.createRoot(document.getElementById("root")),
    render: 0,
    calls: [],
  };
});
let checks = 0;
async function mount(props = {}) {
  const token = await page.evaluate(
    ({ data, props }) => {
      const q = window.finConversationQA;
      q.calls = [];
      q.render++;
      const call =
        (type) =>
        (...args) =>
          q.calls.push({ type, args });
      q.root.render(
        q.React.createElement(
          "main",
          {
            "data-render": q.render,
            style: {
              width: "min(380px, calc(100% - 24px))",
              height: "calc(100dvh - 48px)",
              maxHeight: "910px",
              margin: "24px auto",
              display: "flex",
              flexDirection: "column",
              border: "1px solid #e6e6e3",
              background: "#fff",
            },
          },
          q.React.createElement(
            "header",
            {
              style: {
                padding: "13px 20px",
                borderBottom: "1px solid #e8e8e6",
                fontSize: "12px",
                color: "#686d74",
              },
            },
            "Fin · Fictional UI fixture",
          ),
          q.React.createElement(q.FinConversation, {
            data,
            independent: false,
            projectId: "AC",
            report: null,
            run: null,
            answer: null,
            proposals: [],
            busy: false,
            starting: false,
            ...props,
            onPrompt: call("prompt"),
            onInspect: call("inspect"),
            onDecision: call("decision"),
            onDashboard: call("dashboard"),
            onBinding: call("binding"),
            onReview: call("review"),
            onRules: call("rules"),
            onCancel: call("cancel"),
          }),
          q.React.createElement(
            "footer",
            {
              style: {
                borderTop: "1px solid #e8e8e6",
                padding: "18px 20px",
                fontSize: "12px",
                color: "#686d74",
              },
            },
            "Composer supplied by workspace",
          ),
        ),
      );
      return q.render;
    },
    { data, props },
  );
  await page.locator(`[data-render="${token}"]`).waitFor();
}
const calls = () => page.evaluate(() => window.finConversationQA.calls);
async function capture(name, widths = [1440, 768, 390]) {
  await page.evaluate(() => document.activeElement?.blur());
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({
      path: new URL(`${name}-${width}.png`, output).pathname,
    });
    assert.deepEqual(
      await contrastIssues(page, ".t-fin-conversation"),
      [],
      `${name} contrast`,
    );
    assert.ok(
      await page
        .locator(".t-fin-conversation")
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      `${name} overflow`,
    );
    checks += 2;
  }
}
try {
  await mount({ selectionLabel: "AC!H5:H9" });
  await page.getByRole("button", { name: /Explain AC!H5:H9/ }).click();
  assert.equal((await calls()).length, 1);
  assert.equal((await calls())[0].type, "prompt");
  assert.match((await calls())[0].args[0], /AC!H5:H9/);
  assert.equal(await page.locator("textarea,input").count(), 0);
  checks += 4;
  await capture("idle-selection");
  await mount({ run, answer, submittedQuestion });
  assert.equal(
    await page.getByLabel("Your request").innerText(),
    submittedQuestion.question,
  );
  assert.equal(
    await page.locator(".t-fin-answer > p").innerText(),
    answer.summary,
  );
  assert.equal(
    await page
      .locator(".fc-answer")
      .evaluate((el) => getComputedStyle(el.querySelector("p")).fontSize),
    "14px",
  );
  await page.getByRole("button", { name: "AC!D5", exact: true }).click();
  await page
    .getByRole("button", { name: "Create this overview", exact: true })
    .click();
  assert.deepEqual(await calls(), [
    { type: "inspect", args: ["AC!D5"] },
    { type: "dashboard", args: [] },
  ]);
  checks += 4;
  await capture("answer");
  await page.locator(".fc-worklog summary").click();
  assert.equal(await page.locator(".fc-worklog li").count(), 2);
  assert.match(
    await page.locator(".fc-worklog").innerText(),
    /Recorded application events/,
  );
  checks += 2;
  await capture("work-record", [390]);
  await mount({ run, answer, submittedQuestion: null });
  assert.equal(await page.getByLabel("Your request").count(), 0);
  assert.equal(
    await page.locator(".fc-answer-label").innerText(),
    "Saved analysis",
  );
  checks += 2;
  await mount({
    run: { ...run, id: "new-run" },
    answer,
    submittedQuestion: {
      runId: "new-run",
      question: "Different actual request",
    },
  });
  assert.equal(await page.locator(".t-fin-answer").count(), 0);
  assert.equal(
    await page.getByLabel("Your request").innerText(),
    "Different actual request",
  );
  checks += 2;
  await mount({
    run,
    answer,
    submittedQuestion: { runId: "wrong-run", question: "Must not appear" },
  });
  assert.equal(
    await page.getByText("Must not appear", { exact: true }).count(),
    0,
  );
  checks++;
  await mount({
    run: { ...run, status: "running" },
    answer,
    submittedQuestion,
    busy: true,
  });
  assert.equal(await page.locator(".t-fin-answer").count(), 0);
  assert.equal(
    await page
      .getByRole("button", { name: "Stop request", exact: true })
      .isEnabled(),
    true,
  );
  await page.getByRole("button", { name: "Stop request", exact: true }).click();
  assert.deepEqual(await calls(), [{ type: "cancel", args: [] }]);
  checks += 3;
  await capture("running");
  await mount({ starting: true });
  assert.match(
    await page.getByRole("status").innerText(),
    /Starting your request/,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Stop request", exact: true })
      .count(),
    0,
  );
  checks += 2;
  await capture("starting", [390]);
  await mount({
    run: {
      ...run,
      status: "failed",
      error: "Fictional failure: the requested tool could not read a source.",
      events: [{ ...events[0], status: "failed" }],
    },
    submittedQuestion,
    answer,
  });
  assert.equal(await page.locator(".t-fin-answer").count(), 0);
  await page
    .getByRole("button", { name: "Use this request again", exact: true })
    .click();
  assert.deepEqual(await calls(), [
    { type: "prompt", args: [submittedQuestion.question] },
  ]);
  checks += 2;
  await capture("failed", [1440, 390]);
  await mount({
    run: { ...run, status: "cancelled", events: [] },
    submittedQuestion,
  });
  assert.match(await page.getByRole("status").innerText(), /Request stopped/);
  checks++;
  await capture("cancelled", [390]);
  await mount({ run, answer, submittedQuestion, proposals: [proposal] });
  await page
    .getByRole("button", { name: "Approve change", exact: true })
    .click();
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  assert.deepEqual(await calls(), [
    { type: "decision", args: ["qa-proposal", true] },
    { type: "decision", args: ["qa-proposal", false] },
  ]);
  checks++;
  await capture("proposal");
  await mount({
    run: { ...run, base_revision: 11 },
    answer: { ...answer, scopeRevision: 11 },
    proposals: [{ ...proposal, base_revision: 11 }],
  });
  assert.equal(await page.locator(".t-fin-answer").count(), 0);
  assert.equal(
    await page
      .getByRole("button", { name: "Approve change", exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await page.getByRole("button", { name: "AC!H5", exact: true }).isDisabled(),
    true,
  );
  await page.locator(".fc-worklog summary").click();
  assert.equal(
    await page.getByRole("button", { name: "AC!H9", exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await page.getByRole("button", { name: "Reject", exact: true }).isEnabled(),
    true,
  );
  checks += 5;
  await capture("stale", [390]);
  const independentData = {
    ...data,
    importedName: "Fictional unrelated workbook.xlsx",
    questions: [
      {
        id: "project-question",
        workbook: "project",
        status: "open",
        text: "Project-only question must not appear",
        assignee: "Fictional project owner",
      },
      {
        id: "imported-question",
        workbook: "imported",
        status: "open",
        text: "What does the independent workbook column mean?",
        assignee: "Fictional workbook owner",
      },
    ],
  };
  await mount({
    data: independentData,
    independent: true,
    run,
    answer,
    proposals: [proposal],
    selectionLabel: "Plan!D5",
  });
  assert.equal(
    await page.locator(".t-fin-answer,.fc-proposal,.fc-worklog").count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Create this overview", exact: true })
      .count(),
    0,
  );
  assert.equal(await page.getByLabel("Current review items").count(), 0);
  await page.getByRole("button", { name: /Confirm workbook meanings/ }).click();
  assert.deepEqual(await calls(), [{ type: "binding", args: [] }]);
  await page.locator(".fc-questions summary").click();
  assert.equal(
    await page
      .getByText("Project-only question must not appear", { exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .getByText("What does the independent workbook column mean?", {
        exact: true,
      })
      .count(),
    1,
  );
  checks += 6;
  await capture("independent", [1440, 390]);
  await mount({
    independent: true,
    run: { ...run, target: "imported" },
    answer: {
      ...answer,
      scopeWorkbook: "imported",
      workbookMapping: { qa: "fictional mapping presence only" },
    },
    submittedQuestion,
  });
  assert.equal(
    await page
      .getByRole("button", { name: "Create this overview", exact: true })
      .count(),
    0,
  );
  await page
    .getByRole("button", { name: "Review workbook mapping", exact: true })
    .click();
  assert.deepEqual(await calls(), [{ type: "binding", args: [] }]);
  checks += 2;
  await mount({
    report,
    run,
    answer,
    proposals: [proposal],
    submittedQuestion,
  });
  assert.equal(
    await page
      .locator(
        ".fc-user-message,.t-fin-answer,.fc-proposal,.fc-worklog,.fc-suggestions",
      )
      .count(),
    0,
  );
  assert.match(
    await page.getByLabel("Preserved report").innerText(),
    /December 2025/,
  );
  assert.match(
    await page.getByLabel("Preserved report").innerText(),
    /Fictional report owner/,
  );
  await page.getByRole("button", { name: /Included source records/ }).click();
  assert.deepEqual(await calls(), [{ type: "review", args: ["ready"] }]);
  checks += 4;
  await capture("snapshot");
  await mount({ data: { ...data, provider: { configured: false } } });
  assert.match(
    await page.locator(".fc-local-note").innerText(),
    /Natural-language interpretation needs a configured model provider/,
  );
  checks++;
  await capture("local", [390]);
  await mount({ data: { ...data, paused: true } });
  assert.equal(
    await page
      .getByRole("button", { name: /Explain the forecast/ })
      .isDisabled(),
    true,
  );
  checks++;
  await capture("paused", [390]);
  await mount({
    run,
    answer: {
      ...answer,
      summary: "Fictional long answer for responsive wrapping. ".repeat(26),
      sources: ["'Fictional long worksheet name with spaces'!H15:H300"],
    },
    submittedQuestion: {
      ...submittedQuestion,
      question:
        "Fictional long request, with <script>untrusted workbook content</script> treated only as text. ".repeat(
          10,
        ),
    },
  });
  assert.equal(await page.locator(".t-fin-conversation script").count(), 0);
  checks++;
  await capture("long-content", [1440, 390]);
  await mount({ selectionLabel: "AC!H9" });
  await page.getByRole("button", { name: /Explain AC!H9/ }).focus();
  await page.keyboard.press("Enter");
  assert.equal((await calls())[0].type, "prompt");
  assert.equal(
    await page
      .getByRole("button", { name: /Explain AC!H9/ })
      .evaluate((el) => getComputedStyle(el).outlineStyle),
    "solid",
  );
  checks += 2;
  await page.screenshot({
    path: new URL("keyboard-focus-390.png", output).pathname,
  });
  await page.keyboard.down("Enter");
  assert.equal(
    await page
      .getByRole("button", { name: /Explain AC!H9/ })
      .evaluate((el) => getComputedStyle(el).transform),
    "none",
  );
  await page.keyboard.up("Enter");
  checks++;
  await mount({
    data: { ...data, rules: { ...data.rules, confirmed: false } },
  });
  await page
    .getByRole("button", { name: /Confirm the workbook rules/ })
    .click();
  assert.deepEqual(await calls(), [{ type: "rules", args: [] }]);
  checks++;
  await mount({
    run,
    answer,
    submittedQuestion,
    proposals: [proposal],
    busy: true,
  });
  assert.equal(
    await page.getByRole("button", { name: "AC!D5", exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Approve change", exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Reject", exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Create this overview", exact: true })
      .isDisabled(),
    true,
  );
  checks += 4;
  await mount({ run: { ...run, id: "another-run" }, answer });
  assert.match(
    await page.getByRole("status").innerText(),
    /No current answer is available for this request/,
  );
  checks++;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mount({ run: { ...run, status: "running" } });
  assert.equal(
    await page
      .locator(".fc-spinner")
      .evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  checks++;
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await mount({ selectionLabel: "AC!H9" });
  const animations = await page.context().newCDPSession(page);
  await animations.send("Animation.enable");
  await animations.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  const suggestion = page.getByRole("button", { name: /Explain AC!H9/ });
  await suggestion.hover();
  await page.mouse.down();
  await page.waitForFunction(() => {
    const el = document.querySelector(".fc-suggestions button");
    return getComputedStyle(el).transform === "matrix(0.96, 0, 0, 0.96, 0, 0)";
  });
  await page.screenshot({
    path: new URL("pointer-press-10-percent-speed.png", output).pathname,
  });
  await page.mouse.up();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector(".fc-suggestions button"))
        .transform === "none",
  );
  await animations.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await animations.detach();
  checks += 2;
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(requests, []);
  checks += 3;
  console.log(
    `${checks} Fin conversation checks passed. No page errors, console errors, or API requests.`,
  );
} finally {
  await browser.close();
}
