import type { AgentTool } from "./agent-profiles.js";

/**
 * Which tools a run is given.
 *
 * Every tool is sent whole on every turn: its name, its description and
 * its entire JSON schema. Thirty-one of them is about 9,500 tokens before
 * the agent has read a single cell, paid again on every turn of every run,
 * which on the runs measured was a third to a half of everything sent. It
 * also gets worse with every domain Tend learns, which is the opposite of
 * what breadth needs.
 *
 * So a run is given what it needs. Two things decide that, in this order:
 *
 * What cannot work is dropped. With no document attached there is nothing
 * for read_document to read; with no other workbooks there is nothing to
 * compare against. Those tools would fail if called, so their cost buys
 * nothing at all.
 *
 * What is left is decided by what it costs. A tool cheap enough that
 * choosing wrongly would cost more than carrying it is always carried. The
 * expensive ones, which are most of the weight, are matched against the
 * question in the owner's own words: somebody asking what a formula does
 * is not about to want a dashboard.
 *
 * Nothing here decides what an agent is allowed to do: that is settled
 * before this runs, by what the owner granted it. This only decides what
 * is worth carrying, and a tool it leaves out is one the agent could have
 * used but did not need. Where it is wrong the run is worse, so it is
 * measured against the evaluation rather than asserted.
 */

/**
 * The tools not worth deciding about.
 *
 * What a tool costs decides this, not what it does. These are the ones
 * under about 250 tokens, where choosing wrongly costs a whole run and
 * carrying them always costs almost nothing: the ways of looking at a
 * workbook, and each agent's cheapest way to propose something, without
 * which a run can only talk. Together they are about a third of the whole
 * payload and they cover most of what most questions need.
 *
 * Everything above that line has to be asked for. That is where the weight
 * is: propose_format alone is more than seven of these. `npx tsx
 * scripts/eval/tool-cost.mts` prints what every tool costs, which is how
 * this list is checked when tools change.
 *
 * query_table is the exception, kept although it is not cheap. Every
 * question about what is in a large sheet goes through it, and a question
 * about data does not reliably say so in words this could match.
 */
const ALWAYS: readonly AgentTool[] = [
  // Looking.
  "inspect_workbook",
  "read_range",
  "query_table",
  "find_cells",
  "check_workbook",
  "trace_dependencies",
  "solve_for",
  "read_source_record",
  "read_document",
  "compare_document",
  "look_at_workbook",
  "compare_workbooks",
  "what_came_in",
  // The cheapest way each agent has to propose anything at all.
  "propose_cell_edit",
  "propose_mapping",
  "propose_record_match",
  "propose_formula_patch",
  "suggest_memory",
];

/** What has to be in front of the agent for a tool to do anything at all.
 *  Without it the tool can only fail, so it is not worth its weight. */
const NEEDS: Partial<Record<AgentTool, keyof InReach>> = {
  what_came_in: "accounts",
  compare_document: "document",
  read_document: "document",
  look_at_workbook: "otherWorkbooks",
  compare_workbooks: "otherWorkbooks",
};

/**
 * What people call these things when they ask for them.
 *
 * A tool's description is written for the model deciding whether to call
 * it, in the words of the thing it does: "a number format (currency,
 * thousands, percentages)". Somebody who runs a shop writes "show it as
 * money with two decimals". Matching one against the other finds nothing.
 * These are the owner's side of that, and most of them are already in the
 * agent's instructions as prose; here they are searchable rather than only
 * readable.
 */
const alsoCalled: Partial<Record<AgentTool, string>> = {
  propose_format:
    "how it looks, show amounts as money, as currency, with decimals, percent, make the totals stand out, bold, italic, underline, highlight what is over a number, colour the cells, shade, mark the rows, font size, centre, align, wrap the text, make it readable, style",
  propose_validation:
    "should only ever be, only allow, must be one of, cannot be typed wrong, stop it being entered wrong, restrict what can be entered, a dropdown to pick from, a list to choose from, allowed values, set that up so, prevent mistakes being typed",
  propose_cleanup:
    "came out of another system, exported from, tidy it up, clean it up, messy, stray spaces, trailing spaces, numbers kept as text, stored as text, will not add up, the total at the bottom is wrong, sort it out, fix the formatting of the values",
  propose_structure:
    "take the rows out, remove the repeated rows, remove duplicates, appear twice, entered again, delete a column, delete rows, insert a column, add rows, keeping the first of each",
  propose_summary:
    "a summary, summarise, sum up by, totals by, broken down by, grouped by, a pivot table, put it on a new sheet, one line for each",
  propose_workbook_copy:
    "next month's version, make next month's, make the new month, a copy of this workbook, start the new period, roll it forward, duplicate this workbook, same again for",
  build_dashboard:
    "a dashboard, a chart, a graph, a KPI, plot it, visualise, show it as a picture, something better to look at than a spreadsheet",
  propose_edits:
    "add a column that says, fill the formula down, fix them, fix it, fix any that are not, mistakes, errors, what is wrong, anything broken, check it over before I send it, before the accountant sees it, put it right, make it right, set these values, work it out, calculate, add a sheet, grow by, forecast, put a formula in",
  propose_cell_edit: "fix this one cell, change this cell, is this cell right",
  solve_for:
    "work backwards, what would it have to be, what rate brings, to take home exactly, so that it comes out at, goal seek",
  why_not_found:
    "why is it not finding, shows N/A, the lookup is empty, vlookup is not working, xlookup, match is failing",
  tie_out:
    "does the money tie out, match the deposits, against the bank statement, reconcile the takings",
  propose_tie_out:
    "write the reconciliation into the workbook, put the tie out on a sheet",
  ready_to_close:
    "can I close the month, is the month ready, what is in the way of closing, sign off the month",
  tax_look: "the tax, VAT, GST, sales tax, the rate on these lines",
  what_a_month_came_to:
    "what did the month come to, how did we do this month, what was taken, what the processors kept",
  compare_workbooks:
    "what changed, what is different, what the accountant altered, against last month's file",
  look_at_workbook: "in my other workbook, the other file, the one called",
  compare_document:
    "the attached, this bill, this statement, this payment advice, does it match our invoices, paid short",
  read_document: "what does the document say, read the attachment, its lines",
  trace_dependencies: "where does this number come from, what feeds this cell",
  read_source_record: "the source record, the original record",
  propose_mapping: "which cost code, map the vendor, what this supplier is",
  propose_record_match: "match this record, which row this belongs to",
  propose_formula_patch: "change the formula in the mapped cell",
};

