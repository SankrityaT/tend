import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/buttons/button";
import { Segments } from "@/components/buttons/segments";
import { SwitchAlone } from "@/components/fields/fields";
import { can } from "../role";
import type { WorkspaceData } from "../types";
import { savedTheme, useTheme as wearTheme, type Theme } from "../theme";

/**
 * Everything about Tend that is a choice, on one page.
 *
 * Four parts, in the order people look for them: who you are, how it looks,
 * what the agents may do, and what is yours to take or to delete. The way to
 * take everything stands above the way to delete it.
 */

type Session = {
  user: { name: string; email: string | null };
  sample: boolean;
  test?: boolean;
} | null;

async function account(path: string, body: Record<string, unknown>) {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const said = (await response.json().catch(() => null)) as {
    message?: string;
    code?: string;
  } | null;
  if (response.ok) return;
  throw new Error(
    said?.code === "INVALID_PASSWORD"
      ? "That is not your password."
      : response.status === 429
        ? "Too many tries. Wait a minute, then try again."
        : (said?.message ?? "That could not be saved. Try again."),
  );
}

function Row({
  name,
  says,
  children,
  below,
  beside,
}: {
  name: string;
  says?: ReactNode;
  children?: ReactNode;
  below?: ReactNode;
  /** The control is small, and stays beside its words on a phone too. */
  beside?: boolean;
}) {
  return (
    <div className={beside ? "settings-row is-beside" : "settings-row"}>
      <div>
        <b>{name}</b>
        {says && <p>{says}</p>}
      </div>
      {children && <div>{children}</div>}
      {below}
    </div>
  );
}

