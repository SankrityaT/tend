/**
 * A payment and an agent's work land in a sheet two people have open: both
 * see it at once and by whom, and neither loses their place, the cell they
 * have open or what they could take back. Both are made up and deleted at
 * the end, and so is the till.
 *
 *   node scripts/check-arrivals-ui.mjs http://127.0.0.1:5173 [folder for pictures]
 *
 * It needs a server with real accounts, so not one with TEND_WORKSPACE_ID,
 * and its API started with scripts/made-up-till.mjs in front. DATABASE_URL is
 * the database that server uses.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import pg from "pg";

const base = process.argv[2] ?? "http://127.0.0.1:5173",
  out = process.argv[3];
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.TEND_TEST_BROWSER || undefined,
});
const wrong = [];
async function person(name) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e) => wrong.push(`${name}: ${e.message}`));
  return {
    name,
    page,
    email: `qa-${randomUUID()}@example.invalid`,
    password: `${randomUUID()}-test`,
  };
}
const button = (who, name) =>
  who.page.getByRole("button", { name, exact: typeof name === "string" });
const picture = async (who, name) =>
  out && who.page.screenshot({ path: `${out}/${name}.png` });
const address = (who) =>
  who.page.getByLabel("Cell or range address", { exact: true });
async function signUp(who) {
  // The page puts the cursor in the first field once it is up, and would
  // take it out of another.
  await who.page.waitForLoadState("networkidle");
  await who.page.waitForFunction(
    () => document.activeElement?.tagName === "INPUT",
  );
  await who.page.getByLabel("Full name").fill(who.name);
  await who.page.getByLabel("Email", { exact: true }).fill(who.email);
  await who.page.getByLabel("Password", { exact: true }).fill(who.password);
  await button(who, "Create account").click();
}
async function openSheet(who) {
  await who.page.goto(`${base}/#sheet`);
  await who.page.reload();
  await address(who).waitFor();
}
async function type(who, ref, text) {
  await address(who).fill(ref);
  await address(who).press("Enter");
  await who.page.keyboard.type(text);
  await who.page.keyboard.press("Enter");
}
const cell = (viewer, name) =>
  viewer.page
    .getByRole("gridcell", {
      name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,|$)`),
    })
    .first();
const db = new pg.Client({
  connectionString:
    process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
});
await db.connect();
/** Asks the API as whoever has that page open. */
const ask = (who, path, body) =>
  who.page.evaluate(
    async ([path, body]) => {
      const at = sessionStorage.getItem("tend:place");
      const answer = await fetch("/api" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Tend-Client": "local-ui",
          ...(at ? { "X-Tend-Workspace": at } : {}),
        },
        body: body && JSON.stringify(body),
      });
      const said = await answer.json();
      if (!answer.ok) throw new Error(`${path}: ${said.error}`);
      return said;
    },
    [path, body],
  );
const landed = (viewer, name) =>
  viewer.page.locator(`.landed-box[data-landed="${name}"]`);
const tab = (who, name) => who.page.getByRole("tab", { name });

const ana = await person("Ana Fictional"),
  ben = await person("Ben Fictional");
