import { z } from "zod";
import { randomBytes } from "node:crypto";
import { currentActor } from "./context.js";
import type { State } from "./domain.js";
import type {
  AgentId,
  AgentRef,
  AgentTool,
  CustomAgentId,
} from "./agent-profiles.js";

/**
 * Agents are the owner's, not the code's. An agent is a record in the
 * workspace: who it is (name, title, avatar), what it is for (description),
 * how it works (the owner's instructions), and what it may do. Fin and Rey
 * are the two starters; the owner can rename, change or remove them and make
 * others. What an agent knows about a business comes from the owner, never
 * from hard-coded roles.
 */
export {
  AGENT_MODE,
  AGENT_REF,
  AVATAR_SHAPES,
  AVATAR_COLORS,
  CUSTOM_COLORS,
  CUSTOM_SHAPES,
  MAX_AGENTS,
  STARTERS,
  dealLook,
  isCustomLook,
  type AgentDef,
  type AgentLook,
  type AvatarColorName,
  type AvatarShapeName,
} from "./agent-defs.js";
import {
  AVATAR_SHAPES,
  AVATAR_COLORS,
  AGENT_REF,
  MAX_AGENTS,
  STARTERS,
  dealLook,
  isCustomLook,
  type AgentDef,
  type AvatarColorName,
} from "./agent-defs.js";

export function agentsOf(s: State): AgentDef[] {
  const agents = structuredClone(s.agents ?? (STARTERS as AgentDef[]));
  // A starter added later joins workspaces made before it, once; one the
  // owner removed stays removed.
  for (const starter of STARTERS)
    if (!agents.some((agent) => agent.id === starter.id))
      agents.push(structuredClone(starter as AgentDef));
  return agents;
}
export function activeAgents(s: State): AgentDef[] {
  return agentsOf(s).filter((agent) => !agent.removed);
}
export function findAgent(s: State, id: string): AgentDef | undefined {
  return activeAgents(s).find((agent) => agent.id === id);
}
/** One the person asking can call: the workspace's, or a person's own. */
export function callable(s: State, id: string): AgentDef | undefined {
  return (
    findAgent(s, id) ?? currentActor()?.agents?.find((agent) => agent.id === id)
  );
}
/** Together is Rey then Fin; it exists while both starters do. */
export function teamAvailable(s: State) {
  return !!findAgent(s, "fin") && !!findAgent(s, "reconcile");
}

export type ResolvedAgent = {
  id: AgentRef;
  name: string;
  title: string;
  description: string;
  instructions: string;
  /** Whose it is, where it is a person's own. */
  of?: string;
  tools: AgentTool[];
  /** The rules family: an agent that may not edit follows Rey's limits. */
  role: AgentId;
};

