import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { migrate, getState, mutate, pool } from "../server/store.js";
import { Model, decode, encode } from "../server/calculation.js";
import { requestScope } from "../server/context.js";
import {
  startRun,
  getRun,
  migrateRuns,
  decideProposal,
  cancelRun,
} from "../server/runs.js";
import type { LoopResult } from "../server/agent-loop.js";
import { startReceipt, failReceipt } from "../server/ingestion-receipts.js";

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
function result(): LoopResult {
  return {
    answer: {
      summary: "Explicit injected runner, no model request.",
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
}
async function terminal(id: string) {
  for (let n = 0; n < 100; n++) {
    const value = await getRun(id);
    if (value.status !== "running") return value;
    await delay(10);
  }
  throw new Error("Test run did not complete.");
}
async function inWorkspace(callback: () => Promise<void>) {
  await migrate();
  await migrateRuns();
  const id = "multi-agent-test-" + crypto.randomUUID();
  workspaces.push(id);
  await requestScope.run(
    { id, userId: "fictional-test-owner", sample: false },
    async () => {
      await getState();
      await callback();
    },
  );
}

test("agent identity, original prompt and target survive reload, and a request ID cannot switch roles", async () => {
  await inWorkspace(async () => {
    const key = crypto.randomUUID();
    const run = await startRun(
      0,
      "Check source relationships",
      key,
      async () => result(),
      "project",
      "reconcile",
    );
    const done = await terminal(run.id);
    assert.equal(done.status, "completed");
    assert.equal(done.agent_id, "reconcile");
    assert.equal(done.question, "Check source relationships");
    assert.equal(done.output.agentId, "reconcile");
    assert.equal(
      (
        await startRun(
          0,
          "Check source relationships",
          key,
          async () => result(),
          "project",
          "reconcile",
        )
      ).id,
      run.id,
    );
    await assert.rejects(
      startRun(
        0,
        "Check source relationships",
        key,
        async () => result(),
        "project",
        "fin",
      ),
      /different agent task/,
    );
    await assert.rejects(
      startRun(
        0,
        "Different prompt",
        key,
        async () => result(),
        "project",
        "reconcile",
      ),
      /different agent task/,
    );
    const otherId = "multi-agent-test-" + crypto.randomUUID();
    workspaces.push(otherId);
    await requestScope.run(
      { id: otherId, userId: "different-fictional-owner", sample: false },
      async () => {
        await getState();
        await assert.rejects(getRun(run.id), /not found/);
      },
    );
  });
});

test("a team run charges two bounded units and blocks overlapping agent requests until completion", async () => {
  await inWorkspace(async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = await startRun(
      0,
      "Team review",
      crypto.randomUUID(),
      async () => {
        await gate;
        return result();
      },
      "project",
      "team",
    );
    const budget = await pool.query(
      "SELECT units FROM tend_run_budget WHERE run_id=$1",
      [run.id],
    );
    assert.equal(budget.rows[0].units, 2);
    await assert.rejects(
      startRun(0, "Overlapping review", crypto.randomUUID(), async () =>
        result(),
      ),
      /already working/,
    );
    release();
    assert.equal((await terminal(run.id)).status, "completed");
    assert.equal((await getRun(run.id)).agent_id, "team");
  });
});

test("conflicting agent proposals cannot be applied or silently rebased after rejection", async () => {
  await inWorkspace(async () => {
    const output = result();
    output.proposals = [
      {
        id: crypto.randomUUID(),
        kind: "mapping",
        payload: {
          alias: "Fictional supplier",
          vendor: "Supplier",
          code: "100",
        },
        rationale: "First test alternative",
        sources: [],
        agentId: "reconcile",
        conflictKey: "mapping:test",
      },
      {
        id: crypto.randomUUID(),
        kind: "mapping",
        payload: {
          alias: "Fictional supplier",
          vendor: "Supplier",
          code: "200",
        },
        rationale: "Second test alternative",
        sources: [],
        agentId: "fin",
        conflictKey: "mapping:test",
      },
    ];
    const run = await startRun(
      0,
      "Conflict test",
      crypto.randomUUID(),
      async () => output,
      "project",
      "team",
    );
    assert.equal((await terminal(run.id)).status, "completed");
    const before = await getState();
    await assert.rejects(
      decideProposal(output.proposals[0].id, before.revision, true),
      /different changes/,
    );
    assert.equal((await getState()).revision, before.revision);
    const rejected = await decideProposal(
      output.proposals[0].id,
      before.revision,
      false,
    );
    await assert.rejects(
      decideProposal(output.proposals[1].id, rejected.revision, true),
      /older workbook/,
    );
    assert.deepEqual((await getState()).rules.mappings, before.rules.mappings);
  });
});

test("team lifetime is bounded separately and cancellation preserves both workspace and proposal state", async () => {
  await inWorkspace(async () => {
    const before = await getState();
    const run = await startRun(
      0,
      "Cancel team",
      crypto.randomUUID(),
      async (_s, _q, _emit, _transport, signal) => {
        await new Promise<void>((resolve) =>
          signal!.addEventListener("abort", () => resolve(), { once: true }),
        );
        return result();
      },
      "project",
      "team",
    );
    await pool.query(
      "UPDATE tend_runs SET created_at=now()-interval '3 minutes' WHERE id=$1",
      [run.id],
    );
    assert.equal((await getRun(run.id)).status, "running");
    await cancelRun(run.id);
    // Waited for rather than guessed at: cancelling wakes the runner,
    // which then has to finish and write down that it stopped, and how
    // long all of that takes is not this test's business to know.
    assert.equal((await terminal(run.id)).status, "cancelled");
    assert.equal((await getState()).revision, before.revision);
    assert.equal((await getState()).workbook, before.workbook);
    assert.equal(
      (
        await pool.query("SELECT id FROM tend_proposals WHERE run_id=$1", [
          run.id,
        ])
      ).rowCount,
      0,
    );
  });
});

test("agents receive relevant failed-ingestion status without file bodies or unrelated import meaning", async () => {
  await inWorkspace(async () => {
    const before = await getState();
    const receipt = await startReceipt({
      requestId: crypto.randomUUID(),
      sha256: "a".repeat(64),
      name: "fictional-failed-records.csv",
      type: "records",
      period: before.period,
      baseRevision: before.revision,
    });
    await failReceipt(receipt.receipt.id, new Error("test parser rejection"));
    const run = await startRun(
      before.revision,
      "Check source coverage",
      crypto.randomUUID(),
      async (snapshot) => {
        assert.equal(snapshot.ingestionContext?.length, 1);
        assert.equal(snapshot.ingestionContext![0].status, "failed");
        assert.equal(snapshot.ingestionContext![0].period, before.period);
        assert.equal(snapshot.ingestionContext![0].appliedRevision, null);
        assert.ok(!("name" in snapshot.ingestionContext![0]));
        return result();
      },
      "project",
      "reconcile",
    );
    assert.equal((await terminal(run.id)).status, "completed");
    assert.equal(
      (await getState()).ingestionContext,
      undefined,
      "Request context must not be persisted as authoritative business state",
    );
  });
});

test("approving a formatting proposal changes how the workbook reads, not what it holds", async () => {
  await inWorkspace(async () => {
    const m = new Model("Bill", "en", "UTC", "en");
    let bytes: string;
    try {
      m.renameSheet(0, "Bill");
      m.setUserInput(0, 1, 1, "Amount");
      m.setUserInput(0, 2, 1, "15703");
      m.setUserInput(0, 3, 1, "400");
      m.evaluate();
      bytes = encode(m);
    } finally {
      m.free();
    }
    const seeded = await mutate(0, (state) => {
      state.importedWorkbook = bytes;
      state.importedName = "bill.xlsx";
    });
    const plan = {
      title: "Amounts as money, big ones marked",
      looks: [
        {
          range: "Bill!A2:A3",
          number_format: "#,##0.00",
          bold: "" as const,
          italic: "" as const,
          text_color: "" as const,
          fill_color: "" as const,
          align: "" as const,
        },
      ],
      rules: [
        {
          range: "Bill!A2:A3",
          when: "greater_than" as const,
          value: "1000",
          value2: "",
          look: "red" as const,
        },
      ],
    };
    const output: LoopResult = {
      ...result(),
      proposals: [
        {
          id: crypto.randomUUID(),
          kind: "format",
          payload: { title: plan.title, looks: [], rules: [], cells: 2, plan },
          rationale: "The amounts read as plain numbers.",
          sources: ["Bill!A2"],
        },
      ],
    };
    const run = await startRun(
      seeded.revision,
      "Make the amounts read as money",
      crypto.randomUUID(),
      async () => output,
      "imported",
      "fin",
    );
    assert.equal((await terminal(run.id)).status, "completed");
    const before = await getState();
    const after = await decideProposal(
      output.proposals[0].id,
      before.revision,
      true,
    );
    const changed = decode(after.importedWorkbook!);
    try {
      assert.equal(changed.getFormattedCellValue(0, 2, 1), "15,703.00");
      // The cell still holds the number it always held.
      assert.equal(changed.getCellContent(0, 2, 1), "15703");
      assert.equal(
        changed.resolveColor(changed.getCellStyle(0, 2, 1).style.fill.color),
        "#FFC7CE",
      );
      assert.equal(changed.getCellStyle(0, 3, 1).style.fill.color, undefined);
    } finally {
      changed.free();
    }
  });
});

test("approving rows and columns applies them, and the totals still add the right cells", async () => {
  await inWorkspace(async () => {
    const m = new Model("Bill", "en", "UTC", "en");
    let bytes: string;
    try {
      m.renameSheet(0, "Bill");
      ["INV-1001", "INV-1002", "INV-1001"].forEach((ref, i) =>
        m.setUserInput(0, i + 1, 1, ref),
      );
      [100, 200, 100].forEach((amount, i) =>
        m.setUserInput(0, i + 1, 2, String(amount)),
      );
      m.setUserInput(0, 4, 2, "=SUM(B1:B3)");
      m.evaluate();
      bytes = encode(m);
    } finally {
      m.free();
    }
    const seeded = await mutate(0, (state) => {
      state.importedWorkbook = bytes;
      state.importedName = "bill.xlsx";
    });
    const plan = {
      title: "One line per invoice",
      inserts: [],
      deletes: [],
      remove_duplicates: [{ range: "Bill!A1:B3", columns: ["A"] }],
    };
    const output: LoopResult = {
      ...result(),
      proposals: [
        {
          id: crypto.randomUUID(),
          kind: "structure",
          payload: {
            title: plan.title,
            steps: [],
            inserts: [],
            deletes: [],
            duplicates: [],
            removedRows: 1,
            plan,
          },
          rationale: "INV-1001 is billed twice.",
          sources: ["Bill!A3"],
        },
      ],
    };
    const run = await startRun(
      seeded.revision,
      "Take out the repeated line",
      crypto.randomUUID(),
      async () => output,
      "imported",
      "fin",
    );
    assert.equal((await terminal(run.id)).status, "completed");
    const before = await getState();
    const after = await decideProposal(
      output.proposals[0].id,
      before.revision,
      true,
    );
    const changed = decode(after.importedWorkbook!);
    try {
      assert.equal(changed.getFormattedCellValue(0, 2, 1), "INV-1002");
      assert.equal(changed.getFormattedCellValue(0, 3, 1), "");
      // The total shrank with the block instead of breaking.
      assert.equal(changed.getCellContent(0, 3, 2), "=SUM(B1:B2)");
      assert.equal(changed.getFormattedCellValue(0, 3, 2), "300");
    } finally {
      changed.free();
    }
  });
});
