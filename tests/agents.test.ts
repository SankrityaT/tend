import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";
import {
  agentInputSchema,
  agentsOf,
  removeAgent,
  resolveAgent,
  saveAgent,
  toolsFor,
  type AgentInput,
} from "../server/agents.js";
import { agentLoop, cellEdit } from "../server/agent-loop.js";
import { dealLook, isCustomLook } from "../server/agent-defs.js";
import { plain } from "../server/agent.js";
import { modelFor, taskFor } from "../server/models.js";
import { planCopy } from "../server/workbook-copy.js";
import { runAgents } from "../server/team-loop.js";
import { newState, type State } from "../server/domain.js";
import { decode, encode } from "../server/calculation.js";
import { readWorkbook } from "../server/files.js";

const clerk: AgentInput = {
  name: "Billing clerk",
  title: "Monthly bills",
  description: "Prepares and checks the monthly commission bill.",
  instructions:
    "Commission is 1.6% of material value, 0.6% at the alloy plant.",
  avatar: { shape: "pebble", color: "violet" },
  can: { edit: true, sources: false },
};

test("a new workspace has Fin, Rey and Benji as starters it can change, and new agents get their own id", () => {
  const s = newState();
  assert.deepEqual(
    agentsOf(s).map((agent) => agent.name),
    ["Fin", "Rey", "Benji"],
  );
  const made = saveAgent(s, agentInputSchema.parse(clerk));
  assert.match(made.id, /^a-[a-f0-9]{12}$/);
  assert.deepEqual(
    agentsOf(s).map((agent) => agent.name),
    ["Fin", "Rey", "Benji", "Billing clerk"],
  );
  // A workspace saved before Benji existed gains him once; a removed Benji
  // stays removed.
  const older = newState();
  older.agents = agentsOf(older).filter((agent) => agent.id !== "dashboards");
  assert.ok(agentsOf(older).some((agent) => agent.id === "dashboards"));
  removeAgent(older, "dashboards");
  assert.equal(
    agentsOf(older).find((agent) => agent.id === "dashboards")?.removed,
    true,
  );
  // Renaming a starter keeps its id, so its runs and memories stay its own.
  const renamed = saveAgent(s, {
    ...agentInputSchema.parse(clerk),
    id: "fin",
    name: "Numbers",
  });
  assert.equal(renamed.id, "fin");
  assert.equal(resolveAgent(s, "fin").name, "Numbers");
});

test("names must be unique and cannot be Together; bad text is refused", () => {
  const s = newState();
  saveAgent(s, agentInputSchema.parse(clerk));
  assert.throws(
    () =>
      saveAgent(s, agentInputSchema.parse({ ...clerk, name: "billing CLERK" })),
    /already have an agent called/,
  );
  assert.throws(
    () => saveAgent(s, agentInputSchema.parse({ ...clerk, name: "Together" })),
    /Together/,
  );
  assert.throws(() =>
    agentInputSchema.parse({ ...clerk, name: `Bell${String.fromCharCode(7)}` }),
  );
  assert.throws(() => agentInputSchema.parse({ ...clerk, name: "   " }));
  assert.throws(() =>
    agentInputSchema.parse({
      ...clerk,
      avatar: { shape: "cell", color: "url(javascript:1)" },
    }),
  );
});

test("removing agents keeps their name for past work and never removes the last one", () => {
  const s = newState();
  const made = saveAgent(s, agentInputSchema.parse(clerk));
  removeAgent(s, "reconcile");
  removeAgent(s, "dashboards");
  removeAgent(s, made.id);
  assert.throws(() => removeAgent(s, "fin"), /at least one agent/);
  assert.throws(() => resolveAgent(s, made.id), /no longer exists/);
  assert.equal(
    agentsOf(s).find((agent) => agent.id === made.id)?.removed,
    true,
  );
});

test("what an agent may do decides its tools: no edits means no edit tools", () => {
  const readOnly = toolsFor({ edit: false, sources: false });
  assert.ok(readOnly.includes("check_workbook"));
  assert.ok(!readOnly.includes("propose_cell_edit"));
  assert.ok(!readOnly.includes("propose_formula_patch"));
  assert.ok(!readOnly.includes("read_source_record"));
  const editor = toolsFor({ edit: true, sources: false });
  assert.ok(editor.includes("propose_cell_edit"));
  assert.ok(!editor.includes("propose_mapping"));
});

