import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import type { AgentMode } from "../../server/agent-profiles";
import type { AgentOption } from "../agents";
import { AgentFace } from "../ui/AgentAvatar";

/**
 * Who does the work, chosen like a model: the agent's face and name on a
 * quiet button, and a searchable list above it with each agent's face and
 * what it is for, a check on the one in use, and a way to make another.
 */
export function AgentPicker({
  agents,
  value,
  disabled,
  onChange,
  onCreate,
  placement = "up",
}: {
  agents: AgentOption[];
  value: AgentMode;
  disabled?: boolean;
  onChange: (value: AgentMode) => void;
  onCreate: () => void;
  placement?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = agents.find((agent) => agent.value === value) ?? agents[0];
  const shown = agents.filter((agent) =>
    `${agent.label} ${agent.role}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  // The last row is "Create agent".
  const count = shown.length + 1;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(
      Math.max(
        0,
        shown.findIndex((agent) => agent.value === value),
      ),
    );
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
    // Opening resets the list; typing does not.
  }, [open]);
  useEffect(() => setActive(0), [query]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const choose = (index: number) => {
    if (index === shown.length) {
      setOpen(false);
      onCreate();
      return;
    }
    const agent = shown[index];
    if (!agent || agent.unavailable) return;
    onChange(agent.value);
    close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") setActive((i) => (i + 1) % count);
    else if (event.key === "ArrowUp") setActive((i) => (i - 1 + count) % count);
    else if (event.key === "Enter") choose(active);
    else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  };

  return (
    <div className={`agent-picker is-${placement}`} ref={root}>
      <button
        ref={button}
        type="button"
        className="agent-picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Agent: ${current?.label ?? "none"}. Choose agent`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        {current && (
          <AgentFace def={current.def} pair={current.pair} size={20} />
        )}
        <span className="agent-picker-name">{current?.label}</span>
        {current?.role && (
          <span className="agent-picker-role">{current.role}</span>
        )}
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div className="agent-picker-pop" onKeyDown={onKey}>
          <label className="agent-picker-search">
            <Search size={15} strokeWidth={1.75} aria-hidden="true" />
            <input
              autoFocus
              value={query}
              placeholder="Search agents"
              aria-label="Search agents"
              aria-controls={listId}
              aria-activedescendant={`${listId}-${active}`}
              onChange={(event) => setQuery(event.target.value)}
            />
            <kbd>esc</kbd>
          </label>
          <div
            className="agent-picker-list"
            role="listbox"
            id={listId}
            aria-label="Agents"
          >
            {shown.map((agent, index) => (
              <div
                key={agent.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={agent.value === value}
                aria-disabled={agent.unavailable ? true : undefined}
                className={`agent-picker-option${index === active ? " is-active" : ""}${agent.unavailable ? " is-unavailable" : ""}`}
                onPointerEnter={() => setActive(index)}
                onClick={() => choose(index)}
              >
                <AgentFace def={agent.def} pair={agent.pair} size={26} />
                <span className="agent-picker-text">
                  <strong>{agent.label}</strong>
                  {agent.unavailable ? (
                    <small>{agent.unavailable}</small>
                  ) : (
                    agent.role && <small>{agent.role}</small>
                  )}
                </span>
                {agent.value === value && (
                  <Check
                    className="agent-picker-check"
                    size={16}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                )}
              </div>
            ))}
            {!shown.length && (
              <p className="agent-picker-empty">No agent called that yet.</p>
            )}
            <div
              role="presentation"
              className="agent-picker-sep"
              aria-hidden="true"
            />
            <div
              id={`${listId}-${shown.length}`}
              role="option"
              aria-selected={false}
              className={`agent-picker-create${active === shown.length ? " is-active" : ""}`}
              onPointerEnter={() => setActive(shown.length)}
              onClick={() => choose(shown.length)}
            >
              <span className="agent-picker-plus" aria-hidden="true">
                <Plus size={15} strokeWidth={1.75} />
              </span>
              <span className="agent-picker-text">
                <strong>Create agent</strong>
                <small>For a job you do again and again</small>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
