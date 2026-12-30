import {
  agentLoop,
  boundedHandoff,
  type AgentParticipant,
  type LoopResult,
  type Proposal,
  type ToolEvent,
  type Transport,
} from "./agent-loop.js";
import type { AgentMode, AgentRef } from "./agent-profiles.js";
import { AGENT_MODE, resolveAgent, teamAvailable } from "./agents.js";
import { cellRef } from "./calculation.js";
import type { State } from "./domain.js";
import { parseCell } from "./evidence.js";

function immutableSnapshot(state: State): State {
  const copy = structuredClone(state);
  const pending: object[] = [copy],
    seen = new WeakSet<object>();
  while (pending.length) {
    const value = pending.pop()!;
    if (seen.has(value)) continue;
    seen.add(value);
    Object.freeze(value);
    for (const child of Object.values(value))
      if (child && typeof child === "object") pending.push(child);
  }
  return copy;
}
function participant(agentId: AgentRef, result: LoopResult): AgentParticipant {
  return {
    agentId,
    answer: structuredClone(result.answer),
    proposals: structuredClone(result.proposals),
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    model: result.model,
  };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}
function normalizedPayload(proposal: Proposal): Record<string, unknown> {
  const payload = structuredClone(proposal.payload);
  if (proposal.kind === "formula" || proposal.kind === "cell") {
    const parsed = parseCell(String(payload.cell));
    if (parsed) payload.cell = cellRef(parsed.sheet, parsed.row, parsed.col);
  }
  return payload;
}
function proposalTarget(proposal: Proposal): string {
  const payload = normalizedPayload(proposal);
  if (proposal.kind === "formula") return `formula:${String(payload.cell)}`;
  if (proposal.kind === "cell") return `cell:${String(payload.cell)}`;
  if (proposal.kind === "workbook_copy") return "workbook_copy";
  if (proposal.kind === "edits") return "edits";
  if (proposal.kind === "format") return "format";
  if (proposal.kind === "structure") return "structure";
  if (proposal.kind === "summary") return "summary";
  if (proposal.kind === "tie_out") return "tie_out";
  if (proposal.kind === "validation") return "validation";
  if (proposal.kind === "cleanup") return "cleanup";
  if (proposal.kind === "mapping")
    return `mapping:${JSON.stringify(payload.alias)}`;
  return `record_match:${JSON.stringify([payload.recordId, payload.field])}`;
}
function mergeProposals(participants: AgentParticipant[]) {
  const identical = new Map<string, Proposal>();
  for (const member of participants)
    for (const proposed of member.proposals) {
      const proposal = structuredClone(proposed);
      proposal.agentId = member.agentId;
      const identity = `${proposal.kind}:${canonical(normalizedPayload(proposal))}`;
      const existing = identical.get(identity);
      if (existing)
        existing.sources = [
          ...new Set([...existing.sources, ...proposal.sources]),
        ];
      else identical.set(identity, proposal);
    }
  const proposals = [...identical.values()],
    byTarget = new Map<string, Proposal[]>();
  for (const proposal of proposals) {
    const key = proposalTarget(proposal);
    byTarget.set(key, [...(byTarget.get(key) ?? []), proposal]);
  }
  const conflicts: NonNullable<LoopResult["conflicts"]> = [];
  for (const [key, alternatives] of byTarget)
    if (alternatives.length > 1) {
      for (const proposal of alternatives) proposal.conflictKey = key;
      conflicts.push({
        key,
        proposalIds: alternatives.map((proposal) => proposal.id),
      });
    }
  // Participant proposals are the original attributed audit outputs. Only the
  // deduplicated top-level list is actionable/persisted by the run owner.
  const conflictKeys = new Set(conflicts.map((conflict) => conflict.key));
  for (const member of participants)
    for (const proposal of member.proposals) {
      const key = proposalTarget(proposal);
      if (conflictKeys.has(key)) proposal.conflictKey = key;
    }
  return { proposals, conflicts };
}

/** Sequential roles over one frozen snapshot; callers commit only this result. */
export async function runAgents(
  state: State,
  question: string,
  emit: (event: ToolEvent) => Promise<void>,
  transport?: Transport,
  signal?: AbortSignal,
  mode: AgentMode = "fin",
): Promise<LoopResult> {
  if (!AGENT_MODE.test(mode)) throw new Error("Unknown agent mode.");
  if (signal?.aborted) throw new Error("Run cancelled.");
  // Any agent the owner has, or Rey then Fin together while both exist.
  if (mode === "team" && !teamAvailable(state))
    throw new Error(
      "Together needs both Fin and Rey. Restore one, or ask an agent directly.",
    );
  const agent = mode === "team" ? null : resolveAgent(state, mode);
  if (mode !== "fin" && !process.env.OPENAI_API_KEY && !transport)
    throw new Error(
      `${agent?.name ?? "Together"} needs a configured model provider. Local checks are available with Fin only.`,
    );
  const snapshot = immutableSnapshot(state);
  if (agent) {
    const result = await agentLoop(
      snapshot,
      question,
      emit,
      transport,
      signal,
      agent,
    );
    const members = [participant(agent.id, result)];
    const merged = mergeProposals(members);
    return { ...result, ...merged, participants: members };
  }
  const rey = await agentLoop(
    snapshot,
    question,
    emit,
    transport,
    signal,
    "reconcile",
  );
  if (signal?.aborted) throw new Error("Run cancelled.");
  const members = [participant("reconcile", rey)];
  const handoff = boundedHandoff(members[0], snapshot.revision);
  const fin = await agentLoop(
    snapshot,
    question,
    emit,
    transport,
    signal,
    "fin",
    handoff,
  );
  if (signal?.aborted) throw new Error("Run cancelled.");
  members.push(participant("fin", fin));
  const merged = mergeProposals(members);
  const inputTokens = rey.inputTokens + fin.inputTokens,
    outputTokens = rey.outputTokens + fin.outputTokens;
  return {
    answer: {
      ...fin.answer,
      questions: [
        ...new Set([...rey.answer.questions, ...fin.answer.questions]),
      ],
      sources: [...new Set([...rey.answer.sources, ...fin.answer.sources])],
      tokens: inputTokens + outputTokens,
    },
    ...merged,
    memories: [...(rey.memories ?? []), ...(fin.memories ?? [])],
    events: [...rey.events, ...fin.events],
    inputTokens,
    outputTokens,
    model: fin.model,
    participants: members,
  };
}
