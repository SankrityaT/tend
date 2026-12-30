import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { decode, encode } from "./calculation.js";
import { marksOf, sayDrift } from "./closing.js";
import { calledSafely, currentActor, guest, requestScope } from "./context.js";
import { event, type State } from "./domain.js";
import {
  ARRIVAL,
  type Group,
  type RefusedFor,
  type Taken,
} from "./edit-marks.js";
import { populated } from "./files.js";
import { tell } from "./live.js";
import { LiveBook } from "./live-book.js";
import { pool } from "./store.js";
import {
  beforeChange,
  BY_HAND,
  keepVersion,
  SITTING,
  type Doer,
} from "./versions.js";

/**
 * The workbooks people have open together.
 *
 * What somebody types is written down in tend_edits and then sent to the
 * others. The workspace itself, which is one large piece, has it a few
 * seconds later. Until then this is ahead of it, so whatever reads the
 * workspace is given what is here, and whatever changes it waits its turn
 * and has this written down first.
 */
export const EDITS_TABLE = `CREATE TABLE IF NOT EXISTS tend_edits(
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  doc text NOT NULL,
  seq int NOT NULL,
  edit_id text NOT NULL,
  person text NOT NULL,
  name text NOT NULL,
  diffs jsonb NOT NULL,
  touches jsonb,
  shifts jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,doc,seq),
  UNIQUE(workspace_id,doc,edit_id)
);`;

/** So long after the last change, and so long after the first at most. */
const QUIET = 3000,
  LONGEST = 20_000;
/** A workbook nobody has changed for this long is put away. */
const IDLE = 10 * 60_000;
/** How far back a page that was away can catch up from. */
const KEEP = 3000;

type Open = {
  book: LiveBook;
  /** How much of it the workspace has. */
  saved: number;
  /** Who made what the workspace has not got yet. */
  authors: Map<string, { id: string | null; name: string }>;
  /** Everybody who has typed in it since it was opened here. */
  seen: Set<string>;
  /** The last change that somebody typed, and no account brought. */
  typed?: number;
  bytes?: { seq: number; text: string };
  since?: number;
  due?: NodeJS.Timeout;
  idle?: NodeJS.Timeout;
  /** It could not be put in the workspace, and why. What is typed is still
   *  kept, because taking something out may be what puts it right. */
  stuck?: string;
};
const books = new Map<string, Open>();

const turns = new Map<string, Promise<unknown>>();
/** One change to a workspace at a time. Not to be asked for by something
 *  that has its turn already. */
export function inTurn<T>(workspace: string, run: () => Promise<T>) {
  const mine = (turns.get(workspace) ?? Promise.resolve()).then(run, run);
  const over = mine.then(
    () => {},
    () => {},
  );
  turns.set(workspace, over);
  void over.then(() => {
    if (turns.get(workspace) === over) turns.delete(workspace);
  });
  return mine;
}

export type Edits = NonNullable<State["edits"]>;
/** Which run of changes the workbook is in. One nobody has changed together
 *  yet is known by what is in it. */
export function editsOf(s: Pick<State, "edits" | "importedWorkbook">): Edits {
  return (
    s.edits ?? {
      doc: createHash("sha256")
        .update(s.importedWorkbook ?? "")
        .digest("hex")
        .slice(0, 32),
      seq: 0,
      shifted: 0,
    }
  );
}
/** It is another copy now, so what was meant for the last is not for this. */
export const anew = (): Edits => ({ doc: randomUUID(), seq: 0, shifted: 0 });

function bytesOf(open: Open) {
  if (open.bytes?.seq !== open.book.seq)
    open.bytes = { seq: open.book.seq, text: encode(open.book.model) };
  return open.bytes.text;
}
/** The workspace as it really is: with what was typed since it was written. */
export function withEdits(workspace: string, s: State): State {
  const open = books.get(workspace);
  if (!open || !s.importedWorkbook) return s;
  const { doc, seq, arrived } = editsOf(s),
    { book } = open;
  if (doc !== book.doc || book.seq <= seq) return s;
  s.importedWorkbook = bytesOf(open);
  s.edits = {
    doc,
    seq: book.seq,
    shifted: book.lastShift,
    arrived,
    typed: open.typed ?? s.edits?.typed,
  };
  return s;
}

function putAway(workspace: string) {
  const open = books.get(workspace);
  if (!open) return;
  books.delete(workspace);
  clearTimeout(open.due);
  clearTimeout(open.idle);
  open.book.model.free();
}
/** The workbook was replaced, or the workspace is gone. */
export const forgetBook = putAway;

