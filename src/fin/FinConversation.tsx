import { outdated } from "../../server/edit-marks";
import { useEffect, useRef, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  FileCheck2,
  FileSpreadsheet,
  ListChecks,
  MessageSquare,
  Sparkles,
  Square,
} from "lucide-react";
import type { Report } from "../../server/domain";
import type {
  AgentProposal,
  AgentRun,
  ScopedAnswer,
  WorkspaceData,
} from "../types";
import { month } from "../api";
import type { MappingSummary } from "../binding-proposal";
import type { Finding, SheetMap, WorkbookMap } from "../../server/workbook-map";
import { isAutomaticQuestion } from "./auto";
import { currentFinAnswer, finScope } from "./scope";
import { StartWorkbook, type StartProps } from "../views/StartWorkbook";
import "./fin-conversation.css";
import type { AgentMode } from "../../server/agent-profiles";
import { agentLabel } from "../agents";

type ReviewFilter = "ready" | "exceptions" | "duplicates" | "questions";
export type FinConversationProps = {
  agentMode?: AgentMode;
  data: WorkspaceData;
  independent: boolean;
  projectId: string;
  report?: Report | null;
  run: AgentRun | null;
  answer: ScopedAnswer | null;
  proposals: AgentProposal[];
  busy: boolean;
  starting: boolean;
  selectionLabel?: string;
  submittedQuestion?: { runId: string; question: string } | null;
  onPrompt: (text: string) => void;
  /* Cards the workspace places at the top of the thread, such as this
     month's changes to review. They scroll with the conversation. */
  lead?: ReactNode;
  onInspect: (cell: string) => void;
  onDecision: (id: string, approve: boolean) => void;
  onDashboard: () => void;
  onBinding: () => void;
  /* Empty workbook created inside Tend: Fin's opening card, a starter
     preview, and the write action that the owner approves. */
  firstRun?: StartProps;
  /* Imported workbook not yet bound: Fin's reading of its columns as one
     card. Confirm binds it; a sentence in the composer corrects it; Adjust
     opens the wizard prefilled. */
  mapping?: {
    /** What the workbook itself says, and what is worth checking in it.
     *  When it does not look like a cost ledger, this is the whole card. */
    reading?: {
      map: WorkbookMap;
      findings: Finding[];
      costLike: boolean;
      canCheck: boolean;
      onCheck: () => void;
      onSetUpCost: () => void;
    };
    summary: MappingSummary | null;
    loading: boolean;
    error: string;
    note: string;
    onConfirm: () => void;
    onAdjust: () => void;
  };
  onReview: (filter: ReviewFilter) => void;
  onRules: () => void;
  onCancel: () => void;
};

/** One sheet in a line: its size, its headings, its totals, what it takes. */
function describeSheet(sheet: SheetMap) {
  const local = (ref: string) => ref.split("!").pop() ?? ref;
  const parts = [`${sheet.rows} ${sheet.rows === 1 ? "row" : "rows"}`];
  if (sheet.headers.length)
    parts.push(
      `headings on row ${sheet.headerRow}: ${sheet.headers.slice(0, 4).join(", ")}${sheet.headers.length > 4 ? "…" : ""}`,
    );
  if (sheet.totals.length)
    parts.push(
      `${sheet.totals.length === 1 ? "total" : "totals"} in ${sheet.totals
        .slice(0, 3)
        .map((t) => local(t.cell))
        .join(", ")}`,
    );
  if (sheet.links.length)
    parts.push(
      `takes ${sheet.links
        .slice(0, 4)
        .map((l) => l.to)
        .join(", ")}`,
    );
  return parts.join(" · ");
}

