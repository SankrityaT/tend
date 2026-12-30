import { useEffect, useRef, useState } from "react";
import { ExternalLink, Landmark, TriangleAlert } from "lucide-react";
import { api } from "../api";
import { ConnectorMark } from "../ui/ConnectorMark";
import { Button } from "../ui/Button";
import { Modal } from "../Modal";
import { Select } from "../ui/Select";

/**
 * Connecting a bank, which is the one account that cannot be connected
 * by pasting a key.
 *
 * The owner signs in at their own bank. Their password never comes
 * here, and what comes back can read the account and nothing else.
 *
 * The usual way to do this is to load the bank aggregator's script into
 * this page and open their window inside it. This does not do that.
 * Nothing in these books loads code from anywhere else, and relaxing
 * that in order to connect a bank would be relaxing it on the page that
 * holds the books. So the owner is simply sent to a page the
 * aggregator hosts, on their own domain, and this waits.
 *
 * Waiting is the whole of the difficulty. With no window inside the app
 * there is nothing to hand the answer back, so the answer is asked for:
 * every few seconds, is that sign-in finished. Three things can be
 * true, and each of them is said as itself rather than all of them as
 * "something went wrong".
 */

/** How often to ask whether they have finished, and for how long. */
const ASK_EVERY = 3000;
const GIVE_UP_AFTER = 20 * 60 * 1000;

const HOW_OFTEN = [
  { every: 60, label: "Hourly" },
  { every: 180, label: "Every three hours" },
  { every: 1440, label: "Once a day" },
  { every: 0, label: "Only when I ask" },
];

type Stage =
  | { at: "asking" }
  | {
      at: "signing";
      linkToken: string;
      url: string;
      /** The keys, sealed by the server, so asking how it is going does
       *  not mean sending the secret again. Opaque here on purpose. */
      holding: string;
    }
  | { at: "stopped"; says: string };

