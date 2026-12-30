import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { decode } from "./calculation.js";
import { compareWorkbooks, type Comparison } from "./compare.js";
import type { State } from "./domain.js";

/**
 * Every version of the owner's workbook, so that nothing is ever only gone.
 *
 * Undo lives in the page and ends with it. That is enough for a slip of the
 * hand and not for the thing people are actually afraid of, which is finding
 * out on Thursday that something went wrong on Monday. Three hands write in
 * this workbook: the owner's, an agent's once its work is approved, and a
 * connected account's on its own clock. Whichever of them it was, what the
 * sheet looked like before has to still be somewhere.
 *
 * A version is kept in the same transaction as the change that made it, so
 * there is no moment where the change is saved and the way back is not.
 *
 * Only the owner's own workbook has versions. The project's cost report is
 * worked out from records and rules that would not go back with it, and its
 * months are preserved when they are approved.
 */

type Db = Pick<pg.PoolClient, "query">;

/** Who did the work, where it was not the person whose books they are. */
export type Doer =
  | {
      agent: string;
      name: string;
      /** The suggestion that was said yes to. */
      proposal?: string;
      /** Who said yes, where it was not the owner. */
      yes?: { person: string; name: string };
    }
  | { feed: string }
  /** Somebody the owner let in, by hand. */
  | { person: string; name: string }
  /** Several people at once, by hand. The owner is the one with no id. */
  | { people: { id: string | null; name: string }[] };

export type Version = {
  id: string;
  at: string;
  /** What happened, in a few words: "Fixed the overtime column". */
  says: string;
  /** Null when the owner did it by hand. */
  doer: Doer | null;
  /** The workspace version it was saved as. */
  revision: number;
  /** The workbook looks like this now. */
  current: boolean;
  /** How it was when Tend first saw it. Always kept. */
  first: boolean;
};

export type VersionDetail = Version & {
  workbook: string;
  /** What this version changed, against the one before it. */
  did: Comparison | null;
  /** What has changed between this version and the workbook as it is. */
  since: Comparison | null;
};

/** How many versions one workbook keeps. */
export const KEEP = 80;
/** How much room all of a workspace's versions may take together. */
export const ROOM = 96 * 1024 * 1024;
/**
 * Saves by hand this close together are one sitting. Somebody typing in a
 * column and saving as they go has not made nine versions, and a list of
 * nine that differ by a cell each hides the one they are looking for.
 */
export const SITTING = 10 * 60_000;

/**
 * What one connected account brings in a day is one version. It asks every
 * hour, and a list with twenty-four of those in it has no room for the one
 * where somebody changed a formula.
 */
export const A_DAY = 24 * 60 * 60_000;

/** The words a save by hand is recorded with. */
export const BY_HAND = "Saved independent workbook edits";

/** Whose hand it was: "" the owner's, somebody else's by who they are, and
 *  null where it was no hand at all but an agent or an account. */
const handOf = (doer: Doer | null): string | null =>
  !doer
    ? ""
    : "person" in doer
      ? doer.person
      : "people" in doer
        ? doer.people
            .map((one) => one.id ?? "")
            .sort()
            .join(" ")
        : null;
const handsOf = (doer: Doer | null) =>
  !doer
    ? [{ id: null, name: "" }]
    : "person" in doer
      ? [{ id: doer.person, name: doer.name }]
      : "people" in doer
        ? doer.people
        : [];
/** Both of them, each once. */
function handsTogether(a: Doer | null, b: Doer | null): Doer | null {
  const all = new Map(
    [...handsOf(a), ...handsOf(b)].map((one) => [one.id, one]),
  );
  return all.size === 1 ? b : { people: [...all.values()] };
}

/**
 * Who did it, as the person asking would say it. It is kept from the owner's
 * side, where nobody named is them.
 */
