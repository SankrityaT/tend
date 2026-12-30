import { useState } from "react";
import { Check, History, Pencil, X } from "lucide-react";
import type { AgentDef } from "../../server/agent-defs";
import { nameIn, useAgents } from "../AgentsContext";
import {
  describeRule,
  evidenceLabel,
  isStale,
  type MemoryItem,
} from "../../server/memory";

/**
 * One thing an agent remembers, with the owner's controls. Shared by the
 * desk and the memory page. A suggestion shows the evidence it rests on
 * before it can be kept.
 */
export type MemoryAction =
  "keep" | "edit" | "dismiss" | "forget" | "merge" | "move";
export type OnMemory = (
  id: string,
  action: MemoryAction,
  options?: { text?: string; scope?: "you" | "workbook" },
) => void;

const authorName = (agents: AgentDef[], author: MemoryItem["author"]) =>
  author === "you" ? "You" : nameIn(agents, author);
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

export function memoryMeta(item: MemoryItem, agents: AgentDef[]): string {
  const where = item.scope === "you" ? " · about you" : "";
  const who = authorName(agents, item.author);
  if (item.status === "suggested")
    return item.kind === "merge"
      ? `${who} noticed a duplicate`
      : `${who} noticed · not confirmed`;
  if (item.improved) return `${who} noticed · improved by you${where}`;
  if (item.author === "you") return `From you${where}`;
  return `${who} noticed · kept by you${where}`;
}

export function MemoryRow({
  item,
  busy,
  onMemory,
  detailed = false,
}: {
  item: MemoryItem;
  busy: boolean;
  onMemory: OnMemory;
  /** The memory page shows history and scope moves; the desk does not. */
  detailed?: boolean;
}) {
  const agents = useAgents();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const [showHistory, setShowHistory] = useState(false);
  const suggested = item.status === "suggested";
  const stale = isStale(item);
  if (editing)
    return (
      <li className="desk-memory-item is-editing" data-memory={item.id}>
        <label className="desk-sr-only" htmlFor={`memory-${item.id}`}>
          Improve this memory
        </label>
        <textarea
          id={`memory-${item.id}`}
          value={draft}
          rows={3}
          maxLength={500}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setEditing(false);
              setDraft(item.text);
            }
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              onMemory(item.id, "edit", { text: draft });
              setEditing(false);
            }
          }}
        />
        <div className="desk-memory-actions is-row">
          <button
            type="button"
            className="is-primary"
            disabled={busy || draft.trim().length < 3}
            onClick={() => {
              onMemory(item.id, "edit", { text: draft });
              setEditing(false);
            }}
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setDraft(item.text);
            }}
          >
            Cancel
          </button>
        </div>
      </li>
    );
  return (
    <li
      className={`desk-memory-item${suggested ? " is-suggested" : ""}${stale ? " is-stale" : ""}`}
      data-memory={item.id}
    >
      <p>{item.text}</p>
      {item.rule && item.status === "confirmed" && (
        <p className="desk-memory-rule">Rule · {describeRule(item.rule)}</p>
      )}
      {suggested && item.kind !== "merge" && item.sources.length > 0 && (
        <p className="desk-memory-evidence">
          Based on {item.sources.slice(0, 4).map(evidenceLabel).join(", ")}
          {item.sources.length > 4
            ? ` and ${item.sources.length - 4} more`
            : ""}
        </p>
      )}
      <div className="desk-memory-meta">
        <span>
          {stale
            ? `Not confirmed since ${day(item.confirmedAt ?? item.createdAt)}. Still true?`
            : memoryMeta(item, agents)}
        </span>
        {!suggested && (
          <span className="desk-memory-actions">
            {stale && (
              <button
                type="button"
                className="is-primary"
                disabled={busy}
                onClick={() => onMemory(item.id, "keep")}
                aria-label={`Still true: ${item.text}`}
              >
                Yes
              </button>
            )}
            {detailed && (item.history?.length ?? 0) > 0 && (
              <button
                type="button"
                className="is-quiet"
                aria-expanded={showHistory}
                onClick={() => setShowHistory(!showHistory)}
                aria-label={`Earlier versions of: ${item.text}`}
              >
                <History size={12} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="is-quiet"
              disabled={busy}
              onClick={() => setEditing(true)}
              aria-label={`Edit: ${item.text}`}
            >
              <Pencil size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="is-quiet"
              disabled={busy}
              onClick={() => onMemory(item.id, "forget")}
              aria-label={`Forget: ${item.text}`}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      {suggested && (
        <div className="desk-memory-actions is-row">
          {item.kind === "merge" ? (
            <>
              <button
                type="button"
                className="is-primary"
                disabled={busy}
                onClick={() => onMemory(item.id, "merge")}
                aria-label={`Merge: ${item.text}`}
              >
                Merge
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onMemory(item.id, "dismiss")}
                aria-label={`Keep both: ${item.text}`}
              >
                Keep both
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="is-primary"
                disabled={busy}
                onClick={() => onMemory(item.id, "keep")}
                aria-label={`Keep: ${item.text}`}
              >
                <Check size={13} aria-hidden="true" />
                Keep
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(true)}
                aria-label={`Improve: ${item.text}`}
              >
                <Pencil size={12} aria-hidden="true" />
                Improve
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onMemory(item.id, "dismiss")}
                aria-label={`Dismiss: ${item.text}`}
              >
                Dismiss
              </button>
            </>
          )}
        </div>
      )}
      {detailed && !suggested && (
        <div className="desk-memory-move">
          <button
            type="button"
            className="desk-text-action"
            disabled={busy}
            onClick={() =>
              onMemory(item.id, "move", {
                scope: item.scope === "you" ? "workbook" : "you",
              })
            }
          >
            {item.scope === "you"
              ? "Only for this workbook"
              : "Make this about me, in every workbook"}
          </button>
        </div>
      )}
      {showHistory && item.history && (
        <ol className="desk-memory-history" aria-label="Earlier versions">
          {item.history.map((version) => (
            <li key={`${version.at}:${version.text}`}>
              <span>{version.text}</span>
              <time dateTime={version.at}>
                {authorName(agents, version.by)} · {day(version.at)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
