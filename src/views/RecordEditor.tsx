import { useState } from "react";
import { ArrowRight, CircleAlert, FileText, LockKeyhole } from "lucide-react";
import type { CostRecord, Exception } from "../../server/domain";
import { Modal } from "../Modal";
import { month } from "../api";
import { recordLabels } from "./shared";

export type RecordEditorProps = {
  exception: Exception;
  busy: boolean;
  readOnly?: boolean;
  error?: string;
  close: () => void;
  save: (record: CostRecord, reason: string) => void;
  closeException: (reason: string, assignee: string) => void;
};

export function RecordEditor({
  exception,
  busy,
  readOnly = false,
  error,
  close,
  save,
  closeException,
}: RecordEditorProps) {
  return (
    <Modal
      title={`Review ${exception.record.id}`}
      onClose={close}
      busy={busy}
      wide
    >
      <RecordEditorForm
        key={exception.id}
        exception={exception}
        busy={busy}
        readOnly={readOnly}
        error={error}
        save={save}
        closeException={closeException}
        close={close}
      />
    </Modal>
  );
}

function RecordEditorForm({
  exception,
  busy,
  readOnly = false,
  error,
  close,
  save,
  closeException,
}: RecordEditorProps) {
  const [record, setRecord] = useState({ ...exception.record });
  const [reason, setReason] = useState("");
  const [assignee, setAssignee] = useState(exception.assignee);
  const [decision, setDecision] = useState<"correct" | "exclude">("correct");
  const disabled = busy || readOnly;
  const validReason = reason.trim().length >= 3 && reason.length <= 500;
  // Checked here rather than left to the browser. It used to be left to
  // the browser, which meant the browser's own bubble in its own font
  // said so instead of this form, and said it in place of the message
  // this form had already written.
  const whole =
    record.project.trim().length > 0 &&
    Number.isInteger(record.revision) &&
    record.revision >= 1 &&
    record.revision <= 10000;
  return (
    <form
      className="tend-review tv-record-editor"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !validReason || !whole) return;
        if (decision === "exclude")
          closeException(reason.trim(), assignee.trim());
        else save(record, reason.trim());
      }}
    >
      <div className="tv-editor-context">
        <span>
          <FileText size={15} />
          {recordLabels[record.kind]}
        </span>
        <span>
          {record.project} · {month(record.period)} · Source revision{" "}
          {exception.record.revision}
        </span>
      </div>
      <div className="tv-editor-issue">
        <CircleAlert size={17} />
        <div>
          <strong>Excluded from the report</strong>
          <p>{exception.reason}</p>
        </div>
      </div>
      {error && (
        <div className="tv-editor-error" role="alert">
          <CircleAlert size={16} />
          <div>
            <strong>Could not confirm the decision</strong>
            <p>{error}</p>
            <small>
              Your original upload is preserved. Review the message, then retry.
              A version conflict requires reloading the current review.
            </small>
          </div>
        </div>
      )}
      {readOnly ? (
        <p className="tv-editor-lock">
          <LockKeyhole size={15} />
          This source state belongs to an approved report and cannot be changed
          here.
        </p>
      ) : (
        <fieldset className="tv-decision-choice">
          <legend>How should this record be resolved?</legend>
          <label className={decision === "correct" ? "is-selected" : ""}>
            <input
              type="radio"
              name="record-decision"
              checked={decision === "correct"}
              onChange={() => setDecision("correct")}
              disabled={busy}
            />
            <span>
              <strong>Correct the record</strong>
              <small>Recheck the updated fields before inclusion.</small>
            </span>
          </label>
          <label className={decision === "exclude" ? "is-selected" : ""}>
            <input
              type="radio"
              name="record-decision"
              checked={decision === "exclude"}
              onChange={() => setDecision("exclude")}
              disabled={busy}
            />
            <span>
              <strong>Close without including</strong>
              <small>Record why it stays out of the totals.</small>
            </span>
          </label>
        </fieldset>
      )}
      {decision === "correct" && (
        <fieldset className="tv-editor-fields" disabled={disabled}>
          <legend>Source correction</legend>
          <div className="tv-editor-grid">
            <label>
              Project
              <input
                value={record.project}
                maxLength={80}
                required
                onChange={(e) =>
                  setRecord({ ...record, project: e.target.value })
                }
              />
            </label>
            <label>
              Cost code
              <input
                value={record.code}
                maxLength={40}
                onChange={(e) => setRecord({ ...record, code: e.target.value })}
              />
            </label>
            <label className="tv-span-two">
              Vendor
              <input
                value={record.vendor}
                maxLength={120}
                onChange={(e) =>
                  setRecord({ ...record, vendor: e.target.value })
                }
              />
            </label>
            <label>
              Amount (USD)
              <div className="tv-money-input">
                <span>$</span>
                <input
                  inputMode="decimal"
                  type="number"
                  min="0"
                  max="1000000000"
                  step="0.01"
                  value={record.amount === null ? "" : record.amount / 100}
                  placeholder="Amount not supplied"
                  onChange={(e) =>
                    setRecord({
                      ...record,
                      amount:
                        e.target.value === ""
                          ? null
                          : Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
              </div>
            </label>
            <label>
              Revision
              <input
                type="number"
                min="1"
                max="10000"
                step="1"
                required
                value={record.revision}
                onChange={(e) =>
                  setRecord({ ...record, revision: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Invoice / source reference
              <input
                value={record.reference}
                maxLength={80}
                onChange={(e) =>
                  setRecord({ ...record, reference: e.target.value })
                }
              />
            </label>
            <label>
              Attachment reference
              <input
                value={record.attachment}
                maxLength={200}
                onChange={(e) =>
                  setRecord({ ...record, attachment: e.target.value })
                }
              />
            </label>
          </div>
          <label className="tv-editor-check">
            <input
              type="checkbox"
              checked={record.approved}
              onChange={(e) =>
                setRecord({ ...record, approved: e.target.checked })
              }
            />
            <span>
              <strong>Source change approved</strong>
              <small>
                Only confirm this if the underlying business change has been
                authorized.
              </small>
            </span>
          </label>
        </fieldset>
      )}
      <div className="tv-editor-decision">
        <label>
          Decision reason
          <textarea
            required
            minLength={3}
            maxLength={500}
            rows={3}
            value={reason}
            disabled={disabled}
            placeholder={
              decision === "correct"
                ? "What was checked, and why is this correction justified?"
                : "Why should this record remain excluded?"
            }
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {decision === "exclude" && (
          <label>
            Assigned to
            <input
              required
              minLength={1}
              maxLength={80}
              value={assignee}
              disabled={disabled}
              onChange={(e) => setAssignee(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="tv-editor-provenance">
        <LockKeyhole size={14} />
        <p>
          The original upload stays unchanged. Corrections are revalidated, and
          closing a record never adds it to the report.
        </p>
      </div>
      <div className="tv-editor-footer">
        <button
          type="button"
          className="tv-button"
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="tv-button tv-button--primary"
          disabled={
            disabled ||
            !validReason ||
            !whole ||
            (decision === "exclude" && !assignee.trim())
          }
        >
          {busy
            ? "Saving decision…"
            : decision === "correct"
              ? "Save correction"
              : "Close without including"}
          <ArrowRight size={14} />
        </button>
      </div>
    </form>
  );
}