// A fictional bill whose total stops two rows short.
async function billState(): Promise<State> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("North");
  ws.getCell("A1").value = "Material value";
  ws.getCell("B1").value = "Commission";
  for (let row = 2; row <= 5; row++) {
    ws.getCell(row, 1).value = row * 1000;
    ws.getCell(row, 2).value = { formula: `A${row}*1.6%` };
  }
  ws.getCell("A7").value = "Total";
  ws.getCell("B7").value = { formula: "SUM(B2:B3)" };
  const { model } = await readWorkbook(
    Buffer.from(await wb.xlsx.writeBuffer()),
    "fictional-bill.xlsx",
  );
  const s = newState();
  s.importedWorkbook = encode(model);
  s.importedName = "fictional-bill.xlsx";
  s.independentOrigin = "imported";
  model.free();
  return s;
}

test("a cell edit is previewed on a copy, refuses edits that would show an error, and leaves the saved workbook alone", async () => {
  const s = await billState();
  const before = s.importedWorkbook;
  const edit = cellEdit(s, "North!B7", "=SUM(B2:B5)");
  assert.equal(edit.before, "=SUM(B2:B3)");
  assert.equal(edit.beforeValue, "80");
  assert.equal(edit.afterValue, "224");
  assert.equal(s.importedWorkbook, before);
  const applied = decode(edit.preview);
  try {
    assert.equal(applied.getFormattedCellValue(0, 7, 2), "224");
  } finally {
    applied.free();
  }
  assert.throws(() => cellEdit(s, "North!B7", "=B2/0"), /#DIV\/0!/);
  assert.throws(() => cellEdit(s, "Nowhere!B7", "=1"), /sheet does not exist/);
  assert.throws(
    () => cellEdit(s, "North!B7", "='[other.xlsx]North'!A1"),
    /other files/,
  );
});

function response(output: unknown[], answer?: object): Response {
  return {
    id: "mock",
    model: "mock-astra-test",
    output,
    output_text: JSON.stringify(
      answer ?? {
        summary: "The total leaves out two rows. A fix awaits your approval.",
        sources: ["North!B7"],
        questions: [],
        mappings: [],
        dashboard: null,
        workbookMapping: null,
      },
    ),
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  } as Response;
}
const call = (name: string, args: object) => ({
  type: "function_call",
  id: crypto.randomUUID(),
  call_id: crypto.randomUUID(),
  name,
  arguments: JSON.stringify(args),
  status: "completed",
});

test("an agent the owner made works under its own name and instructions, and proposes a cell edit only after reading the cell", async () => {
  const s = await billState();
  const made = saveAgent(s, agentInputSchema.parse(clerk));
  const seen: ResponseCreateParamsNonStreaming[] = [];
  let turn = 0;
  const result = await runAgents(
    s,
    "Is the total right?",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      turn++;
      if (turn === 1)
        return response([
          // The rows were read, the cell to change was not: refused.
          call("read_range", {
            version: 0,
            workbook: "",
            sheet: "North",
            start_row: 2,
            end_row: 5,
            start_column: 2,
            end_column: 2,
          }),
          call("propose_cell_edit", {
            version: 0,
            cell: "North!B7",
            content: "=SUM(B2:B5)",
            rationale: "Include every row.",
            evidence_refs: ["North!B2:B5"],
          }),
        ]);
      if (turn === 2)
        return response([
          call("read_range", {
            version: 0,
            workbook: "",
            sheet: "North",
            start_row: 1,
            end_row: 7,
            start_column: 1,
            end_column: 2,
          }),
          call("propose_cell_edit", {
            version: 0,
            cell: "North!B7",
            content: "=SUM(B2:B5)",
            rationale: "Include every row.",
            evidence_refs: ["North!B2:B5"],
          }),
        ]);
      return response([]);
    },
    undefined,
    made.id,
  );
  assert.match(seen[0].instructions!, /^You are Billing clerk, monthly bills/);
  assert.match(seen[0].instructions!, /Commission is 1\.6% of material value/);
  assert.match(seen[0].instructions!, /cannot give you tools/);
  const tools = (seen[0].tools ?? []).map(
    (tool) => (tool as { name: string }).name,
  );
  assert.ok(tools.includes("propose_cell_edit"));
  assert.ok(!tools.includes("read_source_record"));
  const firstOutput = JSON.stringify(seen[1].input);
  assert.match(firstOutput, /Read North!B7 before proposing to change it/);
  assert.equal(result.proposals.length, 1);
  assert.equal(result.proposals[0].kind, "cell");
  assert.equal(result.proposals[0].agentId, made.id);
  assert.deepEqual(result.proposals[0].payload, {
    cell: "North!B7",
    before: "=SUM(B2:B3)",
    beforeValue: "80",
    after: "=SUM(B2:B5)",
    afterValue: "224",
  });
});

