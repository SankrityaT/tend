import { AVATAR_COLORS, STARTERS, type AgentDef } from "../server/agent-defs";
import type { AgentMode } from "../server/agent-profiles";

/** The owner's agents as the page sees them. */
type WithAgents = { agents?: AgentDef[] } | null | undefined;

export type AgentOption = {
  value: AgentMode;
  label: string;
  role: string;
  /** One agent, or for Together the two who take turns. */
  def?: AgentDef;
  pair?: [AgentDef, AgentDef];
  /** Why it cannot work here now (no model set up), if it cannot. */
  unavailable?: string;
};

export function allAgents(data: WithAgents): AgentDef[] {
  return data?.agents ?? (STARTERS as AgentDef[]);
}
export function activeAgents(data: WithAgents): AgentDef[] {
  return allAgents(data).filter((agent) => !agent.removed && !agent.away);
}
/**
 * What an agent goes by: its name, and whose it is where it is another
 * person's. Two that would go by the same name are told apart, because the
 * name is how one is called.
 */
export function nameOf(def: AgentDef, all: AgentDef[]): string {
  if (!def.owner) return def.name;
  if (!def.owner.you) return `${def.owner.name}’s ${def.name}`;
  const same = (one: AgentDef) =>
    !one.owner &&
    !one.removed &&
    one.name.toLowerCase() === def.name.toLowerCase();
  return all.some(same) ? `My ${def.name}` : def.name;
}
/** The agent a message calls with @, or null. The first one, if there are
 *  more: one agent answers one question. */
export function calledIn(
  text: string,
  options: AgentOption[],
  /** Workbooks, which are called with @ as well. */
  books: string[] = [],
): AgentOption | null {
  // Whichever apostrophe the keyboard has.
  const plain = (words: string) => words.toLowerCase().replace(/[’‘]/g, "'");
  let said = plain(text);
  // “@Fin accounts 2026” is that workbook, and not Fin.
  for (const book of [...books].sort((a, b) => b.length - a.length))
    if (book)
      said = said.replaceAll(`@${plain(book)}`, (all) =>
        " ".repeat(all.length),
      );
  let found: AgentOption | null = null,
    first = Infinity;
  // The longest name first, so that @Mo is not taken for the start of @Moira.
  for (const option of [...options].sort(
    (a, b) => b.label.length - a.label.length,
  )) {
    const call = `@${plain(option.label)}`;
    for (let at = said.indexOf(call); at >= 0; at = said.indexOf(call, at + 1))
      if (
        at < first &&
        !/[\p{L}\p{N}_]/u.test(said[at - 1] ?? "") &&
        !/[\p{L}\p{N}_]/u.test(said[at + call.length] ?? "")
      ) {
        found = option;
        first = at;
      }
  }
  return found;
}
export function agentDef(data: WithAgents, id: string | undefined) {
  return allAgents(data).find((agent) => agent.id === id);
}
/** Every agent to choose from, and Together while Rey and Fin both exist. */
export function agentOptions(data: WithAgents): AgentOption[] {
  const agents = activeAgents(data);
  const fin = agents.find((agent) => agent.id === "fin");
  const rey = agents.find((agent) => agent.id === "reconcile");
  // Two people can go by one name and call their agents the same. The name is
  // how one is called, so the second of them is given a number.
  const times = new Map<string, number>();
  const only = (label: string) => {
    const n = (times.get(label.toLowerCase()) ?? 0) + 1;
    times.set(label.toLowerCase(), n);
    return n > 1 ? `${label} ${n}` : label;
  };
  return [
    ...agents.map((def) => ({
      value: def.id,
      label: only(nameOf(def, agents)),
      role: def.title || def.description,
      def,
    })),
    ...(fin && rey
      ? [
          {
            value: "team" as const,
            label: "Together",
            role: `${rey.name} then ${fin.name}`,
            pair: [rey, fin] as [AgentDef, AgentDef],
          },
        ]
      : []),
  ];
}
export function agentLabel(data: WithAgents, mode: string | undefined) {
  if (mode === "team") return "Together";
  const def = agentDef(data, mode);
  return def ? nameOf(def, allAgents(data)) : "An agent";
}
export function agentColor(def: Pick<AgentDef, "avatar">) {
  return AVATAR_COLORS[def.avatar.color] ?? AVATAR_COLORS.orange;
}