export function doerFor(
  doer: Doer | null,
  reader: { id: string; owner: string } | null,
): Doer | null {
  if (doer && "people" in doer) {
    const mine = reader?.id ?? null;
    const names = doer.people
      .filter((one) => one.id !== mine)
      .map((one) =>
        one.id === null ? (reader?.owner ?? "The owner") : one.name,
      );
    if (names.length < doer.people.length) names.unshift("You");
    return {
      person: "several",
      name:
        names.slice(0, -1).join(", ") +
        (names.length > 1 ? " and " : "") +
        names.at(-1),
    };
  }
  if (!reader) return doer;
  if (!doer) return { person: "owner", name: reader.owner };
  if ("agent" in doer && doer.yes?.person === reader.id)
    return { ...doer, yes: { ...doer.yes, name: "you" } };
  return "person" in doer && doer.person === reader.id ? null : doer;
}

const markOf = (bytes: string) =>
  createHash("sha256").update(bytes).digest("hex");

/**
 * Which workbook this is, whatever it is called today. Renaming it, putting
 * it in the archive and taking it out again all leave it the same workbook,
 * and its history has to still be there afterwards.
 */
export function bookOf(
  s: Pick<
    State,
    | "importedWorkbook"
    | "independentOrigin"
    | "independentCreatedAt"
    | "importedAt"
    | "importedOriginalId"
  >,
): string | null {
  if (!s.importedWorkbook) return null;
  const born =
    s.independentOrigin === "created"
      ? ["created", s.independentCreatedAt ?? ""]
      : ["imported", s.importedAt ?? "", s.importedOriginalId ?? ""];
  return createHash("sha256").update(born.join("|")).digest("hex").slice(0, 32);
}

export const VERSIONS_TABLE = `CREATE TABLE IF NOT EXISTS tend_versions(
  id uuid PRIMARY KEY,
  seq bigserial NOT NULL,
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  book text NOT NULL,
  mark text NOT NULL,
  revision int NOT NULL,
  action text NOT NULL,
  doer jsonb,
  workbook text NOT NULL,
  size_bytes bigint NOT NULL,
  began_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tend_versions ADD COLUMN IF NOT EXISTS cursors jsonb;
ALTER TABLE tend_versions ADD COLUMN IF NOT EXISTS at_once boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS tend_versions_book ON tend_versions(workspace_id,book,seq DESC);`;

/** What the workbook was before a change, held while the change is made. */
export type Before = {
  book: string | null;
  workbook: string | null;
  /** The newest thing in the work record, to tell whether one was added. */
  lastEvent: string | undefined;
  /** When this workbook came to be, for the first version of it. */
  born: string | null;
  revision: number;
};

export function beforeChange(s: State): Before {
  return {
    book: bookOf(s),
    workbook: s.importedWorkbook,
    lastEvent: s.activity[0]?.id,
    born: s.independentCreatedAt ?? s.importedAt ?? null,
    revision: s.revision,
  };
}

/**
 * Keep what a change made, if it changed the workbook at all. Called inside
 * the transaction that saves the change, once it has been made.
 */
