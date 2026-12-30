import { chromium, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import pg from "pg";

// The whole account journey on a real-auth server (no TEND_WORKSPACE_ID
// bypass): sign-up validation, a new account landing in an empty workbook,
// sign out, wrong password, duplicate sign-up, sign in back to the same
// workbook, password reset through the real reset link, an expired link,
// back/forward between the pages, and the sample's "make a real account"
// path. Accounts are fictional and removed afterwards. No model is called.
//
// Point TEND_AUTH_QA_ORIGIN at the app, e.g. http://127.0.0.1:5177 for dev.
const origin = (
  process.env.TEND_AUTH_QA_ORIGIN ||
  process.env.TEND_QA_ORIGIN ||
  "http://127.0.0.1:4317"
).replace(/\/$/, "");
const endpoint = new URL(origin);
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) &&
  !process.env.DATABASE_URL
)
  throw new Error(
    "Remote QA requires its matching DATABASE_URL for safe cleanup of the generated QA account.",
  );
const shots = process.env.TEND_AUTH_QA_SHOTS || "artifacts/auth";
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const db = new pg.Client({
  connectionString:
    process.env.DATABASE_URL || "postgresql://tend@127.0.0.1:55439/tend",
});
await db.connect();
const email = `qa-auth-${crypto.randomUUID().slice(0, 12)}@example.invalid`;
const password = `fictional qa phrase ${crypto.randomUUID().slice(0, 8)}`;
const newPassword = `fictional new phrase ${crypto.randomUUID().slice(0, 8)}`;
const users = new Set();
const errors = [];
const passed = [];
const step = (name) => passed.push(name);
function watch(page) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // Refused sign-ins (401) and duplicate sign-ups (422) are expected; the
    // browser logs those responses itself.
    if (m.type() === "error" && !/\b(401|422)\b/.test(m.text()))
      errors.push("console: " + m.text());
  });
  return page;
}
async function me(page) {
  return (await page.request.get(origin + "/api/me")).json();
}
// Waits for the page's own title; two titles never match at once.
const title = (page, text) =>
  expect(
    page.getByRole("heading", { level: 1, name: text, exact: true }),
  ).toBeVisible();
const noTitle = (page, text) =>
  expect(
    page.getByRole("heading", { level: 1, name: text, exact: true }),
  ).toHaveCount(0);
