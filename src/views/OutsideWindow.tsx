import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Link2, ShieldCheck } from "lucide-react";
import { Modal } from "../Modal";
import "./outside-window.css";

export type OutsideLink = {
  id: string;
  name: string;
  how: "key" | "sign-in";
  createdAt: string;
  lastUsedAt: string | null;
  suggested: number;
};

export type OutsideData = {
  links: OutsideLink[];
  address: string;
  online: boolean;
};

export type OutsideWindowProps = {
  data: OutsideData | null;
  busy: boolean;
  error: string;
  onMake: (name: string) => Promise<{ key: string } | null>;
  onRemove: (id: string) => Promise<boolean>;
  onClose: () => void;
};

type ClientId =
  | "claude-code"
  | "cursor"
  | "vs-code"
  | "codex"
  | "claude"
  | "chatgpt"
  | "other";

type ClientChoice = {
  id: ClientId;
  name: string;
  mark: string | null;
  how: "key" | "sign-in";
  needsOnline: boolean;
  intro: string;
  offlineNote?: string;
  steps: string[];
};

const CLIENTS: ClientChoice[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    mark: "CC",
    how: "key",
    needsOnline: false,
    intro: "Make a private key, then paste one line into Terminal.",
    steps: [
      "Open Terminal, paste the line above, and press Return.",
      "Start Claude Code and ask about your workbooks.",
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    mark: "Cu",
    how: "key",
    needsOnline: false,
    intro: "Make a private key, then add this block in Cursor.",
    steps: [
      "Open the file ~/.cursor/mcp.json, or make it if it isn’t there.",
      "Paste the block above, save the file, and ask Cursor about your sheets.",
    ],
  },
  {
    id: "vs-code",
    name: "VS Code",
    mark: "VS",
    how: "key",
    needsOnline: false,
    intro: "Make a private key, then add this block in VS Code.",
    steps: [
      "Open the file ~/.copilot/mcp-config.json, or make it if it isn’t there.",
      "Paste the block above, save the file, and ask Copilot about your sheets.",
    ],
  },
  {
    id: "codex",
    name: "Codex",
    mark: "Cx",
    how: "key",
    needsOnline: false,
    intro: "Make a private key, then add these lines to your Codex settings.",
    steps: [
      "Open ~/.codex/config.toml and paste the lines above at the bottom.",
      "Save the file, restart Codex, and ask about your sheets.",
    ],
  },
  {
    id: "claude",
    name: "Claude",
    mark: "Cl",
    how: "sign-in",
    needsOnline: true,
    intro:
      "Paste this address into Claude, then sign in with your Tend account.",
    offlineNote:
      "Claude works from its own computers, so it can’t reach a Tend that only runs on yours. Claude Code can.",
    steps: [
      "In Claude, open Settings, go to Connectors, and choose Add custom connector.",
      "Name it Tend, paste the address above, and sign in with your Tend account.",
    ],
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    mark: "CG",
    how: "sign-in",
    needsOnline: true,
    intro:
      "Paste this address into ChatGPT, then sign in with your Tend account.",
    offlineNote:
      "ChatGPT works from its own computers, so it can’t reach a Tend that only runs on yours. Codex can.",
    steps: [
      "In ChatGPT, open Plugins or Connectors, choose Add custom connection, and name it Tend.",
      "Paste the address above and sign in with your Tend account.",
    ],
  },
  {
    id: "other",
    name: "Something else",
    mark: null,
    how: "key",
    needsOnline: false,
    intro: "Make a private key, then paste this into your AI app's settings.",
    steps: [
      "Paste the block above into your AI app's custom tools settings.",
      "If your app asks for each field separately, copy the web address and Authorization line from the box above.",
    ],
  },
];

