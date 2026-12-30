import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createWorkbook } from "../server/create-workbook.js";
import { decode, encode } from "../server/calculation.js";
import { requestScope, type Scope } from "../server/context.js";
import { event, type State } from "../server/domain.js";
import { getState, migrate, mutate, pool } from "../server/store.js";
import { abortRuns, getRun, migrateRuns, startRun } from "../server/runs.js";
import { migrateConnections } from "../server/connections.js";
import { asReadBy, changePerson, removePerson } from "../server/members.js";
import { withWhatArrived } from "../server/landed.js";
import { notingDrift, signOff } from "../server/closing.js";
import { mergeLines } from "../server/sync.js";
import { migrateAuth } from "../server/auth.js";

/**
 * Two people and an agent in one workspace at the same moment: what one of
 * them does must not cost another their work, outlive what they are allowed,
 * or go down under the wrong name. Everybody here is made up.
 */
const used: string[] = [];
before(async () => {
  await migrate();
  await migrateAuth();
  await migrateRuns();
  await migrateConnections();
});
after(async () => {
  for (const id of used) {
    await pool.query("DELETE FROM tend_run_budget WHERE workspace_id=$1", [id]);
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  }
  await pool.end();
});

const answer = (summary = "Checked.") =>
  ({
    model: "test",
    answer: {
      summary,
      sources: [],
      questions: [],
      mode: "deterministic",
      tokens: 0,
    },
    proposals: [],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

async function shop(
  run: (as: {
    ana: <T>(fn: () => Promise<T>) => Promise<T>;
    ben: <T>(fn: () => Promise<T>, extra?: Partial<Scope>) => Promise<T>;
    id: string;
  }) => Promise<void>,
) {
  const id = `ws-shared-test-${randomUUID()}`;
  used.push(id);
  const ana = <T>(fn: () => Promise<T>) =>
    requestScope.run(
      {
        id,
        userId: "ana",
        name: "Ana Fictional",
        role: "owner",
        sample: false,
      },
      fn,
    );
  const ben = <T>(fn: () => Promise<T>, extra: Partial<Scope> = {}) =>
    requestScope.run(
      {
        id,
        userId: "ben",
        name: "Ben Fictional",
        ownerName: "Ana Fictional",
        role: "editor",
        money: true,
        sample: false,
        ...extra,
      },
      fn,
    );
  await ana(async () => {
    await getState();
    await mutate(0, (s, db) => createWorkbook(s, db, "Corner Cafe"));
  });
  await pool.query(
    "INSERT INTO tend_members(workspace_id,user_id,role,money,invited_by) VALUES($1,'ben','editor',true,'ana')",
    [id],
  );
  await run({ ana, ben, id });
}
const typed = (bytes: string, value: string) => {
  const m = decode(bytes);
  m.setUserInput(0, 2, 2, value);
  const out = encode(m);
  m.free();
  return out;
};
const ended = async (id: string) => {
  for (let n = 0; n < 200; n++) {
    const run = await getRun(id);
    if (run.status !== "running") return run;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("It never ended.");
};
/** An agent that works until it is told to finish. */
function slow(result = answer()) {
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  let stopped = false;
  return {
    go,
    stopped: () => stopped,
    runner: async (
      _s: unknown,
      _q: unknown,
      _e: unknown,
      _t: unknown,
      signal?: AbortSignal,
    ) => {
      await Promise.race([
        gate,
        new Promise<void>((_, no) =>
          signal?.addEventListener("abort", () => {
            stopped = true;
            no(new Error("Run cancelled."));
          }),
        ),
      ]);
      return result;
    },
  };
}
const ask = async (work: ReturnType<typeof slow>) =>
  startRun(
    (await getState()).revision,
    "Check this",
    randomUUID(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    work.runner as any,
    "imported",
  );

test("an answer to one person's question does not cost another what they typed", async () => {
  await shop(async ({ ana, ben }) => {
    const { revision, importedWorkbook } = await ana(getState);
    const mine = typed(importedWorkbook!, "264");
    const work = slow();
    const run = await ben(() => ask(work));
    work.go();
    assert.equal((await ben(() => ended(run.id))).status, "completed");
    const now = await ana(getState);
    assert.ok(now.revision > revision);
    const both = await ana(() => withWhatArrived(mine, revision));
    assert.equal(both.revision, now.revision);
    // But what somebody else typed is still not written over.
    await ben(async () =>
      mutate(now.revision, (s) => {
        s.importedWorkbook = typed(s.importedWorkbook!, "91");
      }),
    );
    await assert.rejects(() => ana(() => withWhatArrived(mine, revision)));
  });
});

test("an answer is kept whatever changed meanwhile, and is not the latest word on another workbook", async () => {
  await shop(async ({ ana, ben }) => {
    const kept = slow(answer("Still true."));
    const one = await ben(() => ask(kept));
    await ana(async () =>
      mutate((await getState()).revision, (s) => {
        s.rules.owner = "Ana Fictional";
      }),
    );
    kept.go();
    assert.equal((await ben(() => ended(one.id))).status, "completed");
    assert.equal((await ana(getState)).explanation, "Still true.");

    const late = slow(answer("About the sheet as it was."));
    const was = (await ana(getState)).revision;
    const two = await ben(() => ask(late));
    await ana(async () =>
      mutate((await getState()).revision, (s) => {
        s.importedWorkbook = typed(s.importedWorkbook!, "7");
      }),
    );
    late.go();
    // Ben waited for it, and gets it, with what it was about.
    const done = await ben(() => ended(two.id));
    assert.equal(done.status, "completed");
    assert.equal(done.output.answer.summary, "About the sheet as it was.");
    assert.equal(done.output.baseRevision, was);
    assert.equal((await ana(getState)).explanation, "Still true.");
  });
});

test("two answers about the project's workbook are both kept, and one from before a change is not", async () => {
  await shop(async ({ ana, ben }) => {
    const about = async (work: ReturnType<typeof slow>) =>
      startRun(
        (await getState()).revision,
        "Check this",
        randomUUID(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        work.runner as any,
        "project",
      );
    const hers = slow(),
      his = slow(),
      late = slow();
    const one = await ana(() => about(hers)),
      two = await ben(() => about(his));
    hers.go();
    assert.equal((await ana(() => ended(one.id))).status, "completed");
    his.go();
    assert.equal((await ben(() => ended(two.id))).status, "completed");

    const three = await ben(() => about(late));
    await ana(async () =>
      mutate((await getState()).revision, (s) => {
        s.rules.owner = "Ana Fictional";
      }),
    );
    late.go();
    assert.equal((await ben(() => ended(three.id))).status, "failed");
  });
});

test("an agent stops when whoever asked is let do less, or is taken out", async () => {
  await shop(async ({ ana, ben }) => {
    const first = slow();
    const one = await ben(() => ask(first));
    // The same, or more, is no reason to stop.
    await ana(() => changePerson("ben", { role: "editor", money: true }));
    assert.equal((await ben(() => getRun(one.id))).status, "running");
    await ana(() => changePerson("ben", { role: "editor", money: false }));
    assert.equal((await ben(() => getRun(one.id))).status, "cancelled");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(first.stopped(), true, "and not only in the record");

    // Pressed send with what they could do a moment ago.
    await assert.rejects(() => ben(() => ask(slow())), /just changed/);
    const second = slow();
    const two = await ben(() => ask(second), { money: false });
    await ana(() => removePerson("ben"));
    assert.equal((await ana(() => getRun(two.id))).status, "cancelled");
    await assert.rejects(
      () => ben(() => ask(slow()), { money: false }),
      /just changed/,
    );
    abortRuns([one.id, two.id]);
  });
});

test("a change to a signed month has the name of whoever made it", async () => {
  const line = (lineId: string, amount: number) => ({
    lineId,
    occurredAt: "",
    businessDate: "2026-04-10",
    reference: "",
    description: "Takings",
    party: "",
    gross: amount,
    fee: null,
    net: amount,
    tax: null,
    currency: "USD",
    settlementId: "",
    tender: "",
    status: "",
    rest: {},
  });
  await shop(async ({ ana, ben }) => {
    const put = (s: State, amount: number) => {
      const m = decode(s.importedWorkbook!);
      mergeLines(m, "Bank", [line("b1", amount)]);
      s.importedWorkbook = encode(m);
      m.free();
    };
    await ana(async () =>
      mutate((await getState()).revision, (s) => {
        s.rules.owner = "Ana Fictional";
        put(s, 500);
        signOff(
          s,
          "2026-04",
          { bank: ["Bank"] },
          "Ana Fictional",
          "2026-05-01",
        );
      }),
    );
    const s = await ben(async () =>
      mutate((await getState()).revision, (s) =>
        // As the save does it.
        notingDrift(s, "saved edits", "Ben Fictional", "2026-05-02", () =>
          put(s, 480),
        ),
      ),
    );
    assert.equal(s.closes![0].touches?.[0].by, "Ben Fictional");
    const said = s.activity.find((one) =>
      /after it was closed/.test(one.action),
    );
    assert.equal(said?.actor, "Ben Fictional");
    assert.equal(
      said?.by,
      "ben",
      "so it cannot pass for an agent of that name",
    );
  });
});

test("nobody can be called You, and old notes of the owner's are not read out", async () => {
  await shop(async ({ ana, ben }) => {
    await ben(
      async () =>
        mutate((await getState()).revision, (s) => {
          event(s, "Did something");
        }),
      { name: "You" },
    );
    const [one] = (await ana(getState)).activity;
    assert.equal(one.actor, "Somebody called “You”");

    await ana(async () =>
      mutate((await getState()).revision, (s) => {
        for (const action of [
          "Told Fin to remember about you: I am selling the shop in June",
          "Kept: I am selling the shop in June",
          "Asked Fin to forget: I am selling the shop in June",
          "Imported 3 source records for 2026-04",
        ])
          event(s, action);
      }),
    );
    const { activity } = await ana(getState);
    const bens = await ben(async () => asReadBy(activity));
    assert.ok(!JSON.stringify(bens).includes("selling the shop"));
    assert.equal(bens[0].action, "Imported 3 source records for 2026-04");
    assert.equal(bens[0].actor, "Ana Fictional");
    const anas = await ana(async () => asReadBy(activity));
    assert.ok(JSON.stringify(anas).includes("selling the shop"));
  });
});
