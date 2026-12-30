import { placed } from "../place";
import { useEffect, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  Check,
  CircleAlert,
  CircleHelp,
  FileSpreadsheet,
  LockKeyhole,
  Search,
  Settings2,
  X,
} from "lucide-react";
import type { ArchivedContext } from "../types";
import { month } from "../api";
import {
  EmptyState,
  SourceButton,
  Status,
  formatAmount,
  recordLabels,
  timestamp,
  useActiveTabVisibility,
} from "./shared";

export type ArchiveContextViewProps = {
  context: ArchivedContext;
  /** When supplied, the parent must resolve references inside this archive, not the active workbook. */
  onInspect?: (address: string) => void;
};

type ArchiveTab = "rules" | "questions" | "exclusions" | "reports";

export function ArchiveContextView({
  context,
  onInspect,
}: ArchiveContextViewProps) {
  const independent = context.mode === "independent";
  const confirmedRules = !independent && context.rules.confirmed;
  const [tab, setTab] = useState<ArchiveTab>("rules");
  const visibleTab =
    independent && (tab !== "questions" || !context.questions?.length)
      ? "rules"
      : tab;
  const tabsRef = useActiveTabVisibility(visibleTab);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    setTab("rules");
    setQuery("");
    setPage(0);
  }, [context.id]);
  const search = query.trim().toLowerCase();
  const mappings = Object.entries(
    independent ? {} : context.rules.mappings,
  ).filter(([alias, mapping]) =>
    `${alias} ${mapping.vendor} ${mapping.code}`.toLowerCase().includes(search),
  );
  const questions = (context.questions ?? [])
    .filter((question) =>
      `${question.text} ${question.assignee} ${independent ? "" : question.period} ${question.answer ?? ""}`
        .toLowerCase()
        .includes(search),
    )
    .sort(
      (a, b) =>
        Number(a.status !== "open") - Number(b.status !== "open") ||
        (independent ? 0 : b.period.localeCompare(a.period)),
    );
  const exclusions = context.exceptions.filter((exception) =>
    `${exception.record.id} ${exception.record.project} ${exception.record.vendor} ${exception.reason} ${exception.assignee} ${exception.closure ?? ""}`
      .toLowerCase()
      .includes(search),
  );
  const reports = [...context.reports]
    .filter((report) =>
      `${report.period} ${month(report.period)} ${report.owner}`
        .toLowerCase()
        .includes(search),
    )
    .sort((a, b) => b.period.localeCompare(a.period));
  const allCounts = {
    rules: independent ? 0 : Object.keys(context.rules.mappings).length,
    questions: context.questions?.length ?? 0,
    exclusions: context.exceptions.length,
    reports: context.reports.length,
  };
  const resultCount = {
    rules: mappings.length,
    questions: questions.length,
    exclusions: exclusions.length,
    reports: reports.length,
  }[visibleTab];
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(resultCount / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * pageSize;
  const archivedWorkbook = placed(
    `/api/archives/${encodeURIComponent(context.id)}/export`,
  );
  const pendingCounts = [
    context.readyUpdateCount
      ? `${context.readyUpdateCount} valid proposed ${context.readyUpdateCount === 1 ? "update" : "updates"}`
      : null,
    context.duplicateCount
      ? `${context.duplicateCount} duplicate ${context.duplicateCount === 1 ? "record" : "records"}`
      : null,
  ]
    .filter(Boolean)
    .join(" and ");
  return (
    <section
      className="tend-history tv-archive-context"
      aria-label="Archived workbook context"
    >
      <div className="tv-archive-identity">
        <span className="tv-archive-icon">
          <Archive size={21} />
        </span>
        <div>
          <h2>{context.name}</h2>
          <p>
            {context.fictional === true && <>Fictional sample · </>}
            <span>
              {independent
                ? "Saved independent workbook"
                : month(context.period)}
            </span>{" "}
            · Version {context.revision}
            {!independent &&
              (confirmedRules ? (
                <> · Owner: {context.owner}</>
              ) : (
                <> · Responsibility unconfirmed</>
              ))}
          </p>
        </div>
        <Status status="neutral">Read-only</Status>
      </div>
      <div className="tv-archive-actions">
        <a className="tv-button tv-button--small" href={archivedWorkbook}>
          <ArrowDownToLine size={14} />
          Export archived workbook
        </a>
        {context.originalId && (
          <a
            className="tv-source"
            href={placed(
              `/api/originals/${encodeURIComponent(context.originalId)}`,
            )}
          >
            <FileSpreadsheet size={14} />
            Download preserved original
          </a>
        )}
      </div>
      <details className="tv-archive-provenance">
        <summary>Workbook details</summary>
        <div className="tv-archive-metadata">
          <div>
            <span>{independent ? "Business period" : "Reporting period"}</span>
            <strong>
              {independent ? "Not confirmed" : month(context.period)}
            </strong>
          </div>
          <div>
            <span>Saved version</span>
            <strong>{context.revision}</strong>
          </div>
          <div>
            <span>
              {independent
                ? "Business meanings"
                : confirmedRules
                  ? "Accountable human"
                  : "Recorded owner"}
            </span>
            <strong>{independent ? "Not confirmed" : context.owner}</strong>
          </div>
          <div>
            <span>Last source import</span>
            <strong>
              {context.lastImport
                ? timestamp(context.lastImport)
                : independent
                  ? "Not recorded"
                  : "Workbook baseline"}
            </strong>
          </div>
        </div>
        <p className="tv-archive-note">
          <LockKeyhole size={13} />
          Opening this context does not replace your current workbook. Archived
          records and decisions cannot be edited here.
        </p>
        {!independent && pendingCounts ? (
          <p className="tv-archive-help">
            At archive: {pendingCounts}. The workbook export includes valid
            proposed updates; duplicates and excluded records do not enter its
            totals.
          </p>
        ) : null}
      </details>
      {(!independent || Boolean(context.questions?.length)) && (
        <div
          ref={tabsRef}
          className="tv-review-tabs"
          aria-label="Archived context sections"
        >
          {(
            [
              {
                id: "rules",
                label: independent ? "Workbook context" : "Rules & mappings",
                icon: Settings2,
              },
              { id: "questions", label: "Questions", icon: CircleHelp },
              {
                id: "exclusions",
                label: "Excluded records",
                icon: CircleAlert,
              },
              { id: "reports", label: "Reports", icon: FileSpreadsheet },
            ] as const
          )
            .filter(
              ({ id }) => !independent || id === "rules" || id === "questions",
            )
            .map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                aria-pressed={visibleTab === id}
                className={visibleTab === id ? "is-active" : ""}
                onClick={() => {
                  setTab(id);
                  setQuery("");
                  setPage(0);
                }}
              >
                <Icon size={14} />
                <span>{label}</span>
                <b>{allCounts[id]}</b>
              </button>
            ))}
        </div>
      )}
      {allCounts[visibleTab] > 0 && (
        <div className="tv-review-toolbar">
          <label className="tv-search">
            <Search size={14} />
            <input
              aria-label="Search archived context"
              placeholder={
                visibleTab === "rules"
                  ? "Find a vendor or cost code…"
                  : visibleTab === "questions"
                    ? "Find a question or owner…"
                    : visibleTab === "exclusions"
                      ? "Find an excluded record…"
                      : "Find a reporting period…"
              }
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear archive search"
                onClick={() => {
                  setQuery("");
                  setPage(0);
                }}
              >
                <X size={13} />
              </button>
            )}
          </label>
          <span className="tv-toolbar-caption">
            {resultCount} {resultCount === 1 ? "result" : "results"}
          </span>
        </div>
      )}
      {visibleTab === "rules" && (
        <div className="tv-archive-rules">
          <div className="tv-archive-confirmation">
            <Status status={confirmedRules ? "approved" : "attention"}>
              {independent
                ? "Business meanings not confirmed"
                : confirmedRules
                  ? "Responsibility confirmed"
                  : "Responsibility was not confirmed"}
            </Status>
            {confirmedRules && (
              <span>
                {context.rules.confirmedAt
                  ? timestamp(context.rules.confirmedAt)
                  : "No confirmation date recorded"}
              </span>
            )}
          </div>
          <p className="tv-archive-help">
            {independent
              ? "This working copy was saved before its business meanings were confirmed. Its edits and formulas remain in the export, without assuming a project-cost model."
              : confirmedRules
                ? "These are the saved owner and vendor-mapping decisions. The workbook’s formulas remain in its archived export."
                : "These mappings were recorded but not confirmed. Do not treat them as approved business definitions. The saved formulas remain in the workbook export."}
          </p>
          {mappings.length ? (
            <div className="tv-table-scroll">
              <table className="tv-table tv-archive-mapping-table">
                <thead>
                  <tr>
                    <th scope="col">Imported vendor name</th>
                    <th scope="col">
                      {confirmedRules ? "Approved vendor" : "Recorded vendor"}
                    </th>
                    <th scope="col">Cost code</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings
                    .slice(start, start + pageSize)
                    .map(([alias, mapping]) => (
                      <tr key={alias}>
                        <th scope="row">{alias}</th>
                        <td>{mapping.vendor}</td>
                        <td>{mapping.code}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={<Settings2 size={22} />}
              title={
                independent
                  ? "Your saved working copy is preserved"
                  : query
                    ? "No matching mappings"
                    : "No saved vendor mappings"
              }
            >
              {independent
                ? "Project, period, currency, and reporting rules were not established for this copy. Open an editable copy to continue working with the spreadsheet."
                : query
                  ? "Try a vendor name or cost code."
                  : "No vendor aliases were established in this saved workbook context."}
            </EmptyState>
          )}
        </div>
      )}
      {visibleTab === "questions" && (
        <div className="tv-archive-items">
          {questions.length ? (
            questions.slice(start, start + pageSize).map((question) => (
              <article className="tv-archive-question" key={question.id}>
                <span className="tv-archive-item-icon">
                  {question.status === "answered" ? (
                    <Check size={15} />
                  ) : (
                    <CircleHelp size={16} />
                  )}
                </span>
                <div>
                  <div className="tv-archive-item-heading">
                    <h3>{question.text}</h3>
                    <Status
                      status={
                        question.status === "answered"
                          ? "approved"
                          : "attention"
                      }
                    >
                      {question.status === "answered"
                        ? "Answered"
                        : "Open at archive"}
                    </Status>
                  </div>
                  <p className="tv-archive-item-meta">
                    Assigned to {question.assignee}
                    {!independent && <> · {month(question.period)}</>}
                  </p>
                  {question.answer && (
                    <div className="tv-archive-answer">
                      <span>Recorded answer</span>
                      <p>{question.answer}</p>
                    </div>
                  )}
                  {question.sources.length > 0 && (
                    <div className="tv-inline-sources">
                      {question.sources.map((source) =>
                        onInspect ? (
                          <SourceButton
                            key={source}
                            address={source}
                            onInspect={onInspect}
                          />
                        ) : (
                          <code key={source} className="tv-archive-reference">
                            {source}
                          </code>
                        ),
                      )}
                    </div>
                  )}
                </div>
              </article>
            ))
          ) : (
            <EmptyState
              icon={<CircleHelp size={22} />}
              title={
                query ? "No matching questions" : "No questions in this archive"
              }
            >
              {query
                ? "Try another phrase, owner, or reporting period."
                : "This saved context contains no open or answered questions."}
            </EmptyState>
          )}
        </div>
      )}
      {!independent && tab === "exclusions" && (
        <div className="tv-archive-items">
          {exclusions.length ? (
            exclusions.slice(start, start + pageSize).map((exception) => (
              <article className="tv-archive-exclusion" key={exception.id}>
                <div className="tv-archive-item-heading">
                  <h3>
                    {exception.record.project} / {exception.record.id}
                  </h3>
                  <strong>
                    {exception.record.amount === null
                      ? "Amount missing"
                      : formatAmount(exception.record.amount / 100, 2)}
                  </strong>
                </div>
                <div className="tv-archive-exclusion-status">
                  <Status
                    status={
                      exception.status === "closed" ? "neutral" : "attention"
                    }
                  >
                    {exception.status === "closed"
                      ? "Closed, excluded"
                      : "Open at archive"}
                  </Status>
                  <span>Assigned to {exception.assignee}</span>
                </div>
                <p>{exception.reason}</p>
                {exception.closure && (
                  <div className="tv-archive-answer">
                    <span>Recorded exclusion reason</span>
                    <p>{exception.closure}</p>
                  </div>
                )}
                <details className="tv-archive-source-details">
                  <summary>Source details</summary>
                  <dl>
                    <div>
                      <dt>Vendor</dt>
                      <dd>{exception.record.vendor || "Not supplied"}</dd>
                    </div>
                    <div>
                      <dt>Cost code / type</dt>
                      <dd>
                        {exception.record.code || "Unassigned"} /{" "}
                        {recordLabels[exception.record.kind]}
                      </dd>
                    </div>
                    <div>
                      <dt>Period / revision</dt>
                      <dd>
                        {exception.record.period} / {exception.record.revision}
                      </dd>
                    </div>
                    <div>
                      <dt>Reference</dt>
                      <dd>{exception.record.reference || "Not supplied"}</dd>
                    </div>
                    <div>
                      <dt>Source approval</dt>
                      <dd>
                        {exception.record.approved
                          ? "Approved"
                          : "Not approved"}
                      </dd>
                    </div>
                    <div>
                      <dt>Original source</dt>
                      <dd>
                        {exception.record.sourceId ? (
                          <a
                            href={placed(
                              `/api/originals/${encodeURIComponent(exception.record.sourceId)}`,
                            )}
                          >
                            {exception.record.source}
                          </a>
                        ) : (
                          exception.record.source
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Attachment reference</dt>
                      <dd>{exception.record.attachment || "Not supplied"}</dd>
                    </div>
                  </dl>
                  <p>
                    Source filenames are references, not proof that their
                    contents were verified.
                  </p>
                </details>
              </article>
            ))
          ) : (
            <EmptyState
              icon={<Check size={22} />}
              title={
                query ? "No matching exclusions" : "No excluded records saved"
              }
            >
              {query
                ? "Try a record ID, vendor, or decision reason."
                : "No excluded records were included in this archived context."}
            </EmptyState>
          )}
        </div>
      )}
      {!independent && tab === "reports" && (
        <div className="tv-archive-items">
          {reports.length ? (
            reports.slice(start, start + pageSize).map((report) => (
              <article className="tv-archive-report" key={report.id}>
                <span className="tv-report-icon">
                  <FileSpreadsheet size={18} />
                </span>
                <div>
                  <h3>{month(report.period)}</h3>
                  <p>
                    {report.owner} · Version {report.revision}
                  </p>
                  <small>{timestamp(report.at)}</small>
                  <Status status={report.exceptions ? "attention" : "approved"}>
                    {report.exceptions
                      ? `${report.exceptions} excluded ${report.exceptions === 1 ? "record" : "records"}`
                      : "Complete for supplied records"}
                  </Status>
                </div>
                <a
                  className="tv-button tv-button--small"
                  href={`${archivedWorkbook}?report=${encodeURIComponent(report.id)}`}
                  aria-label={`Export archived ${month(report.period)} report`}
                >
                  <ArrowDownToLine size={14} />
                  Export report
                </a>
              </article>
            ))
          ) : (
            <EmptyState
              icon={<FileSpreadsheet size={23} />}
              title={
                query
                  ? "No matching reports"
                  : "No approved reports in this archive"
              }
            >
              {query
                ? "Try another month or approver."
                : "The workbook was put away before any report was approved."}
            </EmptyState>
          )}
        </div>
      )}
      {pageCount > 1 && (
        <div className="tv-archive-pagination">
          <button
            type="button"
            className="tv-button tv-button--small"
            aria-label="Previous archive page"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous
          </button>
          <span aria-live="polite">
            {start + 1} to {Math.min(start + pageSize, resultCount)} of{" "}
            {resultCount}
          </span>
          <button
            type="button"
            className="tv-button tv-button--small"
            aria-label="Next archive page"
            disabled={currentPage === pageCount - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
