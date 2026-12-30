import { useEffect, useState } from "react";
import { ApiError, api } from "./api";
import { ROLES } from "./role";
import { BrandMark } from "./ui/Brand";

export type Invitation = {
  owner: string;
  role: "editor" | "commenter" | "viewer";
  book: string | null;
  named: boolean;
};
/** The link somebody was sent. What follows the # never reaches a server. */
export const joinToken = (hash = location.hash) =>
  /^#join=([\w-]{20,100})$/.exec(hash)?.[1] ?? null;

/** What a link is for, or why it is for nothing any more. */
export function useInvitation(token: string | null) {
  const [found, setFound] = useState<Invitation | null>(null);
  const [error, setError] = useState("");
  /** It could not be asked, which says nothing about the link. */
  const [lost, setLost] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!token) return;
    let on = true;
    setFound(null);
    setError("");
    setLost(false);
    api<Invitation>("/invites/look", { token }).then(
      (next) => on && setFound(next),
      (e: ApiError) => {
        if (!on) return;
        setLost(e.status !== 400);
        setError(
          e.status === 400
            ? e.message
            : "Tend couldn’t be reached. Check your connection, then try again.",
        );
      },
    );
    return () => {
      on = false;
    };
  }, [token, again]);
  return { found, error, lost, retry: () => setAgain((n) => n + 1) };
}

/** Said over the sign-in form, so that nobody wonders what they are signing
 *  in to. */
export const invited = (by: Invitation) =>
  `${by.owner} has asked you to work with them in Tend. Create an account or sign in, and you’re in.`;

/** Whether to go in, once there is somebody to let in. */
export function JoinScreen({
  token,
  invitation,
  error: gone,
  onRetry,
  onOther,
  onJoined,
  onStay,
}: {
  token: string;
  invitation: Invitation | null;
  error: string;
  /** There when it could not be asked, rather than being told no. */
  onRetry?: () => void;
  /** Sign out, and open the same link as somebody else. */
  onOther: () => void;
  onJoined: (workspace: string) => void;
  onStay: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const wrong = error || gone;
  return (
    <div className="tend-sign tend-join">
      <div className="tend-sign-main">
        <main className="tend-sign-body">
          <div className="tend-sign-panel">
            <span className="tend-sign-brand-mark" aria-hidden="true">
              <BrandMark size={28} />
            </span>
            {gone ? (
              <h1 className="tend-sign-title">
                {onRetry
                  ? "Your link couldn’t be opened"
                  : "This link is no use any more"}
              </h1>
            ) : (
              <h1 className="tend-sign-title">
                {invitation
                  ? `Work with ${invitation.owner}`
                  : "Looking at your link…"}
              </h1>
            )}
            {invitation && !gone && (
              <p className="tend-sign-lede">
                {invitation.book ? (
                  <>
                    They want to share <strong>{invitation.book}</strong> with
                    you.
                  </>
                ) : (
                  "They want to share their workspace with you."
                )}{" "}
                {ROLES[invitation.role].you} Your name stands on what you do
                there.
              </p>
            )}
            {wrong && (
              <p className="tend-wrong" role="alert">
                {wrong}
              </p>
            )}
            <div className="tend-join-actions">
              {invitation && !gone && (
                <button
                  type="button"
                  className="tend-sign-primary"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    api<{ workspace: string }>("/invites/join", { token }).then(
                      ({ workspace }) => onJoined(workspace),
                      (e: ApiError) => {
                        setError(e.message);
                        setBusy(false);
                      },
                    );
                  }}
                >
                  {busy ? "Opening it…" : "Open it"}
                </button>
              )}
              {onRetry && (
                <button
                  type="button"
                  className="tend-sign-primary"
                  onClick={onRetry}
                >
                  Try again
                </button>
              )}
              {error && (
                <button
                  type="button"
                  className="tend-sign-link"
                  onClick={onOther}
                >
                  Use another account
                </button>
              )}
              <button
                type="button"
                className="tend-sign-link"
                disabled={busy}
                onClick={onStay}
              >
                Go to my own workspace
              </button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