export async function keepVersion(
  db: Db,
  workspace: string,
  before: Before,
  s: State,
  doer: Doer | null = null,
  /** They were typing at the same time, so it is one sitting whoever it is. */
  atOnce = false,
): Promise<void> {
  const book = bookOf(s);
  const bytes = s.importedWorkbook;
  if (!book || !bytes) return;
  // Most changes in a workspace are not to the workbook: a rule confirmed, a
  // question answered, a routine saved. They cost one comparison here.
  if (before.book === book && before.workbook === bytes) return;

  const added = s.activity[0];
  const action =
    added && added.id !== before.lastEvent ? added.action : "Changed";
  const mark = markOf(bytes);
  const { rows } = await db.query(
    "SELECT id,mark,action,doer,at_once,began_at,(SELECT count(*)::int FROM tend_versions WHERE workspace_id=$1 AND book=$2) AS n FROM tend_versions WHERE workspace_id=$1 AND book=$2 ORDER BY seq DESC LIMIT 1",
    [workspace, book],
  );
  const last = rows[0];

  // Workbooks were here before versions were. The first change to one keeps
  // how it was as well, or the very first thing anybody might want back
  // would be the one thing that is missing.
  if (!last && before.book === book && before.workbook) {
    await insert(db, workspace, book, {
      mark: markOf(before.workbook),
      revision: before.revision,
      action:
        s.independentOrigin === "created"
          ? "Created independent workbook"
          : "Imported independent workbook",
      doer: null,
      workbook: before.workbook,
      // Nobody was writing it down then.
      cursors: null,
      at: before.born,
    });
  }
  if (last?.mark === mark) return;

  const cursors = await feedsNow(db, workspace);
  const age = last ? Date.now() - new Date(last.began_at).getTime() : Infinity;
  const sameSitting =
    action === BY_HAND &&
    last?.action === BY_HAND &&
    handOf(doer) !== null &&
    handOf(last.doer) !== null &&
    age < SITTING &&
    // Only with what was typed at once too. How it was before somebody else
    // began on it is a version of its own; from then on they are in it
    // together, and every turn they take isn't one.
    (handOf(doer) === handOf(last.doer) ||
      (atOnce && last.at_once && (await alreadyIn(db, workspace, book, doer))));
  const sameFeed =
    !!doer &&
    "feed" in doer &&
    (last?.doer as { feed?: string } | null)?.feed === doer.feed &&
    age < A_DAY;
  // The first version is how it was, and nothing is ever folded into that.
  if (last?.n > 1 && (sameSitting || sameFeed))
    await db.query(
      "UPDATE tend_versions SET mark=$2,revision=$3,workbook=$4,size_bytes=$5,action=$6,cursors=$7,doer=$8,at_once=$9,created_at=now() WHERE id=$1",
      [
        last.id,
        mark,
        s.revision,
        bytes,
        Buffer.byteLength(bytes),
        sameFeed ? together(last.action, action).slice(0, 400) : action,
        cursors,
        jsonOf(sameFeed ? doer : handsTogether(last.doer, doer)),
        atOnce,
      ],
    );
  else
    await insert(db, workspace, book, {
      mark,
      revision: s.revision,
      action,
      doer,
      workbook: bytes,
      cursors,
      at: null,
      atOnce,
    });
  await prune(db, workspace, book);
}

/** Whether everybody whose hand this was has typed here in this sitting. */
async function alreadyIn(
  db: Db,
  workspace: string,
  book: string,
  doer: Doer | null,
) {
  const { rows } = await db.query(
    "SELECT doer FROM tend_versions WHERE workspace_id=$1 AND book=$2 AND action=$3 AND at_once AND created_at>now()-$4*interval '1 millisecond'",
    [workspace, book, BY_HAND, SITTING],
  );
  const here = new Set(
    rows
      .flatMap((row) => handsOf(row.doer as Doer | null))
      .map((one) => one.id),
  );
  return handsOf(doer).every((one) => here.has(one.id));
}

const jsonOf = (doer: Doer | null) => (doer ? JSON.stringify(doer) : null);
async function insert(
  db: Db,
  workspace: string,
  book: string,
  one: {
    mark: string;
    revision: number;
    action: string;
    doer: Doer | null;
    workbook: string;
    cursors: string | null;
    at: string | null;
    atOnce?: boolean;
  },
) {
  await db.query(
    "INSERT INTO tend_versions(id,workspace_id,book,mark,revision,action,doer,workbook,size_bytes,cursors,at_once,began_at,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12,coalesce($11::timestamptz,now()),coalesce($11::timestamptz,now()))",
    [
      randomUUID(),
      workspace,
      book,
      one.mark,
      one.revision,
      one.action.slice(0, 400),
      jsonOf(one.doer),
      one.workbook,
      Buffer.byteLength(one.workbook),
      one.cursors,
      one.at,
      !!one.atOnce,
    ],
  );
}

/**
 * How far each connected account had got when a version was saved. A run
 * saves its lines first and its own place after, so at worst this is one run
 * behind what the workbook holds, and never ahead of it.
 */
async function feedsNow(db: Db, workspace: string): Promise<string | null> {
  const made = await db.query(
    "SELECT to_regclass('tend_connections') IS NOT NULL AS yes",
  );
  if (!made.rows[0].yes) return null;
  const { rows } = await db.query(
    "SELECT coalesce(jsonb_object_agg(id,cursor),'{}'::jsonb) AS reached FROM tend_connections WHERE workspace_id=$1",
    [workspace],
  );
  return JSON.stringify(rows[0].reached);
}

