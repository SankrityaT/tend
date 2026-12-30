import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoute, routeHash } from "../src/navigation";
test("workspace routes preserve selected project, snapshot, and review filter across reload", () => {
  const route = {
    view: "review" as const,
    project: "MEADOW",
    report: "report-id",
    filter: "exceptions" as const,
  };
  assert.deepEqual(parseRoute(routeHash(route)), {
    ...route,
    independent: false,
    tab: undefined,
  });
  assert.equal(parseRoute("#exceptions").view, "review");
  assert.equal(parseRoute("#exceptions").filter, "exceptions");
  // The agent desk is what you open into; unknown and empty hashes go there.
  assert.equal(parseRoute("#unknown").view, "home");
  assert.equal(parseRoute("").view, "home");
  assert.equal(parseRoute("#home?project=AC").project, "AC");
  assert.equal(routeHash({ view: "home" }), "#home");
  assert.equal(parseRoute("#sheet?workbook=imported").independent, true);
});

test("links to what used to be pages open the same thing in the conversation", () => {
  const card = (hash: string) => {
    const route = parseRoute(hash);
    return [route.view, route.card];
  };
  assert.deepEqual(card("#month?period=2026-11&workbook=imported"), [
    "home",
    { kind: "month", period: "2026-11" },
  ]);
  assert.deepEqual(card("#month?period=soon"), ["home", { kind: "month" }]);
  assert.deepEqual(card("#history?project=AC&tab=sources"), [
    "home",
    { kind: "accounts" },
  ]);
  assert.deepEqual(card("#history?workbook=imported"), [
    "home",
    { kind: "versions" },
  ]);
  for (const kind of ["agents", "memory", "settings"])
    assert.deepEqual(card(`#${kind}`), ["home", { kind }]);
  // A cost report's approved months are still a page, and nothing is brought.
  assert.deepEqual(card("#history?project=AC"), ["history", undefined]);
  // What was brought is not written back into the address.
  assert.equal(routeHash(parseRoute("#month?period=2026-11")), "#home");
});
