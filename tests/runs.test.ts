import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { migrate, getState, mutate, pool } from "../server/store.js";
import { requestScope } from "../server/context.js";
import {
  startRun,
  getRun,
  cancelRun,
  migrateRuns,
  setAgentPaused,
} from "../server/runs.js";
import type { agentLoop, LoopResult } from "../server/agent-loop.js";
const ids: string[] = [];
after(async () => {
  for (const id of ids) {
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
const result: LoopResult = {
  answer: {
    summary: "Test transport, no AI call.",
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
  model: "explicit-test-transport",
};
async function terminal(id: string) {
  let r;
  for (let n = 0; n < 80; n++) {
    r = await getRun(id);
    if (r.status !== "running") return r;
    await delay(15);
  }
  throw new Error("Test run did not terminate.");
}
test("persisted runs reject stale completion, respect cancellation, and retry without duplicate work", async () => {
  await migrate();
  await migrateRuns();
  const id = "test-run-" + crypto.randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "qa", sample: false }, async () => {
    await getState();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const runner: typeof agentLoop = async () => {
      await gate;
      return result;
    };
    const run = await startRun(0, "test stale", crypto.randomUUID(), runner);
    await mutate(0, (s) => {
      s.rules.owner = "Changed while Fin worked";
    });
    release();
    const failed = await terminal(run.id);
    assert.equal(failed.status, "failed");
    assert.match(failed.error, /changed during/);
    assert.equal((await getState()).explanation, null);
    let finish!: () => void;
    const gate2 = new Promise<void>((r) => {
      finish = r;
    });
    const cancelled = await startRun(
      1,
      "test cancel",
      crypto.randomUUID(),
      async () => {
        await gate2;
        return result;
      },
    );
    await cancelRun(cancelled.id);
    finish();
    // Waited for rather than guessed at: how long a runner takes to
    // notice and write down that it stopped is not this test's business.
    assert.equal((await terminal(cancelled.id)).status, "cancelled");
    assert.equal((await getState()).revision, 1);
    const requestId = crypto.randomUUID();
    let invoked = 0;
    const success = await startRun(
      1,
      "test idempotency",
      requestId,
      async () => {
        invoked++;
        return result;
      },
    );
    assert.equal((await terminal(success.id)).status, "completed");
    const repeated = await startRun(
      1,
      "test idempotency",
      requestId,
      async () => {
        invoked++;
        return result;
      },
    );
    assert.equal(repeated.id, success.id);
    assert.equal(invoked, 1);
    assert.equal((await getState()).revision, 2);
    const overdue = crypto.randomUUID();
    await pool.query(
      "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,created_at) VALUES($1,$2,$3,2,'running',now()-interval '5 minutes')",
      [overdue, id, crypto.randomUUID()],
    );
    // An agent is given five minutes, so at five it may still be answering.
    assert.equal((await getRun(overdue)).status, "running");
    await pool.query(
      "UPDATE tend_runs SET created_at=now()-interval '7 minutes' WHERE id=$1",
      [overdue],
    );
    assert.equal((await getRun(overdue)).status, "interrupted");
  });
});

test("pausing Fin aborts the active transport, preserves work, and prevents new runs until resumed", async () => {
  const id = "test-pause-" + crypto.randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "qa", sample: false }, async () => {
    const original = await getState();
    let aborted = false;
    const run = await startRun(
      original.revision,
      "explicit pause test",
      crypto.randomUUID(),
      async (_state, _question, _emit, _transport, signal) => {
        assert.ok(signal);
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true },
          );
        });
        return result;
      },
    );
    const paused = await setAgentPaused(original.revision, true);
    assert.equal(paused.paused, true);
    assert.equal(aborted, true);
    assert.equal((await terminal(run.id)).status, "cancelled");
    const restored = await getState();
    assert.equal(restored.workbook, original.workbook);
    assert.equal(restored.explanation, null);
    await assert.rejects(
      startRun(
        restored.revision,
        "must not start",
        crypto.randomUUID(),
        async () => result,
      ),
      /paused/,
    );
    const resumed = await setAgentPaused(restored.revision, false);
    assert.equal(resumed.paused, false);
  });
});

test("a run's charge is attributed to the workspace that made it", async () => {
  await migrate();
  await migrateRuns();
  const id = "test-run-" + crypto.randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "qa", sample: false }, async () => {
    await getState();
    const run = await startRun(
      0,
      "Attributed",
      crypto.randomUUID(),
      async () => result,
    );
    await terminal(run.id);
    const { rows } = await pool.query<{ workspace_id: string | null }>(
      "SELECT workspace_id FROM tend_run_budget WHERE run_id=$1",
      [run.id],
    );
    assert.equal(rows.length, 1, "the run was charged");
    assert.equal(
      rows[0].workspace_id,
      id,
      "and the charge says whose it was, so a workspace that goes away can take it with it",
    );
  });
});
