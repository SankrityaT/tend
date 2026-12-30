import { test } from "node:test";
import assert from "node:assert/strict";
import {
  expandSource,
  presenceFromRun,
  PRESENCE_EVENT_LIMIT,
} from "../src/fin/presence.js";
import type { AgentRun } from "../src/types.js";

const at = (n: number) => new Date(1_700_000_000_000 + n * 1000).toISOString();
const run = (status: string, events: AgentRun["events"]): AgentRun => ({
  id: "run",
  status,
  events,
});

test("sources expand to cells for single addresses and ranges, and reject anything else", () => {
  assert.deepEqual(expandSource("Costs!B2"), {
    sheet: "Costs",
    cells: [{ row: 2, column: 2 }],
  });
  assert.deepEqual(expandSource("'Read me'!A1:B2")?.cells, [
    { row: 1, column: 1 },
    { row: 1, column: 2 },
    { row: 2, column: 1 },
    { row: 2, column: 2 },
  ]);
  assert.equal(expandSource("'Read me'!A1:B2")?.sheet, "Read me");
  assert.equal(expandSource("INV-17"), null);
  assert.equal(expandSource("Costs!ZZZ9"), null);
  assert.equal(expandSource(""), null);
});

test("markers come only from completed reading events with cell sources, newest first, attributed per agent", () => {
  const markers = presenceFromRun(
    run("running", [
      {
        name: "snapshot",
        status: "completed",
        detail: "",
        sources: [],
        at: at(0),
      },
      {
        agentId: "fin",
        name: "read_range",
        status: "completed",
        detail: "",
        sources: ["Costs!C2", "Costs!C3"],
        at: at(1),
      },
      {
        agentId: "reconcile",
        name: "read_source_record",
        status: "completed",
        detail: "",
        sources: ["INV-17"],
        at: at(2),
      },
      {
        agentId: "reconcile",
        name: "trace_dependencies",
        status: "completed",
        detail: "",
        sources: ["Costs!H2", "Costs!D2", "INV-17"],
        at: at(3),
      },
      {
        agentId: "fin",
        name: "read_range",
        status: "failed",
        detail: "",
        sources: ["Costs!Z9"],
        at: at(4),
      },
    ]),
  );
  assert.deepEqual(
    markers.map((m) => [m.agent, m.name, m.verb, m.cells, m.live]),
    [
      ["reconcile", "Rey", "traced", ["Costs!H2", "Costs!D2"], true],
      ["fin", "Fin", "read", ["Costs!C2", "Costs!C3"], true],
    ],
  );
});

test("finished runs keep their markers without the live flag, hidden runs show nothing, and the list is bounded", () => {
  const events: AgentRun["events"] = Array.from({ length: 30 }, (_, i) => ({
    agentId: "fin" as const,
    name: "read_range",
    status: "completed" as const,
    detail: "",
    sources: [`Costs!A${i + 1}`],
    at: at(i),
  }));
  const done = presenceFromRun(run("completed", events));
  assert.equal(done.length, PRESENCE_EVENT_LIMIT);
  assert.equal(done[0].cells[0], "Costs!A30");
  assert.equal(done[0].live, false);
  assert.deepEqual(presenceFromRun(run("completed", events), false), []);
  assert.deepEqual(presenceFromRun(null), []);
  // Unknown agent ids fall back to Fin rather than inventing an agent.
  const odd = presenceFromRun(
    run("completed", [
      {
        agentId: "ghost" as never,
        name: "read_range",
        status: "completed",
        detail: "",
        sources: ["Costs!A1"],
        at: at(0),
      },
    ]),
  );
  assert.equal(odd[0].name, "Fin");
});

test("each agent marks the grid in its own colour: Benji green, Fin and Rey as before", async () => {
  const { STARTERS, TAG_COLORS } = await import("../server/agent-defs.js");
  const run = {
    id: "r",
    status: "completed",
    events: [
      {
        agentId: "dashboards",
        name: "read_range",
        status: "completed",
        detail: "Read ISP!D2.",
        sources: ["ISP!D2"],
        at: "2026-09-18T00:00:00.000Z",
      },
      {
        agentId: "reconcile",
        name: "read_range",
        status: "completed",
        detail: "Read ISP!H20.",
        sources: ["ISP!H20"],
        at: "2026-09-18T00:00:01.000Z",
      },
    ],
  } as unknown as AgentRun;
  const markers = presenceFromRun(run, true, STARTERS as never);
  const color = (id: string) => markers.find((m) => m.agentId === id)?.color;
  assert.equal(color("dashboards"), TAG_COLORS.green);
  assert.equal(color("reconcile"), "#2f6fd6");
  assert.equal(TAG_COLORS.orange, "#c2622f");
});
