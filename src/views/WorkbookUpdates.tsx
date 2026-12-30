import {
  ArrowRight,
  Check,
  ChevronRight,
  CirclePause,
  Copy,
  Files,
} from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { CostRecord, Exception } from "../../server/domain";
import type { WorkspaceData } from "../types";
import type { ReviewRow } from "./RecordDetails";
import "./workbook-updates.css";

type ReviewFilter = "ready" | "exceptions" | "duplicates" | "questions";
export type WorkbookUpdatesProps = {
  data: WorkspaceData;
  projectId: string;
  busy?: boolean;
  onReview: (filter: ReviewFilter) => void;
  onSelect?: (row: ReviewRow) => void;
};
type UpdateRow = {
  key: string;
  record: CostRecord;
  group: "ready" | "exceptions" | "duplicates";
  exception?: Exception;
  previous?: CostRecord;
};
const kindLabels: Record<CostRecord["kind"], string> = {
  commitment: "Commitment",
  invoice: "Invoice",
  payment: "Payment",
  budget_change: "Budget change",
};
const whole = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const fractional = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const identity = (record: CostRecord) =>
  JSON.stringify([record.project, record.id]);
function amount(cents: number | null) {
  return cents === null
    ? "Missing"
    : (cents % 100 === 0 ? whole : fractional).format(cents / 100);
}
function disposition(row: UpdateRow) {
  if (row.group === "duplicates")
    return {
      label: "Duplicate",
      tone: "duplicate",
      icon: Copy,
      description: "Duplicate source record. It is not counted again.",
    };
  if (row.exception?.status === "closed")
    return {
      label: "Excluded",
      tone: "duplicate",
      icon: Check,
      description: `Recorded exclusion: ${row.exception.closure ?? row.exception.reason}`,
    };
  if (row.exception)
    return {
      label: "Held",
      tone: "held",
      icon: CirclePause,
      description: row.exception.reason,
    };
  return {
    label: "Ready",
    tone: "ready",
    icon: Check,
    description: "Valid source record, awaiting report approval.",
  };
}

