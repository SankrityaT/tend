import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { migrate, getState, pool, updateMemoryState } from "../server/store.js";
import { requestScope } from "../server/context.js";
import { startRun, getRun, migrateRuns } from "../server/runs.js";
import type { LoopResult } from "../server/agent-loop.js";
import { newState, type State } from "../server/domain.js";
import {
  addRoutine,
  changeRoutine,
  isDue,
  removeRoutine,
  routineInput,
  MAX_ROUTINES,
} from "../server/routines.js";

const monthly = routineInput.parse({
  title: "Next month's bill",
  question: "Make next month's bill.",
  agent: "fin",
  monthly: true,
});

test("routines are the owner's own requests: named once, changed, removed, and bounded", () => {
  const s = newState();
  const made = addRoutine(s, monthly);
  assert.match(made.id, /^[0-9a-f-]{36}$/);
  assert.equal(made.lastRunAt, null);
  assert.throws(
    () => addRoutine(s, { ...monthly, title: "next MONTH'S bill" }),
    /already have a routine called/,
  );
  changeRoutine(s, made.id, { title: "August bill", document: true });
  assert.equal(s.routines![0].title, "August bill");
  assert.equal(s.routines![0].document, true);
  assert.throws(
    () => routineInput.parse({ ...monthly, title: "  " }),
    /Give the routine a name/,
  );
  assert.throws(() => routineInput.parse({ ...monthly, agent: "../../etc" }));
  removeRoutine(s, made.id);
  assert.deepEqual(s.routines, []);
  for (let n = 0; n < MAX_ROUTINES; n++)
    addRoutine(s, { ...monthly, title: `Routine ${n}` });
  assert.throws(() => addRoutine(s, monthly), /keeps up to 20 routines/);
});

test("a monthly routine is due until it has run in the calendar month", () => {
  const s = newState();
  const r = addRoutine(s, monthly);
  const sept = new Date("2026-09-18T10:00:00Z");
  assert.equal(isDue(r, sept), true);
  r.lastRunAt = "2026-08-31T18:00:00Z";
  assert.equal(isDue(r, sept), true);
  r.lastRunAt = "2026-09-01T09:00:00Z";
  assert.equal(isDue(r, sept), false);
  r.lastRunAt = "2025-12-20T09:00:00Z";
  assert.equal(isDue(r, new Date("2026-01-02T09:00:00Z")), true);
  assert.equal(isDue({ ...r, monthly: false }, sept), false);
});

const workspaces: string[] = [];
after(async () => {
  for (const id of workspaces) {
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
async function terminal(id: string) {
  for (let n = 0; n < 200; n++) {
    const value = await getRun(id);
    if (value.status !== "running") return value;
    await delay(10);
  }
  throw new Error("Test run did not complete.");
}

test("running a routine records when it ran and hands the next run what it said", async () => {
  await migrate();
  await migrateRuns();
  const id = "routine-test-" + crypto.randomUUID();
  workspaces.push(id);
  await requestScope.run(
    { id, userId: "fictional-test-owner", sample: false },
    async () => {
      await getState();
      let routine!: ReturnType<typeof addRoutine>;
      await updateMemoryState((s) => {
        routine = addRoutine(s, { ...monthly, target: "project" });
      });
      const seen: (State["routine"] | undefined)[] = [];
      const runner = async (s: State): Promise<LoopResult> => {
        seen.push(s.routine);
        return {
          answer: {
            summary: `Run ${seen.length}: proposed the new version.`,
            sources: [],
            questions: [],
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
          model: "test-only",
        };
      };
      const first = await startRun(
        (await getState()).revision,
        routine.question,
        crypto.randomUUID(),
        runner,
        "project",
        "fin",
        undefined,
        routine.id,
      );
      const done = await terminal(first.id);
      assert.equal(done.status, "completed");
      assert.equal(done.output.routine.title, "Next month's bill");
      let state = await getState();
      assert.equal(state.routines![0].lastRunId, first.id);
      assert.equal(isDue(state.routines![0]), false);
      assert.equal(seen[0]?.last, null);
      // The second run is told what the first said.
      const second = await startRun(
        state.revision,
        routine.question,
        crypto.randomUUID(),
        runner,
        "project",
        "fin",
        undefined,
        routine.id,
      );
      await terminal(second.id);
      assert.equal(seen[1]?.title, "Next month's bill");
      assert.match(seen[1]?.last?.answer ?? "", /^Run 1: proposed/);
      state = await getState();
      assert.equal(state.routines![0].lastRunId, second.id);
      // A routine that is gone cannot be run.
      await assert.rejects(
        startRun(
          state.revision,
          "x",
          crypto.randomUUID(),
          runner,
          "project",
          "fin",
          undefined,
          crypto.randomUUID(),
        ),
        /no longer here/,
      );
    },
  );
});

test("a routine saved from an answer counts that answer as its run; any other run does not", () => {
  const s = newState();
  const run = crypto.randomUUID();
  const made = addRoutine(
    s,
    { ...monthly, fromRun: run },
    { id: run, at: "2026-09-18T09:00:00Z" },
  );
  assert.equal(made.lastRunId, run);
  assert.equal(isDue(made, new Date("2026-09-20T09:00:00Z")), false);
  assert.equal(isDue(made, new Date("2026-10-01T09:00:00Z")), true);
  const other = addRoutine(
    s,
    { ...monthly, title: "Other", fromRun: crypto.randomUUID() },
    { id: run, at: "2026-09-18T09:00:00Z" },
  );
  assert.equal(other.lastRunAt, null);
  assert.equal("fromRun" in other, false);
});
