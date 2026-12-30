"use client";

import { useId, useState, type CSSProperties } from "react";
import { FileText, Repeat } from "lucide-react";
import type { Routine } from "../../server/routines";
import { isDue } from "../../server/routine-due";
import type { WorkspaceData } from "../types";
import { agentColor, agentDef } from "../agents";
import { AgentFace } from "../ui/AgentAvatar";

/**
 * Routines on the chat: the requests the owner saved, one click each, with
 * the monthly ones that have not run this month marked due. And the small
 * form that saves a request as one, right under its answer.
 */
export function RoutineChips({
  data,
  routines,
  disabled,
  onRun,
  inline = false,
}: {
  data: WorkspaceData;
  routines: Routine[];
  disabled: boolean;
  onRun: (routine: Routine) => void;
  /** Above the composer in a conversation: one slim row. */
  inline?: boolean;
}) {
  if (!routines.length) return null;
  // Due ones first; otherwise in the order they were saved.
  const ordered = [...routines].sort(
    (a, b) => Number(isDue(b)) - Number(isDue(a)),
  );
  return (
    <div className={`chat-routines${inline ? " is-inline" : ""}`}>
      <span className="chat-routines-label">Routines</span>
      <ul aria-label="Your routines">
        {ordered.map((routine) => {
          const def = agentDef(
            data,
            routine.agent === "team" ? "fin" : routine.agent,
          );
          const due = isDue(routine);
          return (
            <li key={routine.id}>
              <button
                type="button"
                className={`chat-routine${due ? " is-due" : ""}`}
                disabled={disabled}
                title={
                  routine.document
                    ? `${routine.question} (asks for a PDF)`
                    : routine.question
                }
                style={
                  {
                    "--chat-agent": def ? agentColor(def) : "#f2935f",
                  } as CSSProperties
                }
                onClick={() => onRun(routine)}
              >
                {def ? (
                  <AgentFace def={def} size={inline ? 16 : 20} />
                ) : (
                  <Repeat size={15} strokeWidth={1.75} aria-hidden="true" />
                )}
                <span>{routine.title}</span>
                {routine.document && (
                  <FileText
                    size={13}
                    strokeWidth={1.75}
                    aria-label="Asks for a PDF"
                  />
                )}
                {due && <em>Due</em>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export type RoutineDraft = {
  /** The answer it is saved from: counts as its run this month. */
  fromRun?: string;
  title: string;
  question: string;
  agent: string;
  document: boolean;
  monthly: boolean;
};

/** Saves a request as a routine, in place under the answer it gave. */
export function SaveRoutine({
  runId,
  question,
  agent,
  hadDocument,
  busy,
  onSave,
}: {
  runId: string;
  question: string;
  agent: string;
  hadDocument: boolean;
  busy: boolean;
  onSave: (draft: RoutineDraft) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [title, setTitle] = useState(() => suggestedTitle(question));
  const [monthly, setMonthly] = useState(() =>
    /\b(month|monthly|next month|every month)/i.test(question),
  );
  const [document, setDocument] = useState(hadDocument);
  const [saving, setSaving] = useState(false);
  const id = useId();
  if (saved) return <p className="chat-routine-saved">Saved as a routine.</p>;
  if (!open)
    return (
      <button
        type="button"
        className="chat-text-button chat-routine-save"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <Repeat size={13} strokeWidth={1.75} aria-hidden="true" />
        Save as a routine
      </button>
    );
  return (
    <form
      className="chat-routine-form"
      aria-label="Save as a routine"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!title.trim() || saving) return;
        setSaving(true);
        const ok = await onSave({
          fromRun: runId,
          title: title.trim(),
          question,
          agent,
          document,
          monthly,
        });
        setSaving(false);
        if (ok) setSaved(true);
      }}
    >
      <label htmlFor={`${id}-title`}>Name</label>
      <input
        id={`${id}-title`}
        value={title}
        maxLength={60}
        autoFocus
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="chat-routine-options">
        <label>
          <input
            type="checkbox"
            checked={monthly}
            onChange={(event) => setMonthly(event.target.checked)}
          />
          Every month
        </label>
        <label>
          <input
            type="checkbox"
            checked={document}
            onChange={(event) => setDocument(event.target.checked)}
          />
          Ask me for a PDF each time
        </label>
      </div>
      <div className="chat-routine-actions">
        <button
          type="submit"
          className="chat-approve"
          disabled={saving || !title.trim()}
        >
          {saving ? "Saving…" : "Save routine"}
        </button>
        <button
          type="button"
          className="chat-text-button"
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A short name from the request: its first clause, trimmed to fit. */
function suggestedTitle(question: string) {
  const first = question
    .replace(/\s+/g, " ")
    .split(/[.?!:]\s/)[0]
    .replace(/^(please|can you|could you)\s+/i, "")
    .replace(/[.?!:]+$/, "")
    .trim();
  const title = first.length > 48 ? `${first.slice(0, 47).trimEnd()}…` : first;
  return title.charAt(0).toUpperCase() + title.slice(1);
}
