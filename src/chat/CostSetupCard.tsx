"use client";

import type { MappingSummary } from "../binding-proposal";
import { month } from "../api";

/**
 * A workbook that reads like a project-cost report, offered as one in the
 * conversation: which columns hold the budget, commitments and the rest,
 * where the total is, and the project and baseline. Nothing is set up until
 * the owner confirms; a sentence in the composer corrects it ("budget is in
 * column F"), and Adjust opens the columns by hand.
 */
export function CostSetupCard({
  agentName,
  summary,
  loading,
  error,
  note,
  busy,
  onConfirm,
  onAdjust,
}: {
  agentName: string;
  summary: MappingSummary | null;
  loading: boolean;
  error: string;
  note: string;
  busy: boolean;
  onConfirm: () => void;
  onAdjust: () => void;
}) {
  if (loading && !summary)
    return (
      <p className="chat-note" role="status">
        {agentName} is reading the sheet headers…
      </p>
    );
  if (error && !summary)
    return (
      <section
        className="chat-proposal chat-setup"
        aria-label="Cost report setup"
      >
        <header>
          <span className="chat-proposal-kicker">Cost report</span>
          <strong>I couldn&apos;t read this workbook&apos;s headers.</strong>
        </header>
        <p className="chat-proposal-why">{error}</p>
        <div className="chat-proposal-actions">
          <button
            type="button"
            className="chat-approve"
            onClick={onAdjust}
            disabled={busy}
          >
            Map the columns yourself
          </button>
        </div>
      </section>
    );
  if (!summary) return null;
  const blocked =
    busy ||
    loading ||
    summary.missingInputs.length > 0 ||
    summary.duplicates.length > 0;
  return (
    <section
      className="chat-proposal chat-setup"
      aria-label="Cost report setup"
      data-thread-card="mapping"
    >
      <header>
        <span className="chat-proposal-kicker">
          Looks like a project-cost report
        </span>
        <strong>
          {summary.missingInputs.length
            ? `${agentName} read part of “${summary.sheet}” as a cost report.`
            : `${agentName} read “${summary.sheet}” as a cost report.`}
        </strong>
      </header>
      <p className="chat-proposal-why">
        Headers on row {summary.headerRow},{" "}
        {summary.costRows
          ? `${summary.costRows} cost ${summary.costRows === 1 ? "row" : "rows"}`
          : "cost rows"}{" "}
        above the total on row {summary.totalRow}. Set it up this way and each
        month&apos;s costs are checked against it. Nothing changes until you
        confirm.
      </p>
      <dl className="chat-setup-columns">
        {summary.columns.map((column) => (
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
      <p className="chat-setup-facts">
        Project <strong>{summary.projectName}</strong>
        <span aria-hidden="true"> · </span>ID <code>{summary.projectId}</code>
        <span aria-hidden="true"> · </span>Baseline{" "}
        <strong>{month(summary.period)}</strong>
      </p>
      {note && (
        <p className="chat-setup-note" role="status">
          {note}
        </p>
      )}
      {summary.missingInputs.length > 0 && (
        <p className="chat-setup-warning">
          I couldn&apos;t find {summary.missingInputs.join(", ")}. Tell me which
          columns they are, or adjust them yourself.
        </p>
      )}
      {summary.duplicates.map((problem) => (
        <p className="chat-setup-warning" key={problem}>
          {problem}. Each meaning needs its own column.
        </p>
      ))}
      <p className="chat-setup-hint">
        Correct it in a sentence below: “budget is in column F”, “totals on row
        15”, “project Meadow Works”, “baseline January 2026”.
      </p>
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          onClick={onConfirm}
          disabled={blocked}
        >
          Set it up as a cost report
        </button>
        <button
          type="button"
          className="chat-text-button"
          onClick={onAdjust}
          disabled={busy}
        >
          Adjust columns
        </button>
      </div>
    </section>
  );
}
