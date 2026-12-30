import { createHash, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { currentActor, currentRole, currentWorkspaceId } from "./context.js";
import type { State } from "./domain.js";
import { letGo, tell } from "./live.js";
import { atLeast, type LET_IN_AS, type Role } from "./rights.js";
import { abortRuns } from "./runs.js";
import { pool } from "./store.js";

/**
 * Who else a workspace is open to.
 *
 * Whose it is stands in tend_access and nowhere else, so there is one owner
 * and no way to end up with two or none. This is everybody they let in.
 *
 * Somebody is let in by a link. Tend does not send it: the owner copies it
 * and sends it however they talk to that person. It works once, for one
 * person, for a week, and only its fingerprint is kept here, so nobody who
 * reads this table can use one.
 */
export type LetInAs = (typeof LET_IN_AS)[number];
export const MOST_PEOPLE = 25;
const MOST_LINKS = 25;
const A_WEEK = "7 days";

const fingerprint = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const plainEmail = (email: string) => email.trim().toLowerCase();

/** What somebody is in a workspace that is not their own, or nothing. */
export async function standingIn(userId: string, workspace: string) {
  const { rows } = await pool.query<{
    role: LetInAs;
    money: boolean;
    owner: string | null;
  }>(
    `SELECT m.role, m.money, u.name AS owner FROM tend_members m
     JOIN tend_access a ON a.workspace_id=m.workspace_id
     LEFT JOIN "user" u ON u.id=a.user_id
     WHERE m.workspace_id=$1 AND m.user_id=$2`,
    [workspace, userId],
  );
  return rows[0] ?? null;
}

export type PlaceToGo = {
  /** Null is their own. */
  id: string | null;
  owner: string | null;
  role: Role;
  /** What the workbook in it is called. */
  book: string | null;
};
/** The workspaces somebody was let into. Their own is not one of them. */
export async function placesOf(userId: string): Promise<PlaceToGo[]> {
  const { rows } = await pool.query(
    `SELECT m.workspace_id AS id, m.role, u.name AS owner,
       coalesce(w.state->>'importedName', w.state->>'workbookName') AS book
     FROM tend_members m
     JOIN tend_workspaces w ON w.id=m.workspace_id
     JOIN tend_access a ON a.workspace_id=m.workspace_id
     LEFT JOIN "user" u ON u.id=a.user_id
     WHERE m.user_id=$1 ORDER BY m.created_at`,
    [userId],
  );
  return rows as PlaceToGo[];
}

export type Person = {
  id: string;
  name: string;
  /** Told to the owner only. */
  email: string | null;
  role: Role;
  money: boolean;
  you: boolean;
  since: string | null;
};
export async function people(): Promise<Person[]> {
  const me = currentActor(),
    owned = currentRole() === "owner";
  const workspace = currentWorkspaceId();
  const { rows } = await pool.query<{
    id: string;
    name: string | null;
    email: string | null;
    role: Role;
    money: boolean;
    since: Date | null;
  }>(
    `SELECT a.user_id AS id, u.name, u.email, 'owner' AS role, true AS money, NULL::timestamptz AS since, 0 AS first
     FROM tend_access a LEFT JOIN "user" u ON u.id=a.user_id WHERE a.workspace_id=$1
     UNION ALL
     SELECT m.user_id, u.name, u.email, m.role, m.money, m.created_at, 1
     FROM tend_members m LEFT JOIN "user" u ON u.id=m.user_id WHERE m.workspace_id=$1
     ORDER BY first, since`,
    [workspace],
  );
  const all: Person[] = rows.map((row) => ({
    id: row.id,
    name: row.name?.trim() || "Somebody",
    email: owned ? row.email : null,
    role: row.role,
    money: row.money,
    you: row.id === me?.userId,
    since: row.since ? new Date(row.since).toISOString() : null,
  }));
  // Local test mode has a workspace and nobody signed in to it.
  if (!all.some((one) => one.role === "owner"))
    all.unshift({
      id: me?.userId ?? "owner",
      name: me?.name ?? "You",
      email: null,
      role: "owner",
      money: true,
      you: owned,
      since: null,
    });
  return all;
}

export type Invite = {
  id: string;
  role: LetInAs;
  money: boolean;
  email: string | null;
  until: string;
};
/** The links that would still let somebody in. */
export async function invites(): Promise<Invite[]> {
  const { rows } = await pool.query(
    "SELECT id,role,money,email,expires_at AS until FROM tend_invites WHERE workspace_id=$1 AND used_by IS NULL AND expires_at>now() ORDER BY created_at DESC",
    [currentWorkspaceId()],
  );
  return rows.map((row) => ({
    ...row,
    until: new Date(row.until).toISOString(),
  })) as Invite[];
}

export async function invite(what: {
  role: LetInAs;
  money: boolean;
  email: string | null;
}): Promise<{ id: string; token: string }> {
  const workspace = currentWorkspaceId();
  if (currentActor()?.sample)
    throw new Error(
      "The sample is only yours to look at. Create an account to work with other people.",
    );
  const id = randomUUID(),
    token = randomBytes(24).toString("base64url");
  await locked(workspace, async (db) => {
    await db.query(
      "DELETE FROM tend_invites WHERE workspace_id=$1 AND used_by IS NULL AND expires_at<=now()",
      [workspace],
    );
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM tend_invites WHERE workspace_id=$1 AND used_by IS NULL",
      [workspace],
    );
    if (rows[0].n >= MOST_LINKS)
      throw new Error(
        `There are already ${MOST_LINKS} links nobody has used. Turn one off first.`,
      );
    await db.query(
      `INSERT INTO tend_invites(id,token_hash,workspace_id,role,money,email,created_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '${A_WEEK}')`,
      [
        id,
        fingerprint(token),
        workspace,
        what.role,
        // Only an editor is let see the accounts.
        what.role === "editor" && what.money,
        what.email ? plainEmail(what.email) : null,
        currentActor()?.userId ?? "test",
      ],
    );
  });
  return { id, token };
}
export async function cancelInvite(id: string) {
  await pool.query(
    "DELETE FROM tend_invites WHERE workspace_id=$1 AND id=$2 AND used_by IS NULL",
    [currentWorkspaceId(), id],
  );
}