const KINDS = ["new", "changed", "withdrawn"];
/** Two runs of one account told as one: "3 new", then "2 new, 1 changed",
 *  is "5 new, 1 changed". */
export function together(before: string, now: string): string {
  const read = (action: string) => {
    const said = /^(.+?): (.+) on (.+)$/.exec(action);
    return (
      said && {
        feed: said[1],
        sheet: said[3],
        counts: KINDS.map((kind) =>
          Number(new RegExp(`(\\d+) ${kind}\\b`).exec(said[2])?.[1] ?? 0),
        ),
      }
    );
  };
  const a = read(before),
    b = read(now);
  if (!a || !b || a.feed !== b.feed || a.sheet !== b.sheet) return now;
  const said = KINDS.map((kind, i) => ({ kind, n: a.counts[i] + b.counts[i] }))
    .filter((one) => one.n)
    .map((one) => `${one.n} ${one.kind}`)
    .join(", ");
  return said ? `${b.feed}: ${said} on ${b.sheet}` : now;
}

/**
 * Let the oldest go once there are too many, or they take too much room.
 *
 * The first version of a workbook is never one too many: "how it was when I
 * brought it in" is what people go back to when everything since is in
 * doubt, and it is the one that would otherwise go first. That holds for the
 * ones put away as well. They give up their room before the one being worked
 * on does, and only then, when there is none left, their first.
 */
async function prune(db: Db, workspace: string, book: string) {
  await db.query(
    `DELETE FROM tend_versions WHERE id IN (
      SELECT id FROM (
        SELECT id,
          book=$2 AS open,
          seq=min(seq) OVER (PARTITION BY book) AS first,
          row_number() OVER (PARTITION BY book ORDER BY seq DESC) AS n,
          sum(size_bytes) OVER (ORDER BY (book=$2) DESC, seq DESC) AS room
        FROM tend_versions WHERE workspace_id=$1
      ) one WHERE (n>$3 AND NOT first) OR (room>$4 AND NOT (first AND open))
    )`,
    [workspace, book, KEEP, ROOM],
  );
}

const monthName = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
/** "2026-10" as anybody would say it. A day keeps its date. */
const inWords = (text: string) =>
  text.replace(/\b(\d{4})-(0[1-9]|1[0-2])\b(?!-\d)/g, (_, year, month) =>
    monthName.format(new Date(Date.UTC(+year, +month - 1, 1))),
  );

/** The work record's sentence, said as the name of a version. */
export function saying(action: string, doer: Doer | null): string {
  return inWords(plainly(action, doer));
}
function plainly(action: string, doer: Doer | null): string {
  if (action === BY_HAND) return "Edited by hand";
  if (doer && "agent" in doer) {
    const own = `Approved ${doer.name}'s `;
    if (action.startsWith(own)) {
      const what = action.slice(own.length);
      const work = /^work: (.+)$/.exec(what);
      const edit = /^edit to (.+)$/.exec(what);
      if (work) return work[1];
      if (edit) return `Changed ${edit[1]}`;
      return what ? what[0].toUpperCase() + what.slice(1) : "Changed";
    }
  }
  if (doer && "feed" in doer) {
    // "Stripe payments: 12 new on Payments": the account is already named
    // beside it.
    const said = action.slice(action.indexOf(": ") + 2);
    return said[0].toUpperCase() + said.slice(1);
  }
  const brought = /^Imported independent workbook(?:: (.+))?$/.exec(action);
  if (brought) return brought[1] ? `Brought in ${brought[1]}` : "Brought in";
  if (/^Created independent workbook/.test(action)) return "Started empty";
  const starter = /^Wrote the "(.+?)" starter/.exec(action);
  if (starter) return `Started from ${starter[1]}`;
  if (/^Opened an archived workbook/.test(action))
    return "Opened from the archive";
  return action;
}

type Row = {
  id: string;
  created_at: Date;
  action: string;
  doer: Doer | null;
  revision: number;
  mark: string;
  first: boolean;
};

const versionOf = (row: Row, now: string): Version => ({
  id: row.id,
  at: new Date(row.created_at).toISOString(),
  says: saying(row.action, row.doer),
  doer: row.doer,
  revision: row.revision,
  current: row.mark === now,
  first: row.first,
});

