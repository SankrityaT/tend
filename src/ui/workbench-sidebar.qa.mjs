// Read-only, fictional UI fixtures. No workspace data or model calls.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { newState, reconcile } from "../../server/domain.ts";

// Tailwind4 keeps OKLCH colors in computed styles. Ask the browser to convert
// colors to sRGB instead of interpreting OKLCH coordinates as RGB channels.
async function contrastIssues(page, selector) {
  return page.evaluate((selector) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const colors = new Map();
    const parse = (value) => {
      if (colors.has(value)) return colors.get(value);
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const rgba = Array.from(context.getImageData(0, 0, 1, 1).data);
      rgba[3] /= 255;
      colors.set(value, rgba);
      return rgba;
    };
    const blend = (front, back) =>
      front
        .slice(0, 3)
        .map((value, index) => value * front[3] + back[index] * (1 - front[3]));
    const luminance = (value) =>
      value
        .slice(0, 3)
        .map((channel) => {
          channel /= 255;
          return channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
        })
        .reduce(
          (sum, channel, index) =>
            sum + channel * [0.2126, 0.7152, 0.0722][index],
          0,
        );
    const root = document.querySelector(selector),
      found = [];
    if (!root) return found;
    const check = (element, text, pseudo) => {
      if (
        element.closest(
          "svg,script,style,[disabled],[aria-disabled=true],[aria-hidden=true]",
        )
      )
        return;
      const box = element.getBoundingClientRect();
      if (
        !element.checkVisibility() ||
        !box.width ||
        !box.height ||
        box.bottom < 0 ||
        box.top > innerHeight ||
        box.right < 0 ||
        box.left > innerWidth
      )
        return;
      const css = getComputedStyle(element, pseudo);
      let background = [255, 255, 255];
      const parents = [];
      for (let node = element; node; node = node.parentElement)
        parents.push(node);
      for (const parent of parents.reverse())
        background = blend(
          parse(getComputedStyle(parent).backgroundColor),
          background,
        );
      const values = [
        luminance(blend(parse(css.color), background)),
        luminance(background),
      ].sort((a, b) => b - a);
      const ratio = (values[0] + 0.05) / (values[1] + 0.05),
        minimum =
          parseFloat(css.fontSize) >= 24 ||
          (parseFloat(css.fontSize) >= 18.66 && Number(css.fontWeight) >= 700)
            ? 3
            : 4.5;
      if (ratio < minimum)
        found.push({
          text: text.slice(0, 80),
          ratio: Number(ratio.toFixed(3)),
          minimum,
          color: css.color,
          size: css.fontSize,
          className: element.className,
          pseudo: pseudo ?? null,
        });
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode,
        text = node.textContent.trim();
      if (text && node.parentElement) check(node.parentElement, text);
    }
    for (const input of root.querySelectorAll(
      "input[placeholder],textarea[placeholder]",
    ))
      if (!input.value)
        check(input, input.getAttribute("placeholder"), "::placeholder");
    return found;
  }, selector);
}
const projectPath = fileURLToPath(new URL("../../", import.meta.url));
const componentPath = fileURLToPath(
  new URL("./WorkbenchSidebar.tsx", import.meta.url),
);
const output = new URL(
  "../../artifacts/workbench-sidebar-tailwind/",
  import.meta.url,
);
await mkdir(output, { recursive: true });
// Compile the installed Tailwind framework, not hand-written utility lookalikes.
// This in-memory harness works during the Vite-to-Next transition without exposing
// a QA page in the production app or writing a second set of UI source files.
const foundation = await readFile(
  new URL("../style.css", import.meta.url),
  "utf8",
);
const componentCSS = await readFile(
  new URL("./workbench-sidebar.css", import.meta.url),
  "utf8",
);
// The component's utilities read the project theme tokens (text-ink, bg-canvas,
// border-line, ...). Carry the @theme block from the Next entry stylesheet so
// this harness compiles the same utilities as the application.
const themeBlock =
  (
    await readFile(new URL("../app/globals.css", import.meta.url), "utf8")
  ).match(/@theme inline \{[^}]*\}/)?.[0] ?? "";