// Returning visits open the home desk for the owner's own workbook.
async function onOwnDesk(page) {
  await expect(
    page.getByRole("heading", { level: 1, name: "Untitled workbook" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page.getByText("Alder Court")).toHaveCount(0);
}

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = watch(await context.newPage());
  expect(
    await me(page),
    "Use a real-auth server without the TEND_WORKSPACE_ID bypass",
  ).toBeNull();

  // A first visit opens on sign up, at its own address.
  await page.goto(origin);
  await title(page, "Create your workspace");
  expect(new URL(page.url()).pathname).toBe("/sign-up");
  await expect(page.getByLabel("Full name")).toBeFocused();
  await page.screenshot({ path: `${shots}/sign-up-1440.png` });
  step("first visit opens /sign-up");

  // Validation happens on submit, next to each field, and focuses the first.
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await expect(page.getByText("Enter your email address.")).toBeVisible();
  await expect(page.getByText("Enter your password.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeFocused();
  await page.getByLabel("Full name").fill("Fictional QA owner");
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("That doesn't look like an email address."),
  ).toBeVisible();
  // Too short: the length rule itself turns red, with no second message.
  await expect(page.locator(".tend-sign-rule[data-failed]")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByText("Use at least 12 characters.")).toHaveCount(0);
  await page.screenshot({ path: `${shots}/sign-up-errors-1440.png` });
  step("field validation");

  // Show password, then create the account.
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await page.getByRole("button", { name: "Hide password" }).click();
  await page.getByRole("button", { name: "Create account" }).click();

  // A new account opens straight into an empty workbook: the first run.
  await expect(
    page.getByRole("heading", {
      name: "What should this sheet keep track of?",
    }),
  ).toBeVisible();
  const account = await me(page);
  users.add(account.user.id);
  expect(account.sample).toBe(false);
  expect(account.user.email).toBe(email);
  expect(new URL(page.url()).pathname).toBe("/");
  expect(page.url()).toContain("workbook=imported");
  const state = await (await page.request.get(origin + "/api/state")).json();
  expect(state.importedName).toBe("Untitled workbook");
  expect(state.independentOrigin).toBe("created");
  await expect(page.getByText("Alder Court")).toHaveCount(0);
  await page.screenshot({ path: `${shots}/new-account-first-run-1440.png` });
  step("new account lands in an empty workbook");

  // Signing in on an auth address while signed in goes to the workspace.
  await page.goto(origin + "/sign-in");
  await onOwnDesk(page);
  step("signed-in visit to /sign-in returns to the workspace");

  // Sign out from the account menu.
  await page.getByRole("button", { name: "Workspace account" }).first().click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await title(page, "Welcome back");
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  await expect(page.getByText("You're signed out.")).toBeVisible();
  expect(await me(page)).toBeNull();
  step("sign out lands on /sign-in with a note");

  // A wrong password says so, keeps the email and clears the password.
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("wrong password 123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "That email and password don't match",
  );
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(page.getByText("Enter your password.")).toHaveCount(0);
  await expect(page.getByText("You're signed out.")).toHaveCount(0);
  await page.screenshot({ path: `${shots}/sign-in-wrong-password-1440.png` });
  step("wrong password");

  // Signing up again with the same email offers sign in, email kept.
  await page.getByRole("button", { name: "Create an account" }).click();
  expect(new URL(page.url()).pathname).toBe("/sign-up");
  await page.getByLabel("Full name").fill("Fictional duplicate");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill("another fictional phrase");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "An account with this email already exists.",
  );
  await page.getByRole("button", { name: "Sign in instead" }).click();
  await title(page, "Welcome back");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  step("duplicate sign-up offers sign in");

  // Back and forward move between the pages.
  await page.goBack();
  await title(page, "Create your workspace");
  await page.goForward();
  await title(page, "Welcome back");
  step("back and forward");

  // Sign in returns to the same workbook, not the sample project.
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await onOwnDesk(page);
  expect((await me(page)).user.id).toBe(account.user.id);
  await page.screenshot({ path: `${shots}/returning-desk-1440.png` });
  step("sign in returns to the same empty workbook");

  // Password reset through the real link. This build has no email, so the
  // server prints the link; the check reads the same token from the database.
  const guest = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const reset = watch(await guest.newPage());
  await reset.goto(origin + "/sign-in");
  await reset.getByRole("button", { name: "Forgot password?" }).click();
  expect(new URL(reset.url()).pathname).toBe("/forgot-password");
  await title(reset, "Reset your password");
  await reset.getByLabel("Email").fill(email);
  await reset.getByRole("button", { name: "Send reset link" }).click();
  await title(reset, "Your reset link is ready");
  await reset.screenshot({ path: `${shots}/reset-sent-1440.png` });
  const { rows } = await db.query(
    `SELECT identifier FROM verification WHERE value=$1 AND identifier LIKE 'reset-password:%' ORDER BY "createdAt" DESC LIMIT 1`,
    [account.user.id],
  );
  const token = rows[0].identifier.slice("reset-password:".length);
  await reset.goto(
    `${origin}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent(origin + "/reset-password")}`,
  );
  await title(reset, "Choose a new password");
  expect(new URL(reset.url()).pathname).toBe("/reset-password");
  await reset.getByLabel("New password", { exact: true }).fill(newPassword);
  await reset.getByRole("button", { name: "Save new password" }).click();
  await title(reset, "Welcome back");
  await expect(
    reset.getByText("Password updated. Sign in with your new password."),
  ).toBeVisible();
  // The reset signed the other browser out.
  expect(await me(page)).toBeNull();
  // Sign in allows three attempts per ten seconds; start a fresh window.
  await reset.waitForTimeout(10500);
  await reset.getByLabel("Email").fill(email);
  await reset.getByLabel("Password", { exact: true }).fill(password);
  await reset.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(reset.getByRole("main").getByRole("alert")).toContainText(
    "don't match",
  );
  await reset.getByLabel("Password", { exact: true }).fill(newPassword);
  await reset.getByRole("button", { name: "Sign in", exact: true }).click();
  await onOwnDesk(reset);
  step("password reset through the link, old password refused");

  // A used link is refused with a way forward.
  await reset.goto(
    `${origin}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent(origin + "/reset-password")}`,
  );
  await title(reset, "This link has expired");
  await expect(
    reset.getByRole("button", { name: "Get a new link" }),
  ).toBeVisible();
  await reset.screenshot({ path: `${shots}/reset-expired-1440.png` });
  await guest.close();
  step("used reset link");

  // The sample: explore it, ask for a real account, go back, then sign up.
  const visitor = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const sample = watch(await visitor.newPage());
  await sample.goto(origin);
  await sample
    .getByRole("button", { name: "Explore a sample workbook" })
    .click();
  await noTitle(sample, "Create your workspace");
  const guestSession = await me(sample);
  users.add(guestSession.user.id);
  expect(guestSession.sample).toBe(true);
  await sample.evaluate(() => window.dispatchEvent(new Event("tend:auth")));
  await title(sample, "Create your workspace");
  await expect(sample.getByText("Your sample stays as it is.")).toBeVisible();
  await sample.getByRole("button", { name: "Back to the sample" }).click();
  await noTitle(sample, "Create your workspace");
  expect((await me(sample)).user.id).toBe(guestSession.user.id);
  await sample.evaluate(() => window.dispatchEvent(new Event("tend:auth")));
  const second = `qa-auth-${crypto.randomUUID().slice(0, 12)}@example.invalid`;
  await sample.getByLabel("Full name").fill("Fictional sample convert");
  await sample.getByLabel("Email").fill(second);
  await sample.getByLabel("Password", { exact: true }).fill(password);
  await sample.getByRole("button", { name: "Create account" }).click();
  await expect(
    sample.getByRole("heading", {
      name: "What should this sheet keep track of?",
    }),
  ).toBeVisible();
  const converted = await me(sample);
  users.add(converted.user.id);
  expect(converted.sample).toBe(false);
  expect(converted.user.id).not.toBe(guestSession.user.id);
  await visitor.close();
  step("sample to a real account");

  // Phone width: nothing scrolls sideways.
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const small = watch(await phone.newPage());
  await small.goto(origin + "/sign-in");
  await title(small, "Welcome back");
  expect(
    await small.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await small.screenshot({ path: `${shots}/sign-in-390.png`, fullPage: true });
  await phone.close();
  step("phone width");

  await context.close();
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({ origin, passed, browserErrors: errors.length }, null, 1),
  );
} catch (error) {
  console.log(JSON.stringify({ passed, errors }, null, 1));
  throw error;
} finally {
  try {
    for (const id of users) {
      await db.query("DELETE FROM tend_workspaces WHERE id=$1", ["ws-" + id]);
      await db.query("DELETE FROM tend_access WHERE user_id=$1", [id]);
      await db.query("DELETE FROM tend_user_memory WHERE user_id=$1", [id]);
      await db.query("DELETE FROM verification WHERE value=$1", [id]);
      await db.query('DELETE FROM "user" WHERE id=$1', [id]);
    }
  } finally {
    await db.end();
    await browser.close();
  }
}
