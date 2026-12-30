import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ShieldCheck,
  UserRound,
  AlertCircle,
  ChevronDown,
} from "lucide-react";
import { AgentAvatar } from "../ui/AgentAvatar";
import { OnboardingDialog } from "./OnboardingDialog";
import "./onboarding.css";
import "./setup-studio.css";

export type GuidedSetupProps = {
  projectName: string;
  period: string;
  owner: string;
  confirmed?: boolean;
  fictional?: boolean;
  customForecast?: boolean;
  costCodes?: { code: string; name: string }[];
  busy: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (owner: string) => Promise<boolean>;
};

export function GuidedSetup({
  projectName,
  period,
  owner,
  confirmed = false,
  fictional = true,
  customForecast = false,
  costCodes = [],
  busy,
  error: requestError = "",
  onClose,
  onConfirm,
}: GuidedSetupProps) {
  const [step, setStep] = useState(confirmed ? 1 : 0);
  const [name, setName] = useState(owner);
  const [error, setError] = useState("");
  const [failedSave, setFailedSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const ownerInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLDivElement>(null);
  const ownerHelpId = useId();
  const headingId = useId();
  const pending = busy || saving;
  const displayError = (failedSave && requestError) || error;
  const validName = !!name.trim() && name.trim().length <= 80;
  const periodDate = /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
    ? new Date(period + "-01T12:00:00")
    : null;
  const periodName = periodDate
    ? periodDate.toLocaleDateString("en-US", { month: "long", year: "numeric" })
    : period;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    (step === 1 ? ownerInput.current : heading.current)?.focus({
      preventScroll: true,
    });
  }, [step]);
  useEffect(() => {
    if (displayError && !pending) {
      errorMessage.current?.focus({ preventScroll: true });
      errorMessage.current?.scrollIntoView({ block: "nearest" });
    }
  }, [displayError, pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || inFlight.current) return;
    if (step === 0) {
      setError("");
      setFailedSave(false);
      setStep(1);
      return;
    }
    setError("");
    setFailedSave(false);
    if (!validName) {
      setError("Use a report-owner name between 1 and 80 characters.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const saved = await onConfirm(name.trim());
      if (!saved && mounted.current) {
        setFailedSave(true);
        setError(
          "The rules could not be saved. Your previous rules are unchanged. Try again.",
        );
      }
    } catch (cause) {
      if (mounted.current) {
        setFailedSave(true);
        setError(
          cause instanceof Error
            ? cause.message
            : "The rules could not be saved. Your previous rules are unchanged. Try again.",
        );
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <OnboardingDialog
      title={
        confirmed ? "Workbook responsibility" : "Set up your monthly review"
      }
      onClose={onClose}
      busy={pending}
      className="onboarding-setup-dialog setup-studio"
    >
      <form
        className="setup-studio-layout"
        onSubmit={submit}
        aria-busy={pending}
      >
        <aside
          className="setup-studio-rail"
          aria-label="Workbook and setup progress"
        >
          <div className="setup-studio-workbook">
            <div className="setup-studio-workbook-copy">
              <span className="setup-studio-object-label">
                Monthly cost workbook
              </span>
              <strong title={projectName}>{projectName}</strong>
              <span className="setup-studio-period">{periodName} · USD</span>
              <span className="setup-studio-provenance">
                {fictional ? "Made-up numbers" : "Your workbook"}
              </span>
            </div>
          </div>
          <ol className="setup-studio-steps" aria-label="Setup progress">
            <li aria-current={step === 0 ? "step" : undefined}>
              <span className="setup-studio-step-mark" aria-hidden="true">
                {step === 1 ? <Check size={13} /> : "1"}
              </span>
              <span>
                <strong>Confirm the rules</strong>
                <small>What the numbers mean</small>
              </span>
            </li>
            <li aria-current={step === 1 ? "step" : undefined}>
              <span className="setup-studio-step-mark" aria-hidden="true">
                2
              </span>
              <span>
                <strong>Assign responsibility</strong>
                <small>Who reviews the work</small>
              </span>
            </li>
          </ol>
          <p className="setup-studio-save-note">
            {confirmed
              ? "Changes to this setup are saved only when you confirm."
              : "Nothing is saved until you confirm these rules."}
          </p>
        </aside>
        <section className="setup-studio-main" aria-labelledby={headingId}>
          <div className="setup-studio-content">
            <header className="setup-studio-heading">
              <h2 id={headingId} ref={heading} tabIndex={-1}>
                {step === 0
                  ? "Check the workbook rules"
                  : "Assign the monthly review"}
              </h2>
              <p>
                {step === 0
                  ? "Make sure these definitions describe your workbook. Fin will carry them into the next month."
                  : "You remain accountable. Fin prepares changes and keeps the context for your next review."}
              </p>
            </header>
            {step === 0 ? (
              <>
                <div className="setup-studio-forecast">
                  <span className="setup-studio-rule-label">Forecast</span>
                  {customForecast ? (
                    <p>
                      Keep the forecast formulas in your confirmed workbook.
                      Review those cells before approving a report.
                    </p>
                  ) : (
                    <p>
                      <strong>Greater of commitments or invoices</strong>
                      <span>plus uncommitted cost to complete.</span>
                    </p>
                  )}
                </div>
                <dl className="setup-studio-rules">
                  <div>
                    <dt>Payments</dt>
                    <dd>Settle invoices. A payment is not another cost.</dd>
                  </div>
                  <div>
                    <dt>Uncertain records</dt>
                    <dd>
                      Missing costs, unknown mappings, and unapproved changes
                      stay out of approved totals.
                    </dd>
                  </div>
                  <div>
                    <dt>New periods</dt>
                    <dd>
                      Duplicates are ignored. A correction needs a higher
                      revision number. Approved reports stay as they were.
                    </dd>
                  </div>
                </dl>
                {!!costCodes.length && (
                  <details className="setup-studio-details">
                    <summary>
                      <span>
                        Cost codes in this workbook <b>{costCodes.length}</b>
                      </span>
                      <ChevronDown size={15} aria-hidden="true" />
                    </summary>
                    <ul className="setup-studio-cost-codes">
                      {costCodes.map((line) => (
                        <li key={line.code}>
                          <code>{line.code}</code>
                          <span>{line.name}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            ) : (
              <>
                <label className="setup-studio-owner">
                  <span>
                    <UserRound size={14} />
                    Accountable human
                  </span>
                  <input
                    ref={ownerInput}
                    aria-label="Accountable human"
                    value={name}
                    required
                    maxLength={80}
                    aria-invalid={name.trim().length > 80}
                    aria-describedby={ownerHelpId}
                    onChange={(event) => {
                      setName(event.target.value);
                      setError("");
                      setFailedSave(false);
                    }}
                    placeholder="Your name"
                    disabled={pending}
                  />
                  <small id={ownerHelpId}>
                    {name.trim().length > 80
                      ? "Use 80 characters or fewer for the name on your reports."
                      : "This name appears on the approved report."}
                  </small>
                </label>
                <div className="setup-studio-assignment">
                  <div className="setup-studio-assignment-heading">
                    <span className="setup-studio-fin" aria-hidden="true">
                      <AgentAvatar agent="fin" size={28} />
                    </span>
                    <div>
                      <strong>Fin</strong>
                      <span>Assisting agent · Read-only sources</span>
                    </div>
                  </div>
                  <p>Maintain {projectName}’s monthly cost review.</p>
                  <ul>
                    <li>
                      <Check size={14} />
                      Remember your approved definitions.
                    </li>
                    <li>
                      <Check size={14} />
                      Propose updates with their sources.
                    </li>
                    <li>
                      <Check size={14} />
                      Carry unanswered questions forward.
                    </li>
                  </ul>
                </div>
                <div className="setup-studio-permissions">
                  <ShieldCheck size={16} />
                  <p>
                    Fin cannot approve reports, move money, contact anyone, or
                    write to external systems. You decide what changes.
                  </p>
                </div>
                <details className="setup-studio-details">
                  <summary>
                    <span>When analysis uses OpenAI</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </summary>
                  <p>
                    What an agent reads is sent to the model only when you ask a
                    question, and is kept there as the provider’s own terms say.
                    The arithmetic is always done here.
                  </p>
                </details>
              </>
            )}
            {displayError && (
              <div
                className="setup-studio-error"
                role="alert"
                tabIndex={-1}
                ref={errorMessage}
              >
                <AlertCircle size={16} />
                <span>{displayError}</span>
              </div>
            )}
          </div>
          <footer className="setup-studio-actions">
            <button
              type="button"
              className="setup-studio-button setup-studio-secondary"
              disabled={pending}
              onClick={
                step === 0
                  ? onClose
                  : () => {
                      setError("");
                      setFailedSave(false);
                      setStep(0);
                    }
              }
            >
              {step === 0 ? (
                "Explore first"
              ) : (
                <>
                  <ArrowLeft size={15} />
                  Back
                </>
              )}
            </button>
            <button
              type="submit"
              className="setup-studio-button setup-studio-primary"
              disabled={pending || (step === 1 && !validName)}
            >
              {pending ? (
                <>
                  <i className="t-now" aria-hidden="true" />
                  Saving rules…
                </>
              ) : step === 0 ? (
                <>
                  Continue
                  <ArrowRight size={15} />
                </>
              ) : (
                <>
                  <Check size={15} />
                  {confirmed ? "Update responsibility" : "Confirm these rules"}
                </>
              )}
            </button>
          </footer>
        </section>
      </form>
    </OnboardingDialog>
  );
}
