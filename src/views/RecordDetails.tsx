import { placed } from "../place";
import { ArrowRight, ArrowUpRight, FileText, X } from "lucide-react";
import type { CostRecord, Exception } from "../../server/domain";
import { month } from "../api";
import {
  SourceButton,
  Status,
  recordLabels,
  formatAmount as money,
} from "./shared";

export type ReviewRow = {
  id: string;
  record: CostRecord;
  exception?: Exception;
  category: "ready" | "exceptions" | "duplicates";
};
export function sourceAddress(record: CostRecord) {
  return `${record.project}:${record.id}`;
}
const comparedFields = [
  ["amount", "Amount"],
  ["vendor", "Vendor"],
  ["code", "Cost code"],
  ["kind", "Record type"],
  ["period", "Effective period"],
  ["reference", "Reference"],
  ["approved", "Source approval"],
  ["attachment", "Attachment reference"],
] as const;
function fieldValue(
  record: CostRecord,
  field: (typeof comparedFields)[number][0],
) {
  if (field === "amount")
    return record.amount === null ? "Missing" : money(record.amount / 100, 2);
  if (field === "kind") return recordLabels[record.kind];
  if (field === "approved")
    return record.approved ? "Approved" : "Not approved";
  if (field === "period") return month(record.period);
  return record[field] || "Not supplied";
}

export function RecordDetails({
  row,
  previousRecord,
  busy,
  readOnly,
  fictional,
  onClose,
  onInspect,
  onEdit,
  onConfirmMapping,
}: {
  row: ReviewRow;
  previousRecord?: CostRecord;
  busy: boolean;
  readOnly: boolean;
  fictional: boolean;
  onClose: () => void;
  onInspect: (address: string) => void;
  onEdit: (e: Exception) => void;
  onConfirmMapping: (e: Exception) => void;
}) {
  const { record, exception } = row;
  const differences = previousRecord
    ? comparedFields.filter(
        ([field]) => record[field] !== previousRecord[field],
      )
    : [];
  return (
    <aside
      className="tv-record-detail"
      aria-label={`Record ${record.id} details`}
    >
      <header>
        <span>
          <FileText size={15} />
          Record details
        </span>
        <button
          type="button"
          className="tv-icon-button"
          aria-label="Close record details"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="tv-record-detail-body">
        <div className="tv-detail-record-name">
          <span>{recordLabels[record.kind]}</span>
          <h2>{record.id}</h2>
          <strong>
            {record.amount === null
              ? "Amount missing"
              : money(record.amount / 100, 2)}
          </strong>
        </div>
        <Status
          status={
            exception
              ? "attention"
              : row.category === "duplicates"
                ? "neutral"
                : "draft"
          }
        >
          {exception
            ? exception.status === "closed"
              ? "Closed, excluded"
              : "Needs a decision"
            : row.category === "duplicates"
              ? "Duplicate, excluded"
              : readOnly
                ? "In the approved report"
                : "Ready to include"}
        </Status>
        {exception && (
          <div className="tv-detail-issue">
            <h3>Why it is excluded</h3>
            <p>{exception.reason}</p>
            {exception.closure && (
              <>
                <h3>Recorded decision</h3>
                <p>{exception.closure}</p>
              </>
            )}
          </div>
        )}
        {exception && !readOnly && (
          <div className="tv-detail-actions">
            {exception.reason.includes("Vendor mapping") && (
              <button
                type="button"
                className="tv-button"
                disabled={busy}
                onClick={() => onConfirmMapping(exception)}
              >
                Confirm vendor → code {record.code}
              </button>
            )}
            <button
              type="button"
              className="tv-button tv-button--primary"
              disabled={busy}
              onClick={() => onEdit(exception)}
            >
              Review / correct
              <ArrowRight size={14} />
            </button>
          </div>
        )}
        {previousRecord && (
          <div className="tv-detail-issue">
            <h3>Previously accepted revision {previousRecord.revision}</h3>
            {differences.length ? (
              <dl className="tv-record-differences">
                {differences.map(([field, label]) => (
                  <div key={field}>
                    <dt>{label}</dt>
                    <dd>
                      <small>Accepted</small>
                      {fieldValue(previousRecord, field)}
                    </dd>
                    <dd>
                      <small>This import</small>
                      {fieldValue(record, field)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>
                {row.category === "duplicates"
                  ? "This import matches the accepted record. It is excluded so the cost is not counted twice."
                  : "The figures match. Only the version, or where it came from, is different."}
              </p>
            )}
            {row.category !== "duplicates" && (
              <p>
                Corrections are rechecked for the current period. Earlier
                approved reports remain preserved.
              </p>
            )}
          </div>
        )}
        <dl className="tv-properties">
          <div>
            <dt>Vendor</dt>
            <dd>{record.vendor || "Not supplied"}</dd>
          </div>
          <div>
            <dt>Project</dt>
            <dd>{record.project}</dd>
          </div>
          <div>
            <dt>Cost code</dt>
            <dd>{record.code || "Not assigned"}</dd>
          </div>
          <div>
            <dt>Effective period</dt>
            <dd>{month(record.period)}</dd>
          </div>
          <div>
            <dt>Source revision</dt>
            <dd>{record.revision}</dd>
          </div>
          <div>
            <dt>Reference</dt>
            <dd>{record.reference || "None"}</dd>
          </div>
          <div>
            <dt>Source approval</dt>
            <dd>{record.approved ? "Approved" : "Not approved"}</dd>
          </div>
          {exception && (
            <div>
              <dt>Assigned to</dt>
              <dd>{exception.assignee}</dd>
            </div>
          )}
        </dl>
        <div className="tv-detail-source">
          <h3>Source record</h3>
          {record.sourceId ? (
            <a
              href={placed(
                `/api/originals/${encodeURIComponent(record.sourceId)}`,
              )}
              className="tv-source"
            >
              <FileText size={14} />
              {record.source}
              <ArrowUpRight size={13} />
            </a>
          ) : (
            <span>
              <FileText size={14} />
              {record.source}
            </span>
          )}
          <small>
            Attachment reference: {record.attachment || "Not supplied"}
          </small>
          <p>
            {fictional
              ? "Fictional evidence reference. No real attachment is implied."
              : "An attachment name is a reference, not verification of its contents."}
          </p>
          <SourceButton address={sourceAddress(record)} onInspect={onInspect}>
            {row.category === "ready"
              ? "Inspect source evidence"
              : "Inspect workbook record"}
          </SourceButton>
          {row.category !== "ready" && (
            <p>
              Uses the workbook’s record for this ID. It may differ from this
              excluded import.
            </p>
          )}
        </div>
        {readOnly && exception && (
          <p className="tv-detail-lock">
            This exception is preserved with the report. Open the current period
            to act on carried work.
          </p>
        )}
      </div>
    </aside>
  );
}
