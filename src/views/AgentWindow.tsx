import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Shuffle } from "lucide-react";
import {
  AVATAR_COLORS,
  STARTERS,
  dealLook,
  type AgentDef,
  type AgentLook,
  type AvatarColorName,
  type AvatarShapeName,
} from "../../server/agent-defs";
import type { AgentMode } from "../../server/agent-profiles";
import { Modal } from "../Modal";
import { activeAgents, nameOf } from "../agents";
import { Avatar, AgentFace } from "../ui/AgentAvatar";
import type { WorkspaceData } from "../types";
import { JOBS, type AgentJob } from "./agent-jobs";
import "./agent-window.css";

export type AgentDraft = {
  id?: string;
  name: string;
  title: string;
  description: string;
  instructions: string;
  avatar: { shape: AvatarShapeName; color: AvatarColorName };
  can: { edit: boolean; sources: boolean; dashboards?: boolean };
  /** It belongs to whoever makes it, and not to the workspace. */
  mine: boolean;
  /** Others here may ask it. */
  open: boolean;
};
/** What was being written when a window was shut, by whose it was. */
export type AgentDrafts = Record<string, AgentDraft>;

const BLANK: AgentDraft = {
  name: "",
  title: "",
  description: "",
  instructions: "",
  avatar: { shape: "pebble", color: "violet" },
  can: { edit: true, sources: false },
  mine: false,
  open: false,
};
const COLOR_NAMES: Record<AvatarColorName, string> = {
  orange: "Orange",
  blue: "Blue",
  violet: "Violet",
  pink: "Pink",
  teal: "Teal",
  amber: "Amber",
  green: "Green",
  slate: "Slate",
};
const SHAPE_NAMES: Record<AvatarShapeName, string> = {
  cell: "spreadsheet cell",
  receipt: "receipt",
  blob: "stamp",
  pebble: "sticky note",
  arch: "folder",
  hex: "price tag",
  note: "hundred-dollar bill",
};
const lookName = (look: AgentLook) =>
  `${COLOR_NAMES[look.color]} ${SHAPE_NAMES[look.shape]}`;

function draftOf(agent: AgentDef): AgentDraft {
  return {
    id: agent.id,
    name: agent.name,
    title: agent.title,
    description: agent.description,
    instructions: agent.instructions,
    avatar: { ...agent.avatar },
    can: { ...agent.can },
    mine: !!agent.owner,
    open: !!agent.open,
  };
}
const same = (a: AgentDraft, b: AgentDraft) =>
  JSON.stringify(a) === JSON.stringify(b);

type Props = {
  data: WorkspaceData;
  /** Which one, or a new one. */
  id: AgentMode | "new";
  busy: boolean;
  /** Who alone can change the workspace's, where that is somebody else. */
  onlyFor: string | null;
  /** Other people are in this workspace. */
  others: boolean;
  /** Whoever this is is in other workspaces as well. */
  travels: boolean;
  /** Somebody looking around, who has nothing of their own. */
  sample: boolean;
  error: string;
  /** Kept outside, so that shutting the window by mistake loses nothing. */
  drafts: AgentDrafts;
  onSave: (draft: AgentDraft) => Promise<string | null>;
  onRemove: (id: string) => Promise<boolean>;
  onAsk: (id: AgentMode) => void;
  onClose: () => void;
};

/**
 * One agent, with room to think about it: made, changed, or only looked at.
 *
 * It opens over whatever somebody was doing and gives it back when shut. It
 * asks what the agent should do and what to call it. Everything else has an
 * answer already, and waits under "More choices".
 */
export function AgentWindow(props: Props) {
  const { data, id, onClose, onAsk, busy } = props;
  const agents = activeAgents(data);
  const current = agents.find((agent) => agent.id === id);
  const gone = id !== "new" && !current;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;
  const called = current ? nameOf(current, agents) : "";
  // Somebody else's: to ask, and not to look into.
  if (current?.owner && !current.owner.you)
    return (
      <Modal title={called} onClose={onClose}>
        <div className="agent-look-in">
          <AgentFace def={current} size={84} />
          <div>
            <p>{current.description || current.title}</p>
            <p>
              {current.owner.name} lets everybody here ask it. How they told it
              to work isn’t shown here. It does no more in this workspace than
              both of you may.
            </p>
          </div>
        </div>
        <div className="agent-window-foot">
          <button
            type="button"
            className="agents-primary"
            onClick={() => onAsk(current.id)}
          >
            Ask {called}
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal
      title={current ? `Change ${current.name}` : "New agent"}
      wide
      busy={busy}
      onClose={onClose}
    >
      <Editor {...props} agents={agents} current={current} />
    </Modal>
  );
}

