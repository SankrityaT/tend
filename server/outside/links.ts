import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentDef } from "../agent-defs.js";
import {
  calledSafely,
  currentActor,
  currentWorkspaceId,
  requestScope,
  type Scope,
} from "../context.js";
import { standingIn } from "../members.js";
import type { OwnAgent } from "../own-agents.js";
import { getState, migrating, pool } from "../store.js";
import { disconnectApp, type SignedIn } from "./sign-in.js";

/**
 * The AIs somebody uses that are not Tend's, and may look at their books.
 *
 * Each is one link: whose it is, for which one workspace, and a key that only
 * it was given. What it may do there is what that person may do there on the
 * day it asks, looked up every time and never kept with the link. The key is
 * shown once and kept as a hash, so nobody who reads this table has one.
 */
const TABLE = `CREATE TABLE IF NOT EXISTS tend_outside(
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text UNIQUE,
  client_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  suggested int NOT NULL DEFAULT 0,
  cards boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS tend_outside_user ON tend_outside(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS tend_outside_client ON tend_outside(user_id,client_id) WHERE client_id IS NOT NULL;`;
export const migrateOutside = () =>
  migrating(async (db) => {
    await db.query(TABLE);
  });

/** So many for one person. A forgotten one is a door left open. */
export const MOST_LINKS = 10;
const PREFIX = "tend_";
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

export const linkName = z
  .string()
  .trim()
  .min(1, "Say which AI this is for.")
  .max(40)
  // It is written in the work record and said in sentences.
  .regex(/^[\p{L}\p{N} .&+'’()-]+$/u, "Use letters and numbers for the name.");

export type Link = {
  id: string;
  name: string;
  how: "key" | "sign-in";
  createdAt: string;
  lastUsedAt: string | null;
  suggested: number;
};
type Row = {
  id: string;
  user_id: string;
  workspace_id: string;
  name: string;
  client_id: string | null;
  created_at: Date;
  last_used_at: Date | null;
  suggested: number;
  cards: boolean;
};
const shown = (row: Row): Link => ({
  id: row.id,
  name: row.name,
  how: row.client_id ? "sign-in" : "key",
  createdAt: new Date(row.created_at).toISOString(),
  lastUsedAt: row.last_used_at
    ? new Date(row.last_used_at).toISOString()
    : null,
  suggested: row.suggested,
});

/** Somebody's own, for the workspace they are in. */
export async function listLinks(): Promise<Link[]> {
  const { rows } = await pool.query<Row>(
    "SELECT * FROM tend_outside WHERE user_id=$1 AND workspace_id=$2 ORDER BY created_at DESC",
    [currentActor()!.userId, currentWorkspaceId()],
  );
  return rows.map(shown);
}

/** A new one, and its key, which is never to be had again. */
export async function makeLink(name: string) {
  const me = currentActor()!;
  if (me.sample)
    throw new Error("Make an account first. The sample is only for looking.");
  const key = PREFIX + randomBytes(32).toString("base64url");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `outside ${me.userId}`,
    ]);
    const { rows } = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM tend_outside WHERE user_id=$1",
      [me.userId],
    );
    if (rows[0].n >= MOST_LINKS)
      throw new Error(
        `You have ${MOST_LINKS} connected, which is as many as there can be. Disconnect one you don’t use.`,
      );
    const made = await db.query<Row>(
      "INSERT INTO tend_outside(id,user_id,workspace_id,name,key_hash) VALUES($1,$2,$3,$4,$5) RETURNING *",
      [
        randomUUID(),
        me.userId,
        currentWorkspaceId(),
        linkName.parse(name),
        hashOf(key),
      ],
    );
    await db.query("COMMIT");
    return { link: shown(made.rows[0]), key };
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}

export async function removeLink(id: string) {
  const { userId } = currentActor()!;
  const { rows } = await pool.query<{ client_id: string | null }>(
    "DELETE FROM tend_outside WHERE id=$1 AND user_id=$2 RETURNING client_id",
    [id, userId],
  );
  // One that signed in is let go of there too, or it would be back at once.
  if (rows[0]?.client_id) await disconnectApp(userId, rows[0].client_id);
  return !!rows.length;
}

/** Whoever is asking from outside, and what they may do there today. */
export type Outsider = {
  link: {
    id: string;
    name: string;
    /** It can show Tend's cards. */
    cards: boolean;
  };
  scope: Scope;
  /** What it was let do when it was connected, where that was asked. */
  only?: { look: boolean; suggest: boolean };
  /** It lives on servers of its own, where its model can't get at what it was
   *  given. One with a key never does. */
  hosted?: boolean;
  /** It, as it stands beside the other agents in what it leaves behind. */
  agent: OwnAgent;
};

