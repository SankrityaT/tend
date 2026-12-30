// Isolated, explicitly fictional presentation checks. No database or model calls.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { contrastIssues } from "../onboarding/qa/contrast.mjs";

const origin = process.env.TEND_QA_URL ?? "http://127.0.0.1:5177";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error("Use a local preview for component QA.");
const output = new URL("../../artifacts/evidence-studio/", import.meta.url);
await mkdir(output, { recursive: true });
const sourceId = "11111111-1111-4111-8111-111111111111";
const originalId = "22222222-2222-4222-8222-222222222222";
const source = {
  id: "I-QA-01",
  revision: 2,
  project: "QA",
  code: "100",
  vendor: "Fictional Riverworks",
  kind: "invoice",
  amount: 15250000,
  period: "2026-02",
  reference: "INV-QA-21",
  approved: true,
  attachment: "QA attachment reference only",
  source: "fictional-february-costs.csv",
  sourceId,
};
const details = {
  address: "QA!H9",
  period: "2026-02",
  revision: 12,
  owner: "Morgan, fictional owner",
  lastImport: "2026-02-28T16:30:00Z",
  originalId,
  cells: [
    { address: "QA!H9", formula: "=SUM(H5:H7)", value: "705,000.00" },
    { address: "QA!H5", formula: "=MAX(D5,E5)+G5", value: "150,000.00" },
    { address: "QA!D5", formula: "120000", value: "120,000.00" },
    { address: "QA!E5", formula: "25000", value: "25,000.00" },
    { address: "QA!G5", formula: "30000", value: "30,000.00" },
    { address: "QA!H6", formula: "=MAX(D6,E6)+G6", value: "400,000.00" },
    { address: "QA!D6", formula: "400000", value: "400,000.00" },
    { address: "QA!E6", formula: "0", value: "0.00" },
    { address: "QA!G6", formula: "0", value: "0.00" },
    { address: "QA!H7", formula: "=MAX(D7,E7)+G7", value: "155,000.00" },
  ],
  records: [
    source,
    {
      ...source,
      id: "I-QA-02",
      vendor: "Fictional Eastline Works",
      amount: null,
      approved: false,
      sourceId: undefined,
      attachment: "",
    },
  ],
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
// Keep Vite's connection healthy, but freeze loaded modules during this isolated
// fixture run if another agent saves a file. Application errors still fail QA.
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
  const [{ default: React }, { default: ReactDOM }, { EvidencePanel }] =
    await Promise.all([
      import("/node_modules/.vite/deps/react.js"),
      import("/node_modules/.vite/deps/react-dom_client.js"),
      import("/src/views/EvidencePanel.tsx"),
    ]);
  window.evidenceQA = {
    React,
    EvidencePanel,
    root: ReactDOM.createRoot(document.getElementById("root")),
    events: [],
    render: 0,
  };
});
let checks = 0;
async function mount(value = details, props = {}) {
  const token = await page.evaluate(
    ({ value, props }) => {
      const q = window.evidenceQA;
      q.events = [];
      q.render++;
      q.root.render(
        q.React.createElement(
          "main",
          {
            "data-qa-render": q.render,
            style: {
              width: "min(360px, calc(100% - 24px))",
              height: "calc(100dvh - 64px)",
              maxHeight: "920px",
              margin: "32px auto",
              border: "1px solid #e0e5dc",
              background: "#fff",
              position: "relative",
            },
          },
          q.React.createElement(
            "span",
            {
              style: {
                position: "absolute",
                top: "-25px",
                fontSize: "12px",
                color: "#626c65",
              },
            },
            "Fictional UI fixture · no live data",
          ),
          q.React.createElement(q.EvidencePanel, {
            details: value,
            ...props,
            onClose: () => q.events.push({ type: "close" }),
            onInspect: (address) => q.events.push({ type: "inspect", address }),
            onRetry: () => q.events.push({ type: "retry" }),
          }),
        ),
      );
      return q.render;
    },
    { value, props },
  );
  await page.locator(`[data-qa-render="${token}"]`).waitFor();
}
async function capture(name, widths = [1440, 768, 390]) {
  await page.evaluate(() => document.activeElement?.blur());
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    await page.screenshot({
      path: new URL(`${name}-${width}.png`, output).pathname,
    });
    assert.deepEqual(
      await contrastIssues(page, ".evidence-studio"),
      [],
      `${name} text contrast`,
    );
    const layout = await page.locator(".evidence-studio").evaluate((el) => ({
      width: el.clientWidth,
      scrollWidth: el.scrollWidth,
      viewport: innerWidth,
      page: document.documentElement.scrollWidth,
    }));
    assert.ok(
      layout.scrollWidth <= layout.width + 1 &&
        layout.page <= layout.viewport + 1,
      `${name} horizontal overflow`,
    );
    checks += 2;
  }
}
async function sourcesTab() {
  await page.getByRole("button", { name: /^Sources / }).click();
}
try {
  await mount();
  assert.equal(
    await page.getByRole("complementary", { name: "Source evidence" }).count(),
    1,
  );
  assert.equal(
    await page.locator(".tv-evidence-value").innerText(),
    "705,000.00",
  );
  assert.equal(
    await page.locator(".tv-formula-block code").innerText(),
    "=SUM(H5:H7)",
  );
  assert.equal(await page.locator(".tv-dependency").count(), 9);
  assert.match(
    await page.locator(".tv-evidence-scope").innerText(),
    /February 2026.*Version 12/s,
  );
  assert.match(
    await page.locator(".tv-evidence-responsibility").innerText(),
    /Morgan, fictional owner/,
  );
  assert.match(
    await page.locator(".tv-evidence-responsibility").innerText(),
    /Feb 28, 2026/,
  );
  checks += 7;
  await capture("calculation");
  await page
    .getByRole("button", { name: "Open in sheet", exact: true })
    .click();
  await page.getByRole("button", { name: "QA!D5", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.evidenceQA.events), [
    { type: "inspect", address: "QA!H9" },
    { type: "inspect", address: "QA!D5" },
  ]);
  checks++;
  await sourcesTab();
  assert.equal(await page.locator(".tv-evidence-records article").count(), 2);
  assert.match(
    await page.locator(".tv-evidence-records article").first().innerText(),
    /\$152,500\.00/,
  );
  assert.match(
    await page.locator(".tv-evidence-records article").last().innerText(),
    /Amount missing/,
  );
  assert.equal(
    await page
      .getByRole("link", { name: "fictional-february-costs.csv" })
      .getAttribute("href"),
    `/api/originals/${sourceId}`,
  );
  assert.equal(
    await page
      .getByRole("link", { name: "Download baseline original" })
      .getAttribute("href"),
    `/api/originals/${originalId}`,
  );
  assert.equal(
    await page
      .getByRole("textbox", { name: "Search evidence sources" })
      .count(),
    0,
  );
  checks += 6;
  await capture("source-receipts");
  const dense = {
    ...details,
    revision: 13,
    records: Array.from({ length: 61 }, (_, index) => ({
      ...source,
      id: `QA-${String(index + 1).padStart(3, "0")}`,
      vendor:
        index === 55
          ? "Fictional Needle Vendor"
          : `Fictional vendor ${index + 1}`,
    })),
  };
  await mount(dense);
  await sourcesTab();
  assert.equal(await page.locator(".tv-evidence-records article").count(), 25);
  assert.equal(
    await page
      .getByRole("button", { name: "Previous source page", exact: true })
      .isDisabled(),
    true,
  );
  checks += 2;
  await capture("dense-sources");
  await page
    .getByRole("button", { name: "Next source page", exact: true })
    .click();
  assert.equal(
    await page.locator(".te-record-id").first().innerText(),
    "QA-026",
  );
  await page
    .getByRole("button", { name: "Next source page", exact: true })
    .click();
  assert.equal(await page.locator(".tv-evidence-records article").count(), 11);
  assert.equal(
    await page
      .getByRole("button", { name: "Next source page", exact: true })
      .isDisabled(),
    true,
  );
  checks += 3;
  await page
    .getByRole("textbox", { name: "Search evidence sources" })
    .fill("needle");
  assert.equal(await page.locator(".tv-evidence-records article").count(), 1);
  assert.equal(await page.locator(".te-record-id").innerText(), "QA-056");
  assert.equal(await page.getByLabel("Evidence source pagination").count(), 0);
  checks += 3;
  await page
    .getByRole("textbox", { name: "Search evidence sources" })
    .fill("not-a-source");
  await page
    .getByRole("heading", { name: "No sources match this search" })
    .waitFor();
  await capture("empty-search", [390]);
  await page.getByRole("button", { name: "Clear evidence search" }).click();
  assert.equal(
    await page.locator(".te-record-id").first().innerText(),
    "QA-001",
  );
  checks++;
  const long = {
    ...details,
    revision: 14,
    owner:
      "Fictional accountable owner with a deliberately long full name and department",
    cells: [
      {
        address: "'Fictional detailed monthly operating model'!H9",
        formula:
          "=IFERROR(SUMIFS('Fictional source records'!$H$2:$H$2000,'Fictional source records'!$B$2:$B$2000,\"Reviewed\",'Fictional source records'!$C$2:$C$2000,\"QA\")+SUM('Fictional adjustment records'!D1:D40),\"Review needed\")",
        value: "705,000.00",
      },
      {
        address: "'Fictional source records with a long worksheet name'!H2000",
        formula: "=SUM(D2:D2000)",
        value: "100,000,000.00",
      },
    ],
    note: "Fictional fixture: this long formula tests wrapping only. No formula is being evaluated by this presentation harness.",
  };
  long.address = long.cells[0].address;
  await mount(long);
  assert.equal(
    await page.locator(".tv-formula-block code").innerText(),
    long.cells[0].formula,
  );
  checks++;
  await capture("long-formula");
  await mount({
    ...details,
    revision: 15,
    records: [
      {
        ...source,
        vendor:
          "Fictional supplier with a deliberately long business name and specialized project operating division",
        source: "fictional-long-unbroken-source-filename-".repeat(5) + ".csv",
        reference: "QA-reference-".repeat(6),
        attachment:
          "Fictional attachment reference with spaces and a long narrative describing the original entry, not an uploaded attachment or proof of approval.",
      },
    ],
  });
  await sourcesTab();
  await capture("long-source", [1440, 390]);
  await mount(dense);
  await sourcesTab();
  await page
    .getByRole("textbox", { name: "Search evidence sources" })
    .fill("needle");
  // The same cell in a new saved version must not retain the last version's search.
  await mount({ ...dense, revision: 16 });
  await page
    .getByRole("button", { name: /^Calculation /, pressed: true })
    .waitFor();
  await sourcesTab();
  assert.equal(
    await page
      .getByRole("textbox", { name: "Search evidence sources" })
      .inputValue(),
    "",
  );
  assert.equal(
    await page.locator(".te-record-id").first().innerText(),
    "QA-001",
  );
  checks += 2;
  await page
    .getByRole("region", { name: "Source receipts", exact: true })
    .focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => {
    const el = document.querySelector(".tv-evidence-content");
    return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  });
  assert.ok(
    await page
      .locator(".tv-evidence-content")
      .evaluate((el) => el.scrollTop > 0),
  );
  checks++;
  const independent = {
    ...details,
    independent: true,
    period: "1999-01",
    owner: "Inherited project owner must not appear",
    lastImport: null,
    cells: [{ address: "QA!H9", formula: "=1+2", value: "3" }],
    records: [],
  };
  await mount(independent);
  assert.match(
    await page.locator(".tv-evidence-identity").innerText(),
    /Independent workbook/,
  );
  assert.doesNotMatch(
    await page.locator(".evidence-studio").innerText(),
    /January 1999|Inherited project owner|Current draft|This is an input cell/,
  );
  assert.match(
    await page.locator(".tv-evidence-responsibility").innerText(),
    /Business meanings\s+Not confirmed/,
  );
  assert.match(
    await page.locator(".tv-evidence-responsibility").innerText(),
    /Last source import\s+Not recorded/,
  );
  assert.equal(
    await page
      .getByRole("link", { name: "Download original workbook" })
      .count(),
    1,
  );
  checks += 5;
  await capture("independent");
  await sourcesTab();
  await page
    .getByRole("heading", { name: "No linked source records" })
    .waitFor();
  checks++;
  await mount(details, { report: { id: "fictional-report" } });
  assert.equal(
    await page.locator(".te-snapshot-status").innerText(),
    "Approved snapshot",
  );
  checks++;
  await capture("approved-snapshot", [768]);
  await mount(null, { loading: true });
  assert.equal(
    await page.getByRole("status").innerText(),
    "Tracing the saved workbook\n\nReading the calculation and its source records.",
  );
  assert.equal(await page.locator(".tv-evidence-value").count(), 0);
  checks += 2;
  await capture("loading", [390]);
  await mount(details, {
    error: "The selected saved version could not be read. Try again.",
  });
  await page
    .getByRole("button", { name: "Retry evidence", exact: true })
    .click();
  assert.deepEqual(await page.evaluate(() => window.evidenceQA.events), [
    { type: "retry" },
  ]);
  assert.equal(await page.locator(".tv-evidence-value").count(), 0);
  checks += 2;
  await capture("error", [390]);
  await mount(null);
  await page.getByRole("heading", { name: "Inspect a number" }).waitFor();
  await capture("empty", [390]);
  await mount({ ...details, address: "I-QA-01", cells: [] });
  await page.locator(".tv-evidence-records article").first().waitFor();
  assert.equal(await page.locator(".tv-evidence-value").count(), 0);
  await page.getByRole("button", { name: /^Calculation / }).click();
  await page
    .getByRole("heading", { name: "This reference is a source record" })
    .waitFor();
  checks += 2;
  await mount(details, { embedded: true });
  assert.equal(
    await page
      .getByRole("button", { name: "Close evidence", exact: true })
      .count(),
    0,
  );
  checks++;
  await capture("embedded", [1440]);
  await page.setViewportSize({ width: 390, height: 540 });
  await page.locator(".evidence-studio").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  assert.equal(
    await page.locator(".tv-evidence-responsibility").isVisible(),
    true,
  );
  assert.ok(
    await page
      .locator(".evidence-studio")
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  );
  checks += 2;
  await page.screenshot({
    path: new URL("short-screen-390.png", output).pathname,
  });
  await page.setViewportSize({ width: 390, height: 1000 });
  await mount();
  await page
    .getByRole("button", { name: "Open in sheet", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.evidenceQA.events), [
    { type: "inspect", address: "QA!H9" },
  ]);
  assert.equal(
    await page
      .getByRole("button", { name: "Open in sheet", exact: true })
      .evaluate((el) => getComputedStyle(el).outlineStyle),
    "solid",
  );
  await page.screenshot({
    path: new URL("keyboard-focus-390.png", output).pathname,
  });
  checks += 2;
  await page
    .getByRole("button", { name: "Close evidence", exact: true })
    .click();
  assert.deepEqual(await page.evaluate(() => window.evidenceQA.events.at(-1)), {
    type: "close",
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(requests, []);
  checks += 4;
  console.log(
    `${checks} evidence studio checks passed. No page errors, no API requests.`,
  );
} finally {
  await browser.close();
}
