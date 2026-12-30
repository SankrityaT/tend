"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AUTH_PATHS,
  AuthScreen,
  authModeFromPath,
  type AuthMode,
} from "./auth/AuthScreen";
import { BrandMark } from "./ui/Brand";
import { goTo, place, PUT_OUT, settle } from "./place";
import { invited, JoinScreen, joinToken, useInvitation } from "./JoinScreen";
import { whose } from "./role";
import "./onboarding/onboarding.css";

type Session = {
  user: { id: string; name: string; email: string | null };
  sample: boolean;
  test?: boolean;
  /** The workspaces of other people this one was let into. */
  workspaces?: { id: string; owner: string | null; book: string | null }[];
};
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context);
/** What stands for the owner where the agents have a face. */
export const useInitial = () =>
  (useSession()?.user.name ?? "You").trim().slice(0, 1).toUpperCase() || "Y";

type Intent = "create" | "import";
function setEntryIntent(intent: Intent | null) {
  try {
    if (intent) sessionStorage.setItem("tend:entry-intent", intent);
    else sessionStorage.removeItem("tend:entry-intent");
  } catch {
    /* The workspace can still open if browser storage is unavailable. */
  }
}
/** Someone has signed in on this browser before: open on sign in, not sign up. */
function returning() {
  try {
    return localStorage.getItem("tend:returning") === "1";
  } catch {
    return false;
  }
}
function rememberReturning() {
  try {
    localStorage.setItem("tend:returning", "1");
  } catch {
    /* Only decides which form opens first. */
  }
}
/** The workspace deep link to keep across sign in, if there is one. */
function keptHash() {
  return ["", "#", "#home"].includes(location.hash) ? "" : location.hash;
}
function showPath(mode: AuthMode, push: boolean) {
  const search =
    mode === "reset" || new URLSearchParams(location.search).has("sig")
      ? location.search
      : "";
  const url = AUTH_PATHS[mode] + search + keptHash();
  if (location.pathname + location.search + location.hash === url) return;
  history[push ? "pushState" : "replaceState"](null, "", url);
}
function leaveAuthPath() {
  if (authModeFromPath(location.pathname))
    history.replaceState(null, "", "/" + keptHash());
}