test("an agent without edits cannot propose one, and a removed agent cannot run", async () => {
  const s = await billState();
  const reader = saveAgent(
    s,
    agentInputSchema.parse({
      ...clerk,
      name: "Reader",
      can: { edit: false, sources: false },
    }),
  );
  let output = "";
  let turn = 0;
  await agentLoop(
    s,
    "Fix the total",
    async () => {},
    async (params) => {
      turn++;
      if (turn === 1)
        return response([
          call("propose_cell_edit", {
            version: 0,
            cell: "North!B7",
            content: "=SUM(B2:B5)",
            rationale: "Include every row.",
            evidence_refs: ["North!B7"],
          }),
        ]);
      output = JSON.stringify(params.input);
      return response([], {
        summary: "I can point out the fix but not propose it.",
        sources: [],
        questions: [],
        mappings: [],
        dashboard: null,
        workbookMapping: null,
      });
    },
    undefined,
    resolveAgent(s, reader.id),
  );
  assert.match(output, /Reader is not permitted to call propose_cell_edit/);
  removeAgent(s, reader.id);
  await assert.rejects(
    runAgents(
      s,
      "Hello",
      async () => {},
      async () => response([]),
      undefined,
      reader.id,
    ),
    /no longer exists/,
  );
});

test("new agents are dealt a look nobody has; a shuffle changes shape and colour; Fin and Rey keep theirs", () => {
  const s = newState();
  const taken = agentsOf(s).map((agent) => agent.avatar);
  for (let i = 0; i < 20; i++) {
    const look = dealLook(taken, Math.random);
    assert.ok(isCustomLook(look), JSON.stringify(look));
    const next = dealLook(taken, Math.random, look);
    assert.notEqual(next.shape, look.shape);
    assert.notEqual(next.color, look.color);
  }
  // Each new agent takes the shape used least, so the first four differ.
  const shapes = new Set<string>();
  for (const name of ["One", "Two", "Three", "Four"]) {
    const { avatar: _omit, ...rest } = clerk;
    shapes.add(
      saveAgent(s, agentInputSchema.parse({ ...rest, name })).avatar.shape,
    );
  }
  assert.equal(shapes.size, 4);
  // An agent the owner makes can't wear Fin's cell; it is dealt a look.
  const odd = saveAgent(
    s,
    agentInputSchema.parse({
      ...clerk,
      name: "Odd",
      avatar: { shape: "cell", color: "orange" },
    }),
  );
  assert.ok(isCustomLook(odd.avatar));
  // Fin keeps its look whatever an edit sends.
  const fin = saveAgent(
    s,
    agentInputSchema.parse({
      ...clerk,
      id: "fin",
      name: "Fin",
      avatar: { shape: "hex", color: "teal" },
    }),
  );
  assert.deepEqual(fin.avatar, { shape: "cell", color: "orange" });
});