type EditRow = {
  seq: number;
  edit_id: string;
  person: string;
  name: string;
  diffs: string[];
  touches: Taken["touches"];
  shifts: Taken["shifts"];
};
const takenFrom = (row: EditRow): Taken => ({
  id: row.edit_id,
  seq: row.seq,
  person: row.person,
  name: row.name,
  diffs: row.diffs,
  touches: row.touches,
  shifts: row.shifts,
});

async function openBook(workspace: string): Promise<Open | null> {
  const there = books.get(workspace);
  if (there) return there;
  const { rows } = await pool.query<{ state: State; owner: string | null }>(
    `SELECT w.state, a.user_id AS owner FROM tend_workspaces w
     LEFT JOIN tend_access a ON a.workspace_id=w.id WHERE w.id=$1`,
    [workspace],
  );
  const s = rows[0]?.state;
  if (!s?.importedWorkbook) return null;
  const { doc, seq, shifted } = editsOf(s);
  const book = new LiveBook(decode(s.importedWorkbook), doc, seq, shifted);
  const open: Open = {
    book,
    saved: seq,
    authors: new Map(),
    seen: new Set(),
  };
  try {
    // Taken lately and in the workbook already, for one that is sent again.
    const known = await pool.query<
      Pick<EditRow, "edit_id" | "seq" | "touches">
    >(
      "SELECT edit_id,seq,touches FROM tend_edits WHERE workspace_id=$1 AND doc=$2 AND seq<=$3 ORDER BY seq DESC LIMIT 500",
      [workspace, doc, seq],
    );
    for (const { edit_id, seq, touches } of known.rows.reverse())
      book.note({ id: edit_id, touches, shifts: [] }, seq);
    // Taken and not in it: the server stopped before it was written down.
    const left = await pool.query<EditRow>(
      "SELECT * FROM tend_edits WHERE workspace_id=$1 AND doc=$2 AND seq>$3 ORDER BY seq",
      [workspace, doc, seq],
    );
    for (const row of left.rows) {
      book.put(takenFrom(row));
      author(open, row.person, row.name, row.person === rows[0].owner);
    }
  } catch (e) {
    book.model.free();
    throw e;
  }
  books.set(workspace, open);
  if (book.seq > open.saved) soon(workspace, open);
  else rest(workspace, open);
  return open;
}
function author(open: Open, person: string, name: string, owner: boolean) {
  open.authors.set(person, { id: owner ? null : person, name });
  open.seen.add(person);
  open.typed = open.book.seq;
}

function soon(workspace: string, open: Open) {
  open.since ??= Date.now();
  clearTimeout(open.due);
  clearTimeout(open.idle);
  open.due = setTimeout(
    () => {
      inTurn(workspace, () => writeDown(workspace)).catch((e) =>
        console.error(
          `What was typed together is kept but not in the workspace yet: ${(e as Error).message}`,
        ),
      );
    },
    Math.min(QUIET, Math.max(0, open.since + LONGEST - Date.now())),
  ).unref();
}

/**
 * Put what was typed into the workspace. It has its turn already.
 *
 * It does not move the workspace's revision. Nothing anybody has open is out
 * of date for it, because they have every one of these changes themselves.
 */