const STOP = new Set(
  (
    "a an and are as at be but by can do does for from has have how i if in is it its me my not of on or our so that the their them then there these they this to was we what when where which who why will with you your please could would should any all each every".split(
      " ",
    ) as string[]
  ).map((w) => w),
);

/** Crude and deliberately so: no stemmer, just the endings that make the
 *  same word look like two. It only ever has to match English asked in a
 *  hurry against a line somebody wrote here. */
function stem(word: string) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  for (const end of ["ing", "ed"])
    if (word.length > 4 && word.endsWith(end))
      return word.slice(0, -end.length);
  // Only the "es" that a singular really carries: boxes to box, but not
  // mistakes to mistak, which is what taking "es" off everything did, so
  // "mistake" and "mistakes" stemmed to two different words and the
  // vocabulary written in one never matched a question asked in the other.
  if (word.length > 4 && /(s|x|z|ch|sh)es$/.test(word))
    return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss"))
    return word.slice(0, -1);
  return word;
}

function words(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

/**
 * How well a tool answers a question, by the words both use. Rare words
 * count for more, because "workbook" is in most of these and "dropdown" is
 * in one. A word in the tool's own name counts double: somebody who writes
 * "dashboard" has named the tool.
 *
 * Only the words above are searched, not the tool descriptions. Adding the
 * descriptions was tried and made it worse: they share so much ordinary
 * spreadsheet language that almost every tool scores against almost every
 * question, so the shortlist fills up with whatever was nearest and the
 * payload stops shrinking.
 */
function rank(
  asked: string[],
  candidates: readonly AgentTool[],
  text: (t: AgentTool) => string,
) {
  const docs = new Map(candidates.map((t) => [t, new Set(words(text(t)))]));
  const spread = new Map<string, number>();
  for (const set of docs.values())
    for (const w of set) spread.set(w, (spread.get(w) ?? 0) + 1);
  const n = candidates.length || 1;
  return candidates
    .map((tool) => {
      const has = docs.get(tool)!;
      const name = new Set(words(tool));
      let score = 0;
      for (const w of new Set(asked)) {
        if (!has.has(w)) continue;
        // Rare across the tools means telling; in every tool means nothing.
        score += Math.log(1 + n / (spread.get(w) ?? 1)) * (name.has(w) ? 2 : 1);
      }
      return { tool, score };
    })
    .sort((a, b) => b.score - a.score);
}

export type InReach = {
  /** A document is attached to this question. */
  document?: boolean;
  /** The owner has other workbooks this run may look at. */
  otherWorkbooks?: boolean;
  /** An account is connected, or one was and what it brought is kept. */
  accounts?: boolean;
};

export type Chosen = {
  tools: AgentTool[];
  /** What was left behind and why, for the run record. */
  left: { tool: AgentTool; why: "nothing to use it on" | "not asked for" }[];
};

/**
 * The tools for one run: what the agent is allowed to use, narrowed to
 * what this question can actually reach for.
 *
 * `keep` is how many of the expensive ones to carry beyond those always
 * carried. Four covers a question that asks for two things and still
 * leaves out most of the weight; nothing here is clever enough to be
 * trusted with fewer.
 */
export function chooseTools(
  allowed: readonly AgentTool[],
  question: string,
  reach: InReach = {},
  keep = 4,
): Chosen {
  const left: Chosen["left"] = [];
  const possible = allowed.filter((tool) => {
    const needs = NEEDS[tool];
    if (!needs || reach[needs]) return true;
    left.push({ tool, why: "nothing to use it on" });
    return false;
  });
  const core = possible.filter((t) => ALWAYS.includes(t));
  const rest = possible.filter((t) => !ALWAYS.includes(t));
  const asked = words(question);
  // A question with nothing in it to match on keeps the way in and the
  // tools that need no asking for; guessing from no evidence is worse
  // than carrying a little more.
  const scored = rank(asked, rest, (t) =>
    `${t} ${alsoCalled[t] ?? ""}`.replace(/_/g, " "),
  );
  const taken = scored.filter((s) => s.score > 0).slice(0, keep);
  for (const s of scored)
    if (!taken.includes(s)) left.push({ tool: s.tool, why: "not asked for" });
  // In the order the agent was granted them, so the payload reads the same
  // way twice and a run can be compared with another.
  const chosen = new Set([...core, ...taken.map((s) => s.tool)]);
  return { tools: allowed.filter((t) => chosen.has(t)), left };
}