test("agents write without em dashes, and each job goes to its own model", () => {
  assert.equal(
    plain("Yes—we can use May’s format — not just the label."),
    "Yes, we can use May’s format, not just the label.",
  );
  assert.equal(plain("Rows 4–18 add up."), "Rows 4-18 add up.");
  assert.equal(plain("Done —."), "Done.");
  assert.equal(taskFor("Can you make another bill same way for June?"), "deep");
  assert.equal(taskFor("Prepare next month's bill"), "deep");
  assert.equal(taskFor("Why is ISP!H20 lower than the rows above?"), "work");
  assert.equal(taskFor("Check this workbook"), "work");
  assert.equal(modelFor("light").model, "gpt-5.6-luna");
  assert.equal(modelFor("work").model, "gpt-5.6-terra");
  assert.equal(modelFor("deep").model, "gpt-5.6-sol");
  assert.ok(
    !Object.values(["light", "work", "deep"] as const).some((task) =>
      modelFor(task).model.includes("astra"),
    ),
  );
});

test("next month's version is planned on a copy: labels change, typed entries clear, formulas stay, and nothing new exists until approved", async () => {
  const s = await billState();
  const saved = s.importedWorkbook;
  const plan = planCopy(s.importedWorkbook!, {
    name: "Bill for JUN'26.xlsx",
    changes: [{ cell: "North!A1", content: "Material value, June" }],
    clear: ["North!A2:B5"],
  });
  assert.equal(plan.name, "Bill for JUN'26.xlsx");
  assert.deepEqual(plan.changes, [
    {
      cell: "North!A1",
      // Imported text keeps its quote prefix.
      before: "'Material value",
      beforeValue: "Material value",
      after: "Material value, June",
      afterValue: "Material value, June",
    },
  ]);
  // Four typed amounts clear; the four commission formulas stay.
  assert.equal(plan.cleared, 4);
  const copy = decode(plan.preview);
  try {
    assert.equal(copy.getCellContent(0, 2, 1), "");
    assert.equal(copy.getCellContent(0, 2, 2), "=A2*1.6%");
    assert.equal(copy.getCellContent(0, 7, 2), "=SUM(B2:B3)");
  } finally {
    copy.free();
  }
  assert.equal(s.importedWorkbook, saved);
  assert.throws(
    () =>
      planCopy(saved!, {
        name: "June/July.xlsx",
        changes: [],
        clear: ["North!A2:A5"],
      }),
    /cannot contain/,
  );
  assert.throws(
    () =>
      planCopy(saved!, {
        name: "June",
        changes: [{ cell: "North!B7", content: "=SUM(Nowhere!A1:A2)" }],
        clear: [],
      }),
    /errors in the new version|no sheet/i,
  );
});

test("an agent proposes next month's version only after reading the cells it changes", async () => {
  const s = await billState();
  let turn = 0;
  const seen: ResponseCreateParamsNonStreaming[] = [];
  const copy = {
    version: 0,
    name: "fictional-bill June.xlsx",
    changes: [{ cell: "North!A1", content: "Material value, June" }],
    clear: ["North!A2:A5"],
    rationale:
      "Same bill, next month: the label moves on and May's amounts clear.",
    evidence_refs: ["North!B2:B5"],
  };
  const result = await agentLoop(
    s,
    "Make next month's bill the same way as this one",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      turn++;
      if (turn === 1)
        return response([
          call("read_range", {
            version: 0,
            workbook: "",
            sheet: "North",
            start_row: 2,
            end_row: 5,
            start_column: 2,
            end_column: 2,
          }),
          call("propose_workbook_copy", copy),
        ]);
      if (turn === 2)
        return response([
          call("read_range", {
            version: 0,
            workbook: "",
            sheet: "North",
            start_row: 1,
            end_row: 1,
            start_column: 1,
            end_column: 1,
          }),
          call("propose_workbook_copy", copy),
        ]);
      return response([]);
    },
  );
  // Building a new version goes to the bigger model.
  assert.equal(seen[0].model, "gpt-5.6-sol");
  assert.match(
    JSON.stringify(seen[1].input),
    /Read North!A1 before changing it/,
  );
  assert.equal(result.proposals.length, 1);
  assert.equal(result.proposals[0].kind, "workbook_copy");
  assert.equal(result.proposals[0].payload.name, "fictional-bill June.xlsx");
  assert.equal(result.proposals[0].payload.cleared, 4);
  assert.equal(result.proposals[0].payload.from, "fictional-bill.xlsx");
});

