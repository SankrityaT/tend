import { expect, test } from "@playwright/test";

/** The front page, as somebody who has never heard of Tend meets it. */
test("both ways of getting Tend are there to copy", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/welcome");
  await page
    .getByRole("navigation", { name: "On this page" })
    .getByRole("link", { name: "Questions" })
    .click();
  await expect(page.locator("#questions")).toBeInViewport();
  await page.getByRole("link", { name: "Get Tend", exact: true }).click();
  await expect(page.locator("#get")).toBeInViewport();
  const held = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await held()).toBe(
    "Set up Tend on my computer. It’s at https://github.com/SankrityaT/tend",
  );
  await page.getByRole("button", { name: "Type it yourself" }).click();
  // Only what was copied says so.
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  expect((await held()).replaceAll("\r", "")).toBe(
    "git clone https://github.com/SankrityaT/tend.git\ncd tend\nnpm install\nnpm start",
  );
});

test("nothing on the front page asks a server, or leads to an account", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api"))
      asked.push(request.url());
  });
  await page.goto("/welcome");
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
  const places = await page
    .locator("a")
    .evaluateAll((all) => all.map((one) => one.getAttribute("href")));
  // It stands alone on the web, where these are the only two places to go.
  expect(
    places.filter(
      (to) => !to?.startsWith("#") && !to?.startsWith("https://github.com/"),
    ),
  ).toEqual(["/privacy"]);
});

test("pressing a person or an account shows theirs, by keyboard too", async ({
  page,
}) => {
  await page.goto("/welcome");
  await page.getByRole("button", { name: /^B Ben/ }).click();
  await expect(page.locator("#together .lp-asked")).toHaveText(
    "@Dot what did the oven cost us?",
  );
  await page.getByRole("tab", { name: /^Square/ }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("tab", { name: /^QuickBooks/ })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Still owed");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("tabpanel")).toContainText("Gross");
});

test("on a phone nothing sticks out, and a press changes what is in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/welcome");
  const wide = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(wide).toBe(0);
  const bank = page.getByRole("tab", { name: "Your bank" });
  await bank.scrollIntoViewIfNeeded();
  await bank.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await bank.click();
  await expect(page.getByRole("cell", { name: "Pending" })).toBeInViewport();
});
