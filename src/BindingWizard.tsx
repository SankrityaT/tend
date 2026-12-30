import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  FileSpreadsheet,
  ShieldCheck,
} from "lucide-react";
import { Select } from "./ui/Select";
import type { ColumnBindings } from "../server/domain";
import {
  columnLetter as letter,
  initialBinding,
  type InspectedSheet as Sheet,
} from "./binding-proposal";
import { api } from "./api";
import { OnboardingDialog } from "./onboarding/OnboardingDialog";
import "./onboarding/onboarding.css";
import "./onboarding/binding.css";
import { MonthField } from "./ui/MonthField";

export type BindingInput = {
  sourceDigest?: string;
  sheet: string;
  headerRow: number;
  totalRow: number;
  projectId: string;
  projectName: string;
  period: string;
  currency: "USD";
  columns: ColumnBindings;
};
const fields: {
  key: keyof ColumnBindings;
  label: string;
  help: string;
  group: string;
}[] = [
  {
    key: "code",
    label: "Cost code",
    help: "A unique identifier for each work package.",
    group: "Identity",
  },
  {
    key: "name",
    label: "Work package",
    help: "The description next to the cost code.",
    group: "Identity",
  },
  {
    key: "budget",
    label: "Approved budget",
    help: "The amount approved for this work.",
    group: "Cost inputs",
  },
  {
    key: "committed",
    label: "Commitments",
    help: "Approved contracts, not additional expenses.",
    group: "Cost inputs",
  },
  {
    key: "invoiced",
    label: "Invoiced to date",
    help: "Invoices received against the work.",
    group: "Cost inputs",
  },
  {
    key: "paid",
    label: "Paid to date",
    help: "Payments applied to those invoices.",
    group: "Cost inputs",
  },
  {
    key: "remaining",
    label: "Additional forecast work",
    help: "Expected work not included in commitments.",
    group: "Cost inputs",
  },
  {
    key: "forecast",
    label: "Forecast at completion",
    help: "An existing formula for the estimated final cost.",
    group: "Calculated outputs",
  },
  {
    key: "variance",
    label: "Budget remaining",
    help: "Approved budget less forecast.",
    group: "Calculated outputs",
  },
  {
    key: "outstanding",
    label: "Unpaid invoices",
    help: "Invoiced to date less paid to date.",
    group: "Calculated outputs",
  },
];
export function BindingWizard({
  initial,
  onClose,
  onConfirm,
  busy,
  error: requestError = "",
  onRefresh,
  warnings = [],
}: {
  initial?: BindingInput | null;
  onClose: () => void;
  onConfirm: (b: BindingInput) => Promise<boolean>;
  busy: boolean;
  error?: string;
  onRefresh?: () => Promise<boolean>;
  warnings?: string[];
}) {
  const [sheets, setSheets] = useState<Sheet[]>([]),
    [binding, setBinding] = useState<BindingInput | null>(initial ?? null);
  const [loading, setLoading] = useState(true),
    [unavailable, setUnavailable] = useState(false),
    [error, setError] = useState(""),
    [ack, setAck] = useState(false),
    [step, setStep] = useState(0),
    [allColumns, setAllColumns] = useState(false);
  const [failedSave, setFailedSave] = useState(false);
  const [compatibilityOpen, setCompatibilityOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false),
    [refreshFailed, setRefreshFailed] = useState(false);
  const displayError = (failedSave && requestError) || error;
  const canRefresh =
    !!onRefresh &&
    (refreshFailed ||
      /workspace changed|workbook changed|after it was inspected|reload the latest state/i.test(
        displayError,
      ));
  const heading = useRef<HTMLHeadingElement>(null),
    errorRef = useRef<HTMLDivElement>(null),
    mounted = useRef(true);
  async function inspect(reset = false) {
    setLoading(true);
    setError("");
    setUnavailable(false);
    try {
      const result = await api<{
        sheets: Sheet[];
        sourceDigest?: string;
        revision?: number;
      } | null>("/workbook/inspect");
      if (!mounted.current) return;
      if (!result?.sheets.length) {
        setUnavailable(true);
        setBinding(null);
        setSheets([]);
        return;
      }
      if (!result.sourceDigest)
        throw new Error(
          "Tend could not verify this workbook version. Try reading the workbook again before confirming its meanings.",
        );
      setSheets(result.sheets);
      setBinding((value) => ({
        ...((reset ? null : value) ??
          initialBinding(
            result.sheets.find((s) => s.headers.length) ?? result.sheets[0],
          )),
        sourceDigest: result.sourceDigest,
      }));
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }
  async function refreshWorkbook() {
    if (!onRefresh || refreshing || busy) return;
    setRefreshing(true);
    setAck(false);
    try {
      if (!(await onRefresh())) {
        setFailedSave(false);
        setRefreshFailed(true);
        setError(
          "The latest workbook could not be loaded. Your saved work has not changed. Try again.",
        );
        return;
      }
      setFailedSave(false);
      setRefreshFailed(false);
      setCompatibilityOpen(false);
      setError("");
      setBinding(null);
      setSheets([]);
      setStep(0);
      await inspect(true);
    } catch (error) {
      setFailedSave(false);
      setRefreshFailed(true);
      setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void inspect();
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [step, loading]);
  useEffect(() => {
    if (displayError) errorRef.current?.focus();
  }, [displayError]);
  useEffect(() => {
    setAck(false);
  }, [binding]);
  const sheet = sheets.find((s) => s.name === binding?.sheet),
    header = sheet?.headers.find((h) => h.row === binding?.headerRow);
  const duplicate = fields.filter(
    (field) =>
      binding &&
      fields.some(
        (other) =>
          other.key !== field.key &&
          binding.columns[other.key] === binding.columns[field.key],
      ),
  );
  const repeatedHeaders = (header?.values ?? []).filter(
    (value, index, values) =>
      value.value.trim() &&
      values.findIndex(
        (other) =>
          other.value.trim().toLowerCase() === value.value.trim().toLowerCase(),
      ) === index &&
      values.some(
        (other) =>
          other.column !== value.column &&
          other.value.trim().toLowerCase() === value.value.trim().toLowerCase(),
      ),
  );
  const columnCount = allColumns
    ? 60
    : Math.min(
        60,
        Math.max(
          10,
          (sheet?.maxCol ?? 10) + 3,
          ...Object.values(binding?.columns ?? {}),
        ),
      );
  const cellValue = (row: number, column: number) =>
    sheet?.sample?.find((c) => c.row === row && c.column === column)?.value ??
    "";
  const previewRows = binding
    ? Array.from(
        new Set(
          sheet?.sample
            ?.filter(
              (c) =>
                c.row > binding.headerRow &&
                c.row < binding.totalRow &&
                c.value.trim(),
            )
            .map((c) => c.row),
        ),
      ).slice(0, 3)
    : [];
  function go(next: number) {
    setError("");
    setFailedSave(false);
    setStep(next);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailedSave(false);
    if (!binding || busy || refreshing) return;
    if (!binding.projectName.trim() || binding.projectName.length > 100) {
      setError("Use a project name between 1 and 100 characters.");
      setStep(0);
      return;
    }
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(binding.projectId)) {
      setStep(0);
      setError(
        "Project IDs use 1 to 40 letters, numbers, hyphens, or underscores.",
      );
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(binding.period)) {
      setStep(0);
      setError("Choose a valid reporting month before continuing.");
      return;
    }
    if (!sheet) {
      setError(
        "Choose a worksheet from the current workbook before continuing.",
      );
      return;
    }
    if (!binding.sourceDigest) {
      setError(
        "Read the current workbook version before confirming its meanings.",
      );
      return;
    }
    if (binding.totalRow <= binding.headerRow + 1) {
      setError("The total row needs to follow at least one cost row.");
      return;
    }
    if (step === 1 && duplicate.length) {
      setError(
        "Each meaning needs its own column. Update the highlighted selections before continuing.",
      );
      return;
    }
    if (step < 2) {
      go(step + 1);
      return;
    }
    if (!ack) return;
    setError("");
    try {
      if (!(await onConfirm(binding))) {
        setFailedSave(true);
        setError(
          "This workbook was not confirmed. Review its mappings and try again.",
        );
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <OnboardingDialog
      title="Confirm workbook meanings"
      onClose={onClose}
      busy={busy || refreshing}
      className="onboarding-binding-dialog"
    >
      <div
        className="onboarding-stepper onboarding-binding-steps"
        aria-label="Mapping progress"
      >
        {["Workbook", "Column meanings", "Review"].map((title, index) => (
          <span
            key={title}
            className={
              index === step ? "is-current" : index < step ? "is-complete" : ""
            }
          >
            <i>{index < step ? <Check size={12} /> : index + 1}</i>
            {title}
          </span>
        ))}
      </div>
      {loading ? (
        <div className="onboarding-inspect-loading" role="status">
          <i className="t-now" aria-hidden="true" />
          <strong>Reading the workbook structure</strong>
          <p>
            Looking at worksheets and column labels. Nothing is being approved
            yet.
          </p>
        </div>
      ) : unavailable ? (
        <div className="onboarding-empty-inspection" role="status">
          <FileSpreadsheet size={28} />
          <h2 ref={heading} tabIndex={-1}>
            No workbook waiting for confirmation
          </h2>
          <p>
            It may already have been confirmed in another session. Return to the
            workspace to review your file or open another workbook.
          </p>
          <button
            type="button"
            className="onboarding-button onboarding-secondary"
            onClick={onClose}
          >
            Return to workspace
            <ArrowRight size={15} />
          </button>
        </div>
      ) : !binding || !sheets.length ? (
        <div className="onboarding-setup-body">
          <div
            ref={errorRef}
            tabIndex={-1}
            className="onboarding-error"
            role="alert"
          >
            <AlertCircle size={16} />
            <span>{displayError}</span>
          </div>
          <button
            className="onboarding-button onboarding-secondary"
            onClick={() => void inspect()}
          >
            Try again
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="onboarding-setup-body">
            <div className="onboarding-section-heading onboarding-binding-heading">
              <h2 ref={heading} tabIndex={-1}>
                {
                  [
                    "Which part of the workbook should Fin maintain?",
                    "Match the columns to what they mean.",
                    "A clear starting point for the next month.",
                  ][step]
                }
              </h2>
              <p>
                {
                  [
                    "Choose one project's cost worksheet and the reporting period its current numbers represent.",
                    "These suggestions come from column labels. Check each one against your workbook before approving it.",
                    "Review this baseline. New records will build on it without changing the uploaded original.",
                  ][step]
                }
              </p>
            </div>
            {step === 0 && (
              <>
                {warnings.length > 0 && (
                  <details
                    className="onboarding-compatibility"
                    open={compatibilityOpen}
                    onToggle={(event) =>
                      setCompatibilityOpen(event.currentTarget.open)
                    }
                  >
                    <summary>
                      <AlertCircle size={15} />
                      <span>Import compatibility notes</span>
                      <span className="onboarding-compatibility-count">
                        {warnings.length}
                      </span>
                    </summary>
                    {compatibilityOpen && (
                      <div>
                        <p>
                          These notes describe conversion at import. Current
                          formulas recalculate in the working copy. Required
                          calculations are still checked before confirmation;
                          these notes do not guarantee compatibility.
                        </p>
                        <ul>
                          {warnings.map((warning, index) => (
                            <li key={index}>{warning}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </details>
                )}
                <div className="onboarding-binding-context">
                  <label className="onboarding-field">
                    Project name
                    <input
                      disabled={busy || refreshing}
                      required
                      maxLength={100}
                      value={binding.projectName}
                      onChange={(e) =>
                        setBinding({ ...binding, projectName: e.target.value })
                      }
                    />
                  </label>
                  <label className="onboarding-field">
                    Project ID in future records
                    <input
                      disabled={busy || refreshing}
                      required
                      pattern="[A-Za-z0-9_-]{1,40}"
                      value={binding.projectId}
                      onChange={(e) =>
                        setBinding({ ...binding, projectId: e.target.value })
                      }
                    />
                    <span className="onboarding-field-note">
                      Up to 40 letters, numbers, hyphens or underscores. Must
                      match the project field in imported records.
                    </span>
                  </label>
                </div>
                <div className="onboarding-binding-context">
                  <div className="onboarding-field">
                    Cost worksheet
                    <Select
                      label="Cost worksheet"
                      disabled={busy || refreshing}
                      value={sheet ? binding.sheet : ""}
                      choices={[
                        ...(sheet
                          ? []
                          : [{ value: "", label: "Select a worksheet" }]),
                        ...sheets.map((one) => ({
                          value: one.name,
                          label: one.name,
                        })),
                      ]}
                      onChange={(name) => {
                        const next = sheets.find((one) => one.name === name);
                        if (next) {
                          const suggested = initialBinding(next);
                          setBinding({
                            ...binding,
                            sheet: suggested.sheet,
                            headerRow: suggested.headerRow,
                            totalRow: suggested.totalRow,
                            columns: suggested.columns,
                          });
                          setAck(false);
                        }
                      }}
                    />
                  </div>
                  <label className="onboarding-field">
                    Baseline period
                    <MonthField
                      label="Baseline period"
                      disabled={busy || refreshing}
                      required
                      value={binding.period}
                      onChange={(period) => setBinding({ ...binding, period })}
                    />
                  </label>
                </div>
                <div className="onboarding-binding-row-range">
                  <label className="onboarding-field">
                    Header row
                    <input
                      disabled={busy || refreshing}
                      type="number"
                      required
                      min={1}
                      max={100}
                      value={binding.headerRow || ""}
                      onChange={(e) =>
                        setBinding({
                          ...binding,
                          headerRow: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <ArrowRight size={17} />
                  <label className="onboarding-field">
                    Total row
                    <input
                      disabled={busy || refreshing}
                      type="number"
                      required
                      min={binding.headerRow + 2}
                      max={3000}
                      value={binding.totalRow || ""}
                      onChange={(e) =>
                        setBinding({
                          ...binding,
                          totalRow: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <p>
                    Check the suggested total row. All cost rows belong before
                    it. The total itself is not a cost record.
                  </p>
                </div>
                <div className="onboarding-binding-unit">
                  <span>Amount format</span>
                  <strong>USD · Dollars</strong>
                  <p>
                    One currency per workflow. Do not continue if these amounts
                    represent thousands, cents, or another currency.
                  </p>
                </div>
                {!!previewRows.length && (
                  <div className="onboarding-preview">
                    <div className="onboarding-preview-caption">
                      <FileSpreadsheet size={13} />
                      {binding.sheet}
                      <span>First populated rows</span>
                    </div>
                    <div className="onboarding-preview-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Row</th>
                            {Array.from(
                              { length: Math.min(sheet?.maxCol ?? 1, 6) },
                              (_, i) => (
                                <th key={i}>
                                  {letter(i + 1)}{" "}
                                  <span>
                                    {cellValue(binding.headerRow, i + 1)}
                                  </span>
                                </th>
                              ),
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.map((row) => (
                            <tr key={row}>
                              <th>{row}</th>
                              {Array.from(
                                { length: Math.min(sheet?.maxCol ?? 1, 6) },
                                (_, i) => (
                                  <td key={i}>
                                    {cellValue(row, i + 1) || (
                                      <span className="onboarding-empty-cell">
                                        Empty
                                      </span>
                                    )}
                                  </td>
                                ),
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
            {step === 1 && (
              <>
                {!!repeatedHeaders.length && (
                  <div className="onboarding-mapping-warning" role="note">
                    <AlertCircle size={15} />
                    <div>
                      <strong>Some column headings repeat.</strong>
                      <p>
                        Match by column letter, not only the name.{" "}
                        {repeatedHeaders
                          .slice(0, 3)
                          .map(
                            (value) =>
                              `${value.value}: ${(header?.values ?? [])
                                .filter(
                                  (other) =>
                                    other.value.trim().toLowerCase() ===
                                    value.value.trim().toLowerCase(),
                                )
                                .map((other) => letter(other.column))
                                .join(", ")}`,
                          )
                          .join("; ")}
                        .
                      </p>
                    </div>
                  </div>
                )}
                <div className="onboarding-mapping-caption">
                  <span>Business meaning</span>
                  <span>Column in {binding.sheet}</span>
                </div>
                <div className="onboarding-column-list">
                  {fields.map((field, index) => (
                    <div key={field.key}>
                      {(index === 0 ||
                        fields[index - 1].group !== field.group) && (
                        <div className="onboarding-column-group">
                          {field.group}
                        </div>
                      )}
                      <div
                        className={`onboarding-column-row ${duplicate.some((d) => d.key === field.key) ? "has-conflict" : ""}`}
                      >
                        <label htmlFor={`binding-${field.key}`}>
                          <strong>{field.label}</strong>
                          <span>{field.help}</span>
                        </label>
                        <div>
                          <Select
                            label={field.label}
                            disabled={busy || refreshing}
                            id={`binding-${field.key}`}
                            invalid={duplicate.some((d) => d.key === field.key)}
                            value={String(binding.columns[field.key])}
                            choices={Array.from(
                              { length: columnCount },
                              (_, i) => i + 1,
                            ).map((col) => ({
                              value: String(col),
                              label: `${letter(col)} · ${
                                header?.values.find((v) => v.column === col)
                                  ?.value ||
                                cellValue(binding.headerRow, col) ||
                                "Blank / unlabeled"
                              }`,
                            }))}
                            onChange={(next) => {
                              setBinding({
                                ...binding,
                                columns: {
                                  ...binding.columns,
                                  [field.key]: Number(next),
                                },
                              });
                              setAck(false);
                            }}
                          />
                          {duplicate.some((d) => d.key === field.key) ? (
                            <span className="onboarding-map-conflict">
                              Already assigned to another meaning
                            </span>
                          ) : header?.columns[field.key] ===
                            binding.columns[field.key] ? (
                            <span className="onboarding-map-suggestion">
                              Suggested from the header
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="tend-auth-link onboarding-show-columns"
                  onClick={() => setAllColumns(!allColumns)}
                >
                  {allColumns
                    ? "Show nearby columns"
                    : "Show all supported columns (A to BH)"}
                </button>
              </>
            )}
            {step === 2 && (
              <>
                <div className="onboarding-file-strip">
                  <span className="onboarding-file-icon">
                    <FileSpreadsheet size={19} />
                  </span>
                  <div>
                    <strong>{binding.projectName}</strong>
                    <span>
                      {binding.sheet} · {binding.period} · USD
                    </span>
                  </div>
                </div>
                <dl className="onboarding-binding-summary">
                  <div>
                    <dt>Record identity</dt>
                    <dd>
                      Column {letter(binding.columns.code)} ·{" "}
                      {binding.projectId}
                    </dd>
                  </div>
                  <div>
                    <dt>Cost rows</dt>
                    <dd>
                      After row {binding.headerRow}, before row{" "}
                      {binding.totalRow}
                    </dd>
                  </div>
                  <div>
                    <dt>Forecast formula</dt>
                    <dd>
                      Preserved in column {letter(binding.columns.forecast)}
                    </dd>
                  </div>
                </dl>
                <div className="onboarding-confirm-effects">
                  <h3>What changes when you confirm</h3>
                  <p className="onboarding-confirm-definitions">
                    Budget remaining means approved budget minus forecast.
                    Unpaid invoices means invoiced to date minus paid to date.
                    Existing calculations must match these definitions.
                  </p>
                  <ul>
                    <li>
                      <Check size={15} />
                      <span>
                        Current budget, commitments, invoices, and payments
                        become the baseline. Only later records add to it.
                      </span>
                    </li>
                    <li>
                      <Check size={15} />
                      <span>
                        Blank budget-remaining, unpaid, and total cells receive
                        explicit formulas. Existing formulas are preserved.
                      </span>
                    </li>
                    <li>
                      <Check size={15} />
                      <span>
                        Previous project rules and history are archived when
                        present. Your uploaded original stays unchanged.
                      </span>
                    </li>
                  </ul>
                </div>
                <div className="onboarding-permission">
                  <ShieldCheck size={17} />
                  <p>
                    Forecasts must have valid formulas, cost codes must be
                    unique, and every meaning needs a separate column. Tend
                    checks these before saving.
                  </p>
                </div>
                <label className="onboarding-ack">
                  <input
                    disabled={busy || refreshing}
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  <span>
                    I checked the meanings, reporting period, and formula
                    additions. Use these as the approved workbook rules.
                  </span>
                </label>
              </>
            )}
            {displayError && (
              <div
                ref={errorRef}
                tabIndex={-1}
                className="onboarding-error"
                role="alert"
              >
                <AlertCircle size={16} />
                <div>
                  <span>{displayError}</span>
                  {canRefresh && (
                    <button
                      type="button"
                      className="onboarding-button onboarding-secondary onboarding-reinspect"
                      disabled={busy || refreshing}
                      onClick={() => void refreshWorkbook()}
                    >
                      {refreshing ? (
                        <>
                          <i className="t-now" aria-hidden="true" />
                          Loading latest workbook…
                        </>
                      ) : (
                        <>
                          Review latest workbook
                          <ArrowRight size={14} />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <footer className="onboarding-dialog-footer">
            <button
              type="button"
              className="onboarding-button onboarding-secondary"
              disabled={busy || refreshing}
              onClick={step === 0 ? onClose : () => go(step - 1)}
            >
              {step === 0 ? (
                "Cancel"
              ) : (
                <>
                  <ArrowLeft size={15} />
                  Back
                </>
              )}
            </button>
            <button
              className="onboarding-button onboarding-primary"
              disabled={busy || refreshing || (step === 2 && !ack)}
            >
              {busy ? (
                <>
                  <i className="t-now" aria-hidden="true" />
                  Confirming workbook…
                </>
              ) : step < 2 ? (
                <>
                  Continue
                  <ArrowRight size={15} />
                </>
              ) : (
                <>
                  <Check size={15} />
                  Confirm and use this workbook
                </>
              )}
            </button>
          </footer>
        </form>
      )}
    </OnboardingDialog>
  );
}
