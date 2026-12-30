import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { getState, migrate, mutate, pool } from "../server/store.js";
import { requestScope } from "../server/context.js";
import { getRun, migrateRuns, startRun } from "../server/runs.js";
import { Model, encode } from "../server/calculation.js";
import type { State } from "../server/domain.js";
import type { agentLoop, LoopResult } from "../server/agent-loop.js";

const workspaceIds: string[] = [];
const sharedQuestion = "Which cost convention should this workbook use?";
const projectQuestionId = "project-question-fixture";
const importedQuestionId = "imported-question-fixture";
const legacyQuestionId = "legacy-project-question-fixture";

after(async () => {
  for (const id of workspaceIds) {
    await pool.query(
      // By workspace rather than through tend_runs: a run that never
      // got as far as its own row still charged the budget, and the
      // leftover then makes the next suite run fail somewhere else.
      "DELETE FROM tend_run_budget WHERE workspace_id=$1",
      [id],
    );
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  }
  await pool.end();
});

function response(questions: string[] = []): LoopResult {
  return {
    answer: {
      summary: "Explicit scope-test runner. No model request was made.",
      sources: [],
      questions,
      mappings: [],
      dashboard: null,
      workbookMapping: null,
      mode: "deterministic",
      tokens: 0,
    },
    proposals: [],
    events: [],
    inputTokens: 0,
    outputTokens: 0,
    model: "explicit-agent-scope-test-runner",
  };
}

async function terminal(id: string) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const run = await getRun(id);
    if (run.status !== "running") return run;
    await delay(15);
  }
  throw new Error("The injected scope-test run did not terminate.");
}

async function inWorkspace(run: (seed: State) => Promise<void>) {
  await migrate();
  await migrateRuns();
  const id = "ws-agent-scope-test-" + crypto.randomUUID();
  workspaceIds.push(id);
  await requestScope.run(
    { id, userId: "fictional-scope-test-owner", sample: false },
    async () => {
      await getState();
      const imported = new Model(
        "Independent scope fixture",
        "en",
        "UTC",
        "en",
      );
      let importedBytes: string;
      try {
        imported.renameSheet(0, "Independent costs");
        imported.setUserInput(0, 1, 1, "Fictional imported-only source");
        imported.setUserInput(0, 2, 1, "17");
        importedBytes = encode(imported);
      } finally {
        imported.free();
      }
      const seeded = await mutate(0, (state) => {
        state.importedWorkbook = importedBytes;
        state.importedName = "independent-scope-fixture.xlsx";
        state.rules.confirmed = true;
        state.rules.confirmedAt = "2026-01-31T12:00:00.000Z";
        state.rules.owner = "Fictional accountable owner";
        state.rules.mappings = {
          "Project-only vendor": { vendor: "Project-only vendor", code: "100" },
        };
        state.records = structuredClone(state.pending.slice(0, 2));
        state.binding = {
          sheet: "AC",
          sheetIndex: 0,
          headerRow: 4,
          totalRow: 9,
          confirmedAt: "2026-01-31T12:00:00.000Z",
          columns: {
            code: 1,
            name: 2,
            budget: 3,
            committed: 4,
            invoiced: 5,
            paid: 6,
            remaining: 7,
            forecast: 8,
            variance: 9,
            outstanding: 10,
          },
          rows: [
            { code: "100", row: 5 },
            { code: "200", row: 6 },
            { code: "300", row: 7 },
          ],
        };
        state.reports = [
          {
            id: "project-only-approved-report",
            period: "2025-12",
            at: "2025-12-31T12:00:00.000Z",
            owner: "Fictional project report owner",
            workbook: state.workbook,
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
                cells: { budget: "AC!C9", forecast: "AC!H9" },
              },
            ],
            exceptions: 0,
            recordIds: state.records.map((record) => record.id),
            revision: 0,
            sourceRecords: structuredClone(state.records),
            excludedRecords: [],
            rules: structuredClone(state.rules),
          },
        ];
        state.questions = [
          {
            id: projectQuestionId,
            text: sharedQuestion,
            assignee: state.rules.owner,
            status: "open",
            sources: ["AC!H9"],
            period: state.period,
            workbook: "project",
          },
          {
            id: importedQuestionId,
            text: "What units does the independent workbook use?",
            assignee: state.rules.owner,
            status: "open",
            sources: ["'Independent costs'!A2"],
            period: state.period,
            workbook: "imported",
          },
          {
            id: legacyQuestionId,
            text: "Legacy project-only context remains project-scoped.",
            assignee: state.rules.owner,
            status: "open",
            sources: ["AC!C9"],
            period: state.period,
          },
        ];
      });
      assert.notEqual(
        seeded.workbook,
        seeded.importedWorkbook,
        "Scope fixtures must contain distinct workbook bytes",
      );
      assert.ok(
        seeded.records.length > 0 && seeded.pending.length > 0,
        "Scope fixtures must contain real project record context to exclude",
      );
      await run(seeded);
    },
  );
}

