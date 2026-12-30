import type { AgentId } from "../../server/agent-profiles";
import { STARTERS, TAG_COLORS, type AgentDef } from "../../server/agent-defs";
import type { AgentRun } from "../types";
import { parseAddress, type Cell } from "../sheet/grid-core";

/**
 * Agent presence in the grid: which cells each agent actually read or traced
 * during a run, taken from the run's recorded tool events. Nothing here is
 * decorative; a marker exists only because a tool call touched that cell.
 */
export type PresenceMarker = {
  /** The colour family: an agent that may edit marks like Fin, else Rey. */
  agent: AgentId;
  /** Which agent, and how it looks, for the tag (the family when absent). */
  agentId?: string;
  face?: Pick<AgentDef, "id" | "avatar">;
  /** The agent's own tag colour. */
  color?: string;
  name: string;
  /** Past-tense verb for the label: "read", "traced". */
  verb: string;
  /** Qualified cell addresses, individual cells only. */
  cells: string[];
  at: string;
  /** The run is still going; the marker is where the agent is now. */
  live: boolean;
};

const VERBS: Record<string, string> = {
  read_range: "read",
  trace_dependencies: "traced",
  check_workbook: "checked",
  propose_cell_edit: "suggested a change to",
};

export const PRESENCE_EVENT_LIMIT = 12;
export const PRESENCE_CELL_LIMIT = 400;

/** Split "Sheet!A1" or "Sheet!A1:C4" into sheet and cells. */
export function expandSource(
  source: string,
): { sheet: string; cells: Cell[] } | null {
  const match = /^(?:'((?:[^']|'')+)'|([^!]+))!([^!:]+)(?::([^!:]+))?$/.exec(
    source.trim(),
  );
  if (!match) return null;
  const sheet = (match[1] ?? match[2]).replaceAll("''", "'");
  const start = parseAddress(match[3]);
  if (!start) return null;
  const end = match[4] ? parseAddress(match[4]) : start;
  if (!end) return null;
  const cells: Cell[] = [];
  for (
    let row = Math.min(start.row, end.row);
    row <= Math.max(start.row, end.row);
    row++
  )
    for (
      let column = Math.min(start.column, end.column);
      column <= Math.max(start.column, end.column);
      column++
    ) {
      if (cells.length >= PRESENCE_CELL_LIMIT) return { sheet, cells };
      cells.push({ row, column });
    }
  return { sheet, cells };
}

/**
 * Markers for a run, newest first. Only completed reading tools count, and
 * only sources that are cells; source records and sheet-level inspections
 * leave no mark in the grid.
 */
export function presenceFromRun(
  run: AgentRun | null | undefined,
  show = true,
  agents: AgentDef[] = STARTERS as AgentDef[],
): PresenceMarker[] {
  if (!run || !show) return [];
  const live = run.status === "running";
  const markers: PresenceMarker[] = [];
  for (const event of [...run.events].reverse()) {
    if (event.status !== "completed" || !(event.name in VERBS)) continue;
    const cells = event.sources.filter((source) => expandSource(source));
    if (!cells.length) continue;
    const def =
      agents.find((a) => a.id === (event.agentId ?? "fin")) ??
      agents.find((a) => a.id === "fin");
    markers.push({
      agent: def?.can.edit === false ? "reconcile" : "fin",
      agentId: def?.id ?? "fin",
      face: def,
      color: TAG_COLORS[def?.avatar.color ?? "orange"],
      name: def?.name ?? "Fin",
      verb: VERBS[event.name],
      cells,
      at: event.at,
      live,
    });
    if (markers.length >= PRESENCE_EVENT_LIMIT) break;
  }
  return markers;
}
