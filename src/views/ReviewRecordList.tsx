import { ChevronRight, CircleAlert, Copy, FileText } from "lucide-react";
import { month } from "../api";
import { recordLabels, formatAmount as money } from "./shared";
import type { ReviewRow } from "./RecordDetails";

export function ReviewRecordList({
  rows: pageRows,
  filter,
  selectedId,
  onSelect: selectRecord,
}: {
  rows: ReviewRow[];
  filter: ReviewRow["category"];
  selectedId: string | null;
  onSelect: (id: string, trigger: HTMLElement) => void;
}) {
  return (
    <>
      <div className="tv-table-scroll tv-records-desktop">
        <table className="tv-table tv-record-table">
          <thead>
            <tr>
              <th scope="col">Record</th>
              <th scope="col">Vendor / work package</th>
              <th scope="col">Type</th>
              <th scope="col">Amount</th>
              <th scope="col">
                {filter === "exceptions"
                  ? "Decision needed"
                  : "Effective period"}
              </th>
              <th scope="col">
                <span className="tv-sr-only">Details</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              <tr
                key={row.id}
                className={selectedId === row.id ? "is-selected" : ""}
                onClick={(event) => {
                  if (
                    event.target instanceof Element &&
                    !event.target.closest("button,a")
                  ) {
                    const trigger =
                      event.currentTarget.querySelector<HTMLElement>(
                        ".tv-record-open",
                      );
                    if (trigger) selectRecord(row.id, trigger);
                  }
                }}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="tv-record-open"
                    aria-expanded={selectedId === row.id}
                    onClick={(event) =>
                      selectRecord(row.id, event.currentTarget)
                    }
                  >
                    <span
                      className={`tv-record-kind tv-record-kind--${row.category}`}
                    >
                      {row.category === "exceptions" ? (
                        <CircleAlert size={14} />
                      ) : row.category === "duplicates" ? (
                        <Copy size={14} />
                      ) : (
                        <FileText size={14} />
                      )}
                    </span>
                    <span>
                      <strong>{row.record.id}</strong>
                      <small>
                        {row.record.project} · revision {row.record.revision}
                      </small>
                    </span>
                  </button>
                </th>
                <td>
                  <span className="tv-cell-main">{row.record.vendor}</span>
                  <small>
                    Code {row.record.code || "not assigned"}
                    {row.record.reference
                      ? ` · Ref ${row.record.reference}`
                      : ""}
                  </small>
                </td>
                <td>{recordLabels[row.record.kind]}</td>
                <td
                  className={
                    row.record.amount === null ? "tv-missing" : "tv-amount"
                  }
                >
                  {row.record.amount === null
                    ? "Missing"
                    : money(row.record.amount / 100, 2)}
                </td>
                <td>
                  {row.exception ? (
                    <>
                      <span
                        className="tv-cell-reason"
                        title={row.exception.reason}
                      >
                        {row.exception.reason}
                      </span>
                      <small>
                        {row.exception.status === "closed"
                          ? "Closed, excluded"
                          : `Assigned to ${row.exception.assignee}`}
                      </small>
                    </>
                  ) : (
                    month(row.record.period)
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className="tv-icon-button"
                    aria-label={`Details for ${row.record.id}`}
                    onClick={(event) =>
                      selectRecord(row.id, event.currentTarget)
                    }
                  >
                    <ChevronRight size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tv-records-mobile" aria-label="Review records">
        {pageRows.map((row) => (
          <button
            type="button"
            key={row.id}
            className={selectedId === row.id ? "is-selected" : ""}
            aria-label={`Details for ${row.record.id}`}
            aria-expanded={selectedId === row.id}
            onClick={(event) => selectRecord(row.id, event.currentTarget)}
          >
            <span className="tv-mobile-record-heading">
              <strong>{row.record.id}</strong>
              <span className={row.record.amount === null ? "tv-missing" : ""}>
                {row.record.amount === null
                  ? "Amount missing"
                  : money(row.record.amount / 100, 2)}
              </span>
              <ChevronRight size={14} />
            </span>
            <span className="tv-mobile-record-vendor">
              {row.record.vendor}
              <small>{recordLabels[row.record.kind]}</small>
            </span>
            <span className="tv-mobile-record-meta">
              {row.record.project} · Code {row.record.code || "unassigned"} ·{" "}
              {row.record.period} · v{row.record.revision}
            </span>
            {row.exception && (
              <span className="tv-mobile-record-issue">
                <CircleAlert size={13} />
                {row.exception.reason}
              </span>
            )}
          </button>
        ))}
      </div>
    </>
  );
}
