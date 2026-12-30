import { placed } from "../place";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Braces,
  CircleAlert,
  FileText,
  Link2,
  Search,
  X,
} from "lucide-react";
import type { Report } from "../../server/domain";
import type { EvidenceDetails } from "../types";
import { month } from "../api";
import {
  EmptyState,
  recordLabels,
  SourceButton,
  timestamp,
  formatAmount as money,
} from "./shared";
import "./evidence-studio.css";

export type EvidencePanelProps = {
  details: EvidenceDetails | null;
  loading?: boolean;
  error?: string;
  report?: Report | null;
  embedded?: boolean;
  onClose: () => void;
  onInspect: (address: string) => void;
  onRetry?: () => void;
};

export function EvidencePanel({
  details,
  loading = false,
  error,
  report,
  embedded = false,
  onClose,
  onInspect,
  onRetry,
}: EvidencePanelProps) {
  const [tab, setTab] = useState<"calculation" | "sources">("calculation");
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourcePage, setSourcePage] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const filteredSources = (details?.records ?? []).filter((record) =>
    `${record.id} ${record.vendor} ${record.code} ${record.source} ${record.reference}`
      .toLowerCase()
      .includes(sourceQuery.trim().toLowerCase()),
  );
  const sourcePageSize = 25;
  const sourcePageCount = Math.max(
    1,
    Math.ceil(filteredSources.length / sourcePageSize),
  );
  const currentSourcePage = Math.min(sourcePage, sourcePageCount - 1);
  const root =
    details?.cells.find((c) => c.address === details.address) ??
    details?.cells[0];
  const dependencies = details?.cells.filter((c) => c !== root) ?? [];
  useEffect(() => {
    setTab(details?.cells.length ? "calculation" : "sources");
    setSourceQuery("");
    setSourcePage(0);
  }, [
    details?.address,
    details?.cells.length,
    details?.revision,
    details?.period,
    details?.independent,
  ]);
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [
    details?.address,
    details?.revision,
    tab,
    sourceQuery,
    currentSourcePage,
  ]);
  return (
    <aside
      className="tend-evidence evidence-studio"
      aria-label="Source evidence"
      aria-busy={loading}
    >
      {!embedded && (
        <header className="tv-evidence-header">
          <span>
            <Link2 size={15} />
            Evidence
          </span>
          <button
            type="button"
            className="tv-icon-button"
            aria-label="Close evidence"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </header>
      )}
      {loading ? (
        <div className="tv-evidence-loading" role="status">
          <i className="t-now" aria-hidden="true" />
          <strong>Tracing the saved workbook</strong>
          <p>Reading the calculation and its source records.</p>
        </div>
      ) : error ? (
        <EmptyState
          icon={<CircleAlert size={24} />}
          title="Evidence could not be loaded"
          action={
            onRetry && (
              <button type="button" className="tv-button" onClick={onRetry}>
                Retry evidence
              </button>
            )
          }
        >
          {error}
        </EmptyState>
      ) : details ? (
        <>
          <div className="tv-evidence-identity">
            <div className="te-receipt-heading">
              <span>{root ? "How it was worked out" : "Source record"}</span>
              <h2>{details.address}</h2>
            </div>
            {root && (
              <div className="tv-evidence-value">
                {root.value || "Empty cell"}
              </div>
            )}
            <div className="tv-evidence-scope">
              <div className="te-snapshot-meta">
                <span>
                  {details.independent
                    ? "Independent workbook"
                    : month(details.period)}
                </span>
                <span>Version {details.revision}</span>
              </div>
              <p className="te-snapshot-status">
                <span aria-hidden="true" />
                {details.independent
                  ? "Meanings not confirmed"
                  : report
                    ? "Approved report"
                    : "Current draft"}
              </p>
            </div>
          </div>
          <div className="tv-evidence-tabs" aria-label="Evidence sections">
            <button
              type="button"
              aria-pressed={tab === "calculation"}
              className={tab === "calculation" ? "is-active" : ""}
              onClick={() => setTab("calculation")}
            >
              <Braces size={14} />
              Calculation <b>{details.cells.length}</b>
            </button>
            <button
              type="button"
              aria-pressed={tab === "sources"}
              className={tab === "sources" ? "is-active" : ""}
              onClick={() => setTab("sources")}
            >
              <FileText size={14} />
              Sources <b>{details.records.length}</b>
            </button>
          </div>
          <div
            className="tv-evidence-content"
            ref={contentRef}
            tabIndex={0}
            role="region"
            aria-label={
              tab === "calculation" ? "Calculation trace" : "Source receipts"
            }
          >
            {tab === "sources" && details.records.length > 25 && (
              <div className="tv-evidence-search">
                <Search size={14} />
                <input
                  aria-label="Search evidence sources"
                  placeholder="Find a source or vendor…"
                  value={sourceQuery}
                  onChange={(event) => {
                    setSourceQuery(event.target.value);
                    setSourcePage(0);
                  }}
                />
                {sourceQuery && (
                  <button
                    type="button"
                    className="tv-icon-button"
                    aria-label="Clear evidence search"
                    onClick={() => {
                      setSourceQuery("");
                      setSourcePage(0);
                    }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
            {tab === "calculation" ? (
              root ? (
                <>
                  <section className="tv-formula-block">
                    <div>
                      <span>
                        {root.formula.startsWith("=")
                          ? "Saved formula"
                          : "Saved cell value"}
                      </span>
                      <SourceButton
                        address={root.address}
                        onInspect={onInspect}
                      >
                        Open in sheet
                      </SourceButton>
                    </div>
                    <code>{root.formula || "(empty)"}</code>
                  </section>
                  {dependencies.length > 0 ? (
                    <section className="tv-dependencies">
                      <h3>
                        Referenced cells <span>{dependencies.length}</span>
                      </h3>
                      <p className="te-trace-caption">
                        Intermediate calculations and inputs in this trace.
                      </p>
                      <ul className="te-trace-list">
                        {dependencies.map((cell) => (
                          <li className="tv-dependency" key={cell.address}>
                            <SourceButton
                              address={cell.address}
                              onInspect={onInspect}
                            />
                            <strong>{cell.value || "Empty"}</strong>
                            {cell.formula.startsWith("=") && (
                              <code>{cell.formula}</code>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : (
                    <p className="tv-evidence-note">
                      {root.formula.startsWith("=")
                        ? "No other cells were returned in this formula trace."
                        : "This is a saved input cell. No formula dependencies were returned."}
                    </p>
                  )}
                </>
              ) : (
                <EmptyState
                  icon={<FileText size={23} />}
                  title="This reference is a source record"
                >
                  Open Sources to inspect its amount, revision, and original
                  input.
                </EmptyState>
              )
            ) : filteredSources.length ? (
              <div className="tv-evidence-records">
                <div className="te-sources-summary" aria-live="polite">
                  <span>
                    {filteredSources.length}{" "}
                    {filteredSources.length === 1
                      ? "source record"
                      : "source records"}
                    {sourceQuery ? " found" : " in this trace"}
                  </span>
                  {sourcePageCount > 1 && (
                    <span>
                      {currentSourcePage * sourcePageSize + 1}–
                      {Math.min(
                        (currentSourcePage + 1) * sourcePageSize,
                        filteredSources.length,
                      )}
                    </span>
                  )}
                </div>
                {filteredSources
                  .slice(
                    currentSourcePage * sourcePageSize,
                    (currentSourcePage + 1) * sourcePageSize,
                  )
                  .map((record, index) => (
                    <article
                      key={`${record.project}:${record.id}:${record.revision}:${index}`}
                    >
                      <div className="te-source-kind">
                        {recordLabels[record.kind]}{" "}
                        <span>Revision {record.revision}</span>
                      </div>
                      <div className="tv-evidence-record-top">
                        <strong>
                          {record.vendor || "Vendor not supplied"}
                        </strong>
                        <span>
                          {record.amount === null
                            ? "Amount missing"
                            : money(record.amount / 100, 2)}
                        </span>
                      </div>
                      <p className="te-record-id">{record.id}</p>
                      <dl>
                        <div>
                          <dt>Project / code</dt>
                          <dd>
                            {record.project} / {record.code || "unassigned"}
                          </dd>
                        </div>
                        <div>
                          <dt>Record period</dt>
                          <dd>{month(record.period)}</dd>
                        </div>
                        {record.reference && (
                          <div>
                            <dt>Invoice reference</dt>
                            <dd>{record.reference}</dd>
                          </div>
                        )}
                        <div>
                          <dt>Approved source</dt>
                          <dd>{record.approved ? "Yes" : "No"}</dd>
                        </div>
                      </dl>
                      {record.sourceId ? (
                        <a
                          className="tv-source"
                          href={placed(
                            `/api/originals/${encodeURIComponent(record.sourceId)}`,
                          )}
                        >
                          <FileText size={14} />
                          <span>
                            {record.source || "Download original source"}
                          </span>
                          <ArrowUpRight size={12} />
                        </a>
                      ) : (
                        <div className="tv-evidence-file">
                          <FileText size={13} />
                          <span>
                            {record.source || "Source filename not supplied"}
                          </span>
                        </div>
                      )}
                      <small>
                        Attachment reference:{" "}
                        {record.attachment || "Not supplied"}
                      </small>
                    </article>
                  ))}
                {sourcePageCount > 1 && (
                  <div
                    className="tv-pagination"
                    aria-label="Evidence source pagination"
                  >
                    <button
                      type="button"
                      className="tv-button tv-button--small"
                      aria-label="Previous source page"
                      disabled={currentSourcePage === 0}
                      onClick={() => setSourcePage(currentSourcePage - 1)}
                    >
                      Previous
                    </button>
                    <span aria-live="polite">
                      {currentSourcePage + 1} of {sourcePageCount}
                    </span>
                    <button
                      type="button"
                      className="tv-button tv-button--small"
                      aria-label="Next source page"
                      disabled={currentSourcePage === sourcePageCount - 1}
                      onClick={() => setSourcePage(currentSourcePage + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                icon={<Link2 size={23} />}
                title={
                  sourceQuery
                    ? "No sources match this search"
                    : details.independent
                      ? "No linked source records"
                      : "No transaction records in this trace"
                }
              >
                {sourceQuery
                  ? "Try a record ID, vendor name, cost code, or source filename."
                  : details.independent
                    ? "This trace contains workbook cells only. No business-source mappings have been confirmed for this copy."
                    : "This value may come from a confirmed workbook input or baseline. A lack of records is not proof of verification."}
              </EmptyState>
            )}
            {details.note && <p className="tv-evidence-note">{details.note}</p>}
            {details.originalId && (
              <div className="tv-evidence-original">
                <a
                  className="tv-source"
                  href={placed(
                    `/api/originals/${encodeURIComponent(details.originalId)}`,
                  )}
                >
                  <FileText size={14} />
                  {details.independent
                    ? "Download original workbook"
                    : "Download baseline original"}
                  <ArrowUpRight size={13} />
                </a>
                <p>
                  The original file is preserved. This does not verify the facts
                  it contains.
                </p>
              </div>
            )}
          </div>
          <footer className="tv-evidence-responsibility">
            <dl>
              <div>
                <dt>
                  {details.independent
                    ? "Business meanings"
                    : "Accountable human"}
                </dt>
                <dd>{details.independent ? "Not confirmed" : details.owner}</dd>
              </div>
              <div>
                <dt>Assisting agent</dt>
                <dd>Fin</dd>
              </div>
              <div>
                <dt>Last source import</dt>
                <dd>
                  {details.lastImport
                    ? timestamp(details.lastImport)
                    : "Not recorded"}
                </dd>
              </div>
            </dl>
            <p>
              From the selected saved version. Layout changes do not change the
              calculation.
            </p>
          </footer>
        </>
      ) : (
        <EmptyState icon={<Link2 size={24} />} title="Inspect a number">
          Select a calculation or source reference to see where it comes from.
        </EmptyState>
      )}
    </aside>
  );
}