function Editor({
  data,
  busy: working,
  onlyFor,
  others,
  travels,
  sample,
  error,
  drafts,
  agents,
  current,
  onSave,
  onRemove,
  onAsk,
  onClose,
}: Props & { agents: AgentDef[]; current?: AgentDef }) {
  const key = current?.id ?? "new";
  // What it is measured against: what is saved, or a blank one, dealt a look
  // nobody here has.
  const [blank] = useState<AgentDraft>(() => ({
    ...BLANK,
    mine: !!onlyFor,
    avatar: dealLook(agents.map((agent) => agent.avatar)),
  }));
  const saved = current ? draftOf(current) : blank;
  const [draft, setDraft] = useState<AgentDraft>(() => drafts[key] ?? saved);
  const [job, setJob] = useState<AgentJob | null>(null);
  /** As it was before a job was pressed, for pressing it again. */
  const before = useRef<AgentDraft | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const ids = {
    name: useId(),
    title: useId(),
    description: useId(),
    instructions: useId(),
  };
  const changed = !same(draft, saved);
  useEffect(() => {
    if (changed) drafts[key] = draft;
    else delete drafts[key];
  }, [changed, draft, drafts, key]);

  const busy = working || (!!onlyFor && !draft.mine);
  const set = <K extends keyof AgentDraft>(field: K, value: AgentDraft[K]) =>
    setDraft((d) => ({ ...d, [field]: value }));
  const may = (what: keyof AgentDraft["can"], yes: boolean) =>
    set("can", { ...draft.can, [what]: yes });
  // Alone in one workspace, an agent is simply there. Whose it is only means
  // something where there are others, or another place to take it to.
  const choosing =
    !current &&
    !sample &&
    !onlyFor &&
    (others || travels || agents.some((agent) => agent.owner?.you));
  // Fin and Rey keep their looks, so it is always clear who is working.
  const starter = STARTERS.some((agent) => agent.id === current?.id);
  const here = agents.filter((agent) => !agent.owner);

  function start(next: AgentJob) {
    // Pressed again: back to what was there, whoever had written it.
    if (job === next) {
      if (before.current) {
        const was = before.current;
        setDraft((d) => ({ ...was, avatar: d.avatar, mine: d.mine }));
      }
      setJob(null);
      return;
    }
    if (!job) before.current = draft;
    const theirs = before.current?.name.trim();
    const taken = new Set(agents.map((agent) => agent.name.toLowerCase()));
    let name = next.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++)
      name = `${next.name} ${n}`;
    setJob(next);
    setDraft((d) => ({
      ...d,
      name: theirs || name,
      title: next.title,
      description: next.description,
      instructions: next.instructions,
      can: { ...next.can },
    }));
  }
  const shuffle = () =>
    set(
      "avatar",
      dealLook(
        agents
          .filter((agent) => agent.id !== current?.id)
          .map((agent) => agent.avatar),
        Math.random,
        draft.avatar,
      ),
    );
  const does = [
    "Reads and checks the sheet",
    draft.can.edit && "Suggests changes. You say yes first",
    draft.can.sources && "Matches bills and payments to the sheet",
    draft.can.dashboards && "Draws charts",
  ].filter((line): line is string => !!line);

  return (
    <form
      className="agent-window"
      aria-label={current ? `Change ${current.name}` : "New agent"}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!(await onSave(draft))) return;
        delete drafts[key];
        onClose();
      }}
    >
      <aside
        className="agent-window-who"
        style={{
          background: `color-mix(in oklab, ${AVATAR_COLORS[draft.avatar.color]} 18%, var(--t-card))`,
        }}
      >
        <span
          key={`${draft.avatar.shape}-${draft.avatar.color}`}
          className="agent-window-face"
        >
          <Avatar
            shape={draft.avatar.shape}
            color={AVATAR_COLORS[draft.avatar.color]}
            size={112}
            seed={draft.id ?? "new"}
          />
        </span>
        <div className="agent-window-named">
          <strong>{draft.name.trim() || "No name yet"}</strong>
          {draft.title.trim() && <span>{draft.title}</span>}
          <span className="sr-only" aria-live="polite" data-look="">
            {lookName(draft.avatar)}
          </span>
        </div>
        {!starter && (
          <button
            type="button"
            className="agents-quiet agents-shuffle"
            onClick={shuffle}
            disabled={busy}
          >
            <Shuffle size={15} strokeWidth={1.75} aria-hidden="true" />
            Shuffle look
          </button>
        )}
        <ul aria-label="What it does">
          {does.map((line) => (
            <li key={line}>
              <Check size={14} strokeWidth={2.25} aria-hidden="true" />
              {line}
            </li>
          ))}
        </ul>
        {!data.provider.configured && current?.id !== "fin" && (
          <p>It can answer once AI is set up here.</p>
        )}
      </aside>

      <div className="agent-window-ask">
        <div className="agents-field">
          <label htmlFor={ids.description}>What should it do?</label>
          <textarea
            id={ids.description}
            className="agent-window-job"
            rows={3}
            value={draft.description}
            maxLength={300}
            placeholder="Say it the way you’d tell a person."
            onChange={(e) => set("description", e.target.value)}
          />
        </div>
        {!current && (
          <div
            className="agent-window-jobs"
            role="group"
            aria-label="Or start from one of these"
          >
            {JOBS.map((one) => (
              <button
                key={one.says}
                type="button"
                aria-pressed={job === one}
                onClick={() => start(one)}
              >
                {one.says}
              </button>
            ))}
          </div>
        )}
        <div className="agents-field">
          <label htmlFor={ids.name}>What’s it called?</label>
          <input
            id={ids.name}
            value={draft.name}
            maxLength={40}
            required
            autoComplete="off"
            placeholder="Penny"
            onChange={(e) => set("name", e.target.value)}
          />
        </div>
        {choosing && (
          <fieldset className="agent-window-whose">
            <legend>Who is it for?</legend>
            {(
              [
                [
                  false,
                  "Everybody here",
                  "It stays in this workspace. Anybody who may ask can ask it.",
                ],
                [
                  true,
                  "Just me",
                  "It comes with you into every workspace you’re in.",
                ],
              ] as const
            ).map(([value, name, says]) => (
              <label key={name}>
                <input
                  type="radio"
                  name={`${ids.name}-whose`}
                  checked={draft.mine === value}
                  onChange={() => set("mine", value)}
                />
                <span>
                  <strong>{name}</strong>
                  <small>{says}</small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {draft.mine && (others || draft.open) && (
          <div className="agents-can">
            <label>
              <input
                type="checkbox"
                checked={draft.open}
                onChange={(e) => set("open", e.target.checked)}
              />
              <span>
                <strong>Let other people here ask it too</strong>
                <small>It never does more than you may do here yourself.</small>
              </span>
            </label>
          </div>
        )}

        <details className="agent-window-more">
          <summary>
            More choices
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          </summary>
          <div className="agents-field">
            <label htmlFor={ids.instructions}>Rules to follow</label>
            <textarea
              id={ids.instructions}
              rows={4}
              value={draft.instructions}
              maxLength={2000}
              placeholder={
                "Keep answers short.\nAsk me before changing anything a customer has seen."
              }
              onChange={(e) => set("instructions", e.target.value)}
            />
            {draft.mine && (
              <small>
                Other people aren’t shown this. An agent can still let slip what
                it knows, so leave out what has to stay secret.
              </small>
            )}
          </div>
          <div className="agents-field">
            <label htmlFor={ids.title}>A few words under its name</label>
            <input
              id={ids.title}
              value={draft.title}
              maxLength={60}
              autoComplete="off"
              placeholder="Monthly bills"
              onChange={(e) => set("title", e.target.value)}
            />
          </div>
          <fieldset className="agents-can">
            <legend>What it may do</legend>
            {(
              [
                [
                  "edit",
                  "Suggest changes to the sheet",
                  "You say yes to each one before it’s written.",
                ],
                [
                  "sources",
                  "Match bills and payments",
                  "Compares the files and payments you brought in with the sheet.",
                ],
                [
                  "dashboards",
                  "Draw charts",
                  "From the numbers in the sheet. Changes nothing in it.",
                ],
              ] as const
            ).map(([what, name, says]) => (
              <label key={what}>
                <input
                  type="checkbox"
                  checked={!!draft.can[what]}
                  onChange={(e) => may(what, e.target.checked)}
                />
                <span>
                  <strong>{name}</strong>
                  <small>{says}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </details>
      </div>

      <div className="agent-window-foot">
        {busy && !working && (
          <p>Only {onlyFor} can change the ones that belong here.</p>
        )}
        {error && (
          <p className="agents-error" role="alert">
            {error}
          </p>
        )}
        {current && confirmRemove ? (
          <div className="agents-confirm" role="alert">
            <p>
              Remove {current.name}? Its past work keeps its name. You can make
              a new agent any time.
            </p>
            <div>
              <button
                type="button"
                className="agents-danger"
                disabled={busy}
                onClick={async () => {
                  if (!(await onRemove(current.id))) return;
                  delete drafts[key];
                  onClose();
                }}
              >
                Remove {current.name}
              </button>
              <button
                type="button"
                className="agents-quiet"
                onClick={() => setConfirmRemove(false)}
              >
                Keep
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="submit"
              className="agents-primary"
              disabled={busy || !draft.name.trim() || (!changed && !!current)}
            >
              {current ? "Save changes" : "Create agent"}
            </button>
            {current && changed && (
              <button
                type="button"
                className="agents-quiet"
                onClick={() => setDraft(saved)}
                disabled={busy}
              >
                Discard changes
              </button>
            )}
            {current && !changed && (
              <button
                type="button"
                className="agents-quiet"
                onClick={() => onAsk(current.id)}
                disabled={working}
              >
                Ask {current.name}
              </button>
            )}
            {current && (draft.mine || here.length > 1) && (
              <button
                type="button"
                className="agents-remove"
                onClick={() => setConfirmRemove(true)}
                disabled={busy}
              >
                Remove
              </button>
            )}
          </>
        )}
      </div>
    </form>
  );
}