/* An imported workbook read in its own terms: no business assumed. */
function Reading({
  reading,
  agentName,
  busy,
  onInspect,
}: {
  reading: NonNullable<NonNullable<FinConversationProps["mapping"]>["reading"]>;
  agentName: string;
  busy: boolean;
  onInspect: (source: string) => void;
}) {
  const { map, findings } = reading;
  const sheets = map.sheets.filter((sheet) => sheet.rows > 0);
  return (
    <>
      <h2>
        {findings.length
          ? `I read it. ${findings.length === 1 ? "One thing looks" : `${findings.length} things look`} worth checking.`
          : "I read it. Nothing looks off."}
      </h2>
      <p>
        {sheets.length === 1 ? "One sheet" : `${sheets.length} sheets`}, in the
        workbook&apos;s own words. Nothing changes unless you approve it.
      </p>
      {findings.length > 0 && (
        <div className="fc-reading-findings">
          <h3>Worth checking</h3>
          <ol>
            {findings.map((finding) => (
              <li key={finding.kind + finding.cell}>
                <p>{finding.detail}</p>
                {finding.fix && (
                  <p className="fc-reading-fix">
                    Likely fix <code>{finding.fix}</code>
                    {(finding.fixes?.length ?? 0) > 1 &&
                      " and the same on each row"}
                  </p>
                )}
                <Sources
                  sources={[
                    finding.cell,
                    ...(finding.skipped ?? []),
                    ...(finding.fixes?.slice(1).map((f) => f.cell) ?? []),
                    ...(finding.cells?.slice(1, 12) ?? []),
                  ]}
                  disabled={busy}
                  onInspect={onInspect}
                />
              </li>
            ))}
          </ol>
        </div>
      )}
      <ul className="fc-reading-sheets">
        {sheets.map((sheet) => (
          <li key={sheet.name}>
            <strong>{sheet.name}</strong>
            <span>{describeSheet(sheet)}</span>
          </li>
        ))}
      </ul>
      <div className="fc-proposal-actions">
        {reading.canCheck && (
          <button
            type="button"
            className="fc-approve"
            onClick={reading.onCheck}
            disabled={busy}
          >
            Ask {agentName} to check it
          </button>
        )}
        <button
          type="button"
          className="fc-quiet-link"
          onClick={reading.onSetUpCost}
          disabled={busy}
        >
          Set it up as a project-cost review
        </button>
      </div>
    </>
  );
}

