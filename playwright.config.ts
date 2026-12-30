import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:5174",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    // Playwright's own browser, or an installed one: "chrome", "msedge".
    channel: process.env.TEND_TEST_BROWSER || undefined,
  },
  webServer: [
    {
      // The daily agent budget counts every run on this installation, so
      // a suite of 35 tests shares it with the unit tests and the dev app
      // and the last tests would fail on the cap, not on their subject.
      command: "npm run server",
      env: {
        PORT: "4318",
        TEND_WORKSPACE_ID: "e2e",
        OPENAI_API_KEY: "",
        TEND_DAILY_RUN_LIMIT: "100",
      },
      url: "http://127.0.0.1:4318/api/health",
      reuseExistingServer: false,
      timeout: 20000,
    },
    {
      command: "npm run dev:web",
      env: {
        TEND_UI_PORT: "5174",
        TEND_API_PORT: "4318",
        TEND_NEXT_DIST_DIR: ".next-e2e",
      },
      url: "http://127.0.0.1:5174",
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