test("imported Fin receives only imported context and its completed run retains target", async () => {
  await inWorkspace(async (seed) => {
    let received: State | undefined;
    let calls = 0;
    const runner: typeof agentLoop = async (snapshot) => {
      received = structuredClone(snapshot);
      calls++;
      return response();
    };
    const started = await startRun(
      seed.revision,
      "Inspect the independent file",
      crypto.randomUUID(),
      runner,
      "imported",
    );
    const completed = await terminal(started.id);
    assert.equal(completed.status, "completed");
    assert.equal(
      calls,
      1,
      "The explicit runner must be used, not a live model",
    );
    assert.ok(received);
    assert.equal(received.importedWorkbook, seed.importedWorkbook);
    assert.equal(
      received.workbook,
      seed.importedWorkbook,
      "The imported snapshot cannot retain the main workbook bytes",
    );
    assert.deepEqual(received.projects, []);
    assert.deepEqual(received.records, []);
    assert.deepEqual(received.pending, []);
    assert.deepEqual(received.exceptions, []);
    assert.deepEqual(
      received.reports,
      [],
      "Main report history must not enter an imported-file prompt",
    );
    assert.equal(received.binding ?? null, null);
    assert.deepEqual(received.rules.mappings, {});
    assert.equal(received.rules.confirmed, false);
    assert.deepEqual(
      received.questions?.map((question) => question.id),
      [importedQuestionId],
    );
    assert.equal(completed.target, "imported");
    assert.equal(
      (await getRun(started.id)).target,
      "imported",
      "A later read must retain the persisted target",
    );
    const state = await getState();
    assert.deepEqual(
      state.reports,
      seed.reports,
      "Scoping the agent must not erase saved project reports",
    );
    assert.deepEqual(state.rules.mappings, seed.rules.mappings);
    assert.equal(state.workbook, seed.workbook);
    assert.equal(state.importedWorkbook, seed.importedWorkbook);
  });
});

test("project Fin excludes imported workbook/questions while retaining project and legacy context", async () => {
  await inWorkspace(async (seed) => {
    let received: State | undefined;
    const runner: typeof agentLoop = async (snapshot) => {
      received = structuredClone(snapshot);
      return response();
    };
    const started = await startRun(
      seed.revision,
      "Inspect the current project",
      crypto.randomUUID(),
      runner,
      "project",
    );
    const completed = await terminal(started.id);
    assert.equal(completed.status, "completed");
    assert.ok(received);
    assert.equal(received.importedWorkbook, null);
    assert.equal(received.workbook, seed.workbook);
    assert.deepEqual(received.projects, seed.projects);
    assert.deepEqual(received.records, seed.records);
    assert.deepEqual(received.reports, seed.reports);
    assert.deepEqual(received.binding, seed.binding);
    assert.deepEqual(received.rules.mappings, seed.rules.mappings);
    assert.deepEqual(
      received.questions?.map((question) => question.id).sort(),
      [legacyQuestionId, projectQuestionId].sort(),
    );
    assert.equal(completed.target, "project");
    assert.equal((await getRun(started.id)).target, "project");
    assert.equal(
      (await getState()).importedWorkbook,
      seed.importedWorkbook,
      "Project analysis must not discard the separate imported file",
    );
  });
});

test("identical open questions persist once per target, not once across the whole workspace", async () => {
  await inWorkspace(async (seed) => {
    let calls = 0;
    const runner: typeof agentLoop = async () => {
      calls++;
      return response([sharedQuestion]);
    };
    const imported = await startRun(
      seed.revision,
      sharedQuestion,
      crypto.randomUUID(),
      runner,
      "imported",
    );
    assert.equal((await terminal(imported.id)).status, "completed");
    const afterImported = await getState();
    let matching = afterImported.questions!.filter(
      (question) =>
        question.text === sharedQuestion && question.status === "open",
    );
    assert.equal(
      matching.length,
      2,
      "An existing project question cannot suppress the imported-file question",
    );
    assert.deepEqual(
      matching.map((question) => question.workbook ?? "project").sort(),
      ["imported", "project"],
    );
    const project = await startRun(
      afterImported.revision,
      sharedQuestion,
      crypto.randomUUID(),
      runner,
      "project",
    );
    assert.equal((await terminal(project.id)).status, "completed");
    matching = (await getState()).questions!.filter(
      (question) =>
        question.text === sharedQuestion && question.status === "open",
    );
    assert.equal(
      matching.length,
      2,
      "Repeating a question within its own scope must not duplicate it",
    );
    assert.deepEqual(
      matching.map((question) => question.workbook ?? "project").sort(),
      ["imported", "project"],
    );
    assert.equal(
      matching.find((question) => question.workbook === "project")?.id,
      projectQuestionId,
    );
    assert.equal((await getRun(imported.id)).target, "imported");
    assert.equal((await getRun(project.id)).target, "project");
    assert.equal(calls, 2);
  });
});
