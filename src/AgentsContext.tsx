import { createContext, useContext } from "react";
import { STARTERS, type AgentDef } from "../server/agent-defs";

/** The owner's agents, removed ones included, for any view that names them. */
export const AgentsContext = createContext<AgentDef[]>(STARTERS as AgentDef[]);
export const useAgents = () => useContext(AgentsContext);

/** Name for any agent reference, including removed agents and Together. */
export function nameIn(agents: AgentDef[], id: string | undefined) {
  if (id === "team") return "Together";
  return agents.find((agent) => agent.id === id)?.name ?? "An agent";
}
