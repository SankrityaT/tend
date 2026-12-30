/**
 * Two people in two browsers in one sheet at the same moment: each other's
 * cursor, typing at once, undo, a line that drops, an agent at work for the
 * other, and leaving. Both are made up and deleted at the end.
 *
 *   node scripts/check-live-ui.mjs http://127.0.0.1:5173 [folder for pictures]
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
/** Somebody's outline in somebody else's sheet, once it stops moving. */
const outline = (viewer, who) =>
  viewer.page.locator(`.others-box[data-person="${who.name}"]`);
const cell = (viewer, name) =>
  viewer.page
    .getByRole("gridcell", { name: new RegExp(`^${name}(,|$)`) })
    .first();
async function isOn(viewer, who, name) {
  let off;
  for (let i = 0; i < 40; i++) {
    const [box, at] = await Promise.all([
      outline(viewer, who)
        .last()
        .boundingBox({ timeout: 2000 })
        .catch(() => null),
      cell(viewer, name).boundingBox(),
    ]);
    off =
      box && at
        ? Math.max(Math.abs(box.x - at.x), Math.abs(box.y - at.y))
        : Infinity;
    if (off < 2) return;
    await viewer.page.waitForTimeout(100);
  }
  throw new Error(`${who.name} is ${off}px from ${name} for ${viewer.name}`);
}
const face = (viewer, who) =>
  viewer.page
    .getByRole("list", { name: "Here now" })
    .getByRole("button", { name: new RegExp(`^${who.name} is on`) });

const ana = await person("Ana Fictional"),
  ben = await person("Ben Fictional");