type Asking = { id: string; email: string | null; sample: boolean };
const GONE =
  "This link doesn’t work any more. It was used, turned off, or is more than a week old. Ask for a new one.";

type Row = {
  id: string;
  workspace_id: string;
  role: LetInAs;
  money: boolean;
  email: string | null;
  owner_id: string;
  owner: string | null;
  book: string | null;
};
async function open(
  db: Pick<pg.PoolClient, "query">,
  token: string,
  hold = false,
): Promise<Row> {
  const { rows } = await db.query<Row>(
    `SELECT i.id,i.workspace_id,i.role,i.money,i.email,a.user_id AS owner_id,u.name AS owner,
       coalesce(w.state->>'importedName', w.state->>'workbookName') AS book
     FROM tend_invites i
     JOIN tend_workspaces w ON w.id=i.workspace_id
     JOIN tend_access a ON a.workspace_id=i.workspace_id
     LEFT JOIN "user" u ON u.id=a.user_id
     WHERE i.token_hash=$1 AND i.used_by IS NULL AND i.expires_at>now()${hold ? " FOR UPDATE OF i" : ""}`,
    [fingerprint(token)],
  );
  if (!rows[0]) throw new Error(GONE);
  return rows[0];
}

/** What a link is for, before it is used. */
export async function lookAt(token: string) {
  const found = await open(pool, token);
  return {
    owner: found.owner?.trim() || "Somebody",
    role: found.role,
    book: found.book,
    /** There is an address it was made for. Which one is not said here. */
    named: !!found.email,
  };
}

/** Use a link. Says which workspace it opened. */
export async function join(token: string, who: Asking): Promise<string> {
  if (who.sample)
    throw new Error("Create an account or sign in first, then open the link.");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // The workspace first and then the link, as everything here does, so that
    // how many people there are holds still while it is counted.
    const { workspace_id } = await open(db, token);
    await db.query("SELECT id FROM tend_workspaces WHERE id=$1 FOR UPDATE", [
      workspace_id,
    ]);
    const found = await open(db, token, true);
    if (found.owner_id === who.id)
      throw new Error(
        "This is your own workspace. Send the link to the person it is for.",
      );
    if (found.email && found.email !== plainEmail(who.email ?? ""))
      throw new Error(
        "This link was made for another email address. Sign in with that one, or ask for a new link.",
      );
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM tend_members WHERE workspace_id=$1",
      [found.workspace_id],
    );
    if (rows[0].n >= MOST_PEOPLE)
      throw new Error(
        `This workspace is open to ${MOST_PEOPLE} people already, which is as many as there can be.`,
      );
    await db.query(
      "INSERT INTO tend_members(workspace_id,user_id,role,money,invited_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=$3,money=$4",
      [found.workspace_id, who.id, found.role, found.money, found.owner_id],
    );
    await db.query(
      "UPDATE tend_invites SET used_by=$2,used_at=now() WHERE id=$1",
      [found.id, who.id],
    );
    await db.query("COMMIT");
    // Here already as something else, they come back as what they are now.
    letGo(found.workspace_id, who.id);
    tell(found.workspace_id, { type: "people" });
    return found.workspace_id;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}

/**
 * What somebody may do from now on. An agent already working for them was
 * given what they could do before, so if that was more it is stopped.
 */
export async function changePerson(
  userId: string,
  to: { role: LetInAs; money: boolean },
) {
  const workspace = currentWorkspaceId(),
    money = to.role === "editor" && to.money;
  const stopped = await locked(workspace, async (db) => {
    const { rows } = await db.query(
      "SELECT role,money FROM tend_members WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE",
      [workspace, userId],
    );
    if (!rows[0]) throw new Error("They are not in this workspace any more.");
    await db.query(
      "UPDATE tend_members SET role=$3,money=$4 WHERE workspace_id=$1 AND user_id=$2",
      [workspace, userId, to.role, money],
    );
    const less =
      !atLeast(to.role, rows[0].role as Role) || (rows[0].money && !money);
    return less ? stopRuns(db, userId, workspace) : [];
  });
  abortRuns(stopped);
  letGo(workspace, userId);
  tell(workspace, { type: "people" });
}