export function ConnectBank({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => void;
}) {
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [environment, setEnvironment] = useState<"production" | "sandbox">(
    "production",
  );
  const [countries, setCountries] = useState("US");
  const [sheet, setSheet] = useState("Bank");
  const [every, setEvery] = useState(180);
  const [stage, setStage] = useState<Stage>({ at: "asking" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The other way in, for somebody who already holds a token: from
  // Plaid's own dashboard, or their own testing. Rare, so it is folded
  // away, but taking it out entirely would be taking something away.
  const [held, setHeld] = useState("");
  const [holding, setHolding] = useState(false);
  const finish = useRef(onDone);
  finish.current = onDone;

  async function begin() {
    setBusy(true);
    setError("");
    try {
      const started = await api<{
        linkToken: string;
        at: string;
        holding: string;
      }>("/connections/bank/start", {
        clientId,
        secret,
        environment,
        countries,
      });
      setStage({
        at: "signing",
        linkToken: started.linkToken,
        url: started.at,
        holding: started.holding,
      });
      // Offered rather than forced: a browser that blocks this still has
      // the link below, and a link that works is better than a window
      // that silently did not open.
      window.open(started.at, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "That did not start a sign-in.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function useHeldToken() {
    setBusy(true);
    setError("");
    try {
      await api("/connections", {
        feed: "plaid",
        credential: {
          clientId,
          secret,
          environment,
          accessToken: held.trim(),
          ...(countries.trim() ? { countries: countries.trim() } : {}),
        },
        sheet: sheet.trim() || "Bank",
        every,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That token was not accepted.");
    } finally {
      setBusy(false);
    }
  }

  const waiting = stage.at === "signing" ? stage.linkToken : "";
  const sealed = stage.at === "signing" ? stage.holding : "";
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const began = Date.now();
    const ask = async () => {
      if (!live) return;
      try {
        const said = await api<{ state: string; says?: string }>(
          "/connections/bank/state",
          { holding: sealed, linkToken: waiting },
        );
        if (!live) return;
        if (said.state === "done") {
          await api("/connections/bank/finish", {
            holding: sealed,
            linkToken: waiting,
            sheet: sheet.trim() || "Bank",
            every,
          });
          if (live) finish.current();
          return;
        }
        if (said.state === "stopped") {
          setStage({
            at: "stopped",
            says: said.says ?? "The sign-in was closed before it finished.",
          });
          return;
        }
      } catch (e) {
        // A single failed question is not a failed sign-in. It is asked
        // again; only running out of time ends it.
        if (Date.now() - began > GIVE_UP_AFTER) {
          setError(e instanceof Error ? e.message : "That did not finish.");
          return;
        }
      }
      if (Date.now() - began > GIVE_UP_AFTER) {
        setStage({
          at: "stopped",
          says: "Nothing came back from that sign-in. The page may have been closed, or it may have run out of time.",
        });
        return;
      }
      if (live) timer = setTimeout(() => void ask(), ASK_EVERY);
    };
    let timer = setTimeout(() => void ask(), ASK_EVERY);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [waiting, sealed, sheet, every]);

  return (
    <Modal title="Connect a bank" onClose={onClose} busy={busy}>
      <div className="tc-form">
        <p className="tc-brings">
          <ConnectorMark feed="plaid" /> You sign in at your own bank, on
          Plaid&apos;s page. Your password never comes here, and what comes back
          can read the account and nothing else.
        </p>

        {error && (
          <p className="tc-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}

        {stage.at === "stopped" && (
          <p className="tc-notyet">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{stage.says}</span>
          </p>
        )}

        {stage.at === "signing" ? (
          <>
            <p className="tc-said">
              Waiting for you to finish at your bank. This page notices by
              itself; leave it open.
            </p>
            <p>
              <a
                className="t-button t-button-primary t-button-medium"
                href={stage.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} aria-hidden="true" /> Sign in at your
                bank
              </a>
            </p>
            <p className="tc-quiet">
              If nothing opened, that link is the same page. Nothing is
              connected until you finish it.
            </p>
          </>
        ) : (
          <>
            <label className="tc-field">
              <span>Plaid client id</span>
              <input
                autoComplete="off"
                spellCheck={false}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
              <em>Plaid dashboard, Team settings, Keys.</em>
            </label>
            <label className="tc-field">
              <span>Plaid secret</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <em>The secret for the environment you are using.</em>
            </label>
            <div className="tc-field">
              <span>Which Plaid</span>
              <Select
                label="Which Plaid"
                value={environment}
                choices={[
                  { value: "production" as const, label: "The real one" },
                  {
                    value: "sandbox" as const,
                    label: "Their sandbox, for trying it",
                  },
                ]}
                onChange={setEnvironment}
              />
              <em>Sandbox signs in to their test bank, not yours.</em>
            </div>
            <label className="tc-field">
              <span>Where the bank is</span>
              <input
                value={countries}
                maxLength={40}
                onChange={(e) => setCountries(e.target.value)}
              />
              <em>
                Country codes, separated by commas: US, GB, CA. It decides which
                banks you are shown.
              </em>
            </label>
            <label className="tc-field">
              <span>Onto which sheet</span>
              <input
                value={sheet}
                maxLength={31}
                onChange={(e) => setSheet(e.target.value)}
              />
              <em>
                Made if it is not there. Lines land under each other and nothing
                else on the sheet is touched.
              </em>
            </label>
            <div className="tc-field">
              <span>How often to go and ask</span>
              <Select
                label="How often to go and ask"
                value={String(every)}
                choices={HOW_OFTEN.map((one) => ({
                  value: String(one.every),
                  label: one.label,
                }))}
                onChange={(next) => setEvery(Number(next))}
              />
              <em>
                A bank posts once or twice a day, so there is little in asking
                more often than that.
              </em>
            </div>

            {holding ? (
              <label className="tc-field">
                <span>Access token</span>
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={held}
                  onChange={(e) => setHeld(e.target.value)}
                />
                <em>
                  For the item you want read. Signing in above is how most
                  people get one; this is for a token you already hold.
                </em>
              </label>
            ) : (
              <p className="tc-quiet">
                <button
                  type="button"
                  className="t-link-button"
                  onClick={() => setHolding(true)}
                >
                  I already have an access token
                </button>
              </p>
            )}
          </>
        )}

        <p className="tc-keeping">
          The Plaid keys are encrypted before they are stored and are never
          shown again. The bank itself is reached with a token that can read the
          account and nothing else.
        </p>

        <div className="tc-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {stage.at !== "signing" &&
            (holding && held.trim() ? (
              <Button
                variant="primary"
                loading={busy}
                disabled={!clientId.trim() || !secret.trim()}
                onClick={() => void useHeldToken()}
              >
                <Landmark size={14} aria-hidden="true" /> Try it and connect
              </Button>
            ) : (
              <Button
                variant="primary"
                loading={busy}
                disabled={!clientId.trim() || !secret.trim()}
                onClick={() => void begin()}
              >
                <Landmark size={14} aria-hidden="true" />{" "}
                {stage.at === "stopped" ? "Try again" : "Sign in at your bank"}
              </Button>
            ))}
        </div>
      </div>
    </Modal>
  );
}