try {
  await ana.page.goto(`${base}/sign-up`);
  await signUp(ana);
  await button(ana, "Share").click();
  await button(ana, "Make a link").click();
  const link = await ana.page.getByLabel("Link to send").inputValue();
  await ben.page.goto(link);
  await signUp(ben);
  await button(ben, "Open it").click();
  await button(ana, /^Share\. 2 people/).waitFor();
  await openSheet(ben);
  await openSheet(ana);
  await button(ana, /^Share\./).click();
  await ana.page.getByText("Here now").first().waitFor();
  await ana.page.keyboard.press("Escape");
  await type(ana, "A2", "Milk");
  await type(ana, "B2", "264");
  await type(ben, "A3", "Oat milk");
  await cell(ana, "A3, Oat milk").waitFor();
  // It isn't an empty sheet for either of them any more.
  for (const who of [ana, ben])
    await who.page
      .getByText("What should this sheet keep track of?")
      .waitFor({ state: "detached" });

  // The till's first payments make the sheet they go on, in both.
  const { connection } = await ask(ana, "/connections", {
    feed: "square",
    label: "Harbour till",
    credential: { token: "EAAAmadeup1234" },
    sheet: "Square",
    every: 0,
  });
  const pays = () => ask(ana, `/connections/${connection.id}/sync`, {});
  await pays();
  await tab(ben, "Square").waitFor();
  await tab(ana, "Square").click();
  await tab(ben, "Square").click();
  await cell(ben, "A4, 2026-12-03").waitFor();
  await landed(ana, "Harbour till").first().waitFor({ state: "detached" });

  // One more, while Ben has a cell open on the same sheet.
  await address(ben).fill("B9");
  await address(ben).press("Enter");
  await ben.page.keyboard.type("Ask about th");
  const started = Date.now();
  await pays();
  await Promise.all([
    landed(ana, "Harbour till").first().waitFor(),
    landed(ben, "Harbour till").first().waitFor(),
  ]);
  console.log(`A payment was in both sheets in ${Date.now() - started} ms.`);
  await cell(ana, "A5, 2026-12-04").waitFor();
  await cell(ben, "A5, 2026-12-04").waitFor();
  await picture(ana, "1-payment");
  await picture(ben, "2-payment-while-typing");
  // It is on the new row, and not somewhere near it.
  const box = await landed(ana, "Harbour till").first().boundingBox(),
    row = await cell(ana, "A5, 2026-12-04").boundingBox();
  assert.ok(Math.abs(box.y - row.y) < 2, `${box.y} is not ${row.y}`);
  await ben.page.keyboard.type("is");
  assert.equal(
    await ben.page.getByLabel("Edit B9", { exact: true }).inputValue(),
    "Ask about this",
  );
  await ben.page.keyboard.press("Enter");
  await cell(ana, "B9, Ask about this").waitFor();
  assert.equal(await tab(ben, "Square").getAttribute("aria-selected"), "true");
  await landed(ana, "Harbour till").first().waitFor({ state: "detached" });

  // An agent's work, once somebody says yes to it.
  await tab(ana, "Sheet1").click();
  await tab(ben, "Sheet1").click();
  const workspace = await ben.page.evaluate(() =>
      sessionStorage.getItem("tend:place"),
    ),
    state = await ask(ana, "/state"),
    [run, id] = [randomUUID(), randomUUID()];
  await db.query(
    "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question) VALUES($1,$2,$3,$4,'completed','imported','fin','A total?')",
    [run, workspace, randomUUID(), state.revision],
  );
  await db.query(
    "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,agent_id,base_edits) VALUES($1,$2,$3,$4,'edits',$5,'Made up for a check.','[]','fin',$6)",
    [
      id,
      workspace,
      run,
      state.revision,
      JSON.stringify({
        title: "A total",
        cells: 2,
        changes: [
          { cell: "Sheet1!A5", before: "", after: "Total" },
          { cell: "Sheet1!B5", before: "", after: "=SUM(B2:B4)" },
        ],
        fills: [],
        new_sheets: [],
      }),
      JSON.stringify(state.edits),
    ],
  );
  await ask(ana, `/proposals/${id}/decision`, {
    revision: state.revision,
    approve: true,
  });
  await landed(ben, "Fin").first().waitFor();
  await cell(ben, "B5, formula =SUM(B2:B4), 264").waitFor();
  await picture(ben, "3-agent");

  // All that has come in, and each still takes back their own.
  await ben.page.keyboard.press("Control+z");
  await ben.page.keyboard.press("Control+z");
  await cell(ana, "A3, Oat milk").waitFor({ state: "detached" });
  await cell(ana, "A5, Total").waitFor();
  await ana.page.keyboard.press("Control+z");
  await cell(ben, "B2, 264").waitFor({ state: "detached" });
  await cell(ben, "B5, formula =SUM(B2:B4), 0").waitFor();
  // And all of it is kept.
  await ana.page.waitForTimeout(3500);
  await ana.page.reload();
  await cell(ana, "A5, Total").waitFor();
  assert.equal(await cell(ana, "A3, Oat milk").count(), 0);
  await tab(ana, "Square").click();
  await cell(ana, "B9, Ask about this").waitFor({ state: "detached" });
  await cell(ana, "A5, 2026-12-04").waitFor();
  assert.deepEqual(wrong, []);
  console.log("What arrives, arrives in both sheets and takes nothing away.");
} catch (e) {
  await picture(ana, "stopped-ana").catch(() => {});
  await picture(ben, "stopped-ben").catch(() => {});
  throw e;
} finally {
  for (const who of [ana, ben]) {
    const status = await who.page
      .evaluate(
        async (password) =>
          (
            await fetch("/api/auth/delete-user", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password }),
            })
          ).status,
        who.password,
      )
      .catch(() => "no answer");
    if (status !== 200)
      console.error(`${who.name}'s made-up account is still there: ${status}`);
  }
  await db.end();
  await browser.close();
}
