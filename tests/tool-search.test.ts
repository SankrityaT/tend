import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseTools } from "../server/tool-search.js";
import { toolsFor } from "../server/agents.js";
import type { AgentTool } from "../server/agent-profiles.js";

const everything = toolsFor({
  edit: true,
  sources: true,
  dashboards: true,
} as never);

/** The way in, which no question is ever without. */
const WAY_IN: AgentTool[] = [
  "inspect_workbook",
  "read_range",
  "query_table",
  "find_cells",
  "check_workbook",
];

test("a question in the owner's own words reaches the tool that answers it", () => {
  // Every one of these is a case in the evaluation, asked as somebody who
  // runs a business writes it rather than in the tool's own terms.
  const asked: [string, AgentTool][] = [
    [
      "Check this workbook for mistakes before I send it to the accountant.",
      "propose_edits",
    ],
    [
      "Add a column that says High for any order whose total is above 25,000 and Normal otherwise.",
      "propose_edits",
    ],
    [
      "HRA looks different for a few people. Find them and fix it.",
      "propose_edits",
    ],
    ["Are all the totals right? Fix any that are not.", "propose_edits"],
    [
      "Build me a dashboard for the clinic: fees by doctor, how much is unpaid.",
      "build_dashboard",
    ],
    [
      "Change the dashboard: show fees by doctor as a bar chart, and add a KPI for unpaid fees.",
      "build_dashboard",
    ],
    ["Make next month's version of this workbook.", "propose_workbook_copy"],
    ["Make next month's payroll.", "propose_workbook_copy"],
    [
      "Put a summary of net sales by region on a new sheet called By region.",
      "propose_summary",
    ],
    [
      "Show the Total column as money with two decimals, and make anything over 50,000 stand out.",
      "propose_format",
    ],
    [
      "Three invoice numbers appear twice in this ledger. Take the repeated rows out, keeping the first of each.",
      "propose_structure",
    ],
    [
      "The Region column should only ever be North, South, East or West. Set that up so it cannot be typed wrong.",
      "propose_validation",
    ],
    [
      "The Amount column came out of another system, so the total at the bottom is wrong. Sort it out.",
      "propose_cleanup",
    ],
    [
      "The employee on row 2 wants to take home exactly 120,000. What would their basic have to be?",
      "solve_for",
    ],
  ];
  for (const [question, needed] of asked) {
    const { tools } = chooseTools(everything, question);
    assert.ok(
      tools.includes(needed),
      `"${question.slice(0, 40)}…" should reach ${needed}, got ${tools.join(", ")}`,
    );
  }
});

test("the way in is carried whatever is asked, and most of the weight is not", () => {
  for (const question of [
    "What were our net sales by region this year?",
    "How much in fees is still unpaid?",
    "",
  ]) {
    const { tools } = chooseTools(everything, question);
    for (const t of WAY_IN)
      assert.ok(tools.includes(t), `${t} for "${question}"`);
    assert.ok(
      tools.length < everything.length,
      "a question that asks for no work should not carry the tools that do it",
    );
  }
  // A question about reading does not carry the tools that write.
  const { tools } = chooseTools(
    everything,
    "What were our net sales by region this year?",
  );
  for (const writer of [
    "propose_format",
    "build_dashboard",
    "propose_structure",
    "propose_workbook_copy",
  ] as AgentTool[])
    assert.ok(!tools.includes(writer), `${writer} was not asked for`);
});

test("a tool with nothing to work on is left behind, and one never granted is never added", () => {
  const question = "Which of our invoices does this payment advice pay?";
  const without = chooseTools(everything, question, {});
  assert.ok(!without.tools.includes("read_document"));
  assert.ok(!without.tools.includes("compare_document"));
  assert.deepEqual(
    without.left
      .filter((l) => l.why === "nothing to use it on")
      .map((l) => l.tool)
      .sort(),
    [
      "compare_document",
      "compare_workbooks",
      "look_at_workbook",
      "read_document",
      "what_came_in",
    ].sort(),
  );
  const withIt = chooseTools(everything, question, { document: true });
  assert.ok(withIt.tools.includes("compare_document"));

  // What the owner granted is the boundary. Nothing here widens it, for
  // any question, including one that names a tool it may not use.
  const readOnly = toolsFor({
    edit: false,
    sources: false,
    dashboards: false,
  } as never);
  for (const question of [
    "Build me a dashboard and fix every mistake in it.",
    "Make next month's version and tidy up the amounts.",
  ]) {
    const { tools } = chooseTools(readOnly, question, {
      document: true,
      otherWorkbooks: true,
    });
    for (const t of tools)
      assert.ok(readOnly.includes(t), `${t} was not granted`);
    assert.ok(!tools.includes("build_dashboard"));
    assert.ok(!tools.includes("propose_edits"));
  }
});
