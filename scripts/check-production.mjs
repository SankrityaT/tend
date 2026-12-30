// Read-only production HTTP and browser-policy checks. No model calls/accounts.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
const origin = (process.env.TEND_QA_ORIGIN ?? "http://127.0.0.1:4317").replace(
  /\/$/,
  "",
);
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname),
  "Use a local evaluation origin.",
);
const root = await fetch(origin),
  html = await root.text();
assert.equal(root.status, 200);
const csp = root.headers.get("content-security-policy") ?? "";
assert.ok(csp.includes("'wasm-unsafe-eval'"));
assert.match(csp, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
assert.ok(!csp.includes("'unsafe-eval'"));
assert.ok(csp.includes("frame-ancestors 'none'"));
assert.ok(csp.includes("object-src 'none'"));
assert.equal(root.headers.get("x-frame-options"), "DENY");
assert.match(root.headers.get("cache-control"), /no-store/);
assert.equal(root.headers.get("x-content-type-options"), "nosniff");
const asset = html.match(/src="(\/_next\/static\/[^"]+\.js)"/)?.[1];
assert.ok(asset, "Built entry asset must be referenced.");
const bundle = await fetch(origin + asset);
assert.equal(bundle.status, 200);
assert.match(bundle.headers.get("cache-control"), /immutable/);
const nextRoot = await fetch(origin);
assert.notEqual(
  nextRoot.headers.get("content-security-policy"),
  csp,
  "Each page request must receive a fresh nonce.",
);
for (const path of [
  "/api/state",
  "/api/originals/" + crypto.randomUUID(),
  "/api/reports/" + crypto.randomUUID(),
]) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "no-store");
}
const denied = await fetch(origin + "/api/rules", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Origin: "https://untrusted.example",
  },
  body: JSON.stringify({ revision: 0, owner: "No authority" }),
});
assert.equal(denied.status, 403);
const browser = await chromium.launch();
try {
  const page = await browser.newPage(),
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Probe parser-inserted untrusted markup. Appending from DevTools evaluate
  // inherits trusted dynamic-script behavior under a nonce/strict-dynamic CSP.
  await page.addInitScript(() => {
    window.__tendPolicyViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__tendPolicyViolations.push(event.violatedDirective);
    });
  });
  await page.route(origin + "/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replace(
        "</head>",
        "<script>window.__tendUntrustedScriptExecuted = true</script></head>",
      ),
    });
  });
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Explore a sample workbook", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__tendPolicyViolations))
    .toContain("script-src-elem");
  assert.equal(
    await page.evaluate(() => window.__tendUntrustedScriptExecuted),
    undefined,
  );
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      origin,
      productionHeaders: "passed",
      privateResponsesUncached: "passed",
      bundledAssetsCached: "passed",
      anonymousDataDenied: "passed",
      untrustedWritesDenied: "passed",
      inlineScriptBlocked: "passed",
      welcomeRendered: "passed",
      browserErrors: 0,
      modelCalls: 0,
    }),
  );
} finally {
  await browser.close();
}
