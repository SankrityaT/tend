import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { api, ApiError } from "../src/api.js";
afterEach(() => mock.restoreAll());
test("API client preserves structured revision/session errors", async () => {
  mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "Workspace changed. Reload first.", code: "STALE" },
      { status: 409 },
    ),
  );
  await assert.rejects(
    api("/state"),
    (error) =>
      error instanceof ApiError &&
      error.status === 409 &&
      error.code === "STALE" &&
      error.message === "Workspace changed. Reload first.",
  );
});
test("interrupted and non-JSON responses explain recovery without claiming a mutation did not commit", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("network implementation detail");
  });
  await assert.rejects(
    api("/workbook/save", { bytes: "fictional-test" }),
    (error) =>
      error instanceof ApiError &&
      error.status === 0 &&
      /reload the saved version/i.test(error.message) &&
      !error.message.includes("implementation detail"),
  );
  mock.restoreAll();
  mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("<html>upstream internal error</html>", { status: 502 }),
  );
  await assert.rejects(
    api("/workbook/save", {}),
    (error) =>
      error instanceof ApiError &&
      error.status === 502 &&
      error.code === "INVALID_RESPONSE" &&
      !error.message.includes("<html>"),
  );
});
test("valid null resource responses and supplied records remain intact", async () => {
  mock.method(globalThis, "fetch", async () => Response.json(null));
  assert.equal(await api("/agent/runs/latest"), null);
  mock.restoreAll();
  mock.method(globalThis, "fetch", async () =>
    Response.json({ revision: 7, records: [] }),
  );
  assert.deepEqual(await api("/state"), { revision: 7, records: [] });
});
