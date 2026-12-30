import { useEffect, useRef, useState } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import { api } from "../api";
import { Button } from "../ui/Button";
import { ConnectorMark } from "../ui/ConnectorMark";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Modal } from "../Modal";
import { ConnectBank } from "./ConnectBank";
import { Select } from "../ui/Select";
import "./connections.css";

/**
 * What is feeding this workbook, and when it last did. A connection is a
 * standing arrangement to go and ask an account what has happened, which
 * means the two things worth showing are the two nobody can otherwise
 * find out: whether it is still working, and what it last brought.
 *
 * "Nothing new" and "it has not run since Tuesday" look identical from
 * the outside and mean entirely different things, so this never says one
 * when it means the other.
 */

type Need = { key: string; label: string; hint: string; secret: boolean };
type Feed = {
  id: string;
  title: string;
  brings: string;
  firstReach: string;
  /** Set where this cannot be connected by pasting alone yet. */
  notYet?: string;
  /** What is worth knowing before pressing allow on their page. */
  beforeYouAllow?: string;
  /** Its records are of what happened elsewhere, and not payments. */
  copies?: boolean;
  needs: Need[];
  /** It can be connected by signing in to it, with no key. */
  signIn: boolean;
  /** How it can tell Tend that something happened, if it can. */
  bell: {
    secret: { label: string; hint: string } | null;
    steps: string[];
  } | null;
};
type Connection = {
  id: string;
  feed: string;
  label: string;
  open: Record<string, string>;
  fingerprint: string;
  sheet: string;
  every: number;
  status: "ready" | "working" | "failed" | "paused";
  lastAt: string | null;
  lastAdded: number | null;
  lastAgain: number | null;
  error: string | null;
  bell: "unfinished" | "waiting" | "on" | null;
  heardAt: string | null;
  door: string | null;
  tell: string | null;
};
type Arrived = {
  feed: string;
  currency: string;
  count: number;
  moneyIn: number;
};
type Listing = {
  connections: Connection[];
  feeds: Feed[];
  most: number;
  /** The sheets the workbook actually has, so a connection pointing at
   *  one that was renamed away can say so. */
  sheets: string[];
  lately: Arrived[];
  canBeCalled: boolean;
  hookOrigin: string | null;
};

/** How often, in the words someone would actually use. */
const HOW_OFTEN = [
  { every: 15, label: "Every 15 minutes" },
  { every: 60, label: "Hourly" },
  { every: 180, label: "Every three hours" },
  { every: 1440, label: "Once a day" },
  { every: 0, label: "Only when I ask" },
];

