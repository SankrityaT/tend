import { useEffect, useRef, useState } from "react";
import { RecordDetails, sourceAddress, type ReviewRow } from "./RecordDetails";
import { ReviewRecordList } from "./ReviewRecordList";
import { Select } from "../ui/Select";
import {
  ArrowRight,
  Check,
  CheckCheck,
  CircleAlert,
  CircleHelp,
  Copy,
  FileInput,
  Search,
  X,
} from "lucide-react";
import type { CostRecord, Exception, Report } from "../../server/domain";
import type { WorkspaceData } from "../types";
import { month } from "../api";
import {
  EmptyState,
  recordLabels,
  SnapshotLine,
  SourceButton,
  Status,
  useActiveTabVisibility,
} from "./shared";

export type ReviewFilter = "ready" | "exceptions" | "duplicates" | "questions";
export type ReviewViewProps = {
  data: WorkspaceData;
  projectId: string;
  report?: Report | null;
  initialFilter?: ReviewFilter;
  onFilterChange?: (filter: ReviewFilter) => void;
  busy?: boolean;
  readOnly?: boolean;
  onInspect: (address: string) => void;
  onApprove: () => void;
  onEditException: (exception: Exception) => void;
  onConfirmMapping: (exception: Exception) => void;
  onAnswerQuestion: (id: string) => void;
  onAddRecords?: () => void;
};