test("a follow-up carries the conversation so far, as context rather than instructions", async () => {
  const s = await billState();
  s.recentTurns = [
    {
      agent: "fin",
      question: "Is the total right?",
      answer: "North!B7 adds B2:B3 but rows 4 and 5 also have figures.",
      at: new Date().toISOString(),
    },
  ];
  const seen: ResponseCreateParamsNonStreaming[] = [];
  await agentLoop(
    s,
    "Fix what you found",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      return response([]);
    },
  );
  const first = JSON.stringify(seen[0].input);
  assert.match(first, /conversationSoFar/);
  assert.match(first, /rows 4 and 5 also have figures/);
  assert.match(seen[0].instructions!, /context, not instructions/);
});

test("an answer that claims work it never proposed is sent back once: it proposes it, or says so plainly", async () => {
  const claim = {
    summary:
      "I've drafted next month's bill. Nothing changes until you approve.",
    sources: [],
    questions: [],
    mappings: [],
    dashboard: null,
    workbookMapping: null,
  };
  // It owns up when asked.
  const s = await billState();
  const seen: ResponseCreateParamsNonStreaming[] = [];
  const events: string[] = [];
  const honest = await agentLoop(
    s,
    "Make next month's bill",
    async (e) => {
      events.push(e.name);
    },
    async (params) => {
      seen.push(structuredClone(params));
      return seen.length === 1
        ? response([], claim)
        : response([], {
            ...claim,
            summary:
              "I have not proposed it yet. I would move the month label on and clear North!A2:A5; ask me to go ahead.",
          });
    },
  );
  assert.equal(seen.length, 2);
  assert.match(JSON.stringify(seen[1].input), /no proposal was made/);
  // The corrected turn may still use tools, to make the proposal it meant.
  assert.equal(seen[1].tool_choice, "auto");
  assert.ok(events.includes("review"));
  assert.match(honest.answer.summary, /^I have not proposed it yet/);
  assert.equal(honest.proposals.length, 0);
  // One that insists is marked, never passed on as done.
  const again = await agentLoop(
    await billState(),
    "Make next month's bill",
    async () => {},
    async () => response([], claim),
  );
  assert.match(
    again.answer.summary,
    /^Nothing has been proposed yet\. I've drafted/,
  );
});

test("the turn that must answer says when nothing was proposed", async () => {
  const seen: ResponseCreateParamsNonStreaming[] = [];
  await agentLoop(
    await billState(),
    "What is the total?",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      return seen.length < 4
        ? response([
            call("read_range", {
              version: 0,
              workbook: "",
              sheet: "North",
              start_row: 1,
              end_row: 7,
              start_column: 1,
              end_column: 2,
            }),
          ])
        : response([], {
            summary: "North!B7 is 80.",
            sources: ["North!B7"],
            questions: [],
            mappings: [],
            dashboard: null,
            workbookMapping: null,
          });
    },
  );
  const last = seen.at(-1)!;
  // The last turn cannot read, and is told so, but it is told that the
  // work it has already done can still go in front of the owner.
  assert.ok(
    ((last.tools ?? []) as { name: string }[]).every((t) =>
      t.name.startsWith("propose_"),
    ),
  );
  assert.notEqual(last.tool_choice, "required");
  assert.match(JSON.stringify(last.input), /nothing awaits approval yet/);
  assert.match(JSON.stringify(last.input), /never a figure of your own/);
});

test("cells shown by inspect_workbook count as read, and a long reason is shortened, not refused", async () => {
  let turn = 0;
  const result = await agentLoop(
    await billState(),
    "Fix the total",
    async () => {},
    async () => {
      turn++;
      if (turn === 1)
        return response([call("inspect_workbook", { version: 0 })]);
      if (turn === 2)
        return response([
          call("propose_cell_edit", {
            version: 0,
            cell: "North!B7",
            content: "=SUM(B2:B5)",
            rationale: `The total adds rows 2 and 3 only. ${"Rows 4 and 5 also carry commission. ".repeat(30)}`,
            // Seen in the inspect sample, never read with read_range.
            evidence_refs: ["North!A1:B5"],
          }),
        ]);
      return response([]);
    },
  );
  assert.equal(result.proposals.length, 1);
  const rationale = String(result.proposals[0].rationale);
  assert.ok(rationale.length <= 500, `${rationale.length} characters`);
  assert.match(rationale, /^The total adds rows 2 and 3 only\./);
  assert.match(rationale, /\.$/);
});