try {
  await ana.page.goto(`${base}/sign-up`);
  await signUp(ana);
  await button(ana, "Share").waitFor();
  await openSheet(ana);
  await type(ana, "A1", "Milk");
  await type(ana, "B1", "264");
  // Alone as well, what she types is kept with nobody pressing Save.
  await ana.page
    .getByRole("status")
    .getByText("Saved", { exact: true })
    .waitFor();
  assert.equal(await ana.page.getByText("Unsaved changes").count(), 0);
  await ana.page.reload();
  await ana.page.getByRole("gridcell", { name: /^A1, Milk/ }).waitFor();

  await button(ana, "Share").click();
  await button(ana, "Make a link").click();
  const link = await ana.page.getByLabel("Link to send").inputValue();
  await ben.page.goto(link);
  await signUp(ben);
  await button(ben, "Open it").click();
  // She sees him arrive without doing anything.
  await button(ana, /^Share\. 2 people/).waitFor();
  await ana.page.getByText("Here now").first().waitFor();
  await openSheet(ben);
  await openSheet(ana);

  // Each sees where the other is, and it follows.
  await address(ben).fill("C4");
  await address(ben).press("Enter");
  await isOn(ana, ben, "C4");
  await address(ana).fill("A2");
  await address(ana).press("Enter");
  await isOn(ben, ana, "A2");
  assert.equal(await outline(ana, ana).count(), 0, "not herself");
  await face(ana, ben).waitFor();
  await picture(ana, "1-both");
  const began = Date.now();
  await address(ben).fill("D6:E9");
  await address(ben).press("Enter");
  await isOn(ana, ben, "D6");
  console.log(
    `A move was seen in ${Date.now() - began} ms, typing it included.`,
  );
  await ana.page.waitForTimeout(200);
  const wide = await outline(ana, ben).boundingBox();
  const last = await cell(ana, "E9").boundingBox();
  assert.ok(Math.abs(wide.x + wide.width - last.x - last.width) < 2);
  assert.ok(Math.abs(wide.y + wide.height - last.y - last.height) < 2);

  // Typing says so, and what is typed is there without anybody saving.
  await address(ben).fill("C1");
  await address(ben).press("Enter");
  await ben.page.keyboard.type("Hillside");
  await ana.page.getByText("Ben Fictional is typing").waitFor();
  await picture(ana, "2-typing");
  const started = Date.now();
  await ben.page.keyboard.press("Enter");
  await cell(ana, "C1, Hillside").waitFor();
  console.log(`What he typed was in her sheet in ${Date.now() - started} ms.`);

  // Both at once: she has a cell open the whole time and loses nothing.
  await address(ana).fill("A5");
  await address(ana).press("Enter");
  await ana.page.keyboard.type("Half writ");
  await type(ben, "D1", "Weekly");
  await cell(ana, "D1, Weekly").waitFor({ timeout: 3000 });
  await ana.page.keyboard.type("ten");
  // A row goes in above her while she is still at it.
  await address(ben).fill("A3");
  await address(ben).press("Enter");
  await cell(ben, "A3").click({ button: "right" });
  await ben.page.getByRole("menuitem", { name: /^Insert row above/ }).click();
  await ben.page.waitForTimeout(500);
  assert.equal(
    await ana.page.getByLabel("Edit A5", { exact: true }).inputValue(),
    "Half written",
  );
  await ana.page.keyboard.press("Enter");
  await cell(ana, "A6, Half written").waitFor({ timeout: 5000 });
  await cell(ben, "A6, Half written").waitFor({ timeout: 5000 });
  assert.equal(await cell(ben, "A5, Half written").count(), 0);

  // In the same cell the later one stands, for both of them.
  await type(ana, "B8", "hers");
  await cell(ben, "B8, hers").waitFor();
  await type(ben, "B8", "his");
  await cell(ana, "B8, his").waitFor();
  // Hers is under his now, and undoing it would take his away.
  await ana.page.keyboard.press("Control+z");
  await ana.page.getByText(/Ben Fictional has changed that since/).waitFor();
  await ana.page.getByLabel("Dismiss spreadsheet message").click();
  // His own he can take back, and it is taken back for her too.
  await type(ben, "B9", "a slip");
  await cell(ana, "B9, a slip").waitFor();
  await ben.page.keyboard.press("Control+z");
  await cell(ana, "B9, a slip").waitFor({ state: "detached" });
  await cell(ana, "B8, his").waitFor();

  // Without a line he goes on typing, and it all goes in when it is back.
  await ben.page.context().setOffline(true);
  for (const [ref, text] of [
    ["C8", "no line"],
    ["C9", "still none"],
  ])
    await type(ben, ref, text);
  await ben.page.getByText("Not saved yet. Trying again…").waitFor();
  await picture(ben, "2-no-line");
  assert.equal(await cell(ana, "C8, no line").count(), 0);
  await type(ana, "D8", "meanwhile");
  await ben.page.context().setOffline(false);
  await cell(ana, "C9, still none").waitFor();
  await cell(ben, "D8, meanwhile").waitFor();
  await ben.page.getByText("Saved", { exact: true }).waitFor();

  // And it is really kept.
  await ana.page.reload();
  await cell(ana, "C9, still none").waitFor();
  await cell(ana, "A6, Half written").waitFor();
  await face(ana, ben).waitFor();

  // Going to where he is.
  await address(ben).fill("F40");
  await address(ben).press("Enter");
  await ana.page.waitForTimeout(400);
  await face(ana, ben).click();
  await isOn(ana, ben, "F40");
  assert.equal(await address(ana).inputValue(), "F40");
  await address(ben).fill("B3");
  await address(ben).press("Enter");
  await address(ana).fill("A1");
  await address(ana).press("Enter");

  // What he types changes what is in her sheet and not where she is in it: not
  // the sheet, the scroll or the keyboard, nor back to where she once went.
  await button(ana, "Add sheet").click();
  await ana.page.keyboard.press("Enter");
  await ana.page.getByRole("tab", { name: "Sheet2" }).waitFor();
  await type(ana, "A1", "Second");
  await ana.page.getByRole("columnheader", { name: /^A\b/ }).click({
    button: "right",
  });
  await ana.page
    .getByRole("menuitem", { name: "Freeze through column A" })
    .click();
  await address(ana).fill("B60");
  await address(ana).press("Enter");
  await ana.page.waitForTimeout(300);
  const grid = ana.page.getByRole("grid");
  await grid.evaluate((el) => (el.scrollTop += 200));
  const scrolled = await grid.evaluate((el) => el.scrollTop);
  assert.ok(scrolled > 700);
  await ben.page.getByRole("tab", { name: "Sheet2" }).waitFor();
  for (const [ref, text] of [
    ["E1", "Once"],
    ["E2", "Twice"],
  ]) {
    await type(ben, ref, text);
    await ana.page.waitForTimeout(400);
    assert.equal(
      await ana.page
        .getByRole("tab", { name: "Sheet2" })
        .getAttribute("aria-selected"),
      "true",
    );
    assert.equal(await grid.evaluate((el) => el.scrollTop), scrolled);
    assert.equal(await address(ana).inputValue(), "B60");
  }
  await ana.page.keyboard.press("ArrowDown");
  assert.equal(await address(ana).inputValue(), "B61");
  // In the column that stays put, he is on his row however far she scrolls.
  await ben.page.getByRole("tab", { name: "Sheet2" }).click();
  await address(ben).fill("A62");
  await address(ben).press("Enter");
  await isOn(ana, ben, "A62");
  await grid.evaluate((el) => (el.scrollTop -= 120));
  await isOn(ana, ben, "A62");
  await picture(ana, "3-frozen");
  for (const who of [ana, ben])
    await who.page.getByRole("tab", { name: "Sheet1" }).click();
  await address(ben).fill("B3");
  await address(ben).press("Enter");

  // An agent working for him stands there for her, by its name and his.
  const working = ana.page.getByText("Fin is working for Ben Fictional");
  const seen = working.first().waitFor({ state: "attached" });
  const answered = await ben.page.evaluate(async () => {
    const at = sessionStorage.getItem("tend:place"),
      headers = {
        "Content-Type": "application/json",
        "X-Tend-Client": "local-ui",
        "X-Tend-Workspace": at,
      };
    const { revision } = await (await fetch("/api/pulse", { headers })).json();
    const run = await fetch("/api/agent/runs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        revision,
        question: "Is this all right?",
        requestId: crypto.randomUUID(),
        target: "imported",
      }),
    });
    return run.status;
  });
  assert.equal(answered, 202);
  await seen;
  await picture(ana, "4-agent");
  await working.first().waitFor({ state: "detached" });

  // On a phone the faces still fit beside the name.
  await ana.page.setViewportSize({ width: 390, height: 780 });
  await face(ana, ben).waitFor();
  await picture(ana, "5-phone");
  assert.ok(
    await ana.page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await ana.page.setViewportSize({ width: 1440, height: 900 });

  // He shuts it, and is gone. He comes back, and is there once.
  await ben.page.goto("about:blank");
  await outline(ana, ben).waitFor({ state: "detached", timeout: 12_000 });
  await openSheet(ben);
  await face(ana, ben).waitFor();
  assert.equal(await outline(ana, ben).count(), 1);

  // Taken out, he is told at once and is gone from her sheet.
  await button(ana, /^Share\./).click();
  await picture(ana, "6-people");
  await button(ana, "Remove Ben Fictional").click();
  await button(ana, "Take them out").click();
  await ben.page.getByText(/You’re not in Ana Fictional’s workspace/).waitFor();
  await ana.page
    .getByRole("list", { name: "Here now" })
    .waitFor({ state: "detached" });
  assert.deepEqual(wrong, []);
  console.log("Two people in one sheet at once: all of it works.");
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