function Sources({
  sources,
  disabled,
  onInspect,
}: {
  sources: string[];
  disabled: boolean;
  onInspect: (source: string) => void;
}) {
  if (!sources.length) return null;
  return (
    <div className="fc-sources" aria-label="Source references">
      {[...new Set(sources)].map((source) => (
        <button
          type="button"
          key={source}
          disabled={disabled}
          onClick={() => onInspect(source)}
        >
          <span>{source}</span>
          <ArrowUpRight size={12} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

const runLabels: Record<string, string> = {
  running: "Working",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Stopped",
  interrupted: "Interrupted",
};

/**
 * A proposal's payload in words.
 *
 * This list is the fallback for kinds that have no card of their own, and
 * it used to render each value straight into the page. That is fine while
 * every value is a string, and a piece of spreadsheet work is not: its
 * fills are objects, and React answers an object child by tearing the
 * whole app down. Proposing a formula filled down a column crashed the
 * screen that was meant to show it to the owner.
 *
 * So nothing is rendered raw. The shapes that actually turn up are said
 * the way somebody would say them, and anything unrecognised still comes
 * out as text rather than as a blank page.
 */
function plain(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.map(plain).filter(Boolean).join(", ");
  const o = value as Record<string, unknown>;
  if ("range" in o && "formula" in o)
    return `${plain(o.range)} filled with ${plain(o.formula)}`;
  if ("cell" in o)
    return "after" in o
      ? `${plain(o.cell)} becomes ${plain(o.after)}`
      : plain(o.cell);
  if ("name" in o) return plain(o.name);
  return Object.entries(o)
    .map(([k, v]) => `${k.replaceAll("_", " ")} ${plain(v)}`)
    .filter(Boolean)
    .join(", ");
}

export function FinConversation({
  agentMode = "fin",
  data,
  independent,
  projectId,
  report,
  run,
  answer,
  proposals,
  busy,
  starting,
  selectionLabel,
  submittedQuestion,
  onPrompt,
  lead,
  firstRun,
  mapping,
  onInspect,
  onDecision,
  onDashboard,
  onBinding,
  onReview,
  onRules,
  onCancel,
}: FinConversationProps) {
  const agentName = agentLabel(data, agentMode);
  const scroll = useRef<HTMLDivElement>(null);
  const scope = finScope(data, projectId, independent, report);
  const snapshot = Boolean(scope.snapshot);
  const target = independent ? "imported" : "project";
  const scopedRun =
    !snapshot && (run?.target ?? "project") === target ? run : null;
  const running = scopedRun?.status === "running";
  const runRevision =
    scopedRun?.base_revision ?? scopedRun?.output?.baseRevision;
  const currentAnswer = currentFinAnswer(
    answer,
    data.revision,
    independent,
    snapshot,
  );
  // Version/workbook scope is necessary but not sufficient for a conversation:
  // a response must belong to the displayed request, not an older same-version run.
  const visibleAnswer =
    !starting &&
    (!scopedRun ||
      (scopedRun.status === "completed" &&
        currentAnswer?.scopeRunId === scopedRun.id))
      ? currentAnswer
      : null;
  const staleAnswer =
    !snapshot &&
    answer &&
    answer.scopeReportId === null &&
    answer.scopeRevision !== data.revision &&
    (answer.scopeWorkbook ?? "project") === target;
  const pending = !snapshot
    ? proposals.filter((item) => item.status === "pending")
    : [];
  const question =
    scopedRun && submittedQuestion?.runId === scopedRun.id
      ? submittedQuestion.question
      : (scopedRun?.question ?? null);
  const needsSetup = !snapshot && !independent && !scope.confirmed;
  const locked = busy || starting || running || data.paused;
  const selected = selectionLabel?.trim();
  const hasConversation = Boolean(
    question ||
    visibleAnswer ||
    scopedRun ||
    starting ||
    staleAnswer ||
    pending.length,
  );
  const prompt = (text: string) => {
    if (!locked && !snapshot) onPrompt(text);
  };
  const suggestions = independent
    ? [
        {
          label: selected ? `Explain ${selected}` : "Explain this workbook",
          detail: "Trace formulas and flag anything unclear.",
          text: selected
            ? `Explain ${selected} in this independent workbook. Trace its saved formula and sources; do not assume unconfirmed business meanings.`
            : "Inspect this independent workbook. Explain its structure and formulas, and identify business meanings that need my confirmation.",
        },
        {
          label: "Find what needs checking",
          detail: "Missing inputs, formulas, and unclear meanings.",
          text: "Inspect this independent workbook for missing inputs or formulas that need review. Use exact cell references and ask about ambiguous business meanings.",
        },
      ]
    : [
        {
          label: selected ? `Explain ${selected}` : "Explain the forecast",
          detail: "Follow the formula back to its sources.",
          text: selected
            ? `Explain ${selected} using its saved formula and source records. Separate known facts from unresolved questions.`
            : "Explain the forecast at completion for this project using the approved rules, saved formulas, and source records. Do not infer missing costs.",
        },
        {
          label: "Review this month's changes",
          detail: "What changed, what is held, and what needs a decision.",
          text: "Review this reporting period's project-cost records. Explain changes, duplicate exclusions, and unresolved questions using saved sources and approved rules.",
        },
      ];
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [scopedRun?.id, report?.id, independent, projectId]);

  return (
    <div
      className="t-fin-conversation"
      ref={scroll}
      aria-label={`Conversation with ${agentName}`}
    >
      {snapshot ? (
        <>
          <section className="fc-snapshot" aria-label="Preserved report">
            <span className="fc-small-label">
              <FileCheck2 size={15} aria-hidden="true" /> Approved snapshot
            </span>
            <h2>{month(scope.period!)}</h2>
            <p>
              This report is preserved at version {scope.revision}. Current
              questions and changes stay in the working workbook.
            </p>
            <dl>
              <div>
                <dt>Accountable human</dt>
                <dd>{scope.owner}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="fc-review-link"
              onClick={() => onReview("ready")}
              disabled={busy}
            >
              <FileSpreadsheet size={16} aria-hidden="true" />
              <span>Included source records</span>
              <b>{scope.ready.length}</b>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
            {scope.exceptions.length > 0 && (
              <button
                type="button"
                className="fc-review-link"
                onClick={() => onReview("exceptions")}
                disabled={busy}
              >
                <CircleAlert size={16} aria-hidden="true" />
                <span>Recorded exclusions</span>
                <b>{scope.exceptions.length}</b>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </section>
          {lead}
        </>
      ) : (
        <>
          {!firstRun && (
            <div className="fc-scope">
              <span>
                {independent ? "Independent workbook" : "Working workbook"}
              </span>
              <span>Version {scope.revision}</span>
            </div>
          )}
          {lead}
          {data.paused && (
            <p className="fc-notice">
              <Square size={14} aria-hidden="true" />
              <span>
                Agents are paused. Resume them in Responsibility before sending
                another request.
              </span>
            </p>
          )}
          {mapping && !firstRun && (
            <section
              className="fc-mapping"
              aria-label="Fin's reading of this workbook"
              data-thread-card="mapping"
            >
              <span className="fc-small-label">
                <Sparkles size={15} aria-hidden="true" /> {agentName} read this
                workbook
              </span>
              {mapping.reading && !mapping.reading.costLike ? (
                <Reading
                  reading={mapping.reading}
                  agentName={agentName}
                  busy={busy}
                  onInspect={onInspect}
                />
              ) : mapping.loading && !mapping.summary ? (
                <p className="fc-mapping-status" role="status">
                  Reading the sheet headers…
                </p>
              ) : mapping.error && !mapping.summary ? (
                <>
                  <h2>I couldn&apos;t read this workbook&apos;s headers.</h2>
                  <p>{mapping.error}</p>
                  <div className="fc-proposal-actions">
                    <button
                      type="button"
                      className="fc-secondary"
                      onClick={mapping.onAdjust}
                      disabled={busy}
                    >
                      Map the columns yourself
                    </button>
                  </div>
                </>
              ) : mapping.summary ? (
                <>
                  <h2>
                    {mapping.summary.missingInputs.length
                      ? `I read part of “${mapping.summary.sheet}” as a project-cost sheet.`
                      : `I read “${mapping.summary.sheet}” as a project-cost sheet.`}
                  </h2>
                  <p>
                    Headers on row {mapping.summary.headerRow},{" "}
                    {mapping.summary.costRows
                      ? `${mapping.summary.costRows} cost ${mapping.summary.costRows === 1 ? "row" : "rows"}`
                      : "cost rows"}{" "}
                    above the total on row {mapping.summary.totalRow}. Nothing
                    changes until you confirm.
                  </p>
                  <dl className="fc-mapping-columns">
                    {mapping.summary.columns.map((column) => (
                      <div
                        key={column.key}
                        className={`is-${column.status}`}
                        data-field={column.key}
                      >
                        <dt>{column.label}</dt>
                        <dd>
                          {column.status === "missing" ? (
                            <em>not found</em>
                          ) : column.status === "formula" ? (
                            <>
                              <strong>{column.letter}</strong>
                              <span>added as a formula</span>
                            </>
                          ) : (
                            <>
                              <strong>{column.letter}</strong>
                              {column.header && <span>{column.header}</span>}
                            </>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="fc-mapping-facts">
                    Project <strong>{mapping.summary.projectName}</strong>
                    <span aria-hidden="true"> · </span>ID{" "}
                    <code>{mapping.summary.projectId}</code>
                    <span aria-hidden="true"> · </span>Baseline{" "}
                    <strong>{month(mapping.summary.period)}</strong>
                  </p>
                  {mapping.note && (
                    <p className="fc-mapping-note" role="status">
                      {mapping.note}
                    </p>
                  )}
                  {mapping.summary.missingInputs.length > 0 && (
                    <p className="fc-mapping-warning">
                      I couldn&apos;t find{" "}
                      {mapping.summary.missingInputs.join(", ")}. Tell me which
                      columns they are, or adjust them yourself.
                    </p>
                  )}
                  {mapping.summary.duplicates.map((problem) => (
                    <p className="fc-mapping-warning" key={problem}>
                      {problem}. Each meaning needs its own column.
                    </p>
                  ))}
                  <p className="fc-mapping-hint">
                    Correct me below in a sentence: “budget is in column F”,
                    “totals on row 15”, “project Meadow Works”, “baseline
                    January 2026”.
                  </p>
                  <div className="fc-proposal-actions">
                    <button
                      type="button"
                      className="fc-approve"
                      onClick={mapping.onConfirm}
                      disabled={
                        busy ||
                        mapping.loading ||
                        mapping.summary.missingInputs.length > 0 ||
                        mapping.summary.duplicates.length > 0
                      }
                    >
                      Confirm meanings
                    </button>
                    <button
                      type="button"
                      className="fc-secondary"
                      onClick={mapping.onAdjust}
                      disabled={busy}
                    >
                      Adjust columns
                    </button>
                  </div>
                </>
              ) : null}
            </section>
          )}
          {firstRun ? (
            <StartWorkbook {...firstRun} busy={busy} />
          ) : (
            !hasConversation &&
            !mapping && (
              <section className="fc-welcome">
                <span className="fc-small-label">
                  <Sparkles size={15} aria-hidden="true" /> Work through it with{" "}
                  {agentName}
                </span>
                <h2>
                  {agentMode === "reconcile"
                    ? "Check the sources behind this workbook."
                    : agentMode === "team"
                      ? "Two perspectives, one saved workbook."
                      : independent
                        ? "Let's understand this workbook."
                        : "What needs a closer look?"}
                </h2>
                <p>
                  {agentMode === "reconcile"
                    ? "Rey checks source records, missing inputs and proposed matches. Formula changes stay outside this role."
                    : agentMode === "team"
                      ? "Rey investigates the sources first. Fin then reviews the workbook using that evidence. Both findings stay visible, and changes need your approval."
                      : independent
                        ? "Start with the formulas and the way your workbook is organized. Business meanings still need your confirmation."
                        : "Ask about a formula, trace a change, or work through the next cost review."}
                </p>
                <div
                  className="fc-suggestions"
                  aria-label="Suggested workbook questions"
                >
                  {suggestions.map((item) => (
                    <button
                      type="button"
                      key={item.label}
                      onClick={() => prompt(item.text)}
                      disabled={locked}
                    >
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.detail}</small>
                      </span>
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                  ))}
                </div>
                <p className="fc-prompt-note">
                  Choose a starting point, then edit your request below.
                </p>
              </section>
            )
          )}
          {!firstRun &&
            !mapping &&
            (needsSetup || independent) &&
            !visibleAnswer &&
            !running &&
            !starting && (
              <button
                type="button"
                className="fc-setup"
                onClick={() => (independent ? onBinding() : onRules())}
                disabled={busy}
              >
                <FileSpreadsheet size={16} aria-hidden="true" />
                <span>
                  {independent
                    ? "Confirm workbook meanings"
                    : "Confirm the workbook rules"}
                  <small>
                    {independent
                      ? "Before using it for a project-cost review."
                      : "Give Fin an approved starting point."}
                  </small>
                </span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          {question && (
            <section
              className={`fc-user-message${isAutomaticQuestion(question) ? " is-automatic" : ""}`}
              aria-label={
                isAutomaticQuestion(question)
                  ? `${agentName}'s own check`
                  : "Your request"
              }
            >
              <p>
                {isAutomaticQuestion(question)
                  ? `${agentName} checked the saved workbook on opening.`
                  : question}
              </p>
            </section>
          )}
          {(starting || running) && (
            <section className="fc-running" role="status">
              <div>
                <i className="t-now" aria-hidden="true" />
                <strong>
                  {starting
                    ? "Starting your request"
                    : `${agentName} is working`}
                </strong>
              </div>
              <p>
                {starting
                  ? "Waiting for the saved run to begin."
                  : scopedRun?.events.length
                    ? "Reading the saved workbook and recording its work below."
                    : "Waiting for the first recorded tool result."}
              </p>
              {running && (
                <button
                  type="button"
                  className="fc-text-action"
                  onClick={() => onCancel()}
                >
                  <Square size={12} aria-hidden="true" />
                  Stop request
                </button>
              )}
            </section>
          )}
          {visibleAnswer && (
            <section
              className="t-fin-answer fc-answer"
              aria-label={`${agentName} answer`}
            >
              <header>
                <span>
                  <Sparkles size={15} aria-hidden="true" />
                  <strong>{agentName}</strong>
                </span>
                <small>
                  {visibleAnswer.mode === "deterministic"
                    ? "Local checks"
                    : "OpenAI analysis"}{" "}
                  · v{visibleAnswer.scopeRevision}
                </small>
              </header>
              {!question && (
                <span className="fc-answer-label">Saved analysis</span>
              )}
              <p>{visibleAnswer.summary}</p>
              {visibleAnswer.unverified?.length ? (
                <p className="fc-answer-unverified">
                  Not in your workbook:{" "}
                  <strong>{visibleAnswer.unverified.join(", ")}</strong>.{" "}
                  {visibleAnswer.unverified.length === 1
                    ? "That's"
                    : "Those are"}{" "}
                  the agent&apos;s own arithmetic; check before relying on{" "}
                  {visibleAnswer.unverified.length === 1 ? "it" : "them"}.
                </p>
              ) : null}
              <Sources
                sources={visibleAnswer.sources}
                disabled={busy}
                onInspect={onInspect}
              />
              {visibleAnswer.dashboard && !independent && (
                <button
                  type="button"
                  className="fc-result-action"
                  onClick={() => onDashboard()}
                  disabled={busy}
                >
                  <ListChecks size={15} aria-hidden="true" />
                  <span>Create this overview</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
              {visibleAnswer.workbookMapping && independent && (
                <button
                  type="button"
                  className="fc-result-action"
                  onClick={() => onBinding()}
                  disabled={busy}
                >
                  <FileSpreadsheet size={15} aria-hidden="true" />
                  <span>Review workbook mapping</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </section>
          )}
          {visibleAnswer &&
            (scopedRun?.output?.participants?.length ?? 0) > 1 && (
              <section
                className="my-5 space-y-3"
                aria-label="Individual agent findings"
              >
                <h3 className="text-sm font-medium">Each agent's findings</h3>
                {scopedRun!.output!.participants!.map((participant) => (
                  <article
                    key={participant.agentId}
                    className="rounded-lg border border-line p-3"
                  >
                    <h4 className="mb-2 text-sm font-semibold">
                      {agentLabel(data, participant.agentId)}
                    </h4>
                    <p className="text-sm leading-relaxed text-muted">
                      {participant.answer.summary}
                    </p>
                    <Sources
                      sources={participant.answer.sources}
                      disabled={busy}
                      onInspect={onInspect}
                    />
                    {participant.answer.questions.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-muted">
                        {participant.answer.questions.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </section>
            )}
          {staleAnswer && !starting && !running && (
            <section className="fc-stale" aria-label="Outdated analysis">
              <CircleAlert size={16} aria-hidden="true" />
              <div>
                <strong>
                  This analysis is from version {answer.scopeRevision}.
                </strong>
                <p>
                  The workbook is now at version {data.revision}. Ask{" "}
                  {agentName} to review the saved version again before relying
                  on that analysis.
                </p>
                <button
                  type="button"
                  className="fc-text-action"
                  onClick={() => prompt(suggestions[0].text)}
                  disabled={locked}
                >
                  Draft a new request
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
            </section>
          )}
          {scopedRun?.status === "completed" &&
            !visibleAnswer &&
            !staleAnswer &&
            !starting && (
              <p className="fc-answer-unavailable" role="status">
                No current answer is available for this request. Its recorded
                work is below.
              </p>
            )}
          {scopedRun && !running && scopedRun.status !== "completed" && (
            <section className="fc-run-outcome" role="status">
              <CircleAlert size={17} aria-hidden="true" />
              <div>
                <strong>
                  {scopedRun.status === "cancelled"
                    ? "Request stopped"
                    : scopedRun.status === "interrupted"
                      ? "Request interrupted"
                      : "The request did not finish"}
                </strong>
                <p>
                  {scopedRun.error ||
                    (scopedRun.status === "cancelled"
                      ? "Fin stopped this request. Recorded work is available below."
                      : "No completed answer is available for this request.")}
                </p>
                {question && (
                  <button
                    type="button"
                    className="fc-text-action"
                    disabled={locked}
                    onClick={() => prompt(question)}
                  >
                    Use this request again
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </section>
          )}
          {pending.length > 0 && (
            <section
              className="fc-proposals"
              aria-label="Changes awaiting your approval"
            >
              <h3>
                Changes need your approval <span>{pending.length}</span>
              </h3>
              {pending.map((proposal) => {
                const stale = outdated(proposal, data);
                return (
                  <article className="t-proposal fc-proposal" key={proposal.id}>
                    <div className="fc-proposal-meta">
                      <span>
                        {agentLabel(data, proposal.agent_id ?? "fin")} proposed
                      </span>
                      <span>Based on v{proposal.base_revision}</span>
                    </div>
                    <h4>
                      {proposal.kind === "cell"
                        ? `Change ${String(proposal.payload.cell ?? "a cell")}`
                        : proposal.kind === "formula"
                          ? "Update a formula"
                          : proposal.kind === "mapping"
                            ? "Remember a mapping"
                            : proposal.kind === "record_match"
                              ? "Match a record"
                              : "Review this change"}
                    </h4>
                    <p>{proposal.rationale}</p>
                    {proposal.kind === "cell" ? (
                      <dl className="fc-cell-change">
                        <div>
                          <dt>Now</dt>
                          <dd>
                            <code>
                              {String(proposal.payload.before || "Empty")}
                            </code>
                            <span>
                              {String(proposal.payload.beforeValue ?? "")}
                            </span>
                          </dd>
                        </div>
                        <div>
                          <dt>After</dt>
                          <dd>
                            <code>{String(proposal.payload.after ?? "")}</code>
                            <span>
                              {String(proposal.payload.afterValue ?? "")}
                            </span>
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <dl>
                        {Object.entries(proposal.payload).map(
                          ([key, value]) => (
                            <div key={key}>
                              <dt>{key.replaceAll("_", " ")}</dt>
                              <dd>{plain(value)}</dd>
                            </div>
                          ),
                        )}
                      </dl>
                    )}
                    <Sources
                      sources={proposal.sources}
                      disabled={busy || stale}
                      onInspect={onInspect}
                    />
                    {stale && (
                      <p className="fc-proposal-stale">
                        An earlier version. Ask {agentName} to review again
                        before approving.
                      </p>
                    )}
                    {proposal.conflict_key && (
                      <p className="my-3 text-[14px] text-held">
                        The agents proposed different changes to this target.
                        Reject the alternatives and request a fresh review
                        before approving.
                      </p>
                    )}
                    <div className="fc-proposal-actions">
                      <button
                        type="button"
                        className="fc-approve"
                        disabled={busy || stale || !!proposal.conflict_key}
                        onClick={() => onDecision(proposal.id, true)}
                      >
                        Approve change
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onDecision(proposal.id, false)}
                      >
                        Reject
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          )}
          {scopedRun && (
            <details
              className="fc-worklog"
              key={scopedRun.id + ":" + scopedRun.status}
              open={
                running ||
                scopedRun.status === "failed" ||
                scopedRun.status === "interrupted"
              }
            >
              <summary>
                <ChevronDown size={14} aria-hidden="true" />
                <strong>Work record</strong>
                <span>{runLabels[scopedRun.status] ?? scopedRun.status}</span>
              </summary>
              <p className="fc-log-caption">
                {runRevision === undefined
                  ? "Version not recorded"
                  : `Saved version ${runRevision}`}{" "}
                · Recorded application events
              </p>
              {runRevision !== data.revision && (
                <p className="fc-log-caption">
                  Source links are unavailable because this run is not from the
                  current saved version.
                </p>
              )}
              {!scopedRun.events.length && (
                <p className="fc-log-empty">
                  {running
                    ? "No completed tool events yet."
                    : "No tool events were recorded."}
                </p>
              )}
              <ol>
                {scopedRun.events.map((event, index) => (
                  <li
                    className={event.status === "failed" ? "is-failed" : ""}
                    key={`${event.at}:${index}`}
                  >
                    <span className="fc-event-icon">
                      {event.status === "failed" ? (
                        <CircleAlert size={13} aria-hidden="true" />
                      ) : (
                        <Check size={13} aria-hidden="true" />
                      )}
                    </span>
                    <div>
                      <strong>{event.name.replaceAll("_", " ")}</strong>
                      {event.agentId && (
                        <span className="ml-2 text-xs text-muted">
                          {agentLabel(data, event.agentId)}
                        </span>
                      )}
                      <span className="fc-event-status">
                        {event.status === "failed" ? "Failed" : "Completed"}
                      </span>
                      <p>{event.detail}</p>
                      <Sources
                        sources={event.sources}
                        disabled={busy || runRevision !== data.revision}
                        onInspect={onInspect}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {scope.questions.length > 0 && (
            <details className="fc-questions">
              <summary>
                <MessageSquare size={14} aria-hidden="true" />
                <strong>Open questions</strong>
                <span>{scope.questions.length}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <ul>
                {scope.questions.map((item) => (
                  <li key={item.id}>
                    <p>{item.text}</p>
                    <span>Assigned to {item.assignee}</span>
                  </li>
                ))}
              </ul>
              {!independent && (
                <button
                  type="button"
                  className="fc-text-action"
                  onClick={() => onReview("questions")}
                  disabled={busy}
                >
                  Review questions
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              )}
            </details>
          )}
          {!independent &&
            (scope.exceptions.length > 0 || scope.ready.length > 0) && (
              <div
                className="fc-review-actions"
                aria-label="Current review items"
              >
                {scope.exceptions.length > 0 && (
                  <button
                    type="button"
                    className="fc-review-link"
                    disabled={busy}
                    onClick={() => onReview("exceptions")}
                  >
                    <CircleAlert size={15} aria-hidden="true" />
                    <span>Held for review</span>
                    <b>{scope.exceptions.length}</b>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                )}
                {scope.ready.length > 0 && (
                  <button
                    type="button"
                    className="fc-review-link"
                    disabled={busy}
                    onClick={() => onReview("ready")}
                  >
                    <ListChecks size={15} aria-hidden="true" />
                    <span>Ready to review</span>
                    <b>{scope.ready.length}</b>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          {!data.provider.configured && !firstRun && (
            <p className="fc-local-note">
              Fin can run local checks. Questions in your own words need a
              model, which is not set up.
            </p>
          )}
        </>
      )}
    </div>
  );
}
