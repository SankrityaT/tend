import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import pg from "pg";
const origin = (process.env.TEND_QA_ORIGIN ?? "http://127.0.0.1:4317").replace(
  /\/$/,
  "",
);
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname))
  throw new Error(
    "This capture script is restricted to a local fictional sample.",
  );
const directory = "artifacts/current";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch(),
  page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    baseURL: origin,
  });
const errors = [];
let sampleId,
  cleanupError,
  captures = 0;
page.on("pageerror", (error) => errors.push(error.message));
async function capture(name) {
  await page.screenshot({
    path: directory + "/" + name + ".png",
    fullPage: true,
    animations: "disabled",
  });
  captures++;
}
async function nav(name) {
  if (page.viewportSize().width < 760)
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
async function expandNav() {
  const expand = page.getByRole("button", {
    name: "Expand navigation",
    exact: true,
  });
  if (await expand.count()) await expand.click();
}
try {
  const prior = await (await page.request.get("/api/me")).json();
  if (prior?.test)
    throw new Error(
      "Capture requires real isolated sessions, not a workspace override.",
    );
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Explore a sample workbook", exact: true }),
  ).toBeVisible();
  await capture("01-welcome-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture("02-welcome-mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole("button", { name: "Explore a sample workbook", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Set up your monthly review" }),
  ).toBeVisible();
  sampleId = (await (await page.request.get("/api/me")).json()).user.id;
  await capture("03-confirm-meanings");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Accountable human").fill("Morgan · fictional owner");
  await capture("04-assign-responsibility");
  await page
    .getByRole("button", { name: "Confirm these rules", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("button", { name: "Open Fin", exact: true }).click();
  await capture("05-sheet-with-fin");
  await page
    .getByRole("button", { name: "Close context panel", exact: true })
    .click();
  await capture("06-sheet-focused");
  await nav("Overview");
  await expect(page.locator(".tv-forecast-value")).toHaveText("$680,000");
  await capture("07-january-overview");
  await page
    .getByRole("button", { name: "Review approval", exact: true })
    .click();
  await capture("08-approve-report");
  await page
    .getByRole("button", { name: "Approve report", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expandNav();
  await page
    .getByRole("complementary", { name: "Workspace navigation", exact: true })
    .getByRole("button", { name: "Add records", exact: true })
    .click();
  await capture("09-add-records");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^February 2026/ })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /^Needs attention/ }).click();
  await page
    .getByRole("button", { name: "Details for I-004", exact: true })
    .click();
  await capture("10-review-decision");
  await page
    .getByRole("button", { name: "Confirm vendor → code 200", exact: true })
    .click();
  await nav("Overview");
  await expect(page.locator(".tv-forecast-value")).toHaveText("$705,000");
  await capture("11-february-overview");
  if (process.env.TEND_CAPTURE_PDF === "true") {
    await mkdir("tmp/pdfs", { recursive: true });
    await page.pdf({
      path: "tmp/pdfs/tend-print-qa.pdf",
      format: "A4",
      printBackground: true,
      margin: { top: "12mm", right: "12mm", bottom: "12mm", left: "12mm" },
    });
  }
  await page
    .getByRole("button", { name: "View calculation", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "Source evidence", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Source evidence", exact: true }),
  ).toHaveAttribute("aria-busy", "false");
  await capture("12-source-evidence");
  await nav("Monthly review");
  await capture("13-monthly-review");
  await nav("History");
  await capture("14-history");
  for (const [width, height, label] of [
    [768, 1024, "tablet"],
    [390, 844, "mobile"],
  ]) {
    await page.setViewportSize({ width, height });
    await nav("Overview");
    await capture("15-overview-" + label);
    await nav("Monthly review");
    await capture("16-review-" + label);
    await nav("History");
    await capture("17-history-" + label);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav("Spreadsheet");
  await page.reload();
  await expect(page.getByRole("grid")).toBeVisible();
  await capture("18-returning-workbook");
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({
      origin,
      capture: "passed",
      fictional: true,
      screens: captures,
      browserErrors: 0,
      liveModelCalls: 0,
    }),
  );
} finally {
  try {
    if (sampleId) {
      const deleted = await page.request.post("/api/workspace/delete", {
        headers: { "X-Tend-Client": "local-ui", Origin: origin },
        data: { confirmation: "DELETE WORKSPACE" },
      });
      if (!deleted.ok()) {
        cleanupError = new Error("Fictional capture workspace cleanup failed.");
      } else {
        const db = new pg.Client({
          connectionString:
            process.env.DATABASE_URL ??
            "postgresql://tend@127.0.0.1:55439/tend",
        });
        await db.connect();
        try {
          await db.query("DELETE FROM tend_access WHERE user_id=$1", [
            sampleId,
          ]);
          await db.query(
            'DELETE FROM "user" WHERE id=$1 AND "isAnonymous"=true',
            [sampleId],
          );
        } finally {
          await db.end();
        }
      }
    }
  } catch (error) {
    cleanupError = error;
  } finally {
    await browser.close();
  }
}
if (cleanupError) throw cleanupError;