export function writeDown(workspace: string): Promise<void> {
  // Whoever it was that set this off, these are not theirs for that. Whose
  // they are is said for each.
  return requestScope.run({ id: workspace, userId: "", sample: false }, () =>
    writeOpen(workspace),
  );
}
async function writeOpen(workspace: string): Promise<void> {
  const open = books.get(workspace);
  if (!open || open.book.seq === open.saved) return;
  const { book } = open,
    upTo = book.seq;
  const db = await pool.connect();
  try {
    for (let sh = 0; sh < book.model.getWorksheetsProperties().length; sh++)
      populated(book.model, sh);
    await db.query("BEGIN");
    const { rows } = await db.query<{ state: State }>(
      "SELECT state FROM tend_workspaces WHERE id=$1 FOR UPDATE",
      [workspace],
    );
    const s = rows[0]?.state;
    if (!s || editsOf(s).doc !== book.doc) {
      await db.query("ROLLBACK");
      putAway(workspace);
      return;
    }
    const before = beforeChange(s),
      marks = marksOf(s),
      now = new Date().toISOString();
    s.importedWorkbook = bytesOf(open);
    s.edits = {
      doc: book.doc,
      seq: upTo,
      shifted: book.lastShift,
      arrived: s.edits?.arrived,
      typed: open.typed ?? s.edits?.typed,
    };
    // The next one to save a whole copy has to have started from this.
    s.sinceHand = { revision: s.revision, landed: [], edits: s.edits };
    const authors = [...open.authors.values()];
    sayDrift(
      s,
      marks,
      "typed in the workbook",
      authors.map((one) => one.name).join(" and "),
      now,
    );
    for (const { id, name } of authors) {
      // One line for a sitting, and not one for every few seconds of it.
      const last = s.activity.findIndex(
        (one) =>
          one.action === BY_HAND &&
          (one.by ?? null) === id &&
          (id !== null || one.actor === "You"),
      );
      if (
        last >= 0 &&
        Date.now() - new Date(s.activity[last].at).getTime() < SITTING
      )
        s.activity.splice(last, 1);
      event(s, BY_HAND, [], id === null ? "You" : name);
      if (id !== null) s.activity[0].by = id;
    }
    const text = JSON.stringify(s);
    if (Buffer.byteLength(text) > 16 * 1024 * 1024)
      throw new Error(
        "This workspace has grown past the 16 MB Tend can save in one piece. Take something out to go on.",
      );
    await db.query(
      "UPDATE tend_workspaces SET state=$2,updated_at=now() WHERE id=$1",
      [workspace, text],
    );
    await keepVersion(db, workspace, before, s, doerOf(authors), true);
    await tidy(db, workspace, book.doc, upTo);
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    open.stuck = (e as Error).message;
    tell(workspace, { type: "stuck", says: open.stuck });
    // Everything typed is in tend_edits. It is tried again.
    open.since = undefined;
    open.due = setTimeout(
      () => void inTurn(workspace, () => writeDown(workspace)).catch(() => {}),
      LONGEST,
    ).unref();
    throw e;
  } finally {
    db.release();
  }
  open.stuck = undefined;
  open.saved = upTo;
  open.since = undefined;
  open.authors.clear();
  clearTimeout(open.due);
  clearTimeout(open.idle);
  rest(workspace, open);
}
/** Put away once nobody has changed it for a while. */
function rest(workspace: string, open: Open) {
  clearTimeout(open.idle);
  open.idle = setTimeout(() => {
    void inTurn(workspace, async () => {
      if (books.get(workspace) === open && open.saved === open.book.seq)
        putAway(workspace);
    });
  }, IDLE).unref();
}
const doerOf = (authors: { id: string | null; name: string }[]): Doer | null =>
  authors.length === 1
    ? authors[0].id === null
      ? null
      : { person: authors[0].id, name: authors[0].name }
    : { people: authors };

export type Answer =
  | { seq: number; refused?: undefined; stuck?: string }
  | {
      /** How many of them were taken before the one that was not. */
      seq: number;
      took: number;
      refused: RefusedFor;
    };
/** Take what somebody typed, in the order they typed it. */
export function takeEdits(
  workspace: string,
  asked: { doc: string; base: number; groups: Group[] },
): Promise<Answer> {
  const me = currentActor()!,
    by = guest(),
    name = calledSafely(me.name);
  return inTurn(workspace, async () => {
    let open = await openBook(workspace);
    if (!open || open.book.doc !== asked.doc)
      return { seq: 0, took: 0, refused: "MOVED_ON" as const };
    // How it was before they began is written down first, so that it is a
    // version somebody can go back to. What stops that stops nobody typing.
    if (open.authors.size && !open.seen.has(me.userId)) {
      await writeDown(workspace).catch(() => {});
      open = await openBook(workspace);
      if (!open || open.book.doc !== asked.doc)
        return { seq: 0, took: 0, refused: "MOVED_ON" as const };
    }
    let took = 0;
    for (const group of asked.groups) {
      const no = (refused: RefusedFor) => ({
        seq: open?.book.seq ?? 0,
        took,
        refused,
      });
      if (open.book.placeOf(group.id) === undefined) {
        const refused = open.book.refuses(group, asked.base);
        if (refused) return no(refused);
        let told: Group;
        try {
          told = open.book.put(group);
        } catch {
          // Whatever half of it is in this copy goes with the copy.
          putAway(workspace);
          open = await openBook(workspace);
          return no("BAD");
        }
        const edit = {
          ...told,
          seq: open.book.seq,
          person: me.userId,
          name,
        };
        try {
          await writeRow(pool, workspace, asked.doc, edit);
        } catch (e) {
          // Not written down is not taken, and nobody was told of it. What
          // was before it is opened again, to be put in the workspace.
          putAway(workspace);
          await openBook(workspace).catch(() => {});
          throw e;
        }
        author(open, me.userId, name, !by);
        tell(workspace, {
          type: "edit",
          doc: asked.doc,
          edit,
        });
        soon(workspace, open);
      }
      took++;
    }
    return {
      seq: open.book.seq,
      ...(open.stuck ? { stuck: open.stuck } : {}),
    };
  });
}

