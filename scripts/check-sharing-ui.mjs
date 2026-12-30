/**
 * Two people in two browsers and one workspace: let in by a link, working,
 * let do less, and taken out. Both are made up and deleted at the end.
 *
 *   node scripts/check-sharing-ui.mjs http://127.0.0.1:5173 [folder for pictures]
 *
 * It needs a server with real accounts, so not one with TEND_WORKSPACE_ID.
 * TEND_TEST_BROWSER=chrome (or msedge) uses the browser already installed.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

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
  page.setDefaultTimeout(20_000);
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
/** Nobody presses Save: it is kept as it is typed. */
async function save(who) {
  await who.page
    .getByRole("status")
    .getByText("Saved", { exact: true })
    .waitFor();
}

const ana = await person("Ana Fictional"),
  ben = await person("Ben Fictional");
try {
  await ana.page.goto(`${base}/sign-up`);
  await signUp(ana);
  await button(ana, "Share").waitFor();
  await openSheet(ana);
  await type(ana, "A1", "Milk");
  await type(ana, "B1", "264");
  await save(ana);

  await button(ana, "Share").click();
  await button(ana, "Make a link").click();
  const link = await ana.page.getByLabel("Link to send").inputValue();
  assert.match(link, /\/#join=[\w-]{32}$/);
  await picture(ana, "1-link");

  await ben.page.goto(link);
  await ben.page.getByText("Ana Fictional has asked you").waitFor();
  await signUp(ben);
  await button(ben, "Open it").waitFor();
  await picture(ben, "2-join");
  await button(ben, "Open it").click();
  await button(ben, /^Share\. 2 people/).waitFor();

  // He changes it, and asks Fin about it.
  await openSheet(ben);
  await type(ben, "C1", "Hillside");
  // With others in it there is nothing to save: it goes as it is typed.
  await ana.page.getByRole("gridcell", { name: /^C1, Hillside/ }).waitFor();
  const box = ben.page.locator(".chat-composer textarea").first();
  await box.fill("Is this sheet all right?");
  await box.press("Enter");
  await ben.page
    .getByText(/Worked for|\d+ steps/)
    .first()
    .waitFor();

  // She sees both, with his name on them.
  await ana.page.reload();
  await button(ana, /^Share\. 2 people/).waitFor();
  const asked = ana.page.locator(".chat-ask-who").first();
  await asked.waitFor();
  assert.match(await asked.innerText(), /Ben Fictional/);
  await asked.scrollIntoViewIfNeeded();
  await picture(ana, "3-asked");
  await button(ana, "Workbook actions").click();
  await ana.page.getByText("Earlier versions").click();
  await ana.page.getByText(/^Ben Fictional, /).waitFor();
  await picture(ana, "4-versions");

  // Let only look, and he can.
  await button(ana, /^Share\./).click();
  await ana.page.getByLabel("What Ben Fictional can do").click();
  await Promise.all([
    ana.page.waitForResponse((r) => /\/api\/people\/./.test(r.url())),
    ana.page.getByRole("option", { name: /Can look/ }).click(),
  ]);
  await ben.page.reload();
  await address(ben).waitFor();
  await type(ben, "A1", "Written over");
  await ben.page.getByText("You can look at this but not change it").waitFor();
  assert.equal(await button(ben, "New workbook").count(), 0);
  for (const name of ["Make this a dashboard", "Save as a routine"])
    assert.equal(await button(ben, name).count(), 0, name);
  await picture(ben, "5-looking");

  // Taken out with it open in front of him, he is told, and has his own.
  await button(ana, "Remove Ben Fictional").click();
  await button(ana, "Take them out").click();
  await button(ana, "Share").waitFor();
  await button(ben, /^Share/).click();
  await ben.page.getByText(/You’re not in Ana Fictional’s workspace/).waitFor();
  await picture(ben, "6-out");
  await button(ben, "Go to my own workspace").click();
  await button(ben, "Share").waitFor();
  assert.deepEqual(wrong, []);
  console.log("Two people in one workspace: all of it works.");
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
  await browser.close();
}