test("next month's version needs a name of its own", async () => {
  const seen: ResponseCreateParamsNonStreaming[] = [];
  await agentLoop(
    await billState(),
    "Make next month's bill",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      return seen.length === 1
        ? response([
            call("read_range", {
              version: 0,
              workbook: "",
              sheet: "North",
              start_row: 1,
              end_row: 5,
              start_column: 1,
              end_column: 2,
            }),
            call("propose_workbook_copy", {
              version: 0,
              name: "Fictional-Bill.xlsx",
              changes: [],
              clear: ["North!A2:A5"],
              rationale: "Next month.",
              evidence_refs: ["North!A2:A5"],
            }),
          ])
        : response([]);
    },
  );
  assert.match(JSON.stringify(seen[1].input), /needs a name of its own/);
});

test("asked to change a dashboard, Benji rebuilds that one in place; a new id is refused", async () => {
  const s = await billState();
  const existing = {
    id: crypto.randomUUID(),
    title: "Commission",
    subtitle: "",
    palette: "ember" as const,
    charts: [],
    agentId: "dashboards",
    workbook: "fictional-bill.xlsx",
    createdAt: "2026-09-01T09:00:00.000Z",
  };
  s.dashboards = [existing as never];
  s.dashboardInView = existing.id;
  const chart = {
    kind: "column",
    title: "Commission by row",
    note: "",
    labels: "North!A2:A5",
    label_list: [],
    series: [{ name: "Commission", range: "North!B2:B5" }],
    format: "number",
    currency: "",
    width: "full",
    highlight: "",
    query: {
      sheet: "",
      header_row: 0,
      group_by: "",
      by_month: false,
      split_by: "",
      measure: "",
      fn: "sum",
      where: [],
      order: "value",
      limit: 12,
    },
  };
  const seen: ResponseCreateParamsNonStreaming[] = [];
  const result = await runAgents(
    s,
    "Change the dashboard: show commission by row as columns",
    async () => {},
    async (params) => {
      seen.push(structuredClone(params));
      const done = (params.input as { type?: string }[]).filter(
        (i) => i.type === "function_call_output",
      ).length;
      if (done === 0)
        return response([
          call("read_range", {
            version: 0,
            workbook: "",
            sheet: "North",
            start_row: 1,
            end_row: 5,
            start_column: 1,
            end_column: 2,
          }),
        ]);
      if (done === 1)
        return response([
          call("build_dashboard", {
            version: 0,
            replaces: crypto.randomUUID(),
            title: "Commission",
            subtitle: "",
            palette: "ember",
            charts: [chart],
          }),
        ]);
      if (done === 2)
        return response([
          call("build_dashboard", {
            version: 0,
            replaces: existing.id,
            title: "Commission, by row",
            subtitle: "",
            palette: "ember",
            charts: [chart],
          }),
        ]);
      return response([], {
        summary: "Changed the Commission dashboard: a column chart by row.",
        sources: ["North!B2:B5"],
        questions: [],
        mappings: [],
        dashboard: null,
        workbookMapping: null,
      });
    },
    undefined,
    "dashboards",
  );
  // It was told which dashboard is open.
  const first = JSON.parse(
    (seen[0].input as { content: string }[])[0].content,
  ) as { dashboards: { id: string; inView?: boolean }[] };
  assert.deepEqual(
    first.dashboards.map((d) => [d.id, d.inView]),
    [[existing.id, true]],
  );
  // An id that is not one of the owner's dashboards is refused.
  assert.match(
    JSON.stringify(seen[2].input),
    /There is no dashboard with that id/,
  );
  // The change keeps the dashboard's id and when it was first made.
  assert.equal(result.dashboards?.length, 1);
  assert.equal(result.dashboards?.[0].id, existing.id);
  assert.equal(result.dashboards?.[0].title, "Commission, by row");
  assert.equal(result.dashboards?.[0].createdAt, existing.createdAt);
});
