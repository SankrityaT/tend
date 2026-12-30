import {
  ArrowRight,
  ArrowUpRight,
  CircleAlert,
  FileSpreadsheet,
  CheckCheck,
  BarChart3,
} from "lucide-react";
import type { Metric, Report } from "../../server/domain";
import type { WorkspaceData } from "../types";
import { month, shortMonth } from "../api";
import {
  Difference,
  EmptyState,
  metricLabels,
  priorReport,
  SnapshotLine,
  SourceButton,
  Status,
  formatAmount as money,
} from "./shared";

export type OverviewViewProps = {
  data: WorkspaceData;
  projectId: string;
  report?: Report | null;
  busy?: boolean;
  readOnly?: boolean;
  onInspect: (address: string) => void;
  onReview: () => void;
  onApprove: () => void;
  onOpenReport?: (id: string) => void;
  onAddRecords?: () => void;
};

export function OverviewView({
  data,
  projectId,
  report,
  busy = false,
  readOnly = false,
  onInspect,
  onReview,
  onApprove,
  onOpenReport,
  onAddRecords,
}: OverviewViewProps) {
  const project = data.projects.find((p) => p.id === projectId);
  const metric = (report?.metrics ?? data.metrics).find(
    (m) => m.project === projectId,
  );
  const period = report?.period ?? data.period;
  const previous = priorReport(data.reports, period, projectId);
  const previousMetric = previous?.metrics.find((m) => m.project === projectId);
  const exceptions = (report?.excludedRecords ?? data.review.exceptions).filter(
    (e) =>
      e.record.project === projectId ||
      !data.projects.some((p) => p.id === e.record.project),
  );
  const proposed = data.review.accepted.filter((r) => r.project === projectId);
  const openExceptions = exceptions.filter((e) => e.status === "open");
  const openQuestions =
    data.questions?.filter(
      (q) =>
        q.workbook !== "imported" && q.status === "open" && q.period <= period,
    ) ?? [];
  const lines = report
    ? []
    : data.lineMetrics.filter((l) => l.project === projectId);
  const scale = Math.max(...lines.flatMap((l) => [l.budget, l.forecast]), 1);
  const comparisonKeys: Array<Exclude<keyof Metric, "project" | "cells">> = [
    "budget",
    "committed",
    "invoiced",
    "paid",
    "forecast",
    "outstanding",
  ];
  const secondaryKeys: Array<Exclude<keyof Metric, "project" | "cells">> =
    !report && data.dashboard?.metrics.length
      ? data.dashboard.metrics.filter((key) => key !== "forecast")
      : ["committed", "invoiced", "paid", "outstanding"];
  const metricDescriptions: Record<
    Exclude<keyof Metric, "project" | "cells">,
    string
  > = {
    budget: "Baseline plus approved amendments",
    committed: "Approved contract obligations",
    invoiced: "Costs billed to the project",
    paid: "Payments applied to invoices",
    forecast: "Approved completion estimate",
    variance: "Approved budget less forecast",
    outstanding: "Invoiced less paid",
  };
  if (!metric || !project)
    return (
      <section className="tend-overview">
        <EmptyState
          icon={<FileSpreadsheet size={25} />}
          title="Connect this overview to your workbook"
        >
          Confirm the project and column meanings before relying on business
          totals.
        </EmptyState>
      </section>
    );
  const budgetScale = Math.max(metric.budget, metric.forecast, 1);
  const overBudget = metric.variance < 0;
  return (
    <section className="tend-overview" aria-label="Project overview">
      <div className="tv-page-heading">
        <div>
          <div className="tv-eyebrow">{month(period)} cost report</div>
          <h1>{data.dashboard?.title ?? "Project overview"}</h1>
          <p>
            {project.name}
            {project.address ? ` · ${project.address}` : ""}
          </p>
        </div>
        <div className="tv-heading-actions">
          <Status status={report ? "approved" : "draft"}>
            {report ? "Approved report" : "Working draft"}
          </Status>
          {report?.period === data.period && onAddRecords ? (
            <button
              type="button"
              className="tv-button tv-button--primary"
              disabled={busy}
              onClick={onAddRecords}
            >
              Add next period
              <ArrowRight size={14} />
            </button>
          ) : (
            !readOnly &&
            !report && (
              <button
                type="button"
                className="tv-button tv-button--primary"
                disabled={busy || !data.rules.confirmed}
                onClick={onApprove}
              >
                Review approval
                <ArrowRight size={14} />
              </button>
            )
          )}
        </div>
      </div>

      <div className="tv-cost-position">
        <div className="tv-cost-hero">
          <div className="tv-measure-label">
            Forecast at completion
            <SourceButton address={metric.cells.forecast} onInspect={onInspect}>
              View calculation
            </SourceButton>
          </div>
          <div className="tv-forecast-value">{money(metric.forecast)}</div>
          <div className="tv-forecast-comparison">
            <Difference
              value={
                previousMetric
                  ? metric.forecast - previousMetric.forecast
                  : undefined
              }
            />
            <span>
              {previous
                ? `since ${shortMonth(previous.period)}`
                : "Baseline for future reporting cycles"}
            </span>
          </div>
          <div
            className="tv-position-meter"
            role="img"
            aria-label={`Forecast ${money(metric.forecast)} against approved budget ${money(metric.budget)}`}
          >
            <span
              className="tv-position-budget"
              style={{
                width: `${Math.max(0, (metric.budget / budgetScale) * 100)}%`,
              }}
            />
            <span
              className={`tv-position-forecast${overBudget ? " is-over" : ""}`}
              style={{
                width: `${Math.max(0, (metric.forecast / budgetScale) * 100)}%`,
              }}
            />
            <i
              style={{
                left: `${Math.max(0, Math.min(100, (metric.budget / budgetScale) * 100))}%`,
              }}
            />
          </div>
          <div className="tv-position-caption">
            <span>
              Approved budget <strong>{money(metric.budget)}</strong>
            </span>
            <SourceButton address={metric.cells.variance} onInspect={onInspect}>
              <span className={overBudget ? "tv-negative" : ""}>
                {money(Math.abs(metric.variance))}{" "}
                {overBudget ? "over budget" : "remaining"}
              </span>
            </SourceButton>
          </div>
        </div>
        <div className="tv-attention-summary">
          <div className="tv-section-label">Reporting status</div>
          {exceptions.length > 0 ? (
            <>
              <div className="tv-attention-title">
                <CircleAlert size={18} />
                <strong>
                  {openExceptions.length
                    ? `${openExceptions.length} ${openExceptions.length === 1 ? "record needs" : "records need"} attention`
                    : `${exceptions.length} ${exceptions.length === 1 ? "record excluded" : "records excluded"} by decision`}
                </strong>
              </div>
              <p>
                Missing or conflicting records are excluded from these totals.{" "}
                {report
                  ? "This report preserves each item's decision state at approval."
                  : openExceptions.length
                    ? "Review them before approving this month."
                    : "The exclusion reasons are recorded with this review."}
              </p>
            </>
          ) : (
            <>
              <div className="tv-attention-title is-clear">
                <CheckCheck size={18} />
                <strong>No excluded records</strong>
              </div>
              <p>
                {report
                  ? "Complete for the records supplied at approval."
                  : "Every record you brought in is accounted for."}
              </p>
            </>
          )}
          {!report && (
            <div className="tv-attention-counts">
              <span>
                <strong>{proposed.length}</strong> ready for review
              </span>
              <span>
                <strong>{openQuestions.length}</strong> open{" "}
                {openQuestions.length === 1 ? "question" : "questions"}
              </span>
            </div>
          )}
          <button type="button" className="tv-text-action" onClick={onReview}>
            {report ? "Inspect this report" : "Open monthly review"}
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      <div className="tv-cost-strip" aria-label="Current cost position">
        {secondaryKeys.map((key) => (
          <button
            type="button"
            key={key}
            onClick={() => onInspect(metric.cells[key])}
            disabled={!metric.cells[key]}
          >
            <span>
              {metricLabels[key]}
              <ArrowUpRight size={13} />
            </span>
            <strong>{money(metric[key])}</strong>
            <small>{metricDescriptions[key]}</small>
          </button>
        ))}
      </div>

      {!report && (
        <section
          className="tv-section"
          aria-labelledby="budget-breakdown-title"
        >
          <div className="tv-section-heading">
            <div>
              <h2 id="budget-breakdown-title">Budget & forecast</h2>
              <p>
                One scale across all work packages. Select a row to inspect its
                calculation.
              </p>
            </div>
            <div className="tv-chart-legend">
              <span>
                <i />
                Approved budget
              </span>
              <span>
                <i />
                Forecast
              </span>
            </div>
          </div>
          {lines.length ? (
            <div className="tv-breakdown">
              <div className="tv-breakdown-header">
                <span>Work package</span>
                <span>Cost position</span>
                <span>Forecast</span>
                <span>Approved budget</span>
                <span />
              </div>
              {lines.map((line) => (
                <button
                  type="button"
                  className="tv-breakdown-row"
                  key={line.code}
                  onClick={() => onInspect(line.cell)}
                >
                  <span className="tv-work-package">
                    <span>{line.code}</span>
                    <strong>{line.name}</strong>
                  </span>
                  <span
                    className="tv-breakdown-bars"
                    role="img"
                    aria-label={`${line.name}: forecast ${money(line.forecast)}, approved budget ${money(line.budget)}`}
                  >
                    <i
                      style={{
                        width: `${Math.max(0, (line.budget / scale) * 100)}%`,
                      }}
                    />
                    <b
                      className={line.forecast > line.budget ? "is-over" : ""}
                      style={{
                        width: `${Math.max(0, (line.forecast / scale) * 100)}%`,
                      }}
                    />
                  </span>
                  <strong>{money(line.forecast)}</strong>
                  <span>{money(line.budget)}</span>
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<BarChart3 size={22} />}
              title="No work packages available"
            >
              The confirmed workbook has no cost breakdown to display.
            </EmptyState>
          )}
        </section>
      )}

      <section className="tv-section" aria-labelledby="comparison-title">
        <div className="tv-section-heading">
          <div>
            <h2 id="comparison-title">
              {previous ? "What changed this month" : "Your reporting baseline"}
            </h2>
            <p>
              {previous
                ? `Compared with the approved ${month(previous.period)} report.`
                : "Approve a first report to establish the comparison for the next month."}
            </p>
          </div>
          {previous && onOpenReport && (
            <button
              type="button"
              className="tv-source"
              disabled={busy}
              onClick={() => onOpenReport(previous.id)}
            >
              Open prior report
              <ArrowUpRight size={13} />
            </button>
          )}
        </div>
        <div className="tv-table-scroll tv-comparison-desktop">
          <table className="tv-table tv-comparison-table">
            <thead>
              <tr>
                <th scope="col">Measure</th>
                <th scope="col">
                  {previous ? shortMonth(previous.period) : "Previous approved"}
                </th>
                <th scope="col">
                  {shortMonth(period)}{" "}
                  <span>{report ? "approved" : "draft"}</span>
                </th>
                <th scope="col">Change</th>
                <th scope="col">
                  <span className="tv-sr-only">Calculation</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {comparisonKeys.map((key) => (
                <tr key={key}>
                  <th scope="row">{metricLabels[key]}</th>
                  <td>
                    {previousMetric ? (
                      money(previousMetric[key])
                    ) : (
                      <span className="tv-muted">Not established</span>
                    )}
                  </td>
                  <td>{money(metric[key])}</td>
                  <td>
                    <Difference
                      value={
                        previousMetric
                          ? metric[key] - previousMetric[key]
                          : undefined
                      }
                    />
                  </td>
                  <td>
                    <SourceButton
                      address={metric.cells[key]}
                      onInspect={onInspect}
                    >
                      Inspect
                    </SourceButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="tv-comparison-mobile" aria-label="Period comparison">
          {comparisonKeys.map((key) => (
            <button
              type="button"
              key={key}
              onClick={() => onInspect(metric.cells[key])}
              disabled={!metric.cells[key]}
            >
              <span>
                {metricLabels[key]}
                <ArrowUpRight size={13} />
              </span>
              <strong>{money(metric[key])}</strong>
              <small>
                {previousMetric
                  ? `${shortMonth(previous!.period)}: ${money(previousMetric[key])}`
                  : "Previous report not established"}
              </small>
              <small>
                <Difference
                  value={
                    previousMetric
                      ? metric[key] - previousMetric[key]
                      : undefined
                  }
                />
              </small>
            </button>
          ))}
        </div>
      </section>
      <SnapshotLine
        period={period}
        revision={report?.revision ?? data.revision}
        owner={report?.owner ?? data.rules.owner}
        lastImportAt={report ? report.lastImportAt : data.lastImportAt}
        report={report}
        fictional={data.fictional}
      />
      {!report && (
        <p className="tv-calculation-note">
          Draft totals include valid proposed updates. Exceptions remain
          excluded. Payments settle invoices, they do not create another project
          cost.
        </p>
      )}
    </section>
  );
}
