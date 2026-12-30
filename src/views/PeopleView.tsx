import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/buttons/button";
import { SwitchAlone } from "@/components/fields/fields";
import { api } from "../api";
import { Modal } from "../Modal";
import { ROLES, whose, type Role } from "../role";
import { PersonFace } from "../ui/PersonFace";
import { Select } from "../ui/Select";
import "./people.css";

export type Person = {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  money: boolean;
  you: boolean;
};
type LetInAs = Exclude<Role, "owner">;
type Invite = {
  id: string;
  role: LetInAs;
  email: string | null;
  until: string;
};
export type Folks = { people: Person[]; invites: Invite[] };

const CHOICES = (["editor", "commenter", "viewer"] as const).map((role) => ({
  value: role,
  label: ROLES[role].name,
  hint: ROLES[role].may,
}));
const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "long" });

/**
 * Who else is in this workspace, and letting somebody in.
 *
 * One list and one button. Tend doesn't send anything to anybody, so what
 * the button makes is a link, and the person sends it themselves.
 */
export function PeopleView({
  sample,
  owner,
  owned,
  here,
  changed,
  onFolks,
  onLeft,
  onPrivateWorkspace,
}: {
  sample: boolean;
  /** Whose it is, where it is not this person's. */
  owner: string | null;
  owned: boolean;
  /** Whoever has it open now, by their id. */
  here: Set<string>;
  /** Goes up when somebody else came, went or was changed. */
  changed: number;
  onFolks: (folks: Folks) => void;
  onLeft: () => void;
  onPrivateWorkspace: () => void;
}) {
  const [folks, setFolks] = useState<Folks | null>(null);
  const [error, setError] = useState("");
  const [role, setRole] = useState<LetInAs>("editor");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [going, setGoing] = useState<Person | "me" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const tell = useRef(onFolks);
  tell.current = onFolks;
  const take = useCallback((next: Folks) => {
    setFolks(next);
    // Once somebody has used it, it is not one to send any more.
    setLink((link) =>
      link && !next.invites.some((one) => one.id === link.id) ? null : link,
    );
    tell.current(next);
  }, []);
  const ask = useCallback(
    async (path: string, body?: unknown) => {
      setError("");
      try {
        const next = await api<Folks & { id?: string; link?: string }>(
          path,
          body,
        );
        take({ people: next.people, invites: next.invites });
        return next;
      } catch (e) {
        setError((e as Error).message);
        return null;
      }
    },
    [take],
  );
  useEffect(() => {
    void ask("/people");
  }, [ask, changed]);

  if (sample)
    return (
      <div className="tend-card people-empty">
        <p>
          The sample is only for you to look at. With an account you can work in
          a sheet together with other people.
        </p>
        <Button kind="main" onPress={onPrivateWorkspace}>
          Create an account
        </Button>
      </div>
    );
  return (
    <section className="people" aria-label="People">
      {error && (
        <p className="tend-wrong" role="alert">
          {error}
        </p>
      )}
      {!owned && (
        <p className="tend-quiet">
          This is {whose(owner)}. Only {owner ?? "the owner"} can let people in
          or change what they can do.
        </p>
      )}
      <ul className="tend-card people-list">
        {!folks && !error && (
          <li className="tend-quiet" role="status">
            Looking who is here…
          </li>
        )}
        {folks?.people.map((one) => (
          <li key={one.id}>
            <PersonFace name={one.name} size={32} />
            <div className="people-who">
              <b>
                {one.name}
                {one.you && <span> (you)</span>}
              </b>
              {here.has(one.id) && <p className="people-here">Here now</p>}
              {one.email && <p>{one.email}</p>}
            </div>
            {!owned || one.role === "owner" ? (
              <span className="people-role">{ROLES[one.role].name}</span>
            ) : (
              <>
                <Select
                  label={`What ${one.name} can do`}
                  value={one.role as LetInAs}
                  choices={CHOICES}
                  onChange={(next) =>
                    void ask(`/people/${one.id}`, {
                      role: next,
                      money: one.money,
                    })
                  }
                />
                <Button
                  kind="plain"
                  icon="close"
                  bare
                  aria-label={`Remove ${one.name}`}
                  onPress={() => setGoing(one)}
                >
                  Remove
                </Button>
                {one.role === "editor" && (
                  <div className="people-money">
                    <span>
                      Can also open your connected accounts
                      <small>
                        Every payment they brought in, not only what is in the
                        sheet
                      </small>
                    </span>
                    <SwitchAlone
                      label={`${one.name} can open your connected accounts`}
                      on={one.money}
                      onChange={(money) =>
                        void ask(`/people/${one.id}`, {
                          role: one.role,
                          money,
                        })
                      }
                    />
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>

      {owned && (
        <div className="tend-card people-new">
          <b>Let somebody in</b>
          {link ? (
            <>
              <p>
                Send this to one person, however you talk to them. Whoever opens
                it first is in. It works once and runs out in a week.
              </p>
              <div className="people-link">
                <input
                  ref={field}
                  className="tend-text"
                  aria-label="Link to send"
                  readOnly
                  value={link.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  kind="main"
                  icon="copy"
                  says={{ done: "Copied", failed: "Copy it by hand" }}
                  onPress={async () => {
                    try {
                      await navigator.clipboard.writeText(link.url);
                      return true;
                    } catch {
                      field.current?.focus();
                      return false;
                    }
                  }}
                >
                  Copy link
                </Button>
              </div>
              <div>
                <Button kind="plain" onPress={() => setLink(null)}>
                  Make another
                </Button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void ask("/invites", {
                  role,
                  email: email.trim() || null,
                }).then((made) => {
                  if (!made?.link) return;
                  setLink({ id: made.id!, url: made.link });
                  setEmail("");
                });
              }}
            >
              <label>
                They can
                <Select
                  label="What they can do"
                  value={role}
                  choices={CHOICES}
                  onChange={setRole}
                />
              </label>
              <label>
                Only for this email address, if you like
                <input
                  className="tend-text"
                  type="email"
                  autoComplete="off"
                  placeholder="Leave empty for anybody with it"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
              <Button kind="main" icon="link" type="submit">
                Make a link
              </Button>
              <p>
                They will see everything in this workspace: the sheets, your
                other workbooks here, and what has been asked in the
                conversation so far.
              </p>
            </form>
          )}
        </div>
      )}

      {!!folks?.invites.length && (
        <ul className="tend-card people-list" aria-label="Links not used yet">
          {folks.invites.map((one) => (
            <li key={one.id}>
              <div className="people-who">
                <b>
                  {one.email
                    ? `A link for ${one.email}`
                    : "A link nobody has used yet"}
                </b>
                <p>
                  {ROLES[one.role].name}, until{" "}
                  {day.format(new Date(one.until))}
                </p>
              </div>
              <Button
                kind="plain"
                aria-label={`Turn off ${one.email ? `the link for ${one.email}` : "this link"}`}
                onPress={async () => {
                  await ask(`/invites/${one.id}/cancel`, {});
                  if (link?.id === one.id) setLink(null);
                }}
              >
                Turn off
              </Button>
            </li>
          ))}
        </ul>
      )}

      {!owned && (
        <div>
          <Button kind="plain" onPress={() => setGoing("me")}>
            Leave this workspace
          </Button>
        </div>
      )}

      {going && (
        <Modal
          title={
            going === "me"
              ? `Leave ${whose(owner)}?`
              : `Take ${going.name} out of this workspace?`
          }
          onClose={() => setGoing(null)}
        >
          <p>
            {going === "me"
              ? "You will need a new link to come back. What you changed stays, with your name on it."
              : "They can’t open it from that moment. What they changed stays, with their name on it. Suggestions they asked for that nobody has said yes to go away."}
          </p>
          {going !== "me" && !!folks?.invites.length && (
            <p>
              There is still a link here that nobody has used. If they might
              have it, turn it off as well.
            </p>
          )}
          <div className="t-dialog-actions">
            <Button kind="plain" onPress={() => setGoing(null)}>
              Cancel
            </Button>
            <Button
              kind="main"
              onPress={async () => {
                if (going === "me") {
                  try {
                    await api("/people/leave", {});
                    onLeft();
                  } catch (e) {
                    setError((e as Error).message);
                    setGoing(null);
                  }
                  return;
                }
                await ask(`/people/${going.id}/remove`, {});
                setGoing(null);
              }}
            >
              {going === "me" ? "Leave" : "Take them out"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