/** A time as long ago as it needs to be, and no more precise. */
function since(iso: string | null) {
  if (!iso) return "never";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const cadence = (every: number) => {
  const label = HOW_OFTEN.find((one) => one.every === every)?.label;
  return label
    ? label[0].toLowerCase() + label.slice(1)
    : `every ${every} minutes`;
};

/** What one account brought this week. Each on its own: a sale at the till
 *  and the same money at the bank are one payment, not two. */
function thisWeek(arrived: Arrived[], feed: string, copies = false) {
  const mine = arrived.filter((one) => one.feed === feed);
  const count = mine.reduce((sum, one) => sum + one.count, 0);
  if (!count) return "";
  if (copies)
    return ` ${count} ${count === 1 ? "record" : "records"} from the last 7 days.`;
  const sums = mine
    .filter((one) => one.moneyIn > 0)
    .map((one) =>
      one.currency
        ? one.moneyIn.toLocaleString("en", {
            style: "currency",
            currency: one.currency,
          })
        : one.moneyIn.toLocaleString("en"),
    );
  return ` ${count} ${count === 1 ? "payment" : "payments"} in the last 7 days${sums.length ? `, ${sums.join(" and ")} in` : ""}.`;
}

export function Connections({
  onChanged,
  onCount,
}: {
  onChanged?: () => void;
  /** How many are connected, for whatever needs to say so elsewhere. */
  onCount?: (count: number) => void;
}) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<Record<string, string>>({});
  const [connecting, setConnecting] = useState<Feed | null>(null);
  // A bank is its own thing: there is no key to paste, so there is no
  // form to fill in. It is a sign-in somewhere else and a wait.
  const [connectingBank, setConnectingBank] = useState(false);
  // Keys get revoked and rotated, and that is the commonest way a feed
  // stops. Without this the only way back is to disconnect and start
  // again, which throws away where it had got to.
  const [byKey, setByKey] = useState(false);
  const [belling, setBelling] = useState<string | null>(null);
  const [rekeying, setRekeying] = useState<Connection | null>(null);
  // Disconnecting destroys a key and cannot be undone, so it is asked
  // in the app's own dialog rather than the browser's: the one titled
  // with the address of the server, in the system font, where the
  // dangerous answer looks exactly like the safe one.
  const [disconnecting, setDisconnecting] = useState<Connection | null>(null);

  const load = () =>
    api<Listing>("/connections").then(
      (answer) => {
        setListing(answer);
        onCount?.(answer.connections.length);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void load();
  }, []);
  // Just connected, it goes by itself within seconds. The page watches for
  // that, so that nobody has to wonder whether anything happened.
  const arriving = !!listing?.connections.some(
    (one) =>
      one.status === "working" ||
      (!one.lastAt && one.every > 0 && one.status === "ready"),
  );
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    if (!arriving) return;
    const timer = setInterval(() => void load(), 3000);
    return () => {
      clearInterval(timer);
      changed.current?.();
    };
  }, [arriving]);

  async function act(id: string, what: string, path: string, body?: unknown) {
    setBusy(id + what);
    setError("");
    try {
      const answer = await api<{
        outcome?: {
          added: number;
          changed: number;
          gone: number;
          notes: string[];
        };
      }>(path, body ?? {});
      if (answer.outcome) {
        const { added, changed, gone, notes } = answer.outcome;
        const parts = [
          added ? `${added} new` : "",
          changed ? `${changed} updated` : "",
          gone ? `${gone} withdrawn` : "",
        ].filter(Boolean);
        setSaid((was) => ({
          ...was,
          [id]: parts.length
            ? `Brought in ${parts.join(", ")}.`
            : "Nothing new since last time.",
        }));
        if (notes.length)
          setSaid((was) => ({ ...was, [id + "note"]: notes.join(" ") }));
        if (added || changed || gone) onChanged?.();
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
      await load();
    } finally {
      setBusy("");
    }
  }

  if (!listing)
    return (
      <section className="tend-part" aria-label="Connections">
        <p className="tend-quiet">Looking at what is connected…</p>
      </section>
    );

  const { connections, feeds, most } = listing;
  const unused = feeds.filter(
    (feed) => !connections.some((one) => one.feed === feed.id),
  );

  return (
    <section className="tend-part" aria-label="Connections">
      <header className="tend-part-head">
        <div>
          <h2>Connected accounts</h2>
          <p>
            {connections.length
              ? "They bring in what happens on their own."
              : "Connect one and what happens in it arrives here on its own."}
          </p>
        </div>
      </header>

      {error && (
        <p className="tend-wrong" role="alert">
          <Icon name="trouble" size={16} /> {error}
        </p>
      )}

      <ul className="tend-rows">
        {connections.map((one) => {
          const feed = feeds.find((f) => f.id === one.feed);
          const working = one.status === "working" || busy === one.id + "sync";
          // A sheet renamed in the grid leaves this naming what it used to
          // be called, and the next run would make a fresh empty one beside
          // it.
          const lost =
            // One that has never been has not made its sheet yet.
            !!one.lastAt &&
            !!listing.sheets.length &&
            !listing.sheets.some(
              (name) => name.toLowerCase() === one.sheet.trim().toLowerCase(),
            );
          return (
            <li key={one.id}>
              <div className="tend-row">
                <span className="tend-row-mark is-brand" aria-hidden="true">
                  <ConnectorMark feed={one.feed} />
                </span>
                <span className="tend-row-text">
                  <b>{one.label}</b>{" "}
                  {one.open.environment === "sandbox" && (
                    <span className="t-badge t-badge-warning">Test data</span>
                  )}
                  <small>
                    {feed?.title ?? one.feed}
                    {/* Said only where it isn't the same word again. */}
                    {one.sheet === feed?.title
                      ? ""
                      : ` into ${one.sheet}`},{" "}
                    {one.bell === "on" ? "as it happens" : cadence(one.every)}
                    {one.fingerprint ? ` · key ${one.fingerprint}` : ""}
                    {one.open.through ? " · signed in" : ""}
                  </small>
                  <small>
                    {said[one.id] ??
                      (!one.lastAt
                        ? one.every
                          ? `Bringing in the first ${feed?.copies ? "of it" : "payments"}. This takes a moment.`
                          : "Not been yet. It only goes when you ask it to."
                        : one.status === "failed"
                          ? `Last tried ${since(one.lastAt)} and could not.`
                          : `Last brought in ${since(one.lastAt)}.`)}
                    {thisWeek(listing.lately, one.feed, feed?.copies)}
                  </small>
                  {said[one.id + "note"] && (
                    <small>{said[one.id + "note"]}</small>
                  )}
                  {one.tell && <small>{one.tell}</small>}
                  {one.error && (
                    <small className="is-wrong" role="status">
                      {one.error}
                    </small>
                  )}
                  {lost && (
                    <span className="tc-lost" role="status">
                      <small className="is-wrong">
                        There is no sheet called {one.sheet} any more. Going
                        again would make a new empty one under that name.
                      </small>
                      <Select
                        label={`Where ${one.label} lands`}
                        value=""
                        choices={[
                          { value: "", label: "Land it on…" },
                          ...listing.sheets.map((name) => ({
                            value: name,
                            label: name,
                          })),
                        ]}
                        onChange={(sheet) =>
                          sheet &&
                          void act(
                            one.id,
                            "sheet",
                            `/connections/${one.id}/sheet`,
                            { sheet },
                          )
                        }
                      />
                    </span>
                  )}
                </span>
                <span className="tend-row-end">
                  {(one.status === "failed" || one.status === "paused") && (
                    <span
                      className={`t-badge${one.status === "failed" ? " t-badge-danger" : ""}`}
                    >
                      {one.status === "failed" ? "Needs a look" : "Paused"}
                    </span>
                  )}
                  {one.status === "failed" &&
                  (feed?.signIn || feed?.needs.some((need) => need.secret)) ? (
                    <Button size="small" onClick={() => setRekeying(one)}>
                      {feed?.signIn ? "Sign in again" : "New key"}
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      loading={working}
                      onClick={() =>
                        act(one.id, "sync", `/connections/${one.id}/sync`)
                      }
                    >
                      {working ? "Bringing in" : "Bring in now"}
                    </Button>
                  )}
                  <Menu
                    label={`More for ${one.label}`}
                    className="t-thread-more"
                    trigger={<Icon name="more" size={16} />}
                    items={[
                      ...(one.status === "failed"
                        ? [
                            {
                              label: "Try again now",
                              icon: "again" as const,
                              onSelect: () =>
                                void act(
                                  one.id,
                                  "sync",
                                  `/connections/${one.id}/sync`,
                                ),
                            },
                          ]
                        : feed?.signIn ||
                            feed?.needs.some((need) => need.secret)
                          ? [
                              {
                                label: feed?.signIn
                                  ? "Sign in again"
                                  : "New key",
                                icon: "edit" as const,
                                onSelect: () => setRekeying(one),
                              },
                            ]
                          : []),
                      ...(feed?.bell
                        ? [
                            {
                              label: "Hear as it happens",
                              icon: "bell" as const,
                              onSelect: () => setBelling(one.id),
                            },
                          ]
                        : []),
                      {
                        label: one.status === "paused" ? "Resume" : "Pause",
                        icon:
                          one.status === "paused"
                            ? ("play" as const)
                            : ("pause" as const),
                        onSelect: () =>
                          void act(
                            one.id,
                            "pause",
                            `/connections/${one.id}/pause`,
                            { paused: one.status !== "paused" },
                          ),
                      },
                      {
                        label: "Disconnect",
                        icon: "bin" as const,
                        parts: true,
                        onSelect: () => setDisconnecting(one),
                      },
                    ]}
                  />
                </span>
              </div>
            </li>
          );
        })}
        {connections.length < most &&
          unused.map((feed) => {
            return (
              <li key={feed.id}>
                <button
                  type="button"
                  className="tend-row tc-offer-card"
                  onClick={() =>
                    feed.id === "plaid"
                      ? setConnectingBank(true)
                      : (setByKey(false), setConnecting(feed))
                  }
                >
                  <span className="tend-row-mark is-brand" aria-hidden="true">
                    <ConnectorMark feed={feed.id} />
                  </span>
                  <span className="tend-row-text">
                    <b>{feed.title}</b>
                    <small>
                      {feed.brings.replace(/^./, (first) =>
                        first.toUpperCase(),
                      )}
                    </small>
                  </span>
                  <span className="tend-row-end">
                    <span className="t-button t-button-small">Connect</span>
                  </span>
                </button>
              </li>
            );
          })}
      </ul>

      {connecting?.signIn && !byKey && (
        <SignInDialog
          feed={connecting}
          onKey={
            connecting.needs.some((need) => need.secret)
              ? () => setByKey(true)
              : undefined
          }
          onClose={() => setConnecting(null)}
          onDone={async () => {
            setConnecting(null);
            await load();
            onChanged?.();
          }}
        />
      )}
      {connecting && !connecting.signIn && !connecting.needs.length && (
        <Modal
          title={`Connect ${connecting.title}`}
          onClose={() => setConnecting(null)}
        >
          <div className="tc-form">
            <p className="tc-brings">
              <ConnectorMark feed={connecting.id} /> Brings in{" "}
              {connecting.brings}.
            </p>
            <p className="tc-notyet">
              <TriangleAlert size={14} aria-hidden="true" />
              <span>{connecting.notYet}</span>
            </p>
            <div className="tc-actions">
              <Button onClick={() => setConnecting(null)}>Close</Button>
            </div>
          </div>
        </Modal>
      )}
      {connecting &&
        !!connecting.needs.length &&
        (byKey || !connecting.signIn) && (
          <ConnectDialog
            feed={connecting}
            onClose={() => setConnecting(null)}
            onDone={async () => {
              setConnecting(null);
              await load();
            }}
          />
        )}

      {disconnecting && (
        <Modal
          title={`Disconnect ${disconnecting.label}?`}
          onClose={() => setDisconnecting(null)}
          busy={busy === disconnecting.id + "remove"}
        >
          <p className="t-dialog-copy">
            The lines it already brought in stay in the workbook.{" "}
            {disconnecting.open.through
              ? "Tend’s way in is taken away. To connect it again, you sign in again."
              : "The key is destroyed, and reconnecting means pasting a new one."}
          </p>
          <div className="t-dialog-actions">
            <Button
              variant="danger"
              loading={busy === disconnecting.id + "remove"}
              onClick={() => {
                const going = disconnecting;
                setDisconnecting(null);
                void act(going.id, "remove", `/connections/${going.id}/remove`);
              }}
            >
              Disconnect
            </Button>
            <Button variant="ghost" onClick={() => setDisconnecting(null)}>
              Cancel
            </Button>
          </div>
        </Modal>
      )}

      {belling && (
        <BellDialog
          connection={connections.find((one) => one.id === belling)!}
          bell={
            feeds.find(
              (f) =>
                f.id === connections.find((one) => one.id === belling)?.feed,
            )!.bell!
          }
          origin={listing.hookOrigin}
          onChanged={load}
          onClose={() => setBelling(null)}
        />
      )}

      {rekeying && feeds.find((f) => f.id === rekeying.feed)?.signIn && (
        <SignInDialog
          feed={feeds.find((f) => f.id === rekeying.feed)!}
          onClose={() => setRekeying(null)}
          onDone={async () => {
            setRekeying(null);
            await load();
          }}
        />
      )}
      {rekeying && !feeds.find((f) => f.id === rekeying.feed)?.signIn && (
        <NewKeyDialog
          connection={rekeying}
          feed={listing.feeds.find((one) => one.id === rekeying.feed)!}
          onClose={() => setRekeying(null)}
          onDone={async () => {
            setRekeying(null);
            await load();
          }}
        />
      )}

      {connectingBank && (
        <ConnectBank
          onClose={() => setConnectingBank(false)}
          onDone={async () => {
            setConnectingBank(false);
            await load();
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}

/** What it is called on its own sign-in page. */
const company = (feed: Feed) =>
  feed.id.startsWith("square") ? "Square" : feed.title;
const ASK_EVERY = 2500;
const GIVE_UP_AFTER = 15 * 60_000;

/**
 * Connecting the way people connect things: a button with the name on it,
 * their own sign-in page, and allow. This waits, and closes when it is done.
 */
function SignInDialog({
  feed,
  onKey,
  onClose,
  onDone,
}: {
  feed: Feed;
  /** For somebody who would rather paste a key. */
  onKey?: () => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const [going, setGoing] = useState<{ page: string; holding: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const finish = useRef(onDone);
  finish.current = onDone;
  const name = company(feed);

  async function begin() {
    setBusy(true);
    setError("");
    try {
      const started = await api<{ page: string; holding: string }>(
        "/connections/sign-in/start",
        { feed: feed.id },
      );
      setGoing(started);
      window.open(started.page, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not start.");
    } finally {
      setBusy(false);
    }
  }
  const holding = going?.holding;
  useEffect(() => {
    if (!holding) return;
    let live = true;
    const began = Date.now();
    const stop = (why: string) => {
      setGoing(null);
      setError(why);
    };
    const look = async () => {
      let state = "waiting";
      try {
        ({ state } = await api<{ state: string }>(
          "/connections/sign-in/state",
          { holding },
        ));
      } catch {
        // One question that went unanswered is not a failed sign-in.
      }
      if (!live) return;
      if (state === "done") {
        try {
          await api("/connections/sign-in/finish", { holding });
          if (live) finish.current();
        } catch (e) {
          if (live)
            stop(e instanceof Error ? e.message : "That did not finish.");
        }
        return;
      }
      if (state === "stopped" || Date.now() - began > GIVE_UP_AFTER)
        return stop(
          "That sign-in was not finished, so nothing was connected. You can start again.",
        );
      timer = setTimeout(() => void look(), ASK_EVERY);
    };
    let timer = setTimeout(() => void look(), ASK_EVERY);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [holding]);

  return (
    <Modal title={`Connect ${name}`} onClose={onClose} busy={busy}>
      <div className="tc-form">
        <p className="tc-brings">
          <ConnectorMark feed={feed.id} />{" "}
          {going
            ? `Finish signing in to ${name} in the page that opened. This will carry on by itself.`
            : `Sign in to ${name} and press allow. Tend brings in ${feed.brings}, and can only look: it can’t move money or change anything.`}
        </p>
        {going && (
          <p className="tc-keeping">
            No page opened?{" "}
            <a href={going.page} target="_blank" rel="noopener noreferrer">
              Open it here
            </a>
            .
          </p>
        )}
        {!going && feed.beforeYouAllow && (
          <p className="tc-keeping">{feed.beforeYouAllow}</p>
        )}
        {!going && (
          <p className="tc-keeping">
            The sign-in is run by Composio, a service Tend uses for this. What{" "}
            {name} sends passes through them on its way here.
          </p>
        )}
        {error && (
          <p className="tc-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}
        <div className="tc-actions">
          {onKey && !going && (
            <Button variant="ghost" onClick={onKey}>
              Use a key instead
            </Button>
          )}
          {going ? (
            <Button onClick={onClose}>Cancel</Button>
          ) : (
            <Button variant="primary" loading={busy} onClick={begin}>
              Connect with {name}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * Pasting a key. It is tried before it is kept, so a key that is wrong,
 * expired or for the wrong account is found out here rather than failing
 * quietly every hour from now on.
 */
function ConnectDialog({
  feed,
  onClose,
  onDone,
}: {
  feed: Feed;
  onClose: () => void;
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      feed.needs.map((need) => [
        need.key,
        need.key === "environment" ? "production" : "",
      ]),
    ),
  );
  const [sheet, setSheet] = useState(feed.title.slice(0, 31));
  const [every, setEvery] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const secrets = feed.needs.filter((need) => need.secret);
  const ready = secrets.every((need) => values[need.key]?.trim());

  async function connect() {
    setBusy(true);
    setError("");
    try {
      await api("/connections", {
        feed: feed.id,
        credential: Object.fromEntries(
          Object.entries(values).filter(([, value]) => value.trim()),
        ),
        sheet: sheet.trim() || feed.title,
        every,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That key was not accepted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Connect ${feed.title}`} onClose={onClose} busy={busy}>
      <div className="tc-form">
        <p className="tc-brings">
          <ConnectorMark feed={feed.id} /> Brings in {feed.brings}. To begin
          with, {feed.firstReach}.
        </p>
        {/* Said before the form rather than discovered inside it. */}
        {feed.notYet && (
          <p className="tc-notyet">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{feed.notYet}</span>
          </p>
        )}

        {feed.needs.map((need) =>
          need.key === "environment" ? (
            <div key={need.key} className="tc-field">
              <span>{need.label}</span>
              <Select
                label={need.label}
                value={values[need.key] ?? "production"}
                choices={[
                  { value: "production", label: "The real one" },
                  {
                    value: "sandbox",
                    label: "Their sandbox, for trying it",
                  },
                ]}
                onChange={(next) =>
                  setValues((was) => ({ ...was, [need.key]: next }))
                }
              />
              <em>{need.hint}</em>
            </div>
          ) : (
            <label key={need.key} className="tc-field">
              <span>{need.label}</span>
              <input
                type={need.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                value={values[need.key] ?? ""}
                onChange={(e) =>
                  setValues((was) => ({ ...was, [need.key]: e.target.value }))
                }
              />
              <em>{need.hint}</em>
            </label>
          ),
        )}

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
        </div>

        <p className="tc-keeping">
          The key is encrypted before it is stored and is never shown again,
          here or anywhere else. Afterwards you will see its last four
          characters, which is enough to know which key it is.
        </p>

        {error && (
          <p className="tc-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}

        <div className="tc-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!ready}
            onClick={connect}
          >
            Try it and connect
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Having an account tell Tend, so that nothing waits for the hour.
 *
 * A bank is one press. Stripe and Square want an address pasted on their
 * side and give back a secret, so those are three steps, written out. On a
 * copy that nothing outside can reach there is nothing to set up, and it
 * says so rather than handing out an address that would never work.
 */
function BellDialog({
  connection,
  bell,
  origin,
  onChanged,
  onClose,
}: {
  connection: Connection;
  bell: NonNullable<Feed["bell"]>;
  origin: string | null;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const address = connection.door
    ? `${origin}/api/hooks/${connection.door}`
    : "";
  async function send(path: string, body: object = {}) {
    setBusy(true);
    setError("");
    try {
      await api(`/connections/${connection.id}/${path}`, body);
      setSecret("");
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }
  const ready = connection.bell === "waiting" || connection.bell === "on";
  return (
    <Modal title="Hear as it happens" onClose={onClose} busy={busy}>
      <div className="tc-form">
        <p className="tc-brings">
          {!origin
            ? `This copy of Tend is on your own computer, and ${connection.label} can’t reach it there. It goes and asks instead, ${cadence(connection.every)}. Once Tend is online, this can be switched on here.`
            : connection.bell === "on"
              ? `${connection.label} tells Tend the moment something happens. It last did ${since(connection.heardAt)}.`
              : ready
                ? `All set. The next time something happens at ${connection.label}, Tend will know within seconds. Until then it still asks, ${cadence(connection.every)}.`
                : `Have ${connection.label} tell Tend the moment something happens, so new payments show up in seconds.`}
        </p>
        {origin && address && bell.secret && !ready && (
          <>
            <div className="tc-field">
              <span>Address to give them</span>
              <div className="tc-address">
                <input
                  aria-label="Address to give them"
                  readOnly
                  value={address}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(address)
                      .then(() => setCopied(true))
                      .catch(() => setError("Select the address and copy it."))
                  }
                >
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
            <ol className="tc-steps">
              {bell.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <label className="tc-field">
              <span>{bell.secret.label}</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
              <em>{bell.secret.hint}</em>
            </label>
          </>
        )}
        {error && (
          <p className="tc-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}
        <div className="tc-actions">
          {connection.bell && (
            <Button disabled={busy} onClick={() => void send("bell/off")}>
              Go back to asking
            </Button>
          )}
          {!origin || ready ? (
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          ) : !address ? (
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void send("bell")}
            >
              {bell.secret ? "Get the address" : "Switch it on"}
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={busy}
              disabled={bell.secret ? secret.trim().length < 8 : false}
              onClick={() =>
                void send("bell", bell.secret ? { secret: secret.trim() } : {})
              }
            >
              Switch it on
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * A new key for a connection that already exists.
 *
 * The same key fields as connecting it in the first place, and nothing
 * else: the sheet it lands on, how often it goes and asks, and where it
 * had got to all stay as they are. Replacing a key is not reconnecting,
 * and asking somebody to redo those three choices to fix one of them
 * would be a way of losing them.
 */
function NewKeyDialog({
  connection,
  feed,
  onClose,
  onDone,
}: {
  connection: Connection;
  feed: Feed;
  onClose: () => void;
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(connection.open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = feed.needs
    .filter((need) => need.secret)
    .every((need) => (values[need.key] ?? "").trim());

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/connections/${connection.id}/key`, {
        credential: Object.fromEntries(
          Object.entries(values).filter(([, value]) => value.trim()),
        ),
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That key was not accepted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`New key for ${connection.label}`}
      onClose={onClose}
      busy={busy}
    >
      <div className="tc-form">
        <p className="tc-brings">
          <KeyRound size={14} aria-hidden="true" /> It keeps the sheet it lands
          on, how often it goes and asks, and where it had got to. Only the key
          changes.
        </p>

        {feed.needs.map((need) =>
          need.key === "environment" ? (
            <div key={need.key} className="tc-field">
              <span>{need.label}</span>
              <Select
                label={need.label}
                value={values[need.key] ?? "production"}
                choices={[
                  { value: "production", label: "The real one" },
                  {
                    value: "sandbox",
                    label: "Their sandbox, for trying it",
                  },
                ]}
                onChange={(next) =>
                  setValues((was) => ({ ...was, [need.key]: next }))
                }
              />
              <em>{need.hint}</em>
            </div>
          ) : (
            <label key={need.key} className="tc-field">
              <span>{need.label}</span>
              <input
                type={need.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  need.secret && connection.fingerprint
                    ? // The fingerprint already reads "ends 1234".
                      `Replacing the key that ${connection.fingerprint}`
                    : undefined
                }
                value={values[need.key] ?? ""}
                onChange={(e) =>
                  setValues((was) => ({ ...was, [need.key]: e.target.value }))
                }
              />
              <em>{need.hint}</em>
            </label>
          ),
        )}

        {error && (
          <p className="tc-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}

        <div className="tc-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!ready}
            onClick={save}
          >
            Try it and keep it
          </Button>
        </div>
      </div>
    </Modal>
  );
}