async function sessionRequest(path: string, init?: RequestInit) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await fetch(path, {
      credentials: "same-origin",
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error(
        "Tend is taking too long to answer. Check your connection and try again. Your saved work is unchanged.",
        { cause: error },
      );
    throw new Error(
      "Tend couldn't be reached. Check that it's running, then try again. Your saved work is unchanged.",
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function SessionGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sampleBusy, setSampleBusy] = useState(false);
  // Signed out, the page is always a sign-in form of some kind. In the
  // sample, it only appears when the visitor asks for a real account.
  const [mode, setMode] = useState<AuthMode | null>(null);
  const intent = useRef<Intent | null>(null);
  const reset = useRef<{ token: string | null; error: string | null }>({
    token: null,
    error: null,
  });

  // A link somebody was sent waits in the address through signing in.
  const [joining, setJoining] = useState<string | null>(() =>
    typeof location === "undefined" ? null : joinToken(),
  );
  const invitation = useInvitation(joining);
  useEffect(() => {
    const look = () => {
      const token = joinToken();
      if (token) setJoining(token);
    };
    look();
    window.addEventListener("hashchange", look);
    return () => window.removeEventListener("hashchange", look);
  }, []);
  // Taken out of a workspace while it was open.
  const [out, setOut] = useState<string | null>(null);
  const known = useRef<Session | null>(null);
  known.current = session;
  useEffect(() => {
    const say = () =>
      setOut(
        whose(
          known.current?.workspaces?.find((one) => one.id === place())?.owner,
        ),
      );
    window.addEventListener(PUT_OUT, say);
    return () => window.removeEventListener(PUT_OUT, say);
  }, []);

  async function refresh() {
    const response = await sessionRequest("/api/me");
    if (!response.ok)
      throw new Error(
        "Tend couldn't check your session. Your saved work has not changed.",
      );
    const value = (await response.json()) as Session | null;
    // Settled before anything is opened: the last tab's place may be
    // somebody else's, or one they are not in any more.
    if (value) settle(value.workspaces ?? []);
    return value;
  }
  function readReset() {
    const params = new URLSearchParams(location.search);
    reset.current = { token: params.get("token"), error: params.get("error") };
  }
  /** Which form a signed-out visitor sees at the current address. */
  function signedOutMode(): AuthMode {
    const fromPath = authModeFromPath(location.pathname);
    if (fromPath) return fromPath;
    return returning() ? "sign-in" : "sign-up";
  }
  function open(next: Session | null) {
    try {
      if (sessionStorage.getItem("tend:signed-out") === "1") {
        sessionStorage.removeItem("tend:signed-out");
        if (!next) setNotice("You're signed out.");
      }
    } catch {
      /* The note is a courtesy. */
    }
    const fromPath = authModeFromPath(location.pathname);
    if (fromPath === "reset") {
      // A reset link works whether or not someone is signed in here.
      readReset();
      setMode("reset");
    } else if (
      !next ||
      (fromPath === "sign-in" &&
        new URLSearchParams(location.search).has("sig"))
    ) {
      const initial = signedOutMode();
      setMode(initial);
      showPath(initial, false);
    } else if (next.sample && joinToken()) {
      setMode("sign-up");
    } else {
      setMode(null);
      leaveAuthPath();
    }
    setSession(next);
  }

  useEffect(() => {
    let active = true;
    refresh()
      .then((next) => {
        if (active) open(next);
      })
      .catch((e: Error) => {
        if (!active) return;
        setError(e.message);
        const initial = signedOutMode();
        setMode(initial);
        showPath(initial, false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // Runs once on load.
  }, []);

  // Back and forward move between the forms like ordinary pages.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => {
    const pop = () => {
      const fromPath = authModeFromPath(location.pathname);
      const current = sessionRef.current;
      if (fromPath === "reset") readReset();
      if (!current) setMode(fromPath ?? signedOutMode());
      else if (current.sample) setMode(fromPath);
      else if (fromPath !== "reset") {
        setMode(null);
        leaveAuthPath();
      }
      setNotice("");
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);

  // The sample asks for a real account through this event.
  useEffect(() => {
    const ask = (event: Event) => {
      const wanted =
        event instanceof CustomEvent &&
        ["create", "import"].includes(event.detail?.intent)
          ? (event.detail.intent as Intent)
          : null;
      intent.current = wanted;
      setNotice("");
      setError("");
      setMode("sign-up");
      showPath("sign-up", true);
    };
    window.addEventListener("tend:auth", ask);
    return () => window.removeEventListener("tend:auth", ask);
  }, []);

  function changeMode(next: AuthMode) {
    setNotice("");
    setError("");
    setMode(next);
    showPath(next, true);
  }

  async function authenticated(kind: "sign-in" | "sign-up") {
    rememberReturning();
    // A new account opens straight into an empty workbook. Signing in never
    // creates one: it would replace the workbook already there.
    // Somebody who came for a workbook that is there already isn't given one.
    if (joining) setEntryIntent(null);
    else if (kind === "sign-up") setEntryIntent(intent.current ?? "create");
    else setEntryIntent(intent.current === "import" ? "import" : null);
    intent.current = null;
    const next = await refresh();
    if (!next)
      throw new Error(
        "You're signed in, but the session didn't stick. Check that this browser allows cookies for this site, then try again.",
      );
    leaveAuthPath();
    setNotice("");
    setError("");
    setMode(null);
    setSession(next);
  }

  async function passwordReset() {
    // Every session was signed out by the reset, including this one.
    reset.current = { token: null, error: null };
    const next = await refresh().catch(() => null);
    setSession(next);
    setMode("sign-in");
    showPath("sign-in", false);
    setNotice("Password updated. Sign in with your new password.");
  }

  async function openSample() {
    if (sampleBusy) return;
    setSampleBusy(true);
    setError("");
    try {
      const response = await sessionRequest("/api/auth/sign-in/anonymous", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      // Read the body either way: an unread response holds its connection.
      await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          "The sample couldn't be opened. Try again in a moment.",
        );
      const next = await refresh();
      if (!next) throw new Error("The sample couldn't be opened.");
      setEntryIntent(null);
      leaveAuthPath();
      setMode(null);
      setSession(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSampleBusy(false);
    }
  }

  async function retry() {
    setError("");
    setLoading(true);
    try {
      open(await refresh());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  if (loading)
    return (
      <div className="tend-sign-loading" role="status" aria-live="polite">
        <div>
          <span className="tend-sign-brand-mark" aria-hidden="true">
            <BrandMark size={22} />
          </span>
          Opening Tend…
        </div>
      </div>
    );

  if (out)
    return (
      <div className="tend-sign tend-join">
        <div className="tend-sign-main">
          <main className="tend-sign-body">
            <div className="tend-sign-panel" role="alert">
              <h1 className="tend-sign-title">You’re not in {out} any more</h1>
              <p className="tend-sign-lede">
                Its owner closed it to you. Nothing you typed since then was
                saved there. To go back, ask them for a new link.
              </p>
              <div className="tend-join-actions">
                <button
                  type="button"
                  className="tend-sign-primary"
                  onClick={() => goTo(null)}
                >
                  Go to my own workspace
                </button>
              </div>
            </div>
          </main>
        </div>
      </div>
    );

  // The sample belongs to nobody, so it can't be let in anywhere.
  if (joining && session && !session.sample && mode !== "reset")
    return (
      <JoinScreen
        token={joining}
        invitation={invitation.found}
        error={invitation.error}
        onRetry={invitation.lost ? invitation.retry : undefined}
        onOther={() =>
          // The link is in the address, and still there after a reload.
          void sessionRequest("/api/auth/sign-out", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          })
            .then(() => location.reload())
            .catch((e: Error) => setError(e.message))
        }
        onJoined={goTo}
        onStay={() => goTo(null)}
      />
    );

  const screen = mode && (
    <AuthScreen
      mode={mode}
      onMode={changeMode}
      onAuthenticated={authenticated}
      onPasswordReset={() => void passwordReset()}
      onSample={session ? undefined : () => void openSample()}
      sampleBusy={sampleBusy}
      fromSample={!!session?.sample}
      onBack={
        session?.sample
          ? () => {
              intent.current = null;
              setMode(null);
              leaveAuthPath();
            }
          : undefined
      }
      notice={
        notice ||
        (joining && invitation.found ? invited(invitation.found) : "") ||
        (joining ? invitation.error : "")
      }
      connectionError={error}
      onRetry={() => void retry()}
      resetToken={reset.current.token}
      resetError={reset.current.error}
    />
  );

  // The account page replaces the workspace while it is open, the sample
  // included: the sample asks to save before it hands over, and going back
  // reopens it from its saved state.
  return (
    <Context.Provider value={session}>
      {mode
        ? screen
        : session && (
            <div
              key={`${session.user.id}:${session.sample}`}
              className="tend-auth-workspace-host"
            >
              {children}
            </div>
          )}
    </Context.Provider>
  );
}
