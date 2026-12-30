import { chromium } from "@playwright/test";

/** Playwright's own browser, or the installed one that TEND_TEST_BROWSER
 *  names, such as "chrome" or "msedge". */
export const openBrowser = () =>
  chromium.launch({ channel: process.env.TEND_TEST_BROWSER || undefined });
