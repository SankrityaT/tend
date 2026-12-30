import { REMEMBER } from "./auto";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ArrowUp, Plus, ShieldCheck, Scan, Square } from "lucide-react";
import "./composer.css";
import type { AgentMode } from "../../server/agent-profiles";
import { agentOptions, type AgentOption } from "../agents";
import { Menu } from "../ui/Menu";
import { AgentFace } from "../ui/AgentAvatar";

/* The composer is the agent-first starting point: choose an agent, say what
   you need, send. The selected grid range rides along as one chip. Everything
   else (records, imports, suggested tasks) sits behind one plus menu. */
const STARTER_OPTIONS = agentOptions(null);

export function Composer({
  disabled,
  running,
  paused,
  configured,
  offline = false,
  independent,
  onAsk,
  onCancel,
  onOpenFin,
  value,
  onValueChange,
  onAddRecords,
  onImportWorkbook,
  selectionLabel,
  onHeightChange,
  compact = false,
  agentMode = "fin",
  agents = STARTER_OPTIONS,
  onAgentChange,
  agentSwitchDisabled = false,
  placeholder,
}: {
  placeholder?: string;
  agentMode?: AgentMode;
  /** The owner's agents to choose from, Together included when it exists. */
  agents?: AgentOption[];
  onAgentChange?: (mode: AgentMode) => void;
  agentSwitchDisabled?: boolean;
  disabled: boolean;
  running: boolean;
  paused: boolean;
  configured: boolean;
  /** Private workspace: say plainly that nothing leaves this computer. */
  offline?: boolean;
  independent: boolean;
  onAsk: (question: string) => Promise<boolean>;
  onCancel: () => void;
  onOpenFin: () => void;
  value?: string;
  onValueChange?: (value: string) => void;
  onAddRecords?: () => void;
  onImportWorkbook?: () => void;
  selectionLabel?: string;
  onHeightChange?: (height: number) => void;
  compact?: boolean;
}) {
  const [localQuestion, setLocalQuestion] = useState("");
  const agentName =
    agents.find((agent) => agent.value === agentMode)?.label ?? "Fin";
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const question = value ?? localQuestion;
  const setQuestion = onValueChange ?? setLocalQuestion;
  const field = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLElement>(null);
  const heightCallback = useRef(onHeightChange);
  const latestQuestion = useRef(question);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const focusAfterUpdate = useRef(false);
  const selectionId = useId();
  const noteId = useId();
  const hasSelection = !!selectionLabel?.trim();
  const locked = disabled || running || paused || submitting;
  const agentNote = agentSwitchDisabled
    ? "Agent selection is currently unavailable."
    : !configured
      ? "Fin can run local checks. The others need a model, which is not set up."
      : agentMode === "team"
        ? "Rey checks sources, then Fin reviews the same saved version. You review proposed changes."
        : "";
  function resizeField() {
    const input = field.current;
    if (!input) return;
    const style = getComputedStyle(input);
    const minimum = parseFloat(style.minHeight) || 32;
    const maximum = parseFloat(style.maxHeight) || 108;
    input.style.height = "0px";
    input.style.height = `${Math.min(Math.max(input.scrollHeight, minimum), maximum)}px`;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (latestQuestion.current !== question) setMessage("");
    latestQuestion.current = question;
    const input = field.current;
    if (!input) return;
    resizeField();
    if (focusAfterUpdate.current) {
      focusAfterUpdate.current = false;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [question, compact]);
  useLayoutEffect(() => {
    heightCallback.current = onHeightChange;
  }, [onHeightChange]);
  const measuresHeight = !!onHeightChange;
  useEffect(() => {
    const element = dock.current;
    if (!element || !measuresHeight) return;
    let frame: number | undefined;
    let previousHeight = -1;
    function scheduleMeasure() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (!element?.isConnected) return;
        const height = Math.ceil(element.getBoundingClientRect().height);
        if (height !== previousHeight) {
          previousHeight = height;
          heightCallback.current?.(height);
        }
      });
    }
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleMeasure)
        : undefined;
    observer?.observe(element);
    window.addEventListener("resize", scheduleMeasure);
    scheduleMeasure();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [measuresHeight]);
  useEffect(() => {
    const input = field.current;
    if (!input || typeof ResizeObserver === "undefined") return;
    let width = input.clientWidth;
    let resizeFrame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth !== width) {
        width = input.clientWidth;
        // Height writes during observer delivery can create a resize loop in
        // WebKit. Measure after delivery, and coalesce rapid width changes.
        if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
          resizeFrame = undefined;
          resizeField();
        });
      }
    });
    observer.observe(input);
    return () => {
      observer.disconnect();
      if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const draft = question;
    if (!draft.trim() || locked || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setMessage("");
    try {
      // A note to remember is saved in place; everything else opens the
      // thread so the answer has somewhere to land.
      if (!REMEMBER.test(draft.trim())) onOpenFin();
      const accepted = await onAsk(draft.trim());
      if (accepted && mounted.current && latestQuestion.current === draft)
        setQuestion("");
    } catch {
      if (mounted.current)
        setMessage(
          `${agentName} could not start. Your draft is still here. Try again.`,
        );
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (!locked) event.currentTarget.form?.requestSubmit();
    }
  }

  function suggest(task: string) {
    if (locked) return;
    const next = question.trim() ? `${question.trim()}\n\n${task}` : task;
    if (next.length > 1500) {
      setMessage("Your draft is full. Make room before adding another task.");
      return;
    }
    setMessage("");
    focusAfterUpdate.current = true;
    setQuestion(next);
  }

  const plusItems = [
    ...(onAddRecords && !independent
      ? [
          {
            label: "Add records",
            description: "Stage the next period's cost records for review.",
            icon: "add" as const,
            onSelect: onAddRecords,
            disabled: locked,
          },
        ]
      : []),
    ...(onImportWorkbook
      ? [
          {
            label: "Import a workbook",
            description: "Open an Excel or CSV file. The original is kept.",
            icon: "upload" as const,
            onSelect: onImportWorkbook,
            disabled: locked,
          },
        ]
      : []),
    {
      label: `Tell ${agentName} to remember…`,
      description: "A preference, a vendor habit, how this sheet is kept.",
      icon: "note" as const,
      onSelect: () => suggest("Remember that "),
      disabled: locked,
    },
    {
      label: independent ? "Understand workbook" : "Review changes",
      description: "Add this task to your draft.",
      icon: "list" as const,
      onSelect: () =>
        suggest(
          independent
            ? "Identify the columns, formulas, and workbook rules I should confirm."
            : "Review this month’s changes and what needs my attention.",
        ),
      disabled: locked,
    },
    {
      label: independent ? "Check assumptions" : "Build an overview",
      description: "Add this task to your draft.",
      icon: independent ? ("guard" as const) : ("chart" as const),
      onSelect: () =>
        suggest(
          independent
            ? "Show which workbook meanings and inputs are still unclear."
            : "Create a useful overview from the approved metrics.",
        ),
      disabled: locked,
    },
  ];

  return (
    <footer
      ref={dock}
      className="t-composer t-task-composer"
      aria-label={`Ask ${agentName}`}
      data-compact={compact}
    >
      <form
        className="t-task-surface"
        onSubmit={submit}
        aria-busy={submitting || running}
      >
        <div className="t-task-tray">
          <div
            className="t-agent-picker t-agent-chips"
            role="radiogroup"
            aria-label="Choose agent"
            aria-describedby={agentNote ? noteId : undefined}
          >
            {agents.map((agent) => {
              const available = configured || agent.value === "fin";
              const selected = agentMode === agent.value;
              return (
                <button
                  type="button"
                  key={agent.value}
                  role="radio"
                  aria-checked={selected}
                  className={`t-agent-chip${selected ? " is-selected" : ""}`}
                  data-agent={agent.value}
                  disabled={agentSwitchDisabled || !available}
                  title={
                    available
                      ? `${agent.label} · ${agent.role}`
                      : `${agent.label} needs a configured model provider`
                  }
                  onClick={() => {
                    if (!selected && available && !agentSwitchDisabled)
                      onAgentChange?.(agent.value);
                  }}
                >
                  <span className="t-agent-chip-mark" aria-hidden="true">
                    <AgentFace
                      def={agent.def}
                      pair={agent.pair}
                      size={18}
                      state={selected && running ? "working" : "idle"}
                    />
                  </span>
                  <span>{agent.label}</span>
                  <span className="t-agent-chip-role">{agent.role}</span>
                </button>
              );
            })}
            {(running || submitting || paused) && (
              <span className="t-task-state" role="status">
                {running ? "Working" : submitting ? "Starting" : "Paused"}
              </span>
            )}
          </div>
          {hasSelection && (
            <span
              className="t-task-selection"
              id={selectionId}
              title={`Selected range: ${selectionLabel}`}
            >
              <Scan size={12} strokeWidth={1.5} aria-hidden="true" />
              <span>Selected range</span>
              <strong>{selectionLabel}</strong>
            </span>
          )}
        </div>
        <div className="t-task-input-row">
          <Menu
            label="More composer actions"
            align="start"
            trigger={
              <span
                className="t-task-plus"
                title="Add records, files or a task"
              >
                <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
              </span>
            }
            items={plusItems}
          />
          <textarea
            ref={field}
            rows={compact ? 2 : 1}
            aria-label={`Ask ${agentName}`}
            aria-describedby={hasSelection ? selectionId : undefined}
            placeholder={
              paused
                ? "Agents are paused. Open to resume."
                : placeholder
                  ? placeholder
                  : independent
                    ? `Ask ${agentName} about this workbook…`
                    : `Ask ${agentName} about this month…`
            }
            value={question}
            onChange={(event) => {
              setMessage("");
              setQuestion(event.target.value);
            }}
            onKeyDown={keydown}
            disabled={paused}
            readOnly={locked}
            aria-disabled={locked}
            maxLength={1500}
          />
          {running ? (
            <button
              type="button"
              className="t-task-send is-stop"
              aria-label={`Stop ${agentName}`}
              onClick={onCancel}
            >
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="t-task-send"
              aria-label={`Ask ${agentName}`}
              title={`Send to ${agentName}`}
              disabled={locked || !question.trim()}
            >
              {submitting ? (
                <i className="t-now" aria-hidden="true" />
              ) : (
                <ArrowUp size={18} strokeWidth={1.8} />
              )}
            </button>
          )}
        </div>
      </form>
      <div className="t-task-disclosure">
        <ShieldCheck size={11} />
        <span className="t-task-disclosure-long" id={noteId}>
          {offline
            ? "Private and offline: nothing leaves this computer."
            : agentNote ||
              (configured
                ? "What you ask about goes to OpenAI."
                : "Local checks only. Nothing is sent anywhere.")}{" "}
          Nothing changes until you say yes.
        </span>
        <span className="t-task-disclosure-short">
          {offline
            ? "Private and offline."
            : configured
              ? "What you ask about goes to OpenAI."
              : "Local checks only."}{" "}
          You approve every change.
        </span>
      </div>
      {message && (
        <p className="t-task-message" role="status">
          {message}
        </p>
      )}
    </footer>
  );
}