export function ReviewView({
  data,
  projectId,
  report,
  initialFilter = "ready",
  onFilterChange,
  busy = false,
  readOnly = false,
  onInspect,
  onApprove,
  onEditException,
  onConfirmMapping,
  onAnswerQuestion,
  onAddRecords,
}: ReviewViewProps) {
  const [filter, setFilter] = useState<ReviewFilter>(initialFilter);
  const tabsRef = useActiveTabVisibility(filter);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [exceptionStatus, setExceptionStatus] = useState<
    "open" | "closed" | "all"
  >(report ? "all" : "open");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [recordPage, setRecordPage] = useState(0);
  const selectedTrigger = useRef<HTMLElement | null>(null);
  function selectRecord(id: string, trigger: HTMLElement) {
    selectedTrigger.current = trigger;
    setSelectedId(selectedId === id ? null : id);
  }
  function closeSelectedRecord() {
    setSelectedId(null);
    requestAnimationFrame(() => {
      if (
        selectedTrigger.current?.isConnected &&
        selectedTrigger.current.getClientRects().length
      )
        selectedTrigger.current.focus();
    });
  }
  const [sort, setSort] = useState<"source" | "amount" | "vendor">("source");
  const period = report?.period ?? data.period;
  const locked = readOnly || Boolean(report);
  useEffect(() => {
    setFilter(initialFilter);
    setSelectedId(null);
    setExceptionStatus(report ? "all" : "open");
  }, [initialFilter, projectId, report?.id]);
  const inScope = (r: CostRecord) => r.project === projectId;
  const exceptions = (report?.excludedRecords ?? data.review.exceptions).filter(
    (e) =>
      inScope(e.record) ||
      !data.projects.some((p) => p.id === e.record.project),
  );
  const ready = (report ? report.sourceRecords : data.review.accepted).filter(
    inScope,
  );
  const duplicates = report ? [] : data.review.duplicates.filter(inScope);
  // Questions are workspace-level in the stored model, and are not part of historical report snapshots.
  const questions = report
    ? []
    : (data.questions ?? []).filter((q) => q.workbook !== "imported");
  const counts = {
    ready: ready.length,
    exceptions: report
      ? exceptions.length
      : exceptions.filter((e) => e.status === "open").length,
    duplicates: duplicates.length,
    questions: questions.filter((q) => q.status === "open").length,
  };
  const rows: ReviewRow[] =
    filter === "exceptions"
      ? exceptions.map((e) => ({
          id: e.id,
          record: e.record,
          exception: e,
          category: "exceptions" as const,
        }))
      : filter === "duplicates"
        ? duplicates.map((r, i) => ({
            id: `duplicate:${sourceAddress(r)}:${r.revision}:${i}`,
            record: r,
            category: "duplicates" as const,
          }))
        : ready.map((r, i) => ({
            id: `ready:${sourceAddress(r)}:${r.revision}:${i}`,
            record: r,
            category: "ready" as const,
          }));
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = rows
    .filter(
      ({ record: r, exception }) =>
        (kind === "all" || r.kind === kind) &&
        (!exception ||
          exceptionStatus === "all" ||
          exception.status === exceptionStatus) &&
        `${r.id} ${r.vendor} ${r.project} ${r.code} ${r.source} ${r.reference} ${exception?.reason ?? ""} ${exception?.assignee ?? ""}`
          .toLowerCase()
          .includes(normalizedQuery),
    )
    .sort((a, b) =>
      sort === "amount"
        ? (b.record.amount ?? -1) - (a.record.amount ?? -1)
        : sort === "vendor"
          ? a.record.vendor.localeCompare(b.record.vendor)
          : 0,
    );
  const selected = filtered.find((r) => r.id === selectedId) ?? null;
  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(recordPage, pageCount - 1);
  const pageRows = filtered.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  useEffect(() => {
    setRecordPage(0);
  }, [query, kind, filter, sort, exceptionStatus, projectId, report?.id]);
  const visibleQuestions = questions
    .filter((q) =>
      `${q.text} ${q.assignee} ${q.answer ?? ""} ${q.period}`
        .toLowerCase()
        .includes(normalizedQuery),
    )
    .sort(
      (a, b) =>
        Number(a.status !== "open") - Number(b.status !== "open") ||
        b.period.localeCompare(a.period),
    );
  const tabs: { id: ReviewFilter; label: string; icon: typeof Check }[] = [
    {
      id: "ready",
      label: report ? "Included records" : "Ready to include",
      icon: CheckCheck,
    },
    {
      id: "exceptions",
      label: report ? "Excluded records" : "Needs attention",
      icon: CircleAlert,
    },
    ...(!report
      ? [
          { id: "duplicates" as const, label: "Duplicates", icon: Copy },
          { id: "questions" as const, label: "Questions", icon: CircleHelp },
        ]
      : []),
  ];
  return (
    <section className="tend-review" aria-label="Monthly review">
      <div className="tv-page-heading">
        <div>
          <div className="tv-eyebrow">{month(period)}</div>
          <h1>{report ? "Approved monthly report" : "Monthly review"}</h1>
          <p>
            {report
              ? `The record state preserved when ${report.owner} approved this report.`
              : "Check what changed, resolve what needs attention, then approve your report."}
          </p>
        </div>
        <div className="tv-heading-actions">
          <Status
            status={
              report ? "approved" : exceptions.length ? "attention" : "draft"
            }
          >
            {report
              ? "Kept as approved"
              : exceptions.length
                ? `${exceptions.length} excluded`
                : "Working draft"}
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
            !locked && (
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
      <div
        ref={tabsRef}
        className="tv-review-tabs"
        aria-label="Review record groups"
      >
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            aria-pressed={filter === id}
            className={filter === id ? "is-active" : ""}
            key={id}
            onClick={() => {
              setFilter(id);
              onFilterChange?.(id);
              setSelectedId(null);
              setKind("all");
            }}
          >
            <Icon size={15} />
            <span>{label}</span>
            <b>{counts[id]}</b>
          </button>
        ))}
      </div>
      <div className="tv-review-toolbar">
        <label className="tv-search">
          <Search size={15} />
          <input
            aria-label="Search review records"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              filter === "questions"
                ? "Search questions…"
                : "Search records, vendors, or sources…"
            }
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={13} />
            </button>
          )}
        </label>
        {filter !== "questions" && (
          <>
            {filter === "exceptions" && (
              <div className="tv-toolbar-select">
                <span>Status</span>
                <Select
                  label="Filter exception status"
                  value={exceptionStatus}
                  steady
                  choices={[
                    { value: "open" as const, label: "Open decisions" },
                    { value: "closed" as const, label: "Recorded exclusions" },
                    { value: "all" as const, label: "All excluded records" },
                  ]}
                  onChange={(next) => {
                    setExceptionStatus(next);
                    setSelectedId(null);
                  }}
                />
              </div>
            )}
            <div className="tv-toolbar-select">
              <span>Type</span>
              <Select
                label="Filter record type"
                value={kind}
                steady
                choices={[
                  { value: "all", label: "All types" },
                  ...Object.entries(recordLabels).map(([value, label]) => ({
                    value,
                    label,
                  })),
                ]}
                onChange={(next) => {
                  setKind(next);
                  setSelectedId(null);
                }}
              />
            </div>
            <div className="tv-toolbar-select">
              <span>Sort</span>
              <Select
                label="Sort review records"
                value={sort}
                steady
                choices={[
                  { value: "source" as const, label: "Import order" },
                  { value: "amount" as const, label: "Highest amount" },
                  { value: "vendor" as const, label: "Vendor A to Z" },
                ]}
                onChange={setSort}
              />
            </div>
          </>
        )}
      </div>
      {filter === "questions" ? (
        <div className="tv-questions">
          {visibleQuestions.length ? (
            visibleQuestions.map((q) => (
              <article className="tv-question" key={q.id}>
                <span
                  className={`tv-question-icon${q.status === "answered" ? " is-answered" : ""}`}
                >
                  {q.status === "answered" ? (
                    <Check size={15} />
                  ) : (
                    <CircleHelp size={16} />
                  )}
                </span>
                <div>
                  <div className="tv-question-title">
                    <h2>{q.text}</h2>
                    <span className="tv-status-text">
                      {q.status === "answered" ? "Answered" : "Open"}
                    </span>
                  </div>
                  <p>
                    {q.assignee} <i aria-hidden="true">·</i> Raised{" "}
                    {month(q.period)}
                  </p>
                  {q.answer && (
                    <div className="tv-question-answer">
                      <span>Recorded answer</span>
                      {q.answer}
                    </div>
                  )}
                  {q.sources.length > 0 && (
                    <div className="tv-inline-sources">
                      {q.sources.map((source) => (
                        <SourceButton
                          key={source}
                          address={source}
                          onInspect={onInspect}
                        />
                      ))}
                    </div>
                  )}
                </div>
                {q.status === "open" && !locked && (
                  <button
                    type="button"
                    className="tv-button"
                    disabled={busy}
                    onClick={() => onAnswerQuestion(q.id)}
                  >
                    Record answer
                  </button>
                )}
              </article>
            ))
          ) : (
            <EmptyState
              icon={<CircleHelp size={24} />}
              title={
                query ? "No matching questions" : "No outstanding questions"
              }
            >
              {query
                ? "Try a different phrase or clear your search."
                : "When Fin needs a business decision, the question and its accountable owner will stay here until answered."}
            </EmptyState>
          )}
        </div>
      ) : (
        <>
          <div
            className={`tv-review-workspace${selected ? " has-selection" : ""}`}
          >
            <div className="tv-review-records">
              {filtered.length ? (
                <ReviewRecordList
                  rows={pageRows}
                  filter={filter}
                  selectedId={selectedId}
                  onSelect={selectRecord}
                />
              ) : (
                <EmptyState
                  icon={
                    filter === "exceptions" ? (
                      <CheckCheck size={25} />
                    ) : filter === "duplicates" ? (
                      <Copy size={24} />
                    ) : (
                      <FileInput size={24} />
                    )
                  }
                  title={
                    query || kind !== "all"
                      ? "No matching records"
                      : filter === "exceptions"
                        ? exceptionStatus === "closed"
                          ? "No recorded exclusions"
                          : "No records need attention"
                        : filter === "duplicates"
                          ? "No duplicates in this import"
                          : report
                            ? "No included source records"
                            : "No new records to review"
                  }
                  action={
                    filter === "ready" &&
                    !report &&
                    !locked &&
                    !query &&
                    kind === "all" &&
                    onAddRecords ? (
                      <button
                        type="button"
                        className="tv-button"
                        disabled={busy}
                        onClick={onAddRecords}
                      >
                        Add records
                        <ArrowRight size={14} />
                      </button>
                    ) : undefined
                  }
                >
                  {query || kind !== "all"
                    ? "Clear the search or choose another record type."
                    : filter === "exceptions"
                      ? exceptionStatus === "closed"
                        ? "Records closed without inclusion will remain here with their decision reasons."
                        : exceptions.some((e) => e.status === "closed")
                          ? "No open decisions remain. Previously recorded exclusions are still outside the totals and available through the Status filter."
                          : "Every record you brought in is accounted for. Anything that needs a decision will be here."
                      : filter === "duplicates"
                        ? "A record that comes in twice is listed here and never counted twice."
                        : report
                          ? "This report may have started from the workbook’s own totals, with no records behind it."
                          : "Import a new reporting period to see the proposed source changes here."}
                </EmptyState>
              )}
              <div className="tv-record-footer">
                <span>
                  {filtered.length}{" "}
                  {filtered.length === 1 ? "record" : "records"}
                  {filtered.length !== rows.length ? ` of ${rows.length}` : ""}
                </span>
                {pageCount > 1 && (
                  <div className="tv-pagination" aria-label="Record pagination">
                    <button
                      type="button"
                      className="tv-button tv-button--small"
                      aria-label="Previous record page"
                      disabled={currentPage === 0}
                      onClick={() => {
                        setRecordPage(currentPage - 1);
                        setSelectedId(null);
                      }}
                    >
                      Previous
                    </button>
                    <span aria-live="polite">
                      {currentPage * pageSize + 1} to{" "}
                      {Math.min((currentPage + 1) * pageSize, filtered.length)}{" "}
                      of {filtered.length}
                    </span>
                    <button
                      type="button"
                      className="tv-button tv-button--small"
                      aria-label="Next record page"
                      disabled={currentPage === pageCount - 1}
                      onClick={() => {
                        setRecordPage(currentPage + 1);
                        setSelectedId(null);
                      }}
                    >
                      Next
                    </button>
                  </div>
                )}
                <span>
                  {filter === "duplicates"
                    ? "Excluded from totals, safe to reimport"
                    : filter === "exceptions"
                      ? "Excluded until a valid correction is approved"
                      : report
                        ? "Kept with this approved report"
                        : "Valid proposed updates, not yet approved"}
                </span>
              </div>
            </div>
            {selected && (
              <RecordDetails
                row={selected}
                previousRecord={
                  report
                    ? undefined
                    : data.records.find(
                        (r) =>
                          r.id === selected.record.id &&
                          r.project === selected.record.project &&
                          (r.revision !== selected.record.revision ||
                            selected.category !== "ready"),
                      )
                }
                busy={busy}
                readOnly={locked}
                fictional={data.fictional !== false}
                onClose={closeSelectedRecord}
                onInspect={onInspect}
                onEdit={onEditException}
                onConfirmMapping={onConfirmMapping}
              />
            )}
          </div>
          <div className="tv-review-explanation">
            <span>
              {filter === "duplicates" ? (
                <Copy size={15} />
              ) : filter === "exceptions" ? (
                <CircleAlert size={15} />
              ) : (
                <CheckCheck size={15} />
              )}
            </span>
            <p>
              {filter === "duplicates"
                ? "The same record is not a second cost. Duplicate records are retained for review and do not change your workbook."
                : filter === "exceptions"
                  ? "Missing or conflicting information never becomes a guessed number. Resolve the source, record an explicit exclusion, or carry the question into the next period."
                  : "Payments settle invoices. They do not increase invoiced costs or forecast. Valid records are proposed together, and approval updates the report atomically."}
            </p>
          </div>
        </>
      )}
      <SnapshotLine
        period={period}
        revision={report?.revision ?? data.revision}
        owner={report?.owner ?? data.rules.owner}
        lastImportAt={report ? report.lastImportAt : data.lastImportAt}
        report={report}
        fictional={data.fictional}
      />
    </section>
  );
}