/** Source-record review preview. It never computes an aggregate financial impact. */
export function WorkbookUpdates({
  data,
  projectId,
  busy = false,
  onReview,
  onSelect,
}: WorkbookUpdatesProps) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [data.period, projectId]);
  if (
    !data.projects.some((project) => project.id === projectId) ||
    data.reports.some((report) => report.period === data.period)
  )
    return null;
  const knownProjects = new Set(data.projects.map((project) => project.id));
  const previousByIdentity = new Map(
    data.records.map((record) => [identity(record), record]),
  );
  const ready: UpdateRow[] = data.review.accepted
    .filter((record) => record.project === projectId)
    .map((record, index) => {
      const previous = previousByIdentity.get(identity(record));
      return {
        key: `ready:${identity(record)}:${record.revision}:${index}`,
        record,
        group: "ready",
        previous:
          previous &&
          previous.revision < record.revision &&
          previous.amount !== record.amount
            ? previous
            : undefined,
      };
    });
  const exceptions: UpdateRow[] = data.review.exceptions
    .filter(
      ({ record }) =>
        record.project === projectId || !knownProjects.has(record.project),
    )
    .map((exception) => ({
      key: `exception:${exception.id}`,
      record: exception.record,
      group: "exceptions",
      exception,
    }));
  const duplicates: UpdateRow[] = data.review.duplicates
    .filter((record) => record.project === projectId)
    .map((record, index) => ({
      key: `duplicate:${identity(record)}:${record.revision}:${index}`,
      record,
      group: "duplicates",
    }));
  const open = exceptions.filter((row) => row.exception!.status === "open");
  const closed = exceptions.filter((row) => row.exception!.status === "closed");
  const rows = [
    ...open,
    ...ready.filter((row) => row.previous),
    ...ready.filter((row) => !row.previous),
    ...duplicates,
    ...closed,
  ];
  const visible = rows.slice(0, 6);
  const firstGroup: ReviewFilter = open.length
    ? "exceptions"
    : ready.length
      ? "ready"
      : duplicates.length
        ? "duplicates"
        : closed.length
          ? "exceptions"
          : "ready";
  const select = (row: UpdateRow) => {
    if (busy) return;
    if (onSelect)
      onSelect({
        id: row.key,
        record: row.record,
        category: row.group,
        exception: row.exception,
      });
    else onReview(row.group);
  };
  return (
    <section
      className="t-workbook-updates"
      aria-label="Changes to review"
      aria-busy={busy}
    >
      <header className="twu-heading">
        <div className="twu-title">
          <Files size={15} aria-hidden="true" />
          <h2>Changes to review</h2>
          <span
            className="twu-count"
            aria-label={`${rows.length} source records`}
          >
            {rows.length}
          </span>
        </div>
        <button
          type="button"
          className="twu-view-all"
          disabled={busy}
          onClick={() => onReview(firstGroup)}
        >
          {rows.length ? "View all" : "Open review"}
          <ArrowRight size={14} />
        </button>
      </header>
      {visible.length ? (
        <div
          ref={scroller}
          className="twu-scroll"
          tabIndex={0}
          role="region"
          aria-label="Source records to review"
        >
          <table className="twu-table">
            <thead>
              <tr>
                <th scope="col">Vendor / record</th>
                <th scope="col">Type</th>
                <th scope="col">Source amount</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const { record, previous } = row;
                const status = disposition(row);
                const workPackage = data.projects
                  .find((project) => project.id === record.project)
                  ?.lines.find((line) => line.code === record.code)?.name;
                const detail = [
                  record.id,
                  !knownProjects.has(record.project)
                    ? `Project: ${record.project}`
                    : workPackage,
                  previous
                    ? `Version ${previous.revision} to ${record.revision}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr
                    key={row.key}
                    data-record-id={record.id}
                    onClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        !event.target.closest("button,a")
                      )
                        select(row);
                    }}
                  >
                    <th scope="row">
                      <div className="twu-source-line">
                        <span
                          className="twu-vendor"
                          title={record.vendor || "Vendor not supplied"}
                        >
                          {record.vendor || "Vendor not supplied"}
                        </span>
                        <span className="twu-record" title={detail}>
                          {record.id}
                          <span className="twu-mobile-kind">
                            {" "}
                            · {kindLabels[record.kind]}
                          </span>
                        </span>
                      </div>
                    </th>
                    <td className="twu-kind">{kindLabels[record.kind]}</td>
                    <td className="twu-amount">
                      <span
                        className="twu-amounts"
                        aria-label={
                          previous
                            ? `Was ${amount(previous.amount)}, would be ${amount(record.amount)}`
                            : `Source amount ${amount(record.amount)}`
                        }
                        title={
                          previous
                            ? "Previous → proposed source-record amount, not aggregate impact"
                            : undefined
                        }
                      >
                        {previous && (
                          <>
                            <span className="twu-previous">
                              {amount(previous.amount)}
                            </span>
                            <ArrowRight size={12} aria-hidden="true" />
                          </>
                        )}
                        <strong
                          className={
                            record.amount === null ? "twu-missing" : ""
                          }
                        >
                          {amount(record.amount)}
                        </strong>
                      </span>
                    </td>
                    <td className="twu-state">
                      <button
                        type="button"
                        className={`twu-status twu-status--${status.tone}`}
                        disabled={busy}
                        aria-label={`Review ${record.id}: ${status.label}`}
                        title={status.description}
                        onClick={() => select(row)}
                      >
                        <status.icon size={12} aria-hidden="true" />
                        {status.label}
                        <ChevronRight size={12} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="twu-empty">
          <Check size={17} aria-hidden="true" />
          <div>
            <strong>No new source records to review</strong>
            <p>Your next import will appear here, ready to check.</p>
          </div>
        </div>
      )}
      <footer className="twu-footer">
        <span>
          {rows.length > visible.length
            ? `${visible.length} of ${rows.length} shown. `
            : ""}
          Source amounts, not total impact.
        </span>
        {duplicates.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onReview("duplicates")}
          >
            <Copy size={12} aria-hidden="true" />
            {duplicates.length}{" "}
            {duplicates.length === 1 ? "duplicate" : "duplicates"}
            <ChevronRight size={12} />
          </button>
        )}
      </footer>
    </section>
  );
}