const READ: AgentTool[] = [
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
  "compare_document",
  "read_document",
  "solve_for",
  "look_at_workbook",
  "what_came_in",
];
export function toolsFor(can: AgentDef["can"]): AgentTool[] {
  return [
    ...READ,
    ...(can.sources
      ? ([
          "read_source_record",
          "propose_mapping",
          "propose_record_match",
        ] as const)
      : []),
    ...(can.edit
      ? ([
          "propose_formula_patch",
          "propose_cell_edit",
          "propose_edits",
          "propose_format",
          "propose_structure",
          "propose_summary",
          "propose_tie_out",
          "propose_validation",
          "propose_cleanup",
          "propose_workbook_copy",
        ] as const)
      : []),
    ...(can.dashboards ? (["build_dashboard"] as const) : []),
    "suggest_memory",
  ];
}
export function resolve(agent: AgentDef): ResolvedAgent {
  return {
    id: agent.id,
    name: agent.name,
    title: agent.title,
    description: agent.description,
    instructions: agent.instructions,
    ...(agent.owner ? { of: agent.owner.name } : {}),
    tools: toolsFor(agent.can),
    role: agent.can.edit ? "fin" : "reconcile",
  };
}
export function resolveAgent(s: State, id: string): ResolvedAgent {
  const agent = findAgent(s, id);
  if (!agent) throw new Error("That agent no longer exists.");
  return resolve(agent);
}
/** A built-in role on its own, for callers without a workspace. */
export function starter(id: AgentId): ResolvedAgent {
  return resolve(STARTERS.find((agent) => agent.id === id)!);
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // No control characters: these strings reach the page and the prompt.
    .refine(
      // eslint-disable-next-line no-control-regex
      (value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),
      { message: "Remove unusual control characters." },
    );
export const agentInputSchema = z.object({
  id: z.string().regex(AGENT_REF).optional(),
  name: text(40).pipe(z.string().min(1, "Give the agent a name.")),
  title: text(60),
  description: text(300),
  instructions: text(2000),
  /** Optional: a new agent without one is dealt a look. */
  avatar: z
    .object({
      shape: z.enum(AVATAR_SHAPES),
      color: z.enum(
        Object.keys(AVATAR_COLORS) as [AvatarColorName, ...AvatarColorName[]],
      ),
    })
    .optional(),
  can: z.object({
    edit: z.boolean(),
    sources: z.boolean(),
    dashboards: z.boolean().optional(),
  }),
});
export type AgentInput = z.infer<typeof agentInputSchema>;

/** Create an agent, or change one; returns the saved record. */
export function saveAgent(
  s: State,
  input: AgentInput,
  now = new Date().toISOString(),
): AgentDef {
  const agents = agentsOf(s);
  const existing = input.id
    ? agents.find((agent) => agent.id === input.id && !agent.removed)
    : undefined;
  if (input.id && !existing) throw new Error("That agent no longer exists.");
  const name = input.name.replace(/\s+/g, " ");
  if (/^together$/i.test(name))
    throw new Error('"Together" is the name for Rey and Fin working in turn.');
  if (
    agents.some(
      (agent) =>
        !agent.removed &&
        agent.id !== existing?.id &&
        agent.name.toLowerCase() === name.toLowerCase(),
    )
  )
    throw new Error(`You already have an agent called ${name}.`);
  if (
    !existing &&
    agents.filter((agent) => !agent.removed).length >= MAX_AGENTS
  )
    throw new Error(`A workspace can have up to ${MAX_AGENTS} agents.`);
  // Looks are dealt from pairs that work. Fin and Rey keep theirs; any other
  // agent keeps its look unless it is given a new dealt one.
  const starter = STARTERS.some((agent) => agent.id === input.id);
  const avatar =
    (existing && starter ? existing.avatar : undefined) ??
    (input.avatar && isCustomLook(input.avatar) ? input.avatar : undefined) ??
    existing?.avatar ??
    dealLook(
      agents.filter((agent) => !agent.removed).map((agent) => agent.avatar),
    );
  const saved: AgentDef = {
    id:
      existing?.id ?? (`a-${randomBytes(6).toString("hex")}` as CustomAgentId),
    name,
    title: input.title,
    description: input.description,
    instructions: input.instructions,
    avatar,
    can: input.can,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  s.agents = existing
    ? agents.map((agent) => (agent.id === saved.id ? saved : agent))
    : [...agents, saved];
  return saved;
}

/** Remove an agent. Its past work keeps its name; at least one agent stays. */
export function removeAgent(
  s: State,
  id: string,
  now = new Date().toISOString(),
) {
  const agents = agentsOf(s);
  const agent = agents.find((a) => a.id === id && !a.removed);
  if (!agent) throw new Error("That agent no longer exists.");
  if (agents.filter((a) => !a.removed).length <= 1)
    throw new Error("Keep at least one agent. Change this one instead.");
  agent.removed = true;
  agent.updatedAt = now;
  s.agents = agents;
  return agent;
}

/** One that is a person's goes by whose it is, but the owner's, whose
 *  record this is. */
function visitorName(s: State, id: string | undefined) {
  const here = currentActor()?.agents?.find((agent) => agent.id === id),
    was = s.visiting?.find((agent) => agent.id === id),
    owner = here
      ? here.within.role === "owner"
        ? undefined
        : here.owner
      : was?.owner,
    name = (here ?? was)?.name;
  return name && owner ? `${owner.name}’s ${name}` : name;
}
/** The name to show for any agent reference, removed ones included. */
export function agentName(s: State, id: string | undefined) {
  if (id === "team") return "Together";
  return (
    agentsOf(s).find((agent) => agent.id === id)?.name ??
    visitorName(s, id) ??
    STARTERS.find((agent) => agent.id === id)?.name ??
    "An agent"
  );
}
