"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  LockKeyhole,
} from "lucide-react";
import { BrandMark } from "../ui/Brand";
import { AuthShowcase } from "./AuthShowcase";
import "./auth.css";

export type AuthMode = "sign-in" | "sign-up" | "forgot" | "reset";

export const AUTH_PATHS: Record<AuthMode, string> = {
  "sign-in": "/sign-in",
  "sign-up": "/sign-up",
  forgot: "/forgot-password",
  reset: "/reset-password",
};

export function authModeFromPath(pathname: string): AuthMode | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const found = (Object.keys(AUTH_PATHS) as AuthMode[]).find(
    (mode) => AUTH_PATHS[mode] === path,
  );
  return found ?? null;
}

export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 128;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Field = "name" | "email" | "password";
type Problem = { text: string; action?: { label: string; mode: AuthMode } };

async function post(path: string, body: object) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("/api/auth/" + path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    const wait = Number(response.headers.get("X-Retry-After"));
    return {
      ok: response.ok,
      status: response.status,
      data,
      retryAfter: Number.isFinite(wait) && wait > 0 ? wait : null,
    };
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error(
        "Tend is taking too long to answer. Check your connection and try again.",
        { cause: error },
      );
    throw new Error(
      "Tend couldn't be reached. Check that it's running, then try again.",
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
}

/** Better Auth's messages, rewritten for people. */
function problemFor(
  mode: AuthMode,
  result: {
    status: number;
    data: { code?: string; message?: string } | null;
    retryAfter?: number | null;
  },
): Problem {
  const code = result.data?.code ?? "";
  if (result.status === 429) {
    const wait = result.retryAfter;
    return {
      text: wait
        ? `Too many attempts in a short time. Try again in ${wait} second${wait === 1 ? "" : "s"}.`
        : "Too many attempts in a short time. Wait a minute, then try again.",
    };
  }
  if (code.startsWith("USER_ALREADY_EXISTS"))
    return {
      text: "An account with this email already exists.",
      action: { label: "Sign in instead", mode: "sign-in" },
    };
  if (code === "INVALID_EMAIL_OR_PASSWORD")
    return {
      text: "That email and password don't match an account. Check both and try again.",
    };
  if (code === "PASSWORD_TOO_SHORT")
    return { text: `Use at least ${MIN_PASSWORD} characters.` };
  if (code === "INVALID_EMAIL") return { text: "Enter a valid email address." };
  if (code === "INVALID_TOKEN")
    return {
      text: "This reset link has expired or was already used.",
      action: { label: "Get a new link", mode: "forgot" },
    };
  if (code === "RESET_PASSWORD_DISABLED")
    return {
      text: "Tend can't send email yet, so it can't reset your password.",
    };
  if (mode === "sign-up")
    return {
      text: "Your account couldn't be created. Try again in a moment.",
    };
  return { text: "Something went wrong. Try again in a moment." };
}

const COPY: Record<
  AuthMode,
  { title: string; lede: string; submit: string; busy: string }
> = {
  "sign-in": {
    title: "Welcome back",
    lede: "Sign in to pick up where you left off.",
    submit: "Sign in",
    busy: "Signing in…",
  },
  "sign-up": {
    title: "Create your workspace",
    lede: "A private home for your workbooks. Fin and Rey check the numbers, and nothing changes without your approval.",
    submit: "Create account",
    busy: "Creating your workspace…",
  },
  forgot: {
    title: "Reset your password",
    lede: "Enter the email you signed up with and we'll send you a link to choose a new one.",
    submit: "Send reset link",
    busy: "Sending…",
  },
  reset: {
    title: "Choose a new password",
    lede: "You'll be signed out everywhere else once it's saved.",
    submit: "Save new password",
    busy: "Saving…",
  },
};

export type AuthScreenProps = {
  mode: AuthMode;
  onMode: (mode: AuthMode) => void;
  /** Called after Better Auth accepted the credentials. Resolves when the
   *  workspace is ready, or throws a message to show on the form. */
  onAuthenticated: (kind: "sign-in" | "sign-up") => Promise<void>;
  /** Called after a password reset; every session has been signed out. */
  onPasswordReset: () => void;
  /** Opens the fictional sample. Omitted when the visitor is already in it. */
  onSample?: () => void;
  sampleBusy?: boolean;
  /** The visitor is in the sample and chose to make a real account. */
  fromSample?: boolean;
  onBack?: () => void;
  notice?: string;
  connectionError?: string;
  onRetry?: () => void;
  resetToken?: string | null;
  resetError?: string | null;
};

export function AuthScreen({
  mode,
  onMode,
  onAuthenticated,
  onPasswordReset,
  onSample,
  sampleBusy = false,
  fromSample = false,
  onBack,
  notice = "",
  connectionError = "",
  onRetry,
  resetToken = null,
  resetError = null,
}: AuthScreenProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // A copy on somebody's own computer may have no way to send email.
  const [emailed, setEmailed] = useState(true);
  // A notice ("You're signed out") is news until the next attempt.
  const [noticeRead, setNoticeRead] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const ids = {
    name: useId(),
    email: useId(),
    password: useId(),
    passwordNote: useId(),
    title: useId(),
  };
  const copy = COPY[mode];
  const expired = mode === "reset" && (!!resetError || !resetToken);
  const locked = busy || sampleBusy;

  // Each mode starts clean, but the email carries across so switching from
  // "account exists" to sign in, or to reset, doesn't mean typing it again.
  useLayoutEffect(() => {
    setPassword("");
    setReveal(false);
    setAttempted(false);
    setProblem(null);
    setSentTo(null);
    setCapsLock(false);
    setNoticeRead(false);
  }, [mode]);
  useEffect(() => {
    const first = formRef.current?.querySelector<HTMLInputElement>(
      "input:not([type=hidden]):not(:disabled)",
    );
    // Wait for the entrance to settle so mobile keyboards don't jump.
    const frame = requestAnimationFrame(() => {
      if (!first) return;
      // Arriving at sign in with the email already filled (from "account
      // exists" or a reset), the password is what's left to type.
      if (mode === "sign-in" && EMAIL.test(email.trim()))
        formRef.current
          ?.querySelector<HTMLInputElement>("input[type=password]")
          ?.focus();
      else first.focus();
    });
    return () => cancelAnimationFrame(frame);
    // Focus follows the mode only.
  }, [mode, sentTo]);
  useLayoutEffect(() => {
    if (problem) alertRef.current?.focus();
  }, [problem]);

  const needsName = mode === "sign-up";
  const needsEmail = mode !== "reset";
  const needsPassword = mode !== "forgot";
  const newPassword = mode === "sign-up" || mode === "reset";
  const errors: Partial<Record<Field, string>> = {};
  if (needsName && !name.trim()) errors.name = "Enter your name.";
  if (needsEmail) {
    if (!email.trim()) errors.email = "Enter your email address.";
    else if (!EMAIL.test(email.trim()))
      errors.email = "That doesn't look like an email address.";
  }
  if (needsPassword) {
    if (!password) errors.password = "Enter your password.";
    else if (newPassword && password.length < MIN_PASSWORD)
      errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  }
  const lengthMet = password.length >= MIN_PASSWORD;
  // A new password that is too short turns its rule red rather than adding
  // a second line that says the same thing.
  const ruleFailed =
    attempted && newPassword && !!password && password.length < MIN_PASSWORD;
  const shown = (field: Field) =>
    attempted && !(field === "password" && ruleFailed)
      ? errors[field]
      : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    setAttempted(true);
    setProblem(null);
    setNoticeRead(true);
    const invalid = (["name", "email", "password"] as Field[]).find(
      (field) => errors[field],
    );
    if (invalid) {
      document.getElementById(ids[invalid])?.focus();
      return;
    }
    setBusy(true);
    try {
      const address = email.trim();
      if (mode === "forgot") {
        const result = await post("request-password-reset", {
          email: address,
          redirectTo: location.origin + AUTH_PATHS.reset,
        });
        if (!result.ok) return setProblem(problemFor(mode, result));
        setEmailed(
          await fetch("/api/health")
            .then((r) => r.json())
            .then(
              (now: { email?: boolean }) => now.email !== false,
              () => true,
            ),
        );
        setSentTo(address);
        return;
      }
      if (mode === "reset") {
        const result = await post("reset-password", {
          newPassword: password,
          token: resetToken,
        });
        if (!result.ok) return setProblem(problemFor(mode, result));
        setPassword("");
        onPasswordReset();
        return;
      }
      const query = new URLSearchParams(location.search);
      const flow = query.has("sig") ? { oauth_query: query.toString() } : {};
      const result = await post(
        mode === "sign-up" ? "sign-up/email" : "sign-in/email",
        mode === "sign-up"
          ? { name: name.trim(), email: address, password, ...flow }
          : { email: address, password, ...flow },
      );
      if (!result.ok) {
        const next = problemFor(mode, result);
        setProblem(next);
        if (result.data?.code === "INVALID_EMAIL_OR_PASSWORD") {
          // The message above says what happened; an empty-field warning
          // under the cleared password would only repeat it.
          setPassword("");
          setAttempted(false);
        }
        return;
      }
      setPassword("");
      if (flow.oauth_query && result.data?.redirect && result.data.url) {
        location.assign(result.data.url);
        return;
      }
      await onAuthenticated(mode === "sign-up" ? "sign-up" : "sign-in");
    } catch (error) {
      setProblem({
        text:
          error instanceof Error
            ? error.message
            : "Something went wrong. Try again in a moment.",
      });
    } finally {
      setBusy(false);
    }
  }

  const caps = (event: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(event.getModifierState?.("CapsLock") ?? false);
  const switchTo = (next: AuthMode) => {
    if (!locked) onMode(next);
  };

  return (
    <div className="tend-sign">
      <div className="tend-sign-main">
        <header className="tend-sign-top">
          {onBack ? (
            <button
              type="button"
              className="tend-sign-back"
              onClick={onBack}
              disabled={locked}
            >
              <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
              Back to the sample
            </button>
          ) : (
            <a className="tend-sign-brand" href="/" aria-label="Tend home">
              <span className="tend-sign-brand-mark">
                <BrandMark size={22} />
              </span>
              Tend
            </a>
          )}
        </header>

        <main className="tend-sign-body" aria-labelledby={ids.title}>
          <div className="tend-sign-panel" key={mode + (sentTo ? ":sent" : "")}>
            {(mode === "forgot" || mode === "reset") && !onBack && (
              <button
                type="button"
                className="tend-sign-inline-back"
                onClick={() => switchTo("sign-in")}
                disabled={locked}
              >
                <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                Sign in
              </button>
            )}
            <h1 id={ids.title} className="tend-sign-title">
              {sentTo
                ? emailed
                  ? "Check your email"
                  : "Your reset link is ready"
                : expired
                  ? "This link has expired"
                  : copy.title}
            </h1>
            <p className="tend-sign-lede">
              {sentTo && emailed ? (
                <>
                  If there's an account for <strong>{sentTo}</strong>, we've
                  sent it a link to choose a new password. It works for 30
                  minutes. If it doesn't come, look in your spam folder.
                </>
              ) : sentTo ? (
                <>
                  If an account uses <strong>{sentTo}</strong>, its reset link
                  is ready. This copy of Tend can't send email, so the link is
                  printed in the terminal running the Tend server. It works for
                  30 minutes.
                </>
              ) : expired ? (
                "Reset links work once and last 30 minutes. Ask for a new one and use it right away."
              ) : (
                copy.lede
              )}
            </p>

            {connectionError && (
              <Banner tone="danger">
                <span>{connectionError}</span>
                {onRetry && (
                  <button
                    type="button"
                    className="tend-sign-banner-action"
                    onClick={onRetry}
                  >
                    Try again
                  </button>
                )}
              </Banner>
            )}
            {notice && !noticeRead && !connectionError && (
              <Banner tone="ok">
                <span>{notice}</span>
              </Banner>
            )}
            {fromSample && mode === "sign-up" && (
              <p className="tend-sign-aside">
                Your sample stays as it is. Nothing from it is copied into the
                new account.
              </p>
            )}

            {sentTo ? (
              <div className="tend-sign-actions">
                <button
                  type="button"
                  className="tend-sign-primary"
                  onClick={() => switchTo("sign-in")}
                >
                  Back to sign in
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="tend-sign-link"
                  onClick={() => setSentTo(null)}
                >
                  Use a different email
                </button>
              </div>
            ) : expired ? (
              <div className="tend-sign-actions">
                <button
                  type="button"
                  className="tend-sign-primary"
                  onClick={() => switchTo("forgot")}
                >
                  Get a new link
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <form
                ref={formRef}
                className="tend-sign-form"
                onSubmit={submit}
                noValidate
                aria-busy={busy}
              >
                {needsName && (
                  <FieldShell
                    id={ids.name}
                    label="Full name"
                    error={shown("name")}
                  >
                    <input
                      id={ids.name}
                      name="name"
                      autoComplete="name"
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={locked}
                      aria-invalid={!!shown("name")}
                      aria-describedby={
                        shown("name") ? ids.name + "-error" : undefined
                      }
                    />
                  </FieldShell>
                )}
                {needsEmail && (
                  <FieldShell
                    id={ids.email}
                    label="Email"
                    error={shown("email")}
                  >
                    <input
                      id={ids.email}
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete={mode === "sign-in" ? "username" : "email"}
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={locked}
                      aria-invalid={!!shown("email")}
                      aria-describedby={
                        shown("email") ? ids.email + "-error" : undefined
                      }
                    />
                  </FieldShell>
                )}
                {needsPassword && (
                  <FieldShell
                    id={ids.password}
                    label={mode === "reset" ? "New password" : "Password"}
                    error={shown("password")}
                    invalid={ruleFailed}
                    aside={
                      mode === "sign-in" ? (
                        <button
                          type="button"
                          className="tend-sign-link tend-sign-link-quiet"
                          onClick={() => switchTo("forgot")}
                          disabled={locked}
                        >
                          Forgot password?
                        </button>
                      ) : undefined
                    }
                  >
                    <div className="tend-sign-password">
                      <input
                        id={ids.password}
                        name={newPassword ? "new-password" : "password"}
                        type={reveal ? "text" : "password"}
                        autoComplete={
                          newPassword ? "new-password" : "current-password"
                        }
                        maxLength={MAX_PASSWORD}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onKeyDown={caps}
                        onKeyUp={caps}
                        onBlur={() => setCapsLock(false)}
                        disabled={locked}
                        aria-invalid={!!shown("password") || ruleFailed}
                        aria-describedby={
                          [
                            shown("password") ? ids.password + "-error" : "",
                            newPassword ? ids.passwordNote : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                      />
                      <button
                        type="button"
                        className="tend-sign-reveal"
                        aria-label={reveal ? "Hide password" : "Show password"}
                        aria-pressed={reveal}
                        aria-controls={ids.password}
                        onClick={() => setReveal(!reveal)}
                        disabled={locked}
                      >
                        {reveal ? (
                          <EyeOff size={17} strokeWidth={1.6} />
                        ) : (
                          <Eye size={17} strokeWidth={1.6} />
                        )}
                      </button>
                    </div>
                    {newPassword && (
                      <p
                        id={ids.passwordNote}
                        className="tend-sign-rule"
                        data-met={lengthMet || undefined}
                        data-failed={ruleFailed || undefined}
                      >
                        <span className="tend-sign-rule-dot" aria-hidden="true">
                          {lengthMet && <Check size={11} strokeWidth={2.5} />}
                        </span>
                        At least {MIN_PASSWORD} characters. A short phrase is
                        easy to remember.
                      </p>
                    )}
                    {capsLock && (
                      <p className="tend-sign-caps" role="status">
                        Caps Lock is on.
                      </p>
                    )}
                  </FieldShell>
                )}

                {problem && (
                  <div
                    ref={alertRef}
                    className="tend-sign-alert"
                    role="alert"
                    tabIndex={-1}
                  >
                    <AlertCircle
                      size={17}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>
                      {problem.text}
                      {problem.action && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="tend-sign-link"
                            onClick={() => switchTo(problem.action!.mode)}
                          >
                            {problem.action.label}
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  className="tend-sign-primary"
                  disabled={locked}
                >
                  {busy ? (
                    <>
                      <i className="t-now" aria-hidden="true" />
                      {copy.busy}
                    </>
                  ) : (
                    copy.submit
                  )}
                </button>
              </form>
            )}

            {(mode === "sign-in" || mode === "sign-up") && (
              <p className="tend-sign-switch">
                {mode === "sign-in"
                  ? "New to Tend?"
                  : "Already have an account?"}{" "}
                <button
                  type="button"
                  className="tend-sign-link"
                  onClick={() =>
                    switchTo(mode === "sign-in" ? "sign-up" : "sign-in")
                  }
                  disabled={locked}
                >
                  {mode === "sign-in" ? "Create an account" : "Sign in"}
                </button>
              </p>
            )}

            {onSample && (mode === "sign-in" || mode === "sign-up") && (
              <div className="tend-sign-sample">
                <span className="tend-sign-or" aria-hidden="true">
                  or
                </span>
                <button
                  type="button"
                  className="tend-sign-secondary"
                  onClick={onSample}
                  disabled={locked}
                  aria-describedby={ids.title + "-sample"}
                >
                  {sampleBusy ? (
                    <>
                      <i className="t-now" aria-hidden="true" />
                      Opening the sample…
                    </>
                  ) : (
                    "Explore a sample workbook"
                  )}
                </button>
                <p id={ids.title + "-sample"} className="tend-sign-sample-note">
                  Made-up numbers, no account needed.
                </p>
              </div>
            )}
          </div>
        </main>

        <footer className="tend-sign-foot">
          <details className="tend-sign-data">
            <summary>
              <LockKeyhole size={13} strokeWidth={1.75} aria-hidden="true" />
              How Tend handles your data
            </summary>
            <p>
              Your workbooks, original files and approvals are saved in this
              Tend workspace and belong to your account. When a model is
              connected, Fin and Rey send the cells they need to OpenAI to check
              your work, including the automatic check after a workbook changes.
              Nothing in your sheet changes until you approve it.{" "}
              <a href="/privacy" className="tend-sign-link">
                What Tend keeps, and who sees it
              </a>
            </p>
          </details>
        </footer>
      </div>
      <AuthShowcase />
    </div>
  );
}

function FieldShell({
  id,
  label,
  error,
  invalid = false,
  aside,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  invalid?: boolean;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className="tend-sign-field"
      data-invalid={error || invalid ? true : undefined}
    >
      <div className="tend-sign-label-row">
        <label htmlFor={id}>{label}</label>
      </div>
      {children}
      {/* Drawn beside the label, but after the input in tab order, so Tab
          goes from the email straight to the password. */}
      {aside && <div className="tend-sign-field-aside">{aside}</div>}
      {error && (
        <p id={id + "-error"} className="tend-sign-error">
          {error}
        </p>
      )}
    </div>
  );
}

function Banner({
  tone,
  children,
}: {
  tone: "ok" | "danger";
  children: ReactNode;
}) {
  return (
    <div
      className="tend-sign-banner"
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
    >
      {tone === "ok" ? (
        <CheckCircle2 size={17} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <AlertCircle size={17} strokeWidth={1.75} aria-hidden="true" />
      )}
      {children}
    </div>
  );
}
