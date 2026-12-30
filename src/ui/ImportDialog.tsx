import { placed } from "../place";
import { useRef, useState } from "react";
import { ArrowRight, CalendarDays, Check, FileText } from "lucide-react";
import { MAX_FILE_BYTES, mb } from "../../server/limits";
import { Icon } from "./Icon";
import type { WorkspaceData } from "../types";
import { Modal } from "../Modal";
import { Button } from "./Button";
import { month } from "../api";
import { MonthField } from "./MonthField";
export function ImportDialog({
  data,
  mode,
  sample,
  busy,
  error: serverError,
  onClose,
  onFile,
  onFixture,
  onPrivate,
}: {
  data: WorkspaceData;
  mode: "workbook" | "records";
  sample: boolean;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onFile: (
    file: File,
    type: "workbook" | "records",
    period: string,
  ) => Promise<boolean>;
  onFixture: (period: string) => Promise<boolean>;
  onPrivate: () => void;
}) {
  const input = useRef<HTMLInputElement>(null),
    [file, setFile] = useState<File | null>(null),
    [period, setPeriod] = useState(() => {
      const d = new Date(data.period + "-01T12:00:00Z");
      d.setUTCMonth(d.getUTCMonth() + 1);
      return d.toISOString().slice(0, 7);
    }),
    [ack, setAck] = useState(false),
    [error, setError] = useState("");
  async function submit() {
    if (!file) return;
    setError("");
    if (file.size > MAX_FILE_BYTES) {
      setError(
        `${file.name} is ${mb(file.size)}, and Tend opens files up to ${mb(MAX_FILE_BYTES)}. Nothing was brought in.`,
      );
      return;
    }
    if (await onFile(file, mode, period)) onClose();
  }
  return (
    <Modal
      title={
        mode === "workbook"
          ? "Open a workbook"
          : "Add the next period’s records"
      }
      onClose={busy ? () => {} : onClose}
      busy={busy}
    >
      <div className="t-import-dialog">
        {mode === "records" && data.fictional !== false && !file ? (
          <>
            <p>
              The sample’s own months, to try the whole review with. Each one
              follows the rules you have already confirmed.
            </p>
            {["2026-01", "2026-02", "2026-03"].map((p) => {
              const approved = data.reports.some((r) => r.period === p),
                past = p < data.period;
              return (
                <div className="t-import-period" key={p}>
                  <button
                    className="t-import-choice"
                    disabled={busy || approved || past}
                    onClick={async () => {
                      if (await onFixture(p)) onClose();
                    }}
                  >
                    <CalendarDays size={19} />
                    <span>
                      <strong>{month(p)}</strong>
                      <small>
                        {approved
                          ? "Already approved"
                          : past
                            ? "Previous reporting period"
                            : p === "2026-01"
                              ? "Establish the baseline"
                              : p === "2026-02"
                                ? "Review new costs and changed assumptions"
                                : "Carry context into another cycle"}
                      </small>
                    </span>
                    {approved ? <Check size={15} /> : <ArrowRight size={15} />}
                  </button>
                  <a
                    href={placed("/api/fixtures/" + p)}
                    className="t-import-download"
                  >
                    Download CSV
                  </a>
                </div>
              );
            })}
            <div className="t-import-divider">
              <span>Or use your own records</span>
            </div>
          </>
        ) : (
          <p>
            {mode === "workbook"
              ? "The workbook you already use, or a statement from your bank. Tend works on a copy and keeps your file exactly as it is."
              : "New invoices, payments, commitments and budget changes. They wait for you to look at them; nothing is approved and no money moves."}
          </p>
        )}
        {sample ? (
          <div className="t-dialog-note">
            <strong>Your own files need a workspace of your own.</strong>
            <p>
              The sample is made up and stays separate. An account takes a
              minute.
            </p>
            <Button onClick={onPrivate} size="small">
              Create a private workspace
              <ArrowRight size={13} />
            </Button>
          </div>
        ) : (
          <>
            <input
              ref={input}
              type="file"
              hidden
              accept={
                mode === "workbook" ? ".xlsx,.csv,.ofx,.qfx,.qbo" : ".csv"
              }
              aria-label={
                mode === "workbook" ? "Choose workbook" : "Choose cost records"
              }
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setAck(false);
                setError("");
              }}
            />
            {file ? (
              <div className="t-file-label">
                <FileText size={25} />
                <span style={{ flex: 1 }}>
                  <strong>{file.name}</strong>
                  <small>
                    {file.size < 1024 * 1024
                      ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                      : mb(file.size)}
                  </small>
                </span>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => input.current?.click()}
                  disabled={busy}
                >
                  Change
                </Button>
              </div>
            ) : (
              <button
                className="t-import-dropzone"
                onClick={() => input.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  setFile(e.dataTransfer.files[0] ?? null);
                  setAck(false);
                }}
                disabled={busy}
              >
                <Icon name="upload" size={22} />
                <strong>
                  {mode === "workbook" ? "Choose a file" : "Choose a CSV"}
                </strong>
                <span>
                  or drop it here.{" "}
                  {mode === "workbook"
                    ? "Excel, CSV, or a bank’s OFX, QFX or QBO"
                    : "CSV"}
                  , up to {mb(MAX_FILE_BYTES)}
                </span>
              </button>
            )}
            {mode === "records" && file && (
              <>
                <label>
                  Reporting period
                  <MonthField
                    label="Reporting period"
                    value={period}
                    onChange={setPeriod}
                    required
                  />
                </label>
                <div className="t-dialog-note">
                  <strong>How the file has to be written</strong>
                  <p>
                    Amounts in dollars, without commas. A blank amount is
                    missing, not zero. A correction keeps its ID and gets a new
                    revision, and a payment names the invoice it pays.
                  </p>
                  <a href={placed("/api/records/template")}>
                    Download the required headers
                  </a>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  I checked the format, the amounts and the reporting period.
                </label>
              </>
            )}
            {mode === "workbook" && (
              <p className="t-import-support">
                Values, formulas and formatting come along. Charts and pivot
                tables stay in your file, and files with macros can’t be opened.
              </p>
            )}
            {(error || serverError) && (
              <p className="t-dialog-error" role="alert">
                {error || serverError}
              </p>
            )}
            {file && (
              <div className="t-dialog-actions">
                <Button onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={mode === "records" && (!ack || !period)}
                  onClick={submit}
                >
                  {mode === "workbook" ? (
                    "Open working copy"
                  ) : (
                    <>
                      Stage records for review
                      <ArrowRight size={14} />
                    </>
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
