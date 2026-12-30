/**
 * Two people and whose agents are whose: one brings an agent of their own and
 * opens it to the other, one is called with @, and a question asked for
 * oneself is seen by nobody else. Both are made up and deleted at the end.
 *
 *   node scripts/check-agents-ui.mjs http://127.0.0.1:5173 [folder for pictures]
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

const box = (who) => who.page.getByRole("textbox", { name: "Message" });
const offered = (who) =>
  who.page.getByRole("listbox", { name: "Agents and workbooks" });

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
  // Alone, there is nobody to keep a question from.
  assert.equal(await button(ana, "Only me").count(), 0);
  await button(ana, "Share").click();
  await button(ana, "Make a link").click();
  const link = await ana.page.getByLabel("Link to send").inputValue();
  await ben.page.goto(link);
  await signUp(ben);
  await button(ben, "Open it").click();
  await button(ana, /^Share\. 2 people/).waitFor();
  await openSheet(ben);
  await openSheet(ana);

  // Ben brings one of his own and lets the others here ask it.
  await button(ben, /^Agent: Fin/).click();
  await ben.page.getByRole("option", { name: /Create agent/ }).click();
  await ben.page
    .getByLabel("What should it do?")
    .fill("Checks what the milk and bread cost.");
  await ben.page.getByLabel("What’s it called?").fill("Mo");
  await ben.page.getByLabel(/Let other people here ask it too/).check();
  await ben.page.getByText("More choices").click();
  await ben.page
    .getByLabel("Rules to follow")
    .fill("Secret: the dairy gives Ben four percent.");
  await ben.page
    .getByLabel("A few words under its name")
    .fill("Milk and bread");
  await picture(ben, "1-new-agent");
  await button(ben, "Create agent").click();
  await ben.page.getByText("Mo is ready.").waitFor();
  await box(ben).fill("my agents");
  await box(ben).press("Enter");
  await ben.page.getByText("others here can ask it").waitFor();
  await picture(ben, "2-whose");

  // She is offered it by whose it is, and calls Fin with the keyboard.
  await box(ana).click();
  await ana.page.keyboard.type("@");
  await offered(ana).waitFor();
  await offered(ana)
    .getByRole("option", { name: /Ben Fictional’s Mo/ })
    .waitFor({ timeout: 25_000 });
  await picture(ana, "3-call");
  await ana.page.keyboard.type("fi");
  await ana.page.keyboard.press("Enter");
  assert.equal(await box(ana).inputValue(), "@Fin ");

  // Asked for herself.
  await button(ana, "Only me").click();
  await ana.page.getByText("Only you will see this and the answer.").waitFor();
  await ana.page.keyboard.press("End");
  await box(ana).click();
  await ana.page.keyboard.type("does the rent look right?");
  await picture(ana, "4-only-me");
  await ana.page.keyboard.press("Enter");
  const hers = ana.page.locator(".chat-turn", {
    hasText: "does the rent look right?",
  });
  await hers.getByText("Only you see this").waitFor();
  await hers.getByRole("article", { name: "Fin's reply" }).waitFor();
  await picture(ana, "5-answered");
  // Neither would keep it to herself.
  for (const name of ["Save as a routine", "Make this a dashboard"])
    assert.equal(await button(ana, name).count(), 0, name);

  // And one in front of everybody.
  await button(ana, "Only me").click();
  await box(ana).fill("@Fin is the milk right?");
  await box(ana).press("Enter");
  const open = ben.page.locator(".chat-turn", {
    hasText: "is the milk right?",
  });
  await open.waitFor();
  await open.getByText("Ana Fictional").waitFor();
  assert.equal(
    await ben.page.getByText("does the rent look right?").count(),
    0,
  );
  await ben.page.reload();
  await open.waitFor();
  assert.equal(
    await ben.page.getByText("does the rent look right?").count(),
    0,
  );
  await picture(ben, "6-his-side");

  // Somebody else's can be looked at and asked, and not looked into.
  await box(ana).fill("my agents");
  await box(ana).press("Enter");
  await ana.page.getByRole("button", { name: /Ben Fictional’s Mo/ }).click();
  await ana.page.getByText(/lets everybody here ask it/).waitFor();
  assert.equal(await ana.page.getByText("four percent").count(), 0);
  await picture(ana, "7-his-agent");
  await ana.page.keyboard.press("Escape");

  // It goes with him.
  await button(ana, /^Share\./).click();
  await button(ana, "Remove Ben Fictional").click();
  await button(ana, "Take them out").click();
  await ben.page.getByText(/You’re not in Ana Fictional’s workspace/).waitFor();
  await ana.page
    .getByRole("button", { name: /Ben Fictional’s Mo/ })
    .waitFor({ state: "detached", timeout: 25_000 });
  assert.deepEqual(wrong, []);
  console.log(
    "Whose agents are whose, and private is private: all of it works.",
  );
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
