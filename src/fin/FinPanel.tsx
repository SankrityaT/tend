import { outdated } from "../../server/edit-marks";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileCheck2,
  FileText,
  HelpCircle,
  Layers3,
  ListChecks,
  LockKeyhole,
  Pause,
  Play,
  ShieldCheck,
  Square,
} from "lucide-react";
import type { Report } from "../../server/domain";
import type {
  WorkspaceData,
  AgentRun,
  AgentProposal,
  ScopedAnswer,
} from "../types";
import { Button, IconButton } from "../ui/Button";
import { Badge } from "../ui/Badge";
import { month } from "../api";
import { timestamp } from "../views/shared";
import { currentFinAnswer, finScope } from "./scope";
import "./fin-panel.css";
import type { AgentMode } from "../../server/agent-profiles";
import { agentLabel, agentOptions } from "../agents";
import { AgentFace } from "../ui/AgentAvatar";

type Filter = "ready" | "exceptions" | "duplicates" | "questions";
export function FinPanel({
  agentMode = "fin",
  data,
  independent = false,
  projectId,
  report,
  run,
  answer,
  proposals,
  busy,
  starting = false,
  onReview,
  onRules,
  onInspect,
  onPause,
  onCancel,
  onDecision,
  onDashboard,
  onBinding,
  onAnswerQuestion,
  onStart,
}: {
  agentMode?: AgentMode;
  data: WorkspaceData;
  independent?: boolean;
  projectId: string;
  report?: Report | null;
  run: AgentRun | null;
  answer: ScopedAnswer | null;
  proposals: AgentProposal[];
  busy: boolean;
  starting?: boolean;
  onReview: (filter: Filter) => void;
  onRules: () => void;
  onInspect: (cell: string) => void;
  onPause: () => void;
  onCancel: () => void;
  onDecision: (id: string, approve: boolean) => void;
  onDashboard: () => void;
  onBinding: () => void;
  onAnswerQuestion: (id: string) => void;
  onStart?: () => void;
}) {
  const option = agentOptions(data).find((o) => o.value === agentMode);
  const agentName = agentLabel(data, agentMode);
  const scope = finScope(data, projectId, independent, report);
  const snapshot = Boolean(scope.snapshot);
  const [section, setSection] = useState<"work" | "context">("work");
  const scopedRun =
    !snapshot &&
    (run?.target ?? "project") === (independent ? "imported" : "project")
      ? run
      : null;
  const running = scopedRun?.status === "running";
  const currentAnswer = currentFinAnswer(
    answer,
    data.revision,
    independent,
    snapshot,
  );
  const pending =
    !snapshot && !independent
      ? proposals.filter((item) => item.status === "pending")
      : [];
  const staleAnswer =
    !snapshot &&
    answer &&
    !currentAnswer &&
    (answer.scopeWorkbook ?? "project") ===
      (independent ? "imported" : "project");
  const needsSetup = !snapshot && !independent && !scope.confirmed;
  const stateLabel = snapshot
    ? "Preserved"
    : starting
      ? "Starting"
      : running
        ? "Working"
        : data.paused
          ? "Paused"
          : data.provider.configured
            ? "On request"
            : "Local checks";
  const runRevision =
    scopedRun?.base_revision ?? scopedRun?.output?.baseRevision;
  useEffect(
    () => setSection("work"),
    [report?.id, independent, projectId, scopedRun?.id],
  );
  return (
    <div
      className="t-panel-scroll t-fin-studio"
      aria-label={`${agentName} responsibility`}
    >
      <header className="fin-identity">
        <div className="fin-identity-line">
          <span className="fin-monogram" aria-hidden="true">
            <AgentFace def={option?.def} pair={option?.pair} size={40} />
          </span>
          <div>
            <h2>{agentName}</h2>
            <span>
              {option?.role ||
                (agentMode === "team" ? "Sequential review" : "Agent")}
            </span>
          </div>
          <Badge
            tone={
              snapshot
                ? "success"
                : data.paused
                  ? "warning"
                  : running || starting
                    ? "accent"
                    : "neutral"
            }
            dot
          >
            {stateLabel}
          </Badge>
          {!snapshot && (
            <IconButton
              label={data.paused ? "Resume agents" : "Pause agents"}
              onClick={onPause}
              disabled={busy && !running}
            >
              {data.paused ? <Play size={14} /> : <Pause size={14} />}
            </IconButton>
          )}
        </div>
        <div className="fin-assignment">
          <span>
            {snapshot
              ? "Preserved responsibility"
              : independent
                ? "Understand this workbook"
                : "Monthly cost review"}
          </span>
          <strong>{scope.name}</strong>
          <p>
            {scope.period ? month(scope.period) + " · " : ""}Saved version{" "}
            {scope.revision}
          </p>
        </div>
        <div className="fin-accountable">
          <ShieldCheck size={14} />
          <span>
            Accountable human<strong>{scope.owner}</strong>
          </span>
        </div>
      </header>
      <div
        className="fin-sections"
        role="group"
        aria-label={`${agentName} sections`}
      >
        <button
          type="button"
          aria-pressed={section === "work"}
          onClick={() => setSection("work")}
        >
          <ListChecks size={14} /> {snapshot ? "Report" : "Work"}
        </button>
        <button
          type="button"
          aria-pressed={section === "context"}
          onClick={() => setSection("context")}
        >
          <Layers3 size={14} /> Saved context
        </button>
      </div>
      {section === "work" ? (
        <>
          {snapshot ? (
            <section
              className="fin-block fin-snapshot"
              aria-label="Preserved responsibility"
            >
              <span className="fin-snapshot-icon">
                <FileCheck2 size={20} />
              </span>
              <h3>{month(scope.period!)} is preserved.</h3>
              <p>
                These records and rules belong to this approved report. Nothing
                done since can change it.
              </p>
              <button
                className="fin-work-item"
                onClick={() => onReview("ready")}
              >
                <FileText size={16} />
                <span>Included source records</span>
                <b>{scope.ready.length}</b>
                <ChevronRight size={14} />
              </button>
              {scope.exceptions.length > 0 && (
                <button
                  className="fin-work-item"
                  onClick={() => onReview("exceptions")}
                >
                  <CircleAlert size={16} />
                  <span>Recorded exclusions</span>
                  <b>{scope.exceptions.length}</b>
                  <ChevronRight size={14} />
                </button>
              )}
            </section>
          ) : (
            <>
              <section className="fin-block fin-current-work">
                <div className="fin-block-heading">
                  <h3>
                    {independent
                      ? "Before the first update"
                      : "This reporting cycle"}
                  </h3>
                </div>
                {needsSetup && (
                  <button
                    className="fin-work-item fin-work-item-setup"
                    onClick={onRules}
                    disabled={busy}
                  >
                    <ShieldCheck size={17} />
                    <span>
                      Confirm the workbook rules
                      <small>Give Fin an approved starting point.</small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                )}
                {independent && (
                  <button
                    className="fin-work-item fin-work-item-setup"
                    onClick={onBinding}
                    disabled={busy}
                  >
                    <FileText size={17} />
                    <span>
                      Confirm workbook meanings
                      <small>Connect its columns to the business job.</small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                )}
                {scope.exceptions.length > 0 && (
                  <button
                    className="fin-work-item fin-work-item-attention"
                    onClick={() => onReview("exceptions")}
                    disabled={busy}
                  >
                    <CircleAlert size={16} />
                    <span>
                      Needs your attention
                      <small>Held outside the totals.</small>
                    </span>
                    <b>{scope.exceptions.length}</b>
                    <ChevronRight size={14} />
                  </button>
                )}
                {scope.ready.length > 0 && (
                  <button
                    className="fin-work-item"
                    onClick={() => onReview("ready")}
                    disabled={busy}
                  >
                    <FileCheck2 size={16} />
                    <span>
                      Ready to review
                      <small>Source updates, awaiting your approval.</small>
                    </span>
                    <b>{scope.ready.length}</b>
                    <ChevronRight size={14} />
                  </button>
                )}
                {!independent &&
                  scope.confirmed &&
                  !scope.ready.length &&
                  !scope.exceptions.length &&
                  !scope.questions.length &&
                  !pending.length && (
                    <div className="fin-work-empty">
                      <Check size={17} />
                      <p>
                        No pending review items.
                        <small>
                          Add the next period's records when you're ready.
                        </small>
                      </p>
                    </div>
                  )}
                {onStart && !running && (
                  <Button
                    className="fin-start"
                    variant="primary"
                    disabled={busy || data.paused || needsSetup}
                    onClick={onStart}
                  >
                    <Play size={13} />
                    {starting
                      ? "Starting review…"
                      : data.paused
                        ? "Fin is paused"
                        : data.provider.configured
                          ? independent
                            ? "Inspect this workbook"
                            : "Review this month"
                          : "Run local checks"}
                  </Button>
                )}
                {running && (
                  <Button className="fin-start" onClick={onCancel}>
                    <Square size={12} />
                    Stop review
                  </Button>
                )}
                <p className="fin-provider-note">
                  {data.provider.configured
                    ? "Selected context goes to OpenAI when you request a review."
                    : "Local checks use saved rules. No model request is made."}
                </p>
              </section>
              {currentAnswer && (
                <section
                  className="t-fin-answer fin-note"
                  aria-label="Fin review notes"
                >
                  <div className="t-fin-answer-header">
                    <strong>Review notes</strong>
                    <span>v{currentAnswer.scopeRevision}</span>
                  </div>
                  <span className="fin-note-method">
                    {currentAnswer.mode === "deterministic"
                      ? "Checked here, without a model"
                      : "Read by a model"}
                  </span>
                  <p>{currentAnswer.summary}</p>
                  <div className="t-source-chips">
                    {currentAnswer.sources.map((source) => (
                      <button
                        key={source}
                        onClick={() => onInspect(source)}
                        disabled={busy}
                      >
                        {source}
                        <ArrowUpRight size={11} />
                      </button>
                    ))}
                  </div>
                  {currentAnswer.dashboard && !independent && (
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={busy}
                      onClick={onDashboard}
                    >
                      <Layers3 size={13} />
                      Create this overview
                    </Button>
                  )}
                  {currentAnswer.workbookMapping && independent && (
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={busy}
                      onClick={onBinding}
                    >
                      Review workbook mapping
                      <ArrowUpRight size={12} />
                    </Button>
                  )}
                </section>
              )}
              {staleAnswer && (
                <div className="fin-stale">
                  <FileText size={16} />
                  <p>
                    The saved review is from version {answer!.scopeRevision}.
                    <small>
                      Run a new review before relying on it for version{" "}
                      {data.revision}.
                    </small>
                  </p>
                </div>
              )}
              {scope.questions.length > 0 && (
                <section className="fin-block">
                  <div className="fin-block-heading">
                    <h3>Waiting on a decision</h3>
                    <span>{scope.questions.length}</span>
                  </div>
                  {scope.questions.slice(0, 3).map((question) => (
                    <article className="fin-question" key={question.id}>
                      <HelpCircle size={16} />
                      <div>
                        <p>{question.text}</p>
                        <small>Assigned to {question.assignee}</small>
                        <Button
                          size="small"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => onAnswerQuestion(question.id)}
                        >
                          Answer question
                          <ArrowRight size={12} />
                        </Button>
                      </div>
                    </article>
                  ))}
                  {!independent && scope.questions.length > 3 && (
                    <button
                      className="fin-text-action"
                      onClick={() => onReview("questions")}
                    >
                      All open questions
                      <ArrowRight size={13} />
                    </button>
                  )}
                  {independent && scope.questions.length > 3 && (
                    <details className="fin-more-questions">
                      <summary>
                        {scope.questions.length - 3} more questions
                      </summary>
                      {scope.questions.slice(3).map((question) => (
                        <article className="fin-question" key={question.id}>
                          <div>
                            <p>{question.text}</p>
                            <small>Assigned to {question.assignee}</small>
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => onAnswerQuestion(question.id)}
                            >
                              Answer question
                            </Button>
                          </div>
                        </article>
                      ))}
                    </details>
                  )}
                </section>
              )}
              {pending.length > 0 && (
                <section className="fin-block">
                  <div className="fin-block-heading">
                    <h3>Proposed changes</h3>
                    <span>You decide</span>
                  </div>
                  {pending.map((proposal) => (
                    <article
                      className="t-proposal fin-proposal"
                      key={proposal.id}
                    >
                      <div className="fin-proposal-kind">
                        <span>Proposal</span>
                        <small>Based on v{proposal.base_revision}</small>
                      </div>
                      <h3>
                        {proposal.kind === "formula"
                          ? "Update a formula"
                          : proposal.kind === "mapping"
                            ? "Remember a mapping"
                            : "Match a record"}
                      </h3>
                      <p>{proposal.rationale}</p>
                      <dl className="fin-proposal-fields">
                        {Object.entries(proposal.payload).map(
                          ([key, value]) => (
                            <div key={key}>
                              <dt>{key.replaceAll("_", " ")}</dt>
                              <dd>{value}</dd>
                            </div>
                          ),
                        )}
                      </dl>
                      <div className="t-source-chips">
                        {proposal.sources.map((source) => (
                          <button
                            key={source}
                            disabled={busy || outdated(proposal, data)}
                            onClick={() => onInspect(source)}
                          >
                            {source}
                            <ArrowUpRight size={11} />
                          </button>
                        ))}
                      </div>
                      {outdated(proposal, data) && (
                        <p className="fin-proposal-stale">
                          This proposal uses an earlier version. Ask {agentName}{" "}
                          to review again.
                        </p>
                      )}
                      {proposal.conflict_key && (
                        <p className="fin-proposal-stale">
                          The agents disagree on this target. Reject the
                          alternatives and request a fresh review.
                        </p>
                      )}
                      <div className="t-proposal-actions">
                        <Button
                          size="small"
                          variant="primary"
                          disabled={
                            busy ||
                            outdated(proposal, data) ||
                            !!proposal.conflict_key
                          }
                          onClick={() => onDecision(proposal.id, true)}
                        >
                          Approve change
                        </Button>
                        <Button
                          size="small"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => onDecision(proposal.id, false)}
                        >
                          Reject
                        </Button>
                      </div>
                    </article>
                  ))}
                </section>
              )}
              {scopedRun && (
                <details
                  className="t-fin-worklog fin-worklog"
                  key={scopedRun.id + ":" + scopedRun.status}
                  open={running || scopedRun.status === "failed"}
                >
                  <summary>
                    <ChevronDown size={13} />
                    <strong>Work record</strong>
                    <span>{scopedRun.status}</span>
                  </summary>
                  <p className="fin-run-version">
                    {runRevision === undefined
                      ? "Version not recorded"
                      : "Saved version " + runRevision}{" "}
                    · Actual application events
                  </p>
                  {!scopedRun.events.length && (
                    <p className="fin-event-empty">
                      {running
                        ? "Waiting for the first completed tool event."
                        : "No tool events were recorded."}
                    </p>
                  )}
                  {scopedRun.events.map((event, index) => (
                    <div
                      className={
                        "t-run-event " +
                        (event.status === "failed" ? "failed" : "")
                      }
                      key={index}
                    >
                      <span className="fin-event-mark">
                        {event.status === "failed" ? (
                          <CircleAlert size={12} />
                        ) : (
                          <Check size={12} />
                        )}
                      </span>
                      <strong>{event.name.replaceAll("_", " ")}</strong>
                      <small>{event.detail}</small>
                      <div className="t-source-chips">
                        {event.sources.map((source) => (
                          <button
                            key={source}
                            disabled={busy || runRevision !== data.revision}
                            onClick={() => onInspect(source)}
                          >
                            {source}
                            <ArrowUpRight size={10} />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {scopedRun.error && (
                    <p className="t-dialog-error" role="status">
                      {scopedRun.error}
                    </p>
                  )}
                </details>
              )}
            </>
          )}
        </>
      ) : (
        <section
          className="fin-block fin-memory"
          aria-label={snapshot ? "Preserved context" : "Saved context"}
        >
          <div className="fin-block-heading">
            <h3>
              {snapshot
                ? "Saved with this report"
                : independent
                  ? "Workbook context"
                  : "What carries forward"}
            </h3>
            {!snapshot && (
              <button
                className="fin-text-action"
                disabled={busy}
                onClick={independent ? onBinding : onRules}
              >
                Manage
                <ArrowUpRight size={12} />
              </button>
            )}
          </div>
          <dl className="fin-memory-facts">
            <div>
              <dt>Accountable human</dt>
              <dd>{scope.owner}</dd>
            </div>
            <div>
              <dt>Reporting cycle</dt>
              <dd>{scope.period ? month(scope.period) : "Not confirmed"}</dd>
            </div>
            <div>
              <dt>Previous report</dt>
              <dd>
                {scope.lastApproved
                  ? month(scope.lastApproved.period)
                  : "No prior report"}
              </dd>
            </div>
            <div>
              <dt>Last source import</dt>
              <dd>
                {scope.lastImport
                  ? timestamp(scope.lastImport)
                  : "Not recorded"}
              </dd>
            </div>
          </dl>
          {independent ? (
            <p className="fin-context-note">
              This copy has no approved business meanings yet. Project rules and
              reports are not applied to it.
            </p>
          ) : (
            <details className="fin-mappings">
              <summary>
                <span>Vendor mappings</span>
                <b>{scope.mappings.length}</b>
                <ChevronDown size={13} />
              </summary>
              <p>
                {scope.confirmed
                  ? "Approved workspace definitions."
                  : "Suggested definitions, not yet confirmed."}
              </p>
              {scope.mappings.map(([alias, mapping]) => (
                <div className="fin-mapping" key={alias}>
                  <strong>{alias}</strong>
                  <span>
                    <ArrowRight size={12} />
                    {mapping.vendor}
                  </span>
                  <small>Cost code {mapping.code}</small>
                </div>
              ))}
              {!scope.mappings.length && <p>No vendor mappings recorded.</p>}
            </details>
          )}
          <div className="fin-permission">
            <LockKeyhole size={17} />
            <div>
              <strong>
                {snapshot ? "Kept as it was approved" : "Looks and suggests"}
              </strong>
              <p>
                {snapshot
                  ? "Fin cannot change these approved records or rules."
                  : "You approve changes. Fin cannot move money, contact anyone or write to external systems."}
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
