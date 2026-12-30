import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { migrate, getState, pool, updateMemoryState } from "../server/store.js";
import { requestScope } from "../server/context.js";
import { startRun, getRun, migrateRuns } from "../server/runs.js";
import type { LoopResult } from "../server/agent-loop.js";
import type { Dashboard } from "../server/dashboard-spec.js";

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

test("a changed dashboard replaces its old version where it was; a new one is added", async () => {
  await migrate();
  await migrateRuns();
  const id = "dashboard-test-" + crypto.randomUUID();
  workspaces.push(id);
  await requestScope.run(
    { id, userId: "fictional-test-owner", sample: false },
    async () => {
      await getState();
      const board = (title: string, boardId: string): Dashboard =>
        ({
          id: boardId,
          title,
          subtitle: "",
          palette: "ember",
          charts: [],
          agentId: "dashboards",
          workbook: "fictional.xlsx",
          createdAt: "2026-09-01T09:00:00.000Z",
        }) as Dashboard;
      const first = crypto.randomUUID(),
        second = crypto.randomUUID();
      await updateMemoryState((s) => {
        s.dashboards = [board("Sales", first), board("Costs", second)];
      });
      const run = (result: Dashboard) => async (): Promise<LoopResult> => ({
        answer: {
          summary: "Done.",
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
        dashboards: [result],
        inputTokens: 0,
        outputTokens: 0,
        model: "test-only",
      });
      const finish = async (runner: () => Promise<LoopResult>) => {
        const started = await startRun(
          (await getState()).revision,
          "Change the dashboard",
          crypto.randomUUID(),
          runner,
          "project",
          "fin",
          undefined,
          undefined,
          first,
        );
        for (let n = 0; n < 200; n++) {
          if ((await getRun(started.id)).status !== "running") return;
          await delay(10);
        }
      };
      await finish(run(board("Sales by region", first)));
      let state = await getState();
      assert.deepEqual(
        state.dashboards!.map((d) => [d.id, d.title]),
        [
          [first, "Sales by region"],
          [second, "Costs"],
        ],
      );
      await finish(run(board("Stock", crypto.randomUUID())));
      state = await getState();
      assert.deepEqual(
        state.dashboards!.map((d) => d.title),
        ["Sales by region", "Costs", "Stock"],
      );
    },
  );
});