const sameYearDay = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
});
const fullDay = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function shellWord(value: string): string {
  if (/^[A-Za-z0-9._:/?&=+-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function shellDoubleQuoted(value: string): string {
  return value.replace(/(["\\$`])/g, "\\$1");
}

function buildSnippet(client: ClientId, address: string, key: string): string {
  if (client === "claude" || client === "chatgpt") {
    return address;
  }
  if (client === "claude-code") {
    return `claude mcp add --scope user --transport http tend ${shellWord(address)} --header "Authorization: Bearer ${shellDoubleQuoted(key)}"`;
  }
  if (client === "cursor" || client === "other") {
    return JSON.stringify(
      {
        mcpServers: {
          tend: {
            url: address,
            headers: {
              Authorization: `Bearer ${key}`,
            },
          },
        },
      },
      null,
      2,
    );
  }
  if (client === "vs-code") {
    return JSON.stringify(
      {
        mcpServers: {
          tend: {
            type: "http",
            url: address,
            headers: {
              Authorization: `Bearer ${key}`,
            },
            tools: ["*"],
          },
        },
      },
      null,
      2,
    );
  }
  // Codex (~/.codex/config.toml)
  return `[mcp_servers.tend]\nurl = ${JSON.stringify(address)}\nhttp_headers = { "Authorization" = ${JSON.stringify(`Bearer ${key}`)} }`;
}

function formatLastUsed(iso: string | null): string {
  if (!iso) return "Not used yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Used recently";
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (startOfToday.getTime() - startOfDate.getTime()) / 86400000,
  );
  if (diffDays === 0) return "Used today";
  if (diffDays === 1) return "Used yesterday";
  if (date.getFullYear() === now.getFullYear()) {
    return `Used ${sameYearDay.format(date)}`;
  }
  return `Used ${fullDay.format(date)}`;
}

function formatSuggestions(count: number): string {
  if (count <= 0) return "No suggestions yet";
  return count === 1 ? "1 suggestion" : `${count} suggestions`;
}

function markForName(name: string): string | null {
  const lower = name.trim().toLowerCase();
  const matched = CLIENTS.find(
    (c) => c.mark && lower.includes(c.name.toLowerCase()),
  );
  if (matched) return matched.mark;
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

function NeutralTile({
  mark,
  selected = false,
}: {
  mark: string | null;
  selected?: boolean;
}) {
  return (
    <span
      className={`outside-tile${selected ? " is-selected" : ""}`}
      aria-hidden="true"
    >
      {mark ? (
        <span className="outside-tile-text">{mark}</span>
      ) : (
        <Link2 size={15} strokeWidth={1.8} />
      )}
    </span>
  );
}

/**
 * Connect another AI app (Claude Code, Cursor, VS Code, Codex, Claude, ChatGPT,
 * or another tool) to this workspace.
 *
 * One choice at a time, one block to copy, and every connected app listed below
 * so it can be turned off in two clicks.
 */
export function OutsideWindow({
  data,
  busy,
  error,
  onMake,
  onRemove,
  onClose,
}: OutsideWindowProps) {
  const [selected, setSelected] = useState<ClientId>("claude-code");
  const [customName, setCustomName] = useState("");
  const [keys, setKeys] = useState<Partial<Record<ClientId, string>>>({});
  const [making, setMaking] = useState(false);
  const [localError, setLocalError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const codeRef = useRef<HTMLPreElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const nameFieldId = useId();
  const pickerLabelId = useId();
  const connectedLabelId = useId();

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const current = CLIENTS.find((c) => c.id === selected) ?? CLIENTS[0];
  const working = busy || making || removingId !== null;
  const shownError = error || localError;
  const mintedKey = keys[current.id] ?? "";
  const blockedOffline = !!data && !data.online && current.needsOnline;

  const snippet =
    data && !blockedOffline
      ? current.how === "sign-in"
        ? buildSnippet(current.id, data.address, "")
        : mintedKey
          ? buildSnippet(current.id, data.address, mintedKey)
          : ""
      : "";

  async function handleMakeKey() {
    if (working || !data) return;
    setLocalError("");
    setCopyFailed(false);
    setMaking(true);
    const label =
      current.id === "other" ? customName.trim() || "Other AI" : current.name;
    try {
      const created = await onMake(label);
      if (!created?.key) {
        if (!error) setLocalError("Could not make a key right now. Try again.");
        return;
      }
      setKeys((prev) => ({ ...prev, [current.id]: created.key }));
    } catch {
      setLocalError("Could not make a key right now. Try again.");
    } finally {
      setMaking(false);
    }
  }

  async function handleCopy() {
    if (!snippet) return;
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedId(current.id);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedId(null), 2200);
    } catch {
      setCopyFailed(true);
      const node = codeRef.current;
      if (node && typeof window !== "undefined") {
        const range = document.createRange();
        range.selectNodeContents(node);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    }
  }

  async function handleRemove(id: string) {
    if (working) return;
    setLocalError("");
    setRemovingId(id);
    try {
      const ok = await onRemove(id);
      if (ok) {
        setConfirmId(null);
      } else if (!error) {
        setLocalError("Could not disconnect right now. Try again.");
      }
    } catch {
      setLocalError("Could not disconnect right now. Try again.");
    } finally {
      setRemovingId(null);
    }
  }

  const isCopied = copiedId === current.id;

  return (
    <Modal title="Use Tend in your AI" wide busy={working} onClose={onClose}>
      <div className="outside-window">
        <p className="outside-promise">
          <ShieldCheck size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>
            It can look and suggest. Nothing changes until you say yes.
          </span>
        </p>

        {shownError && (
          <p className="outside-error" role="alert">
            {shownError}
          </p>
        )}

        {!data && !shownError ? (
          <div className="outside-loading" role="status">
            <span className="outside-dot" aria-hidden="true" />
            <span>Checking what is connected...</span>
          </div>
        ) : data ? (
          <>
            <section
              className="outside-section"
              aria-labelledby={pickerLabelId}
            >
              <h3 id={pickerLabelId} className="outside-heading">
                Pick your AI
              </h3>
              <div
                className="outside-picker"
                role="group"
                aria-labelledby={pickerLabelId}
              >
                {CLIENTS.map((client) => {
                  const active = client.id === current.id;
                  const unavailable = !data.online && client.needsOnline;
                  return (
                    <button
                      key={client.id}
                      type="button"
                      className={`outside-choice${unavailable ? " is-offline" : ""}`}
                      aria-pressed={active}
                      onClick={() => {
                        setSelected(client.id);
                        setLocalError("");
                        setCopyFailed(false);
                      }}
                    >
                      <NeutralTile mark={client.mark} selected={active} />
                      <span className="outside-choice-name">{client.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="outside-panel" aria-live="polite">
                {blockedOffline ? (
                  <p className="outside-offline-note">{current.offlineNote}</p>
                ) : snippet ? (
                  <>
                    <div className="outside-copy-head">
                      <span className="outside-copy-label">
                        {current.how === "sign-in"
                          ? "Address to paste"
                          : `Ready to paste for ${current.id === "other" ? customName.trim() || "your AI" : current.name}`}
                      </span>
                      <button
                        type="button"
                        className="outside-primary"
                        onClick={handleCopy}
                      >
                        {isCopied ? (
                          <>
                            <Check
                              size={15}
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy
                              size={15}
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                            Copy
                          </>
                        )}
                      </button>
                    </div>

                    <pre
                      ref={codeRef}
                      className="outside-code"
                      tabIndex={0}
                      aria-label={`Setup text for ${current.name}`}
                    >
                      <code>{snippet}</code>
                    </pre>

                    {copyFailed && (
                      <p className="outside-hint" role="status">
                        Could not copy automatically. Press Ctrl+C or Cmd+C to
                        copy the selected text.
                      </p>
                    )}

                    {current.how === "key" && (
                      <p className="outside-once">
                        This key is shown once. Copy it before you close this
                        window.
                      </p>
                    )}

                    <ol className="outside-steps">
                      {current.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <div className="outside-start">
                    <p className="outside-start-copy">{current.intro}</p>
                    {current.id === "other" && (
                      <div className="outside-field">
                        <label htmlFor={nameFieldId}>
                          Name for this connection (optional)
                        </label>
                        <input
                          id={nameFieldId}
                          type="text"
                          value={customName}
                          maxLength={40}
                          autoComplete="off"
                          placeholder="Raycast, Windsurf, or another app"
                          disabled={working}
                          onChange={(e) => setCustomName(e.target.value)}
                        />
                      </div>
                    )}
                    <div className="outside-start-action">
                      <button
                        type="button"
                        className="outside-primary"
                        disabled={working}
                        onClick={handleMakeKey}
                      >
                        {making ? (
                          <>
                            <span className="outside-dot" aria-hidden="true" />
                            Making a key...
                          </>
                        ) : current.id === "other" ? (
                          "Make key"
                        ) : (
                          `Make key for ${current.name}`
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section
              className="outside-section"
              aria-labelledby={connectedLabelId}
            >
              <div className="outside-heading-row">
                <h3 id={connectedLabelId} className="outside-heading">
                  Connected
                </h3>
                {data.links.length > 0 && (
                  <span className="outside-count">{data.links.length}</span>
                )}
              </div>

              {data.links.length === 0 ? (
                <p className="outside-empty">
                  Nothing is connected yet. Pick an AI above to get started.
                </p>
              ) : (
                <ul className="outside-list">
                  {data.links.map((link) => {
                    const confirming = confirmId === link.id;
                    const removing = removingId === link.id;
                    return (
                      <li key={link.id} className="outside-row">
                        <div className="outside-row-main">
                          <NeutralTile mark={markForName(link.name)} />
                          <div className="outside-row-info">
                            <div className="outside-row-top">
                              <strong>{link.name}</strong>
                              <span className="outside-how">
                                {link.how === "sign-in" ? "Signed in" : "Key"}
                              </span>
                            </div>
                            <p className="outside-row-meta">
                              <span>{formatLastUsed(link.lastUsedAt)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatSuggestions(link.suggested)}</span>
                            </p>
                          </div>
                          {!confirming && (
                            <button
                              type="button"
                              className="outside-disconnect"
                              disabled={working}
                              onClick={() => {
                                setLocalError("");
                                setConfirmId(link.id);
                              }}
                            >
                              Disconnect
                            </button>
                          )}
                        </div>

                        {confirming && (
                          <div className="outside-confirm" role="alert">
                            <p>
                              Disconnect {link.name}? It will stop being able to
                              see your workbooks.
                            </p>
                            <div className="outside-confirm-actions">
                              <button
                                type="button"
                                className="outside-danger"
                                disabled={working}
                                onClick={() => handleRemove(link.id)}
                              >
                                {removing
                                  ? "Disconnecting..."
                                  : `Disconnect ${link.name}`}
                              </button>
                              <button
                                type="button"
                                className="outside-quiet"
                                disabled={working}
                                onClick={() => setConfirmId(null)}
                              >
                                Keep
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
