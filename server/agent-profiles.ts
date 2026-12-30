/** Shared, public-safe role metadata. No provider configuration or workspace data. */
/** The two built-in roles; every agent follows one of their rule families. */
export type AgentId = "fin" | "reconcile";
/** An agent the owner made. */
export type CustomAgentId = `a-${string}`;
/** The agents a workspace starts with: Fin, Rey and Benji. */
export type StarterId = AgentId | "dashboards";
/** Any agent: a starter or one the owner made. */
export type AgentRef = StarterId | CustomAgentId;
/** What a run is asked of: one agent, or Rey then Fin together. */
export type AgentMode = AgentRef | "team";
export type AgentTool =
  | "inspect_workbook"
  | "check_workbook"
  | "read_range"
  | "trace_dependencies"
  | "solve_for"
  | "look_at_workbook"
  | "read_source_record"
  | "what_came_in"
  | "propose_mapping"
  | "propose_formula_patch"
  | "propose_cell_edit"
  | "propose_workbook_copy"
  | "build_dashboard"
  | "query_table"
  | "tie_out"
  | "ready_to_close"
  | "tax_look"
  | "what_a_month_came_to"
  | "why_not_found"
  | "compare_workbooks"
  | "propose_tie_out"
  | "find_cells"
  | "propose_edits"
  | "propose_format"
  | "propose_structure"
  | "propose_summary"
  | "propose_validation"
  | "propose_cleanup"
  | "propose_tie_out"
  | "propose_record_match"
  | "suggest_memory"
  | "compare_document"
  | "read_document";

export type AgentProfile = {
  readonly id: AgentId;
  readonly name: string;
  readonly role: string;
  readonly description: string;
  readonly tools: readonly AgentTool[];
};
const readTools = [
  "inspect_workbook",
  "check_workbook",
  "read_range",
  "query_table",
  "tie_out",
  "ready_to_close",
  "tax_look",
  "what_a_month_came_to",
  "why_not_found",
  "compare_workbooks",
  "find_cells",
  "trace_dependencies",
  "solve_for",
  "look_at_workbook",
  "what_came_in",
  "read_source_record",
  "compare_document",
  "read_document",
] as const;
export const AGENT_PROFILES: Readonly<Record<AgentId, AgentProfile>> =
  Object.freeze({
    fin: Object.freeze({
      id: "fin" as const,
      name: "Fin",
      role: "Workbook review",
      description:
        "Learns what your workbook is for from the workbook itself, checks its numbers, and proposes changes for your approval.",
      tools: Object.freeze([
        ...readTools,
        "propose_mapping",
        "propose_formula_patch",
        "propose_record_match",
        "suggest_memory",
      ] as AgentTool[]),
    }),
    reconcile: Object.freeze({
      id: "reconcile" as const,
      name: "Rey",
      role: "Source reconciliation",
      description:
        "Checks where the numbers came from: source files, records and the rows that should agree with them. Proposes matches for your approval.",
      tools: Object.freeze([
        ...readTools,
        "propose_mapping",
        "propose_record_match",
        "suggest_memory",
      ] as AgentTool[]),
    }),
  });
export const AGENT_MODES: readonly AgentMode[] = Object.freeze([
  "fin",
  "reconcile",
  "team",
]);
export function modeLabel(mode: AgentMode = "fin"): string {
  if (mode === "team") return "Rey + Fin";
  return Object.hasOwn(AGENT_PROFILES, mode)
    ? AGENT_PROFILES[mode as AgentId].name
    : "Agent review";
}