const css = await postcss([tailwind({ base: projectPath })]).process(
  `@import "tailwindcss" source(none);\n@source "${componentPath}";\n${themeBlock}\n@layer components {${foundation}}\n${componentCSS}`,
  { from: `${projectPath}/sidebar-qa.css` },
);
const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {WorkbenchSidebar} from ${JSON.stringify(componentPath)}; window.sidebarQA={React,WorkbenchSidebar,root:createRoot(document.getElementById('root')),token:0,calls:[]};`,
    resolveDir: projectPath,
    loader: "tsx",
  },
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  jsx: "automatic",
  loader: { ".css": "empty" },
  define: { "process.env.NODE_ENV": '"production"' },
});
const state = newState();
const data = {
  ...state,
  workbookName: "Fictional monthly costs.xlsx",
  importedWorkbook: "fictional-presence-flag-not-a-workbook",
  importedName: "Fictional estimates.csv",
  review: reconcile(state),
  metrics: [],
  lineMetrics: [],
  lastImportAt: null,
  provider: { configured: true },
};
const sheets = [
  { name: "Project costs", index: 0 },
  { name: "Source records", index: 1 },
  { name: "Budget assumptions", index: 2 },
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [],
  consoleErrors = [],
  requests = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
await page.route("**/api/**", (route) => {
  requests.push(route.request().url());
  return route.abort();
});
await page.setContent(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
);
await page.addStyleTag({ content: css.css });
await page.addScriptTag({ content: bundle.outputFiles[0].text });
let checks = 0;
async function mount(props = {}, width = 224) {
  const token = await page.evaluate(
    ({ data, sheets, props, width }) => {
      const q = window.sidebarQA;
      q.calls = [];
      q.token++;
      const call =
        (type) =>
        (...args) =>
          q.calls.push({ type, args });
      q.root.render(
        q.React.createElement(
          "main",
          {
            "data-token": q.token,
            style: {
              width: `${width}px`,
              height: "calc(100dvh - 60px)",
              margin: "35px auto 25px",
              position: "relative",
              border: "1px solid #e6e8e9",
            },
          },
          q.React.createElement(
            "span",
            {
              style: {
                position: "absolute",
                top: "-25px",
                fontSize: "12px",
                whiteSpace: "nowrap",
                color: "#656b72",
              },
            },
            "Fictional sidebar fixture",
          ),
          q.React.createElement(q.WorkbenchSidebar, {
            data,
            sheets,
            activeSheet: 0,
            route: { view: "sheet", project: "AC" },
            projectId: "AC",
            independent: false,
            reviewCount: 6,
            originalCount: 2,
            running: false,
            account: { name: "Fictional owner", sample: true, test: false },
            mobile: false,
            ...props,
            onCreateWorkbook:
              props.creation === false ? undefined : call("create"),
            onClose: call("close"),
            onNavigate: call("navigate"),
            onSelectSheet: call("sheet"),
            onOpenWorkbook: call("open"),
            onAddRecords: call("records"),
            onRules: call("rules"),
            onFin: call("fin"),
            onAccount: call("account"),
            onGuide: call("guide"),
            onSignOut: call("signout"),
            onPrivateWorkspace: call("private"),
          }),
        ),
      );
      return q.token;
    },
    { data, sheets, props, width },
  );
  await page.locator(`[data-token="${token}"]`).waitFor();
}
const calls = () => page.evaluate(() => window.sidebarQA.calls);
async function capture(name, width = 224, viewport = 1440, rowSize = "13px") {
  await page.setViewportSize({ width: viewport, height: 1000 });
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: new URL(`${name}-${viewport}-${width}.png`, output).pathname,
  });
  assert.deepEqual(
    await contrastIssues(page, ".wb-sidebar"),
    [],
    `${name} contrast`,
  );
  assert.ok(
    await page
      .locator(".wb-sidebar")
      .evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    `${name} overflow`,
  );
  assert.equal(
    await page
      .locator(".wb-tool-row")
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    rowSize,
  );
  checks += 3;
}
try {
  await mount();
  assert.equal(
    await page
      .getByRole("complementary", { name: "Workspace navigation" })
      .count(),
    1,
  );
  assert.equal(
    await page.getByRole("navigation", { name: "Workbooks and data" }).count(),
    1,
  );
  assert.equal(
    await page.locator(".t-sidebar,.t-sidebar-next,.t-nav").count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: /Open sheet / }).count(),
    3,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Open sheet Project costs", exact: true })
      .getAttribute("aria-current"),
    "page",
  );
  checks += 5;
  assert.equal(
    await page
      .locator(".wb-sidebar")
      .evaluate((el) => getComputedStyle(el).display),
    "flex",
  );
  assert.equal(
    await page
      .locator(".wb-sidebar")
      .evaluate((el) => getComputedStyle(el).fontSize),
    "13px",
  );
  assert.ok(
    await page
      .locator(".wb-file-row.is-open")
      .evaluate(
        (el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)",
      ),
  );
  assert.equal(
    await page
      .getByRole("button", { name: "New workbook", exact: true })
      .count(),
    1,
  );
  checks += 4;
  await capture("desktop");
  await mount({}, 200);
  await capture("narrow", 200, 768);
  await mount({ mobile: true }, 260);
  await capture("mobile", 260, 390, "15px");
  await mount();
  await page
    .getByRole("button", { name: "Open sheet Source records", exact: true })
    .click();
  assert.deepEqual(await calls(), [{ type: "sheet", args: [1] }]);
  checks++;
  await page
    .getByRole("button", {
      name: "Collapse Fictional monthly costs.xlsx",
      exact: true,
    })
    .click();
  assert.equal(
    await page.getByRole("button", { name: /Open sheet / }).count(),
    0,
  );
  checks++;
  await page
    .getByRole("button", {
      name: "Expand Fictional monthly costs.xlsx",
      exact: true,
    })
    .click();
  const search = page.getByRole("textbox", {
    name: "Find a workbook or sheet",
    exact: true,
  });
  await search.fill("assumptions");
  assert.equal(
    await page.getByRole("button", { name: /Open sheet / }).count(),
    1,
  );
  assert.equal(
    await page
      .getByRole("button", {
        name: "Open Fictional estimates.csv",
        exact: true,
      })
      .count(),
    0,
  );
  checks += 2;
  await capture("filtered");
  await search.fill("unmatched");
  assert.match(
    await page.getByRole("status").innerText(),
    /No workbooks or sheets match/,
  );
  checks++;
  await capture("empty");
  await page
    .getByRole("button", { name: "Clear workbook search", exact: true })
    .click();
  assert.equal(await search.inputValue(), "");
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    true,
  );
  checks += 2;
  await search.fill("estimates");
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  checks++;
  await mount();
  await page
    .getByRole("button", { name: "Open Fictional estimates.csv", exact: true })
    .click();
  assert.deepEqual((await calls())[0], {
    type: "navigate",
    args: [{ view: "sheet", independent: true, project: "AC" }],
  });
  checks++;
  await mount({
    independent: true,
    route: { view: "sheet", independent: true },
    sheets: [{ name: "Estimates", index: 4 }],
    activeSheet: 4,
  });
  assert.equal(
    await page
      .getByRole("button", { name: "Open sheet Estimates", exact: true })
      .count(),
    1,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Open sheet Project costs", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.getByText("Reporting for", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByText("Choose a project", { exact: true }).count(),
    1,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Rules & assumptions", exact: true })
      .count(),
    1,
  );
  checks += 5;
  await capture("independent");
  await page
    .getByRole("button", { name: "Choose project workbook", exact: true })
    .click();
  await page.getByRole("menuitem", { name: /Canal House/ }).click();
  assert.deepEqual((await calls()).at(-1), {
    type: "navigate",
    args: [{ view: "sheet", project: "CH" }],
  });
  checks++;
  await mount({
    route: { view: "overview", project: "AC", report: "saved-report" },
  });
  await page
    .getByRole("button", { name: "Source files 2", exact: true })
    .click();
  assert.deepEqual((await calls()).at(-1), {
    type: "navigate",
    args: [
      {
        view: "history",
        project: "AC",
        report: "saved-report",
        independent: false,
        tab: "sources",
        filter: undefined,
      },
    ],
  });
  assert.match(await page.locator(".wb-fin-entry").innerText(), /Snapshot/);
  assert.equal(
    await page
      .getByRole("button", { name: "Rules & assumptions", exact: true })
      .count(),
    1,
  );
  checks += 3;
  await mount({ route: { view: "history", tab: "sources", project: "AC" } });
  assert.equal(
    await page
      .getByRole("button", { name: "Source files 2", exact: true })
      .getAttribute("aria-current"),
    "page",
  );
  assert.equal(
    await page
      .getByRole("button", { name: /^Add records/ })
      .getAttribute("aria-current"),
    null,
  );
  checks += 2;
  await capture("sources-active");
  for (const [name, type] of [
    ["New workbook", "create"],
    ["Import workbook", "open"],
    [/^Add records/, "records"],
    ["Rules & assumptions", "rules"],
    [/^Agents/, "fin"],
    ["Help & supported files", "guide"],
  ]) {
    await mount();
    await page.getByRole("button", { name, exact: true }).click();
    assert.deepEqual(await calls(), [{ type, args: [] }]);
    checks++;
  }
  for (const [name, type] of [
    ["Workspace & privacy", "account"],
    ["Supported files", "guide"],
    ["Create a private workspace", "private"],
    ["Sign out", "signout"],
  ]) {
    await mount();
    await page
      .getByRole("button", { name: "Workspace account", exact: true })
      .click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    assert.deepEqual(await calls(), [{ type, args: [] }]);
    checks++;
  }
  await mount({
    account: { name: "Fictional private owner", sample: false, test: false },
  });
  await page
    .getByRole("button", { name: "Workspace account", exact: true })
    .click();
  assert.equal(
    await page
      .getByRole("menuitem", {
        name: "Create a private workspace",
        exact: true,
      })
      .count(),
    0,
  );
  checks++;
  await page.keyboard.press("End");
  assert.equal(
    await page
      .getByRole("menuitem", { name: "Sign out", exact: true })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await page.keyboard.press("Escape");
  assert.equal(
    await page
      .getByRole("button", { name: "Workspace account", exact: true })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  checks += 2;
  await mount({ mobile: true }, 260);
  await page
    .getByRole("button", { name: "Open sheet Source records", exact: true })
    .click();
  assert.deepEqual(await calls(), [
    { type: "sheet", args: [1] },
    { type: "close", args: [] },
  ]);
  checks++;
  await mount({ mobile: true }, 260);
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .click();
  assert.deepEqual(await calls(), [{ type: "close", args: [] }]);
  checks++;
  await mount({ running: true });
  assert.match(await page.locator(".wb-fin-entry").innerText(), /Working/);
  checks++;
  await mount({ data: { ...data, paused: true } });
  assert.match(await page.locator(".wb-fin-entry").innerText(), /Paused/);
  checks++;
  await mount({ data: { ...data, provider: { configured: false } } });
  assert.match(await page.locator(".wb-fin-entry").innerText(), /Local checks/);
  checks++;
  await mount({
    data: { ...data, workbookName: null, importedWorkbook: null },
    sheets: [],
    reviewCount: 0,
    originalCount: 0,
  });
  assert.equal(
    await page
      .getByRole("button", { name: "Open Project workbook", exact: true })
      .count(),
    1,
  );
  assert.equal(
    await page.getByRole("button", { name: /Open sheet / }).count(),
    0,
  );
  assert.equal(await page.locator(".wb-tool-row small").count(), 0);
  checks += 3;
  await capture("unnamed");
  await mount(
    {
      data: {
        ...data,
        workbookName:
          "Fictional very long workbook name that remains fully accessible with its original filename.xlsx",
      },
      sheets: Array.from({ length: 30 }, (_, index) => ({
        name: `Fictional worksheet ${index + 1} with a longer name`,
        index,
      })),
      account: {
        name: "Fictional owner with a very long full name",
        sample: false,
        test: true,
      },
    },
    200,
  );
  await capture("dense-long", 200, 768);
  await page.setViewportSize({ width: 390, height: 540 });
  await page
    .getByRole("button", { name: "Workspace account", exact: true })
    .click();
  const menuBox = await page
    .getByRole("menu", { name: "Workspace account", exact: true })
    .boundingBox();
  assert.ok(menuBox.y >= 0 && menuBox.y + menuBox.height <= 540);
  checks++;
  await page.screenshot({
    path: new URL("short-mobile-menu.png", output).pathname,
  });
  await page.keyboard.press("Escape");
  await mount({
    data: {
      ...data,
      projectWorkbookHidden: true,
      importedName: "Untitled workbook",
      independentOrigin: "created",
    },
    independent: true,
    route: { view: "sheet", independent: true },
    sheets: [{ name: "Sheet 1", index: 0 }],
    reviewCount: 0,
    originalCount: 0,
  });
  assert.equal(
    await page
      .getByRole("button", { name: "Open Untitled workbook", exact: true })
      .count(),
    1,
  );
  assert.equal(await page.locator(".wb-file-button").count(), 1);
  assert.equal(
    await page
      .getByRole("button", { name: "Choose project workbook", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .getByText("Fictional monthly costs.xlsx", { exact: true })
      .count(),
    0,
  );
  await page.getByRole("button", { name: "New workbook", exact: true }).click();
  assert.deepEqual(await calls(), [{ type: "create", args: [] }]);
  assert.equal(await page.locator(".wb-file-button").count(), 1);
  checks += 6;
  await capture("created-only", 224, 1440);
  await mount({ creation: false });
  assert.equal(
    await page
      .getByRole("button", { name: "New workbook", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Import workbook", exact: true })
      .count(),
    1,
  );
  checks += 2;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mount();
  await page
    .getByRole("button", { name: "Import workbook", exact: true })
    .focus();
  await page.keyboard.down("Enter");
  assert.equal(
    await page
      .getByRole("button", { name: "Import workbook", exact: true })
      .evaluate((el) => getComputedStyle(el).transform),
    "none",
  );
  await page.keyboard.up("Enter");
  assert.deepEqual(await calls(), [{ type: "open", args: [] }]);
  checks += 2;
  await page.screenshot({
    path: new URL("keyboard-focus.png", output).pathname,
  });
  await page.evaluate(() => document.activeElement?.blur());
  const animations = await page.context().newCDPSession(page);
  await animations.send("Animation.enable");
  await animations.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  await page
    .getByRole("button", { name: "Import workbook", exact: true })
    .hover();
  await page.mouse.down();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector(".wb-open-workbook"))
        .transform === "matrix(0.96, 0, 0, 0.96, 0, 0)",
  );
  await page.screenshot({
    path: new URL("pointer-press-10-percent-speed.png", output).pathname,
  });
  await page.mouse.up();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector(".wb-open-workbook"))
        .transform === "none",
  );
  await animations.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await animations.detach();
  checks += 2;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.down();
  assert.equal(
    await page
      .getByRole("button", { name: "Import workbook", exact: true })
      .evaluate((el) => getComputedStyle(el).transform),
    "none",
  );
  await page.mouse.up();
  checks++;
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(requests, []);
  checks += 3;
  console.log(
    `${checks} workbench sidebar checks passed. No page errors, console errors, or API requests.`,
  );
} finally {
  await browser.close();
}