/**
 * Somebody goes, or is let go. What they changed keeps their name. What they
 * asked an agent for and nobody accepted goes with them, and so do the links
 * made for them.
 */
export async function removePerson(userId: string) {
  const workspace = currentWorkspaceId();
  const stopped = await locked(workspace, async (db) => {
    const { rowCount } = await db.query(
      "DELETE FROM tend_members WHERE workspace_id=$1 AND user_id=$2",
      [workspace, userId],
    );
    if (!rowCount) throw new Error("They are not in this workspace any more.");
    await db.query(
      `DELETE FROM tend_invites WHERE workspace_id=$1 AND used_by IS NULL AND email=(SELECT lower(email) FROM "user" WHERE id=$2)`,
      [workspace, userId],
    );
    return withdraw(db, userId, workspace);
  });
  abortRuns(stopped);
  letGo(workspace, userId);
  tell(workspace, { type: "people" });
}
/** Their account is being deleted: they leave everywhere they were let in. */
export async function forgetPerson(userId: string) {
  const db = await pool.connect();
  let stopped: string[] = [],
    left: string[];
  try {
    await db.query("BEGIN");
    const { rows } = await db.query<{ workspace_id: string }>(
      "DELETE FROM tend_members WHERE user_id=$1 RETURNING workspace_id",
      [userId],
    );
    left = rows.map((row) => row.workspace_id);
    if (left.length) stopped = await withdraw(db, userId);
    // That a link was used stays, and who by does not.
    await db.query(
      "UPDATE tend_invites SET email=NULL,used_by='' WHERE used_by=$1",
      [userId],
    );
    await db.query("UPDATE tend_run_budget SET asked_by='' WHERE asked_by=$1", [
      userId,
    ]);
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
  abortRuns(stopped);
  for (const workspace of left) {
    letGo(workspace, userId);
    tell(workspace, { type: "people" });
  }
}
/** An answer still being worked out is not kept: a run only saves what it
 *  found if it is still running when it is done. */
async function stopRuns(
  db: Pick<pg.PoolClient, "query">,
  userId: string,
  workspace?: string,
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    "UPDATE tend_runs SET status='cancelled',finished_at=now() WHERE asked_by=$1 AND status='running' AND ($2::text IS NULL OR workspace_id=$2) RETURNING id",
    [userId, workspace ?? null],
  );
  return rows.map((row) => row.id);
}
async function withdraw(
  db: Pick<pg.PoolClient, "query">,
  userId: string,
  workspace?: string,
) {
  const stopped = await stopRuns(db, userId, workspace);
  // What they asked for themselves alone was never anybody else's to keep.
  await db.query(
    "DELETE FROM tend_runs WHERE private AND asked_by=$1 AND ($2::text IS NULL OR workspace_id=$2)",
    [userId, workspace ?? null],
  );
  if (workspace)
    await db.query(
      "UPDATE tend_user_agents SET open_in=array_remove(open_in,$2) WHERE user_id=$1",
      [userId, workspace],
    );
  await db.query(
    "UPDATE tend_proposals p SET status='withdrawn',decided_at=now() FROM tend_runs r WHERE r.id=p.run_id AND r.asked_by=$1 AND p.status='pending' AND ($2::text IS NULL OR p.workspace_id=$2)",
    [userId, workspace ?? null],
  );
  return stopped;
}

/** One change to who is here at a time. */
async function locked<T>(
  workspace: string,
  run: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT id FROM tend_workspaces WHERE id=$1 FOR UPDATE", [
      workspace,
    ]);
    const out = await run(db);
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}

/**
 * The history as one person reads it. It is written from the owner's side,
 * where "You" is them; read by somebody else that has to be the owner's name,
 * and what they did themselves has to say "You".
 */
export function asReadBy(activity: State["activity"]): State["activity"] {
  const me = currentActor(),
    owned = currentRole() === "owner";
  return activity.map((one) =>
    one.by
      ? one.by === me?.userId
        ? { ...one, actor: "You" }
        : one
      : one.actor === "You" && !owned
        ? {
            ...one,
            actor: me?.ownerName ?? "The owner",
            by: "owner",
            action: withoutNotes(one.action),
          }
        : one,
  );
}
/** Before a workspace could be shared, what the owner told an agent about
 *  themselves was written out here, and what they later did with it didn't
 *  say which kind of note it was. None of it is said to anybody else. */
const withoutNotes = (action: string) =>
  action.replace(
    /^(Told Fin to remember about you|Kept|Improved and kept|Dismissed a suggestion|Asked Fin to forget|Moved to about you): .*$/s,
    "Changed a note",
  );