/** The versions of the workbook in hand, newest first. */
export async function listVersions(
  db: Db,
  workspace: string,
  s: State,
): Promise<Version[]> {
  const book = bookOf(s);
  if (!book || !s.importedWorkbook) return [];
  const now = markOf(s.importedWorkbook);
  const { rows } = await db.query(
    "SELECT id,created_at,action,doer,revision,mark,seq=min(seq) OVER () AS first FROM tend_versions WHERE workspace_id=$1 AND book=$2 ORDER BY seq DESC",
    [workspace, book],
  );
  // The same content can come round again, after going back. Only the newest
  // of them is "now", or the list would say so twice.
  let found = false;
  return (rows as Row[]).map((row) => {
    const one = versionOf(row, now);
    const current = one.current && !found;
    found ||= current;
    return { ...one, current };
  });
}

/** One version's bytes, of the workbook in hand and nobody else's. */
export async function versionBytes(
  db: Db,
  workspace: string,
  s: State,
  id: string,
): Promise<{ version: Version; workbook: string }> {
  const { rows } = await db.query(
    "SELECT id,created_at,action,doer,revision,mark,workbook,false AS first FROM tend_versions WHERE workspace_id=$1 AND book=$2 AND id=$3",
    [workspace, bookOf(s) ?? "", id],
  );
  if (!rows.length)
    throw new Error("That version is no longer kept for this workbook.");
  return {
    version: versionOf(rows[0] as Row, markOf(s.importedWorkbook ?? "")),
    workbook: String(rows[0].workbook),
  };
}

/**
 * The version to go back to, with everything that has to go back with it.
 *
 * A connected account remembers how far it has got. Left there, it would
 * never again be asked for what it brought since this version and this
 * version does not have: a week of takings gone, and nothing to say so. So
 * it is set back to where it was, and asks again. A line is known by the
 * provider's own id, so the ones that are already here are only recognised.
 *
 * A version from before an account was connected has no such place for it,
 * and asking afresh reaches back only a couple of months. So whatever was
 * received since is also put back from the ledger, which has all of it.
 */
export async function goBackTo(
  db: Db,
  workspace: string,
  s: State,
  id: string,
): Promise<{ version: Version; workbook: string }> {
  const found = await versionBytes(db, workspace, s, id);
  if ((await feedsNow(db, workspace)) !== null)
    await db.query(
      "UPDATE tend_connections c SET refill_since=(SELECT created_at FROM tend_versions WHERE workspace_id=$1 AND id=$2),cursor=coalesce((SELECT v.cursors->(c.id::text) FROM tend_versions v WHERE v.workspace_id=$1 AND v.id=$2),'{}'::jsonb) WHERE c.workspace_id=$1",
      [workspace, id],
    );
  return found;
}

/** A version to look at: what is in it, what it did, and what came after. */
export async function openVersion(
  db: Db,
  workspace: string,
  s: State,
  id: string,
): Promise<VersionDetail> {
  const { version, workbook } = await versionBytes(db, workspace, s, id);
  const { rows } = await db.query(
    "SELECT workbook FROM tend_versions WHERE workspace_id=$1 AND book=$2 AND seq<(SELECT seq FROM tend_versions WHERE id=$3) ORDER BY seq DESC LIMIT 1",
    [workspace, bookOf(s), id],
  );
  const older = rows[0] ? String(rows[0].workbook) : null;
  return {
    ...version,
    first: !older,
    workbook,
    did: older ? differ(older, workbook, "before", "this version") : null,
    since:
      s.importedWorkbook && s.importedWorkbook !== workbook
        ? differ(workbook, s.importedWorkbook, "this version", "now")
        : null,
  };
}

/** What is different between two versions, or nothing if one can't be read. */
function differ(
  a: string,
  b: string,
  mine: string,
  theirs: string,
): Comparison | null {
  try {
    const one = decode(a);
    try {
      const other = decode(b);
      try {
        return compareWorkbooks(one, other, { mine, theirs });
      } finally {
        other.free();
      }
    } finally {
      one.free();
    }
  } catch {
    // Looking at a version must not depend on being able to compare it.
    return null;
  }
}