export function SettingsView({
  session,
  data,
  onRenamed,
  onMemory,
  onOpenMemory,
  onOpenAgents,
  onOpenOutside,
  onPause,
  onExport,
  onDeleteContent,
  onDeleted,
  onPrivateWorkspace,
}: {
  session: Session;
  data: WorkspaceData;
  onRenamed: () => void;
  onMemory: (on: boolean) => void;
  onOpenMemory: () => void;
  onOpenAgents: () => void;
  /** Not for somebody with no account to open. */
  onOpenOutside?: () => void;
  onPause: (paused: boolean) => void;
  onExport: () => Promise<boolean>;
  onDeleteContent: () => Promise<boolean>;
  /** The account itself is gone. */
  onDeleted: () => void;
  onPrivateWorkspace: () => void;
}) {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const [form, setForm] = useState<
    "name" | "password" | "content" | "account" | null
  >(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const real = !!session && !session.sample && !session.test;
  const open = (which: typeof form) => {
    setError("");
    setSaved("");
    setForm((current) => (current === which ? null : which));
  };
  /** A form that says what went wrong in it, and closes when it worked. */
  const send =
    (run: (values: Record<string, string>) => Promise<string | void>) =>
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError("");
      const values = Object.fromEntries(
        new FormData(event.currentTarget),
      ) as Record<string, string>;
      try {
        const said = await run(values);
        setForm(null);
        setSaved(said ?? "Saved.");
      } catch (e) {
        setError((e as Error).message);
      }
    };
  const wrong = error && (
    <p className="tend-wrong" role="alert">
      {error}
    </p>
  );
  const model = data.provider;
  const owned = can(data, "owner");

  return (
    <section className="settings" aria-label="Settings">
      {saved && (
        <p role="status" className="tend-quiet">
          {saved}
        </p>
      )}

      <section className="settings-part" aria-label="You">
        <h2>You</h2>
        <div className="tend-card settings-rows">
          {session?.sample ? (
            <Row
              name="You are looking at the sample"
              says="Its numbers are made up and nothing of yours is in it. An account gives you a workspace of your own."
            >
              <Button kind="main" onPress={onPrivateWorkspace}>
                Create an account
              </Button>
            </Row>
          ) : (
            <>
              <Row
                name={session?.user.name ?? "You"}
                says={session?.user.email ?? "Local test session, no account"}
                below={
                  form === "name" && (
                    <form
                      className="settings-form"
                      onSubmit={send(async ({ name }) => {
                        if (!name.trim()) throw new Error("What is your name?");
                        await account("/update-user", { name: name.trim() });
                        onRenamed();
                        return "Your name is changed.";
                      })}
                    >
                      <label>
                        Your name
                        <input
                          className="tend-text"
                          name="name"
                          autoFocus
                          maxLength={80}
                          autoComplete="name"
                          defaultValue={session?.user.name}
                        />
                      </label>
                      {wrong}
                      <div>
                        <Button kind="main" type="submit">
                          Save name
                        </Button>
                        <Button kind="plain" onPress={() => open(null)}>
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )
                }
              >
                {real && (
                  <Button onPress={() => open("name")}>Change name</Button>
                )}
              </Row>
              {real && (
                <Row
                  name="Password"
                  says="At least 12 characters. Changing it signs you out everywhere else."
                  below={
                    form === "password" && (
                      <form
                        className="settings-form"
                        onSubmit={send(async ({ now, next }) => {
                          if (!now) throw new Error("What is it now?");
                          if (next.length < 12)
                            throw new Error(
                              "Use at least 12 characters for the new one.",
                            );
                          await account("/change-password", {
                            currentPassword: now,
                            newPassword: next,
                            revokeOtherSessions: true,
                          });
                          return "Your password is changed.";
                        })}
                      >
                        <label>
                          Password now
                          <input
                            className="tend-text"
                            name="now"
                            type="password"
                            autoFocus
                            autoComplete="current-password"
                          />
                        </label>
                        <label>
                          New password
                          <input
                            className="tend-text"
                            name="next"
                            type="password"
                            autoComplete="new-password"
                          />
                        </label>
                        {wrong}
                        <div>
                          <Button kind="main" type="submit">
                            Change password
                          </Button>
                          <Button kind="plain" onPress={() => open(null)}>
                            Cancel
                          </Button>
                        </div>
                      </form>
                    )
                  }
                >
                  <Button onPress={() => open("password")}>
                    Change password
                  </Button>
                </Row>
              )}
            </>
          )}
        </div>
      </section>

      <section className="settings-part" aria-label="Looks">
        <h2>Looks</h2>
        <div className="tend-card settings-rows">
          <Row name="Light or dark" says="Kept on this device only.">
            <Segments
              label="Light or dark"
              icons="line"
              options={[
                { id: "light", name: "Light" },
                { id: "dark", name: "Dark", icon: "moon" },
                { id: "system", name: "Automatic" },
              ]}
              value={theme}
              onChange={(id) => {
                setTheme(id as Theme);
                wearTheme(id as Theme);
              }}
            />
          </Row>
        </div>
      </section>

      <section className="settings-part" aria-label="Agents">
        <h2>Agents</h2>
        <div className="tend-card settings-rows">
          <Row
            name="Who works here"
            says="Their names, what each one is for and what it may do. None of them changes a workbook until you say yes."
          >
            <Button onPress={onOpenAgents}>Open agents</Button>
          </Row>
          {onOpenOutside && (
            <Row
              name="Use Tend in your AI"
              says="Ask about your sheet from Claude, Cursor or another AI you use. It can look and suggest, and nothing changes until you say yes."
            >
              <Button onPress={onOpenOutside}>Connect</Button>
            </Row>
          )}
          {owned && (
            <Row
              name="Work"
              says={
                data.paused
                  ? "Paused. Nothing is checked or answered until you let them go on."
                  : "They answer when you ask, and Fin checks a workbook when it arrives."
              }
            >
              <Button onPress={() => onPause(!data.paused)}>
                {data.paused ? "Let them work" : "Pause all"}
              </Button>
            </Row>
          )}
          {owned && (
            <Row
              beside
              name="Remember what I tell them"
              says={
                <>
                  Notes and decisions they may use later.{" "}
                  <button
                    type="button"
                    className="t-link-button"
                    onClick={onOpenMemory}
                  >
                    See what they remember
                  </button>
                </>
              }
            >
              <SwitchAlone
                label="Remember what I tell them"
                on={!data.memoryOff}
                onChange={onMemory}
              />
            </Row>
          )}
          <Row
            name="The AI behind them"
            says={
              model.offline
                ? "Off. This is a private workspace, and nothing in it can reach an AI."
                : model.configured
                  ? "Connected. When you ask, the cells an agent reads for its answer are sent to OpenAI. The arithmetic is always done here."
                  : "Not set up. Fin can still check totals and formulas. To ask things in your own words, whoever looks after this copy of Tend has to add an OpenAI key."
            }
          />
        </div>
      </section>

      {(owned || real) && (
        <section className="settings-part" aria-label="Your data">
          <h2>Your data</h2>
          <div className="tend-card settings-rows">
            {owned && (
              <>
                <Row
                  name="Take everything with you"
                  says="One file with every workbook as Excel, the files you brought in, your conversations and the work record."
                >
                  <Button
                    icons="line"
                    icon="download"
                    says={{
                      busy: "Packing it",
                      done: "Downloaded",
                      failed: "Not packed. Try again",
                    }}
                    onPress={onExport}
                  >
                    Download all
                  </Button>
                </Row>
                <Row
                  name="Empty this workspace"
                  says="Deletes the workbooks, files, reports and conversations here, and takes out anybody you let in. Your account stays. It cannot be undone."
                  below={
                    form === "content" && (
                      <form
                        className="settings-form"
                        onSubmit={send(async ({ word }) => {
                          if (word.trim() !== "DELETE WORKSPACE")
                            throw new Error("Type DELETE WORKSPACE to go on.");
                          if (!(await onDeleteContent()))
                            throw new Error("It was not deleted. Try again.");
                        })}
                      >
                        <label>
                          Type DELETE WORKSPACE
                          <input
                            className="tend-text"
                            name="word"
                            autoFocus
                            autoComplete="off"
                          />
                        </label>
                        {wrong}
                        <div>
                          <Button kind="main" type="submit">
                            Delete workspace content
                          </Button>
                          <Button kind="plain" onPress={() => open(null)}>
                            Keep it
                          </Button>
                        </div>
                      </form>
                    )
                  }
                >
                  <Button onPress={() => open("content")}>Empty it</Button>
                </Row>
              </>
            )}
            {real && (
              <Row
                name="Delete your account"
                says={
                  owned
                    ? "Deletes everything above and your sign-in with it. It cannot be undone."
                    : "Deletes your own workspace and your sign-in with it, and takes you out of this one. It cannot be undone."
                }
                below={
                  form === "account" && (
                    <form
                      className="settings-form"
                      onSubmit={send(async ({ password }) => {
                        if (!password.trim())
                          throw new Error("Type your password to go on.");
                        await account("/delete-user", { password });
                        onDeleted();
                      })}
                    >
                      <label>
                        Your password
                        <input
                          className="tend-text"
                          name="password"
                          type="password"
                          autoFocus
                          autoComplete="current-password"
                        />
                      </label>
                      {wrong}
                      <div>
                        <Button kind="main" type="submit">
                          Delete my account
                        </Button>
                        <Button kind="plain" onPress={() => open(null)}>
                          Keep it
                        </Button>
                      </div>
                    </form>
                  )
                }
              >
                <Button onPress={() => open("account")}>Delete account</Button>
              </Row>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
