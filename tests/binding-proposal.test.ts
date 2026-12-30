import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyMappingNote,
  projectIdFromName,
  proposeBinding,
  summarizeProposal,
  type InspectedSheet,
} from "../src/binding-proposal.js";

const ledger: InspectedSheet = {
  name: "Project Ledger",
  maxRow: 12,
  maxCol: 8,
  headers: [
    {
      row: 8,
      values: [
        { column: 1, value: "Task" },
        { column: 2, value: "Code" },
        { column: 3, value: "Paid" },
        { column: 4, value: "Invoice total" },
        { column: 5, value: "Forecast" },
        { column: 6, value: "Budget" },
        { column: 7, value: "Contract" },
        { column: 8, value: "To complete" },
      ],
      columns: {
        name: 1,
        code: 2,
        paid: 3,
        invoiced: 4,
        forecast: 5,
        budget: 6,
        committed: 7,
        remaining: 8,
      },
    },
  ],
  sample: [
    { row: 10, column: 2, value: "SURVEY", formula: null },
    { row: 12, column: 2, value: "FRAME", formula: null },
  ],
};
const notes: InspectedSheet = {
  name: "Read me",
  maxRow: 1,
  maxCol: 1,
  headers: [],
  sample: [{ row: 1, column: 1, value: "Fictional", formula: null }],
};

test("the proposal picks the sheet with the most recognized headers and parks unnamed meanings past the data", () => {
  const proposal = proposeBinding([notes, ledger]);
  assert.equal(proposal.binding.sheet, "Project Ledger");
  assert.equal(proposal.binding.headerRow, 8);
  assert.equal(proposal.binding.totalRow, 13);
  assert.deepEqual(proposal.binding.columns, {
    code: 2,
    name: 1,
    budget: 6,
    committed: 7,
    invoiced: 4,
    paid: 3,
    remaining: 8,
    forecast: 5,
    variance: 9,
    outstanding: 10,
  });
  const summary = summarizeProposal(proposal, [notes, ledger]);
  assert.deepEqual(summary.missingInputs, []);
  assert.equal(summary.costRows, 2);
  assert.equal(
    summary.columns.find((c) => c.key === "variance")?.status,
    "formula",
  );
  assert.equal(
    summary.columns.find((c) => c.key === "budget")?.header,
    "Budget",
  );
  assert.deepEqual(summary.duplicates, []);
});

test("a sheet without a paid column is reported as missing, not guessed", () => {
  const partial: InspectedSheet = {
    ...ledger,
    headers: [
      {
        ...ledger.headers[0],
        values: ledger.headers[0].values.filter((v) => v.column !== 3),
        columns: { ...ledger.headers[0].columns, paid: undefined },
      },
    ],
  };
  const summary = summarizeProposal(proposeBinding([partial]), [partial]);
  assert.deepEqual(summary.missingInputs, ["Paid to date"]);
  assert.equal(
    summary.columns.find((c) => c.key === "paid")?.status,
    "missing",
  );
});

test("a one-sentence note corrects columns, rows, the project and the baseline month", () => {
  const proposal = proposeBinding([ledger]);
  const result = applyMappingNote(
    "This is the Meadow Works project, baseline January 2026, totals on row 15, and unpaid invoices are in column J.",
    proposal,
    [ledger],
  );
  assert.ok(result);
  assert.equal(result.proposal.binding.projectName, "Meadow Works");
  assert.equal(result.proposal.binding.projectId, "MEADOW-WORKS");
  assert.equal(result.proposal.binding.period, "2026-01");
  assert.equal(result.proposal.binding.totalRow, 15);
  assert.equal(result.proposal.binding.columns.outstanding, 10);
  assert.ok(result.proposal.known.includes("outstanding"));
  assert.deepEqual(result.applied, [
    "Unpaid invoices → column J",
    "Total row → 15",
    "Baseline → 2026-01",
    "Project → Meadow Works (MEADOW-WORKS)",
  ]);
});

test("notes read column letters both ways, keep explicit IDs, and refuse to guess from small talk", () => {
  const proposal = proposeBinding([ledger]);
  const columns = applyMappingNote(
    "column C is paid to date and budget = F; project id MDW; period 2026-03",
    proposal,
    [ledger],
  );
  assert.ok(columns);
  assert.equal(columns.proposal.binding.columns.paid, 3);
  assert.equal(columns.proposal.binding.columns.budget, 6);
  assert.equal(columns.proposal.binding.projectId, "MDW");
  assert.equal(columns.proposal.binding.period, "2026-03");
  // "a" in ordinary prose is not column A.
  assert.equal(
    applyMappingNote("the budget is a rough number", proposal, [ledger]),
    null,
  );
  assert.equal(applyMappingNote("hello there", proposal, [ledger]), null);
  assert.equal(applyMappingNote("", proposal, [ledger]), null);
  // Switching sheets re-reads that sheet.
  const switched = applyMappingNote("use the Read me sheet", proposal, [
    ledger,
    notes,
  ]);
  assert.equal(switched?.proposal.binding.sheet, "Read me");
  assert.equal(switched?.applied[0], "Sheet → Read me");
});

test("project IDs are derived from names within the server's rules", () => {
  assert.equal(projectIdFromName("Meadow Works"), "MEADOW-WORKS");
  assert.equal(projectIdFromName("  Alder & Court 2026 "), "ALDER-COURT-2026");
  assert.equal(projectIdFromName("!!!"), "PROJECT");
  assert.ok(projectIdFromName("x".repeat(80)).length <= 40);
});