/** Every link has an agent of its own, called the same each time. */
export const agentOf = (link: string): AgentDef["id"] =>
  `a-${link.replace(/-/g, "").slice(0, 12)}`;

async function standing(row: Row): Promise<Outsider | null> {
  const { rows } = await pool.query<{ name: string; own: boolean }>(
    `SELECT u.name, EXISTS(SELECT 1 FROM tend_access WHERE user_id=$1 AND workspace_id=$2 AND NOT sample) AS own
     FROM "user" u WHERE u.id=$1`,
    [row.user_id, row.workspace_id],
  );
  const person = rows[0];
  if (!person) return null;
  const letIn = person.own
    ? null
    : await standingIn(row.user_id, row.workspace_id);
  // Taken out of the workspace, so are the AIs they brought.
  if (!person.own && !letIn) return null;
  const role = letIn?.role ?? "owner",
    money = letIn?.money ?? true;
  const agent: OwnAgent = {
    id: agentOf(row.id),
    name: row.name,
    title: "From outside Tend",
    description: "",
    instructions: "",
    avatar: { shape: "blob", color: "slate" },
    can: { edit: true, sources: true, dashboards: false },
    owner: { id: row.user_id, name: calledSafely(person.name), you: true },
    open: false,
    within: { role, money },
  };
  return {
    link: { id: row.id, name: row.name, cards: row.cards },
    agent,
    scope: {
      id: row.workspace_id,
      userId: row.user_id,
      name: person.name,
      role,
      money,
      ...(letIn ? { ownerName: letIn.owner?.trim() || "The owner" } : {}),
      sample: false,
      // What they told Tend about themselves is not for another AI to read.
      you: [],
      agents: [agent],
    },
  };
}

/** By the key it was given. Null for one that is wrong, gone or let go. */
export async function outsiderByKey(key: string): Promise<Outsider | null> {
  if (!key.startsWith(PREFIX) || key.length > 100) return null;
  const { rows } = await pool.query<Row>(
    "UPDATE tend_outside SET last_used_at=now() WHERE key_hash=$1 RETURNING *",
    [hashOf(key)],
  );
  return rows[0] ? standing(rows[0]) : null;
}

/**
 * One that signed in, which has said who it is and shown that it was let in.
 * It opens that person's own workspace. The first time, it is written down
 * beside the ones with a key, so that they see it and can let it go.
 */
export async function outsiderSignedIn(
  app: SignedIn,
): Promise<Outsider | null> {
  const workspace = "ws-" + app.userId;
  let { rows } = await pool.query<Row>(
    "UPDATE tend_outside SET last_used_at=now() WHERE user_id=$1 AND client_id=$2 RETURNING *",
    [app.userId, app.clientId],
  );
  if (!rows[0]) {
    // They may have made their account on the way, and never opened Tend.
    await pool.query(
      "INSERT INTO tend_access(user_id,workspace_id,sample) VALUES($1,$2,false) ON CONFLICT(user_id) DO NOTHING",
      [app.userId, workspace],
    );
    await requestScope.run(
      { id: workspace, userId: app.userId, sample: false },
      () => getState(),
    );
    const name = linkName.safeParse(app.clientName.slice(0, 40));
    ({ rows } = await pool.query<Row>(
      `INSERT INTO tend_outside(id,user_id,workspace_id,name,client_id,last_used_at) VALUES($1,$2,$3,$4,$5,now())
       ON CONFLICT(user_id,client_id) WHERE client_id IS NOT NULL DO UPDATE SET last_used_at=now() RETURNING *`,
      [
        randomUUID(),
        app.userId,
        workspace,
        name.success ? name.data : "Another AI",
        app.clientId,
      ],
    ));
  }
  const outsider = await standing(rows[0]);
  return (
    outsider && {
      ...outsider,
      hosted: app.hosted,
      only: {
        look: app.scopes.includes("tend:read"),
        suggest: app.scopes.includes("tend:suggest"),
      },
    }
  );
}

export const noteCards = (id: string, cards: boolean) =>
  pool.query("UPDATE tend_outside SET cards=$2 WHERE id=$1", [id, cards]);

export const countSuggestion = (id: string) =>
  pool.query("UPDATE tend_outside SET suggested=suggested+1 WHERE id=$1", [id]);

/** Somebody's go with them when they do. */
export const forgetLinks = (userId: string) =>
  pool.query("DELETE FROM tend_outside WHERE user_id=$1", [userId]);
