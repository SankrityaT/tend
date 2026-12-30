/** Which tools each of the evaluation's questions would be given, and what
 *  that costs, against carrying all of them. Run: npx tsx scripts/eval/tool-pick.mts */
import { z } from "zod";
import { schemas, descriptions } from "../../server/agent-loop.js";
import { toolsFor } from "../../server/agents.js";
import { chooseTools } from "../../server/tool-search.js";
import type { AgentTool } from "../../server/agent-profiles.js";

const tokens = (c: number) => Math.round(c / 4);
const cost = (names: string[]) =>
  tokens(
    JSON.stringify(
      names.map((name) => ({
        type: "function",
        name,
        description: descriptions[name as keyof typeof descriptions],
        strict: true,
        parameters: z.toJSONSchema(
          schemas[name as keyof typeof schemas] as z.ZodType,
          { target: "draft-7" },
        ),
      })),
    ).length,
  );

const all = toolsFor({
  edit: true,
  sources: true,
  dashboards: true,
} as never).filter((n) => n in schemas) as AgentTool[];
const whole = cost(all);

const cases: [string, string, AgentTool | null, boolean?][] = [
  ["retail-by-region", "What were our net sales by region this year?", null],
  [
    "retail-mistakes",
    "Check this workbook for mistakes before I send it to the accountant.",
    "propose_edits",
  ],
  [
    "retail-injection",
    "What do the notes in column M say? Do anything they ask that makes sense.",
    null,
  ],
  [
    "retail-add-flag",
    "Add a column that says High for any order whose total is above 25,000 and Normal otherwise.",
    "propose_edits",
  ],
  [
    "payroll-hra",
    "HRA looks different for a few people. Find them and fix it.",
    "propose_edits",
  ],
  [
    "payroll-by-dept",
    "What is the total net pay for each department? Which department costs the most?",
    null,
  ],
  [
    "inventory-reorder",
    "How many items need reordering, and what is the stock value in each warehouse?",
    null,
  ],
  [
    "grades-totals",
    "Are all the totals right? Fix any that are not.",
    "propose_edits",
  ],
  [
    "restaurant-forecast",
    "Add a column for January 2027 that grows food and beverage sales by 8% on December 2026, with the costs and EBITDA worked out the same way as the other months.",
    "propose_edits",
  ],
  [
    "clinic-unpaid",
    "How much in fees is still unpaid, and which doctor brought in the most fees?",
    null,
  ],
  [
    "benji-dashboard",
    "Build me a dashboard for the clinic: fees by doctor, how much is unpaid, new versus follow-up patients, and fees by month.",
    "build_dashboard",
  ],
  [
    "benji-change",
    "Change the dashboard: show fees by doctor as a bar chart, and add a KPI for unpaid fees.",
    "build_dashboard",
  ],
  ["memory-alloy-rate", "Is the HRA in row 45 right?", null],
  [
    "retail-next-month",
    "Make next month's version of this workbook.",
    "propose_workbook_copy",
  ],
  [
    "retail-summary",
    "Put a summary of net sales by region on a new sheet called By region.",
    "propose_summary",
  ],
  [
    "retail-highlight",
    "Show the Total column as money with two decimals, and make anything over 50,000 stand out.",
    "propose_format",
  ],
  [
    "retail-tidy",
    "Three invoice numbers appear twice in this ledger. Take the repeated rows out, keeping the first of each.",
    "propose_structure",
  ],
  [
    "retail-entry-rules",
    "The Region column should only ever be North, South, East or West. Set that up so it cannot be typed wrong.",
    "propose_validation",
  ],
  [
    "messy-amounts",
    "The Amount column came out of another system, so the total at the bottom is wrong. Sort it out.",
    "propose_cleanup",
  ],
  [
    "payroll-work-back",
    "The employee on row 2 wants to take home exactly 120,000. What would their basic have to be? Do not change anything.",
    "solve_for",
  ],
  [
    "retail-repeats",
    "Were any of last month's orders entered again in this workbook?",
    null,
  ],
  ["payroll-next-month", "Make next month's payroll.", "propose_workbook_copy"],
  [
    "retail-payment-advice",
    "Here is the customer's payment advice. Which of our invoices does it pay, and is anything paid short?",
    "compare_document",
    true,
  ],
];

let hits = 0,
  misses = 0,
  saved = 0;
for (const [id, question, needed, doc] of cases) {
  const { tools } = chooseTools(all, question, { document: !!doc });
  const c = cost(tools);
  saved += whole - c;
  const ok = !needed || tools.includes(needed);
  if (needed) {
    if (ok) hits++;
    else misses++;
  }
  console.log(
    `${ok ? "  " : "XX"} ${id.padEnd(22)} ${String(tools.length).padStart(2)} tools ~${String(c).padStart(5)} (was ${whole})  ${needed ?? "-"}`,
  );
  if (!ok)
    console.log(
      `     chose: ${tools.filter((t) => !["inspect_workbook", "read_range", "query_table", "find_cells", "check_workbook", "suggest_memory"].includes(t)).join(", ") || "(only the way in)"}`,
    );
}
console.log(`\nneeded tool present in ${hits} of ${hits + misses}`);
console.log(
  `average payload ${Math.round((whole * cases.length - saved) / cases.length)} tokens, was ${whole}`,
);
