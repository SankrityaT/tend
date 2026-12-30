import {
  agentsOf,
  MAX_AGENTS,
  saveAgent,
  STARTERS,
  type AgentDef,
  type AgentInput,
} from "./agents.js";
import { calledSafely } from "./context.js";
import type { State } from "./domain.js";
import type { Role } from "./rights.js";
import { pool } from "./store.js";

/**
 * Agents that belong to a person and not to a workspace.
 *
 * They are with whoever made them wherever that person is let in. Nobody else
 * can call one, or knows it is there, until it is opened to the people of a
 * workspace, one workspace at a time. How it was told to work stays with whose
 * it is either way.
 */
export const OWN_AGENTS_TABLE = `CREATE TABLE IF NOT EXISTS tend_user_agents(
  id text PRIMARY KEY,
  user_id text NOT NULL,
  def jsonb NOT NULL,
  open_in text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tend_user_agents_user ON tend_user_agents(user_id);`;

/** One that can be called here, with how it works. Never sent as it is. */
export type OwnAgent = AgentDef & {
  owner: { id: string; name: string; you: boolean };
  open: boolean;
  /** What whoever it belongs to may do here, which it can't do more than. */
  within: { role: Role; money: boolean };
};

type Row = {
  id: string;
  user_id: string;
  def: AgentDef;
  open: boolean;
  name: string | null;
  role: Role | null;
  money: boolean | null;
};
/**
 * The agents somebody can call in a workspace that are not the workspace's
 * own: theirs, and those others have opened there. Somebody who has left, or
 * may not ask here themselves, has none here that anybody can call.
 */
export async function ownAgents(
  userId: string,
  workspace: string,
): Promise<OwnAgent[]> {
  const { rows } = await pool.query<Row>(
    `SELECT a.id,a.user_id,a.def,$2=ANY(a.open_in) AS open,u.name,
       CASE WHEN w.user_id IS NOT NULL THEN 'owner' ELSE m.role END AS role,
       w.user_id IS NOT NULL OR coalesce(m.money,false) AS money
     FROM tend_user_agents a
     LEFT JOIN "user" u ON u.id=a.user_id
     LEFT JOIN tend_access w ON w.workspace_id=$2 AND w.user_id=a.user_id
     LEFT JOIN tend_members m ON m.workspace_id=$2 AND m.user_id=a.user_id
     WHERE a.user_id=$1 OR ($2=ANY(a.open_in)
       AND (w.user_id IS NOT NULL OR m.role IN ('editor','commenter')))
     ORDER BY a.user_id<>$1,a.created_at`,
    [userId, workspace],
  );
  return rows.map((row) => {
    const you = row.user_id === userId;
    return {
      ...row.def,
      id: row.id as AgentDef["id"],
      owner: { id: row.user_id, name: calledSafely(row.name ?? ""), you },
      open: row.open,
      // Local test mode has nobody signed in, and is the owner.
      within: { role: row.role ?? "owner", money: row.money || !row.role },
    };
  });
}

/** As anybody may see them. How one works is for whose it is. */
export const shown = ({
  within: _within,
  instructions,
  ...one
}: OwnAgent): AgentDef => ({
  ...one,
  instructions: one.owner.you ? instructions : "",
});

/** What is left beside the ones every workspace starts with. */
const MOST = MAX_AGENTS - STARTERS.length;
export async function saveOwn(
  userId: string,
  workspace: string,
  input: AgentInput,
  open: boolean,
): Promise<AgentDef> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // One change to somebody's agents at a time, so that there are never two
    // of one name or more than there may be.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `agents ${userId}`,
    ]);
    const { rows } = await db.query<{ id: string; def: AgentDef }>(
      "SELECT id,def FROM tend_user_agents WHERE user_id=$1 ORDER BY created_at",
      [userId],
    );
    if (input.id && !rows.some((row) => row.id === input.id))
      throw new Error("That agent no longer exists.");
    if (!input.id && rows.length >= MOST)
      throw new Error(`You can have up to ${MOST} agents of your own.`);
    // The same rules as for the workspace's own, beside the ones every
    // workspace starts with.
    const beside = {
      agents: [...structuredClone(STARTERS), ...rows.map((row) => row.def)],
    } as unknown as State;
    const saved = saveAgent(beside, input);
    await db.query(
      `INSERT INTO tend_user_agents(id,user_id,def,open_in) VALUES($1,$2,$3,CASE WHEN $5 THEN ARRAY[$4::text] ELSE '{}' END)
       ON CONFLICT(id) DO UPDATE SET def=$3,updated_at=now(),
         open_in=array_remove(tend_user_agents.open_in,$4::text) || CASE WHEN $5 THEN ARRAY[$4::text] ELSE '{}' END`,
      [saved.id, userId, JSON.stringify(saved), workspace, open],
    );
    await db.query("COMMIT");
    return saved;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function removeOwn(userId: string, id: string) {
  const { rowCount } = await pool.query(
    "DELETE FROM tend_user_agents WHERE id=$1 AND user_id=$2",
    [id, userId],
  );
  if (!rowCount) throw new Error("That agent no longer exists.");
}

/** How it is called in what everybody reads: "Ben Fictional’s Rey". The
 *  record is the owner's, so theirs go by their name alone. */
export const inFull = (
  one: Pick<AgentDef, "name" | "owner">,
  ownersOwn: boolean,
) => (one.owner && !ownersOwn ? `${one.owner.name}’s ${one.name}` : one.name);

/** The most of them a workspace remembers by name and face. */
const REMEMBERED = 60;
/** It has worked here, and what it did keeps its name whatever becomes of it. */
export function remember(s: State, one: OwnAgent, ownersOwn: boolean) {
  s.visiting = [
    {
      id: one.id,
      name: one.name,
      title: one.title,
      description: "",
      instructions: "",
      avatar: one.avatar,
      can: one.can,
      ...(ownersOwn
        ? {}
        : { owner: { id: one.owner.id, name: one.owner.name, you: false } }),
    },
    ...(s.visiting ?? []).filter((was) => was.id !== one.id),
  ].slice(0, REMEMBERED);
}

/** Everybody the page has to know: the workspace's, the ones that can be
 *  called, and the ones that were here. */
export function agentsHere(
  s: State,
  own: OwnAgent[],
  reader: string | undefined,
): AgentDef[] {
  const known = new Set(own.map((one) => one.id));
  return [
    ...agentsOf(s),
    ...own.map(shown),
    ...(s.visiting ?? [])
      .filter((one) => !known.has(one.id))
      .map((one) => ({
        ...one,
        away: true,
        ...(one.owner
          ? { owner: { ...one.owner, you: one.owner.id === reader } }
          : {}),
      })),
  ];
}
