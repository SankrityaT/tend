/**
 * The landing page's hero, recorded from the running app rather than
 * mocked up: a still and a short silent loop of the real Alder Court
 * sample being reviewed and approved.
 *
 * The still is the video's own first frame, so the swap from poster to
 * video on the page cannot jump. Everything on screen is a real
 * interaction with a real workspace; a beat that cannot be done for real
 * is cut rather than faked.
 *
 * Run the app first, then: npx tsx scripts/hero.ts
 *   PORT=4318 TEND_WORKSPACE_ID=hero OPENAI_API_KEY= npm run server
 *   TEND_UI_PORT=5174 TEND_API_PORT=4318 npm run dev:web
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const origin = process.env.HERO_ORIGIN ?? "http://127.0.0.1:5174";
const out = "public/product";
const work = "tmp/hero";
/** The hero card is 1.6:1. Changing it moves the whole composition. */
const VIEW = { width: 1680, height: 1050 };
const WIDE = 2048;

const beat = (
  page: { waitForTimeout: (ms: number) => Promise<void> },
  ms: number,
) => page.waitForTimeout(ms);

mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });
rmSync(join(work, "raw"), { recursive: true, force: true });

const browser = await chromium.launch();
// Recording starts with the context, so the setup at the front is trimmed
// by how long it took to get to the first beat.
const recordingFrom = Date.now();
const context = await browser.newContext({
  viewport: VIEW,
  deviceScaleFactor: 2,
  colorScheme: "light",
  reducedMotion: "no-preference",
  // Playwright writes video in CSS pixels, so the canvas is the viewport
  // itself; the width the page wants is reached when it is encoded.
  recordVideo: { dir: join(work, "raw"), size: VIEW },
});
// The workbook navigator and the agents are what the place is, so the
// sidebar is open, as it now is by default on a screen this wide.
await context.addInitScript(() => localStorage.setItem("tend:nav", "open"));
const page = await context.newPage();

// A fresh workspace every time, so the recording is the same recording.
await page.goto(origin + "/");
await page.request
  .post(origin + "/api/workspace/delete", {
    headers: { "X-Tend-Client": "local-ui" },
    data: { confirmation: "DELETE WORKSPACE" },
  })
  .catch(() => {});
await page.goto(origin + "/");

// Setup, which is trimmed off the front: the hero starts at the workbook.
const setup = page.getByRole("dialog", {
  name: "Set up your monthly review",
  exact: true,
});
await setup.waitFor({ timeout: 30000 });
await setup.getByRole("button", { name: "Continue", exact: true }).click();
await beat(page, 400);
await setup.getByLabel("Accountable human").fill("Morgan Reyes");
await setup
  .getByRole("button", { name: "Confirm these rules", exact: true })
  .click();
await setup.waitFor({ state: "detached", timeout: 30000 });
// Fin's own check of the saved numbers, which is what fills the card.
await page
  .getByText(/changes waiting for your approval/)
  .waitFor({ timeout: 60000 });
for (const notice of await page.getByRole("button", { name: /^Dismiss/ }).all())
  await notice.click().catch(() => {});
await beat(page, 1200);
const started = Date.now();

// 1. The opening frame, which is also the still.
await beat(page, 1200);

// 2. Both agents, with their faces and what each one does.
await page.getByRole("button", { name: /^Fin/ }).first().click();
await beat(page, 1600);
await page.keyboard.press("Escape");
await beat(page, 600);

// 3. The six changes Fin is proposing, with vendor, code and amount.
await page.getByRole("button", { name: "Monthly review", exact: true }).click();
await page.getByText("Ready to include").waitFor({ timeout: 20000 });
await beat(page, 2000);

// 4. One change opened against the source it came from. The longest beat:
//    this is the whole argument.
await page
  .getByRole("button", { name: /^C-300/ })
  .first()
  .click();
await beat(page, 3000);
await page.keyboard.press("Escape");
await beat(page, 700);

// 5. Approved, and the totals move.
await page
  .getByRole("button", { name: "Review approval", exact: true })
  .click();
await beat(page, 1500);
const approve = page.getByRole("button", { name: /^Approve/ }).first();
if (await approve.isVisible().catch(() => false)) {
  await approve.click();
  await beat(page, 2300);
}

// 6. The report those changes made: the cost table, the forecast against
//    the approved budget, and the name of whoever is answerable for it.
await page.getByRole("button", { name: "Overview", exact: true }).click();
await beat(page, 2600);

// 7. Back where it started, for the loop.
await page.getByRole("button", { name: "Home", exact: true }).click();
await beat(page, 1500);
const seconds = (Date.now() - started) / 1000;

await context.close();
await browser.close();

const raw = readdirSync(join(work, "raw")).find((name) =>
  name.endsWith(".webm"),
);
if (!raw) throw new Error("Playwright wrote no video.");
const source = join(work, "raw", raw);
// The front of the recording is the setup, which is not part of the hero.
const cut = ((started - recordingFrom) / 1000).toFixed(2);

const common = [
  "-y",
  "-ss",
  cut,
  "-i",
  source,
  "-an",
  "-vf",
  `scale=${WIDE}:-2:flags=lanczos,fps=30`,
  "-movflags",
  "+faststart",
];
const mp4 = join(out, "hero.mp4");
execFileSync("ffmpeg", [
  ...common,
  "-c:v",
  "libx264",
  "-profile:v",
  "high",
  "-crf",
  "26",
  "-preset",
  "slow",
  "-pix_fmt",
  "yuv420p",
  mp4,
]);
const webm = join(out, "hero.webm");
execFileSync("ffmpeg", [
  ...common,
  "-c:v",
  "libvpx-vp9",
  "-crf",
  "34",
  "-b:v",
  "0",
  "-row-mt",
  "1",
  webm,
]);
// The still is the video's own first frame, so the swap cannot jump.
const still = join(out, "hero-still.png");
execFileSync("ffmpeg", [
  "-y",
  "-i",
  mp4,
  "-vf",
  "select=eq(n\\,0)",
  "-vframes",
  "1",
  still,
]);

const mb = (path: string) => (statSync(path).size / 1024 / 1024).toFixed(2);
console.log(`hero: ${seconds.toFixed(1)}s of the real app`);
console.log(`  ${mp4}   ${mb(mp4)}MB`);
console.log(`  ${webm}  ${mb(webm)}MB`);
console.log(`  ${still}  ${mb(still)}MB`);
if (Number(mb(mp4)) > 4)
  console.log("  the mp4 is over 4MB: raise the crf and run it again");