/** Something typed is written down and nobody has the workbook open here any
 *  more. It is opened, because whatever comes next has to come after it. */
export async function openIfOwed(workspace: string) {
  if (books.has(workspace)) return;
  const { rows } = await pool.query(
    `SELECT 1 FROM tend_edits e JOIN tend_workspaces w ON w.id=e.workspace_id
     WHERE w.id=$1 AND (w.state->'edits' IS NULL
       OR e.doc=w.state->'edits'->>'doc' AND e.seq>(w.state->'edits'->>'seq')::int) LIMIT 1`,
    [workspace],
  );
  if (rows.length) await openBook(workspace);
}

/** The next change in the order, made by the server for somebody. */
export function arrival(
  now: Edits,
  what: Omit<Group, "id">,
  doer: Doer | null,
): Taken {
  const me = currentActor();
  return {
    ...what,
    id: `${ARRIVAL}${randomUUID()}:1`,
    seq: now.seq + 1,
    // Nobody, where it was an agent or an account. Whose hands are on the
    // sheet can be seen already, and theirs can't.
    person: !doer ? (me?.userId ?? "") : "person" in doer ? doer.person : "",
    name:
      doer && "feed" in doer
        ? doer.feed
        : doer && "name" in doer
          ? doer.name
          : calledSafely(me?.name),
  };
}
/** With the change to the workspace it is part of. */
export async function keepEdit(
  db: Pick<pg.PoolClient, "query">,
  workspace: string,
  doc: string,
  edit: Taken,
) {
  await writeRow(db, workspace, doc, edit);
  await tidy(db, workspace, doc, edit.seq);
}
/** It is saved. Everybody who has the workbook open gets it. */
export function arrived(workspace: string, doc: string, edit: Taken) {
  const open = books.get(workspace);
  if (open) {
    // Everything typed was written down before it, so it is the next one. If
    // it can't be put on, the workspace has it and is opened again.
    if (open.book.doc !== doc || open.book.seq !== edit.seq - 1)
      putAway(workspace);
    else
      try {
        open.book.put(edit);
        open.saved = edit.seq;
        rest(workspace, open);
      } catch {
        putAway(workspace);
      }
  }
  tell(workspace, { type: "edit", doc, edit });
}
const writeRow = (
  db: Pick<pg.PoolClient, "query">,
  workspace: string,
  doc: string,
  { seq, id, person, name, diffs, touches, shifts }: Taken,
) =>
  db.query(
    "INSERT INTO tend_edits(workspace_id,doc,seq,edit_id,person,name,diffs,touches,shifts) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [
      workspace,
      doc,
      seq,
      id,
      person,
      name,
      JSON.stringify(diffs),
      touches && JSON.stringify(touches),
      JSON.stringify(shifts),
    ],
  );
/** What nobody can be waiting for any more. */
const tidy = (
  db: Pick<pg.PoolClient, "query">,
  workspace: string,
  doc: string,
  upTo: number,
) =>
  db.query(
    "DELETE FROM tend_edits WHERE workspace_id=$1 AND (doc<>$2 OR seq<=$3)",
    [workspace, doc, upTo - KEEP],
  );

/** What was typed after a place in the order, for a page that was away. */
export function editsAfter(
  workspace: string,
  doc: string,
  after: number,
): Promise<{ doc: string; seq: number; edits: Taken[] } | null> {
  return inTurn(workspace, async () => {
    const open = await openBook(workspace);
    if (!open || open.book.doc !== doc || after > open.book.seq) return null;
    const { rows } = await pool.query<EditRow>(
      "SELECT * FROM tend_edits WHERE workspace_id=$1 AND doc=$2 AND seq>$3 ORDER BY seq",
      [workspace, doc, after],
    );
    // Further back than is kept, so they need the whole of it.
    if (rows.length !== open.book.seq - after) return null;
    return { doc, seq: open.book.seq, edits: rows.map(takenFrom) };
  });
}

/** Everything typed is put in the workspaces it is for: as the server stops,
 *  and as it starts, for when it was stopped without asking. */
export async function writeAllDown() {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT DISTINCT e.workspace_id AS id FROM tend_edits e JOIN tend_workspaces w ON w.id=e.workspace_id
     WHERE e.doc=w.state->'edits'->>'doc' AND e.seq>(w.state->'edits'->>'seq')::int OR w.state->'edits' IS NULL`,
  );
  for (const { id } of rows)
    await inTurn(id, async () => {
      await openBook(id);
      await writeDown(id);
    }).catch((e) =>
      console.error(
        `What was typed together in one workspace is still waiting: ${(e as Error).message}`,
      ),
    );
}
