import { test } from "node:test";
import assert from "node:assert/strict";
import { newState, fixture, type Report } from "../server/domain.js";
import type { WorkspaceData, ScopedAnswer } from "../src/types.js";
import { finScope, currentFinAnswer } from "../src/fin/scope.js";

function context() {
  const state = newState();
  state.period = "2026-02";
  state.revision = 5;
  state.rules.owner = "Current fictional owner";
  state.rules.confirmed = true;
  state.rules.mappings = { "New alias": { vendor: "New vendor", code: "100" } };
  state.importedName = "Independent fictional workbook.xlsx";
  state.importedAt = "2026-02-08T12:00:00Z";
  state.questions = [
    {
      id: "project-question",
      text: "Confirm the project rule",
      assignee: "Current fictional owner",
      workbook: "project",
      status: "open",
      period: "2026-02",
      sources: [],
    },
    {
      id: "imported-question",
      text: "Confirm the independent columns",
      assignee: "Workbook reviewer",
      workbook: "imported",
      status: "open",
      period: "2026-02",
      sources: [],
    },
  ];
  const report: Report = {
    id: "jan-snapshot",
    period: "2026-01",
    at: "2026-01-31T12:00:00Z",
    owner: "Previous fictional owner",
    workbook: "",
    revision: 2,
    exceptions: 1,
    recordIds: [],
    sourceRecords: fixture("2026-01"),
    excludedRecords: [
      {
        id: "held-snapshot",
        record: fixture("2026-02").find((record) => record.id === "I-005")!,
        reason: "Cost is missing",
        status: "closed",
        assignee: "Previous fictional owner",
        closure: "Keep excluded",
      },
    ],
    rules: {
      confirmed: true,
      owner: "Previous fictional owner",
      confirmedAt: "2026-01-31T12:00:00Z",
      mappings: { "Saved alias": { vendor: "Saved vendor", code: "200" } },
    },
    metrics: [
      {
        project: "AC",
        budget: 750000,
        committed: 620000,
        invoiced: 80000,
        paid: 25000,
        forecast: 680000,
        variance: 70000,
        outstanding: 55000,
        cells: {},
      },
    ],
    lastImportAt: "2026-01-30T12:00:00Z",
  };
  const data: WorkspaceData = {
    ...state,
    reports: [report],
    metrics: [],
    lineMetrics: [],
    lastImportAt: "2026-02-03T12:00:00Z",
    review: { accepted: fixture("2026-02"), exceptions: [], duplicates: [] },
    provider: { configured: false, model: "gpt-5.6-terra" },
  };
  return { data, report };
}

test("Fin snapshot context uses preserved owner, rules, records and freshness, never current work", () => {
  const { data, report } = context();
  data.projects[0].name = "Renamed current project";
  const scope = finScope(data, "AC", false, report);
  assert.equal(scope.name, "Project AC");
  assert.equal(scope.owner, "Previous fictional owner");
  assert.equal(scope.period, "2026-01");
  assert.equal(scope.revision, 2);
  assert.deepEqual(
    scope.mappings.map(([alias]) => alias),
    ["Saved alias"],
  );
  assert.equal(scope.ready.length, 6);
  assert.equal(scope.exceptions.length, 1);
  assert.equal(scope.exceptions[0].status, "closed");
  assert.equal(scope.questions.length, 0);
  assert.equal(scope.lastImport, "2026-01-30T12:00:00Z");
  assert.equal(scope.lastApproved, undefined);
});

test("independent Fin context excludes project ownership, mappings, reports and questions", () => {
  const { data, report } = context();
  const scope = finScope(data, "AC", true, report);
  assert.equal(scope.snapshot, null);
  assert.equal(scope.name, "Independent fictional workbook.xlsx");
  assert.equal(scope.period, null);
  assert.equal(scope.owner, "Not confirmed");
  assert.equal(scope.confirmed, false);
  assert.deepEqual(scope.mappings, []);
  assert.deepEqual(scope.ready, []);
  assert.deepEqual(scope.exceptions, []);
  assert.deepEqual(
    scope.questions.map((question) => question.id),
    ["imported-question"],
  );
  assert.equal(scope.lastImport, "2026-02-08T12:00:00Z");
  assert.equal(scope.lastApproved, undefined);
});

test("Fin notes require current target, revision and explicit non-report scope", () => {
  const answer = {
    scopeRevision: 5,
    scopeWorkbook: "project",
    scopeReportId: null,
  } as ScopedAnswer;
  assert.equal(currentFinAnswer(answer, 5, false, false), answer);
  assert.equal(currentFinAnswer(answer, 6, false, false), null);
  assert.equal(currentFinAnswer(answer, 5, true, false), null);
  assert.equal(currentFinAnswer(answer, 5, false, true), null);
  assert.equal(
    currentFinAnswer(
      { ...answer, scopeReportId: "saved-report" },
      5,
      false,
      false,
    ),
    null,
  );
  assert.equal(
    currentFinAnswer(
      { ...answer, scopeReportId: undefined } as unknown as ScopedAnswer,
      5,
      false,
      false,
    ),
    null,
  );
  const imported = { ...answer, scopeWorkbook: "imported" } as ScopedAnswer;
  assert.equal(currentFinAnswer(imported, 5, true, false), imported);
  assert.equal(currentFinAnswer(imported, 5, false, false), null);
});
