import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { refusal, RULES, ruleFor } from "../server/rights.js";

/** Every route behind the gate, read out of the server itself. */
function routes() {
  const code = readFileSync("server/index.ts", "utf8");
  const gate = code.indexOf('app.use("/api", requireWorkspace)');
  assert.ok(gate > 0);
  return [
    ...code
      .slice(gate)
      .matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"\/api(\/[^"]*)"/g),
  ].map((found) => `${found[1].toUpperCase()} ${found[2]}`);
}

test("every route says who may use it, and nothing is said about a route that is gone", () => {
  const there = routes().sort();
  const listed = RULES.map((rule) => `${rule.method} ${rule.path}`).sort();
  assert.ok(there.length > 90, `only ${there.length} routes were found`);
  assert.deepEqual(listed, there);
});

test("a route nobody listed is the owner's", () => {
  assert.equal(ruleFor("POST", "/something/new"), null);
  assert.ok(refusal("POST", "/something/new", "editor", true));
  assert.ok(refusal("GET", "/something/new", "editor", true));
  assert.ok(refusal("DELETE", "/state", "editor", true));
  assert.equal(refusal("POST", "/something/new", "owner", true), null);
});

test("what each may do", () => {
  const may = (role: "viewer" | "commenter" | "editor", request: string) => {
    const [method, path] = request.split(" ");
    return refusal(method, path, role, false) === null;
  };
  const table: [string, boolean, boolean, boolean][] = [
    ["GET /state", true, true, true],
    ["GET /versions", true, true, true],
    ["POST /people/leave", true, true, true],
    ["POST /agent/runs", false, true, true],
    ["POST /workbook/save", false, false, true],
    ["POST /import/workbook", false, false, true],
    ["POST /proposals/abc/decision", false, false, true],
    ["GET /export", false, false, true],
    ["GET /originals/abc", false, false, true],
    ["POST /connections/abc/sync", false, false, true],
    ["POST /connections/abc/remove", false, false, false],
    ["POST /connections", false, false, false],
    ["GET /connections", false, false, false],
    ["POST /close", false, false, false],
    ["POST /agents", false, false, false],
    ["POST /people/abc", false, false, false],
    ["POST /invites", false, false, false],
    ["POST /workbook/remove", false, false, false],
    ["GET /workspace/export", false, false, false],
    ["POST /workspace/delete", false, false, false],
  ];
  for (const [request, viewer, commenter, editor] of table)
    assert.deepEqual(
      [
        may("viewer", request),
        may("commenter", request),
        may("editor", request),
      ],
      [viewer, commenter, editor],
      request,
    );
  // The accounts are an editor's only when the owner says so, and nobody
  // else's even then.
  assert.equal(refusal("GET", "/connections", "editor", true), null);
  assert.ok(refusal("GET", "/connections", "viewer", true));
});

test("a request is matched the way the server matches it", () => {
  // Written out beats a blank: leaving is not changing a person called leave.
  assert.equal(ruleFor("POST", "/people/leave")?.least, "viewer");
  assert.equal(ruleFor("POST", "/people/somebody")?.least, "owner");
  assert.equal(
    ruleFor("GET", "/agent/runs/latest")?.path,
    "/agent/runs/latest",
  );
  assert.equal(ruleFor("GET", "/STATE/")?.path, "/state");
  assert.equal(ruleFor("HEAD", "/connections")?.money, true);
});
