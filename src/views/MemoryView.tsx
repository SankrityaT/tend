import { useMemo, useState } from "react";
import { Icon } from "../ui/Icon";
import { AGENT_PROFILES } from "../../server/agent-profiles";
import {
  isStale,
  memoryInScope,
  type MemoryItem,
  type MemoryWorkbook,
} from "../../server/memory";
import type { WorkspaceData } from "../types";
import { MemoryRow, type OnMemory } from "./MemoryRow";
import { Learned } from "./Learned";
import "./desk.css";

/**
 * Everything the agents remember, in one place: what waits for the owner,
 * what is about them, what is about this workbook, with search, history,
 * scope moves and an off switch.
 */
export function MemoryView({
  data,
  workbook,
  workbookName,
  busy,
  onMemory,
  onToggle,
  onRemember,
}: {
  data: WorkspaceData;
  workbook: MemoryWorkbook;
  workbookName: string;
  busy: boolean;
  onMemory: OnMemory;
  onToggle: (enabled: boolean) => void;
  onRemember: () => void;
}) {
  const [query, setQuery] = useState("");
  const finName = AGENT_PROFILES.fin.name;
  const all = useMemo(
    () =>
      memoryInScope(data.memory, data.youMemory, workbook).filter(
        (item) => item.status !== "dismissed",
      ),
    [data.memory, data.youMemory, workbook],
  );
  const dismissed = (data.memory ?? []).filter(
    (item) =>
      item.status === "dismissed" &&
      item.kind !== "merge" &&
      (item.workbook ?? "project") === workbook,
  ).length;
  const matches = (item: MemoryItem) =>
    !query.trim() ||
    `${item.text} ${item.subject ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const waiting = all.filter(
    (item) => (item.status === "suggested" || isStale(item)) && matches(item),
  );
  const aboutYou = all.filter(
    (item) =>
      item.scope === "you" &&
      item.status === "confirmed" &&
      !isStale(item) &&
      matches(item),
  );
  const aboutWorkbook = all.filter(
    (item) =>
      item.scope !== "you" &&
      item.status === "confirmed" &&
      !isStale(item) &&
      matches(item),
  );
  const off = !!data.memoryOff;
  const section = (
    title: string,
    items: MemoryItem[],
    empty: string,
    says: string,
  ) => (
    <section className="tend-part" aria-label={title}>
      <header className="tend-part-head">
        <div>
          <h2>{title}</h2>
          <p>{items.length ? says : `${empty} ${says}`}</p>
        </div>
      </header>
      {items.length > 0 && (
        <ul className="tend-rows">
          {items.map((item) => (
            <MemoryRow
              key={`${item.id}:${item.updatedAt}`}
              item={item}
              busy={busy || off}
              onMemory={onMemory}
              detailed
            />
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <section className="tend-memory" aria-label="What Fin remembers">
      <p className="tend-quiet">
        What you decide, answer and tell {finName}, in your words. What{" "}
        {finName} or {AGENT_PROFILES.reconcile.name} notice waits for you first;
        agents only ever use what you have confirmed.
      </p>
      <div className="memory-controls">
        <label className="memory-switch">
          <input
            type="checkbox"
            role="switch"
            checked={!off}
            disabled={busy}
            onChange={(event) => onToggle(event.target.checked)}
          />
          <span>
            {off
              ? "Memory is off: nothing is used or saved"
              : "Use memory in this workspace"}
          </span>
        </label>
        <button
          type="button"
          className="t-button t-button-small"
          onClick={onRemember}
          disabled={off}
        >
          <Icon name="note" size={14} />
          Tell {finName} something
        </button>
        {all.length > 5 && (
          <label className="tend-find">
            <Icon name="search" size={16} />
            <span className="sr-only">Search memory</span>
            <input
              type="search"
              placeholder="Find something"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        )}
      </div>
      {section(
        "Waiting for you",
        waiting,
        "Nothing just now.",
        "What an agent noticed, and anything old enough to be worth asking again.",
      )}
      {section(
        "About you",
        aboutYou,
        "Nothing yet.",
        "What you like and always want, such as “tell me if unpaid invoices go over $20,000”. It goes with you into every workbook.",
      )}
      {section(
        `About ${workbookName}`,
        aboutWorkbook,
        "Nothing yet.",
        "How it is kept, and who does what when. Only for this workbook.",
      )}
      {workbook === "imported" && !query.trim() && <Learned busy={busy} />}
      {dismissed > 0 && (
        <p className="memory-footnote tend-quiet">
          {dismissed} dismissed{" "}
          {dismissed === 1 ? "suggestion is" : "suggestions are"} kept only so{" "}
          {finName} never suggests {dismissed === 1 ? "it" : "them"} again.
        </p>
      )}
    </section>
  );
}
