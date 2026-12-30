/**
 * Connecting QuickBooks the way somebody new would: press Connect an account, press
 * it, sign in on their page, and find the invoices in a sheet of their own.
 * Then one is paid, and the sheet says so. Composio and QuickBooks are both
 * made up here and nothing goes out; what they answer is in
 * tests/quickbooks-fixture.ts.
 *
 *   node --import tsx scripts/check-quickbooks-ui.mjs http://127.0.0.1:5173 [folder for pictures]
 *
 * The API it talks to has to be started with COMPOSIO_API_KEY=ak_madeup and
 * COMPOSIO_BASE_URL=http://127.0.0.1:4399, and with real accounts, so without
 * TEND_WORKSPACE_ID.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { harbour } from "../tests/quickbooks-fixture.ts";

const base = process.argv[2] ?? "http://127.0.0.1:5173",
  out = process.argv[3];
if (out) mkdirSync(out, { recursive: true });
const books = harbour();
let allowed = false,
  ended = false;
const composio = createServer((req, res) => {
  let text = "";
  req.on("data", (part) => (text += part));
  req.on("end", () => {
    const body = text ? JSON.parse(text) : null,
      say = (value, status = 200) =>
        res
          .writeHead(status, { "Content-Type": "application/json" })
          .end(JSON.stringify(value));
    if (req.headers["x-api-key"] !== "ak_madeup") return say({}, 401);
    if (req.url.includes("/auth_configs"))
      return say(
        req.method === "POST" ? { auth_config: { id: "ac_1" } } : { items: [] },
      );
    if (req.url.endsWith("/connected_accounts/link"))
      return say({
        redirect_url: "https://connect.composio.dev/link/made-up",
        connected_account_id: "ca_1",
      });
    if (req.url.endsWith("/tools/execute/proxy")) {
      assert.equal(body.method, "GET");
      const to = new URL(body.endpoint);
      for (const one of body.parameters)
        if (one.type === "query") to.searchParams.set(one.name, one.value);
      const { status, body: data } = books.answer(to.toString());
      return say({ status, data, headers: {} });
    }
    if (req.method === "DELETE") ended = true;
    say({
      status: allowed ? "ACTIVE" : "INITIATED",
      state: { val: { realmId: books.company } },
    });
  });
});
await new Promise((up) => composio.listen(4399, "127.0.0.1", up));

const browser = await chromium.launch({
  channel: process.env.TEND_TEST_BROWSER || undefined,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
// Their page, as far as this goes. Nothing is asked of the real one.
await context.route("https://connect.composio.dev/**", (route) =>
  route.fulfill({ contentType: "text/html", body: "<h1>Allow?</h1>" }),
);
const page = await context.newPage();
page.setDefaultTimeout(12_000);
const wrong = [],
  password = `${randomUUID()}-test`;
page.on("pageerror", (e) => wrong.push(e.message));
const picture = async (name) =>
  out && page.screenshot({ path: `${out}/${name}.png` });
const cell = (name) =>
  page.getByRole("gridcell", { name: new RegExp(`^${name}(,|$)`) }).first();
try {
  await page.goto(`${base}/sign-up`);
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await page.getByLabel("Full name").fill("Ana Fictional");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`qa-${randomUUID()}@example.invalid`);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Share" }).waitFor();
  await page.goto(`${base}/#home`);
  const start = page.getByRole("region", { name: "Start this workbook" });
  await start.waitFor();
  await picture("0-new");
  await start.getByRole("button", { name: /^Connect an account/ }).click();
  const accounts = page.getByRole("region", { name: "Connections" });
  const offer = accounts.getByRole("button", { name: /^QuickBooks/ });
  await offer.scrollIntoViewIfNeeded();
  await picture("1-offered");
  await offer.click();
  const dialog = page.getByRole("dialog", { name: "Connect QuickBooks" });
  await dialog.getByText(/no permission to only look/).waitFor();
  assert.equal(await dialog.getByText("Use a key instead").count(), 0);
  await picture("2-connect");
  const popup = context.waitForEvent("page");
  await dialog.getByRole("button", { name: "Connect with QuickBooks" }).click();
  await (await popup).close();
  await dialog.getByText(/Finish signing in/).waitFor();
  allowed = true;
  await dialog.waitFor({ state: "detached" });
  await accounts.getByText("Harbour Coffee").waitFor();
  // Its turn comes with the clock. Asked for, it goes now.
  await accounts.getByRole("button", { name: "Bring in now" }).click();
  await accounts
    .getByText(/Brought in 9 new|records from the last/)
    .first()
    .waitFor();
  await picture("3-connected");

  await page.goto(`${base}/#sheet`);
  await page.getByRole("tab", { name: "QuickBooks" }).click();
  await cell("C2").waitFor();
  await picture("4-sheet");
  const shown = await page
    .getByRole("gridcell", { name: /^E\d+, / })
    .allTextContents();
  assert.ok(shown.includes("180.00"), shown.join(" "));

  // The hotel pays the rest.
  books.put("Invoice", "101", 0, { Balance: 0 });
  const did = await page.evaluate(async () => {
    const headers = {
        "Content-Type": "application/json",
        "X-Tend-Client": "local-ui",
      },
      { connections } = await (await fetch("/api/connections")).json();
    const answer = await fetch(`/api/connections/${connections[0].id}/sync`, {
      method: "POST",
      headers,
      body: "{}",
    });
    return (await answer.json()).outcome;
  });
  assert.deepEqual([did.added, did.changed], [0, 1]);
  await page.reload();
  await page.getByRole("tab", { name: "QuickBooks" }).click();
  await page.getByText("Part paid").waitFor({ state: "detached" });

  // Disconnected, their end is told as well, and the rows stay.
  const removed = await page.evaluate(async () => {
    const { connections } = await (await fetch("/api/connections")).json();
    return (
      await fetch(`/api/connections/${connections[0].id}/remove`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Tend-Client": "local-ui",
        },
        body: "{}",
      })
    ).status;
  });
  assert.equal(removed, 200);
  assert.ok(ended);
  await cell("C2").waitFor();
  assert.deepEqual(wrong, []);
  console.log("QuickBooks connects, fills its sheet and keeps it up to date.");
} catch (e) {
  await picture("stopped").catch(() => {});
  throw e;
} finally {
  const status = await page
    .evaluate(
      async (password) =>
        (
          await fetch("/api/auth/delete-user", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password }),
          })
        ).status,
      password,
    )
    .catch(() => "no answer");
  if (status !== 200)
    console.error(`The made-up account is still there: ${status}`);
  await browser.close();
  composio.close();
}
