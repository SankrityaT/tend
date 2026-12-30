import { createHash } from "node:crypto";
import type pg from "pg";
import { decode, encode } from "../calculation.js";
import { closeOn } from "../closing.js";
import { currentWorkspaceId } from "../context.js";
import { event, type State } from "../domain.js";
import { looksLikeBank, recordDecision, type Row } from "../reconcile.js";
import { getState, migrating, mutate, otherWorkbooks, pool } from "../store.js";
import {
  asked,
  decide,
  forget,
  knows,
  nothingYet,
  take,
  type Belief,
  type Knowledge,
  type Topic,
} from "./engine.js";
import { payments, unplaced, type Books } from "./payments.js";

/**
 * The engine, joined to a workspace: where what it knows is kept, which
 * files it reads, and how an answer gets into the sheet.
 */

/** Everything it can learn about. Another subject is another line here. */
const TOPICS: Topic<Books>[] = [payments];

type Db = Pick<pg.PoolClient, "query">;
export async function migrateKnowledge() {
  await migrating(async (db) => {
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_knowledge(workspace_id text PRIMARY KEY REFERENCES tend_workspaces(id) ON DELETE CASCADE,data jsonb NOT NULL)",
    );
  });
}
export async function knowledgeOf(
  db: Db = pool,
  workspace = currentWorkspaceId(),
): Promise<Knowledge> {
  const { rows } = await db.query(
    "SELECT data FROM tend_knowledge WHERE workspace_id=$1",
    [workspace],
  );
  return { ...nothingYet(), ...(rows[0]?.data as Partial<Knowledge>) };
}
/** Changes it under a lock, so that two answers at once are both kept. */
async function change(fn: (was: Knowledge) => Knowledge, db?: pg.PoolClient) {
  const workspace = currentWorkspaceId();
  const client = db ?? (await pool.connect());
  try {
    if (!db) await client.query("BEGIN");
    await client.query(
      "INSERT INTO tend_knowledge(workspace_id,data) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [workspace, JSON.stringify(nothingYet())],
    );
    await client.query(
      "SELECT 1 FROM tend_knowledge WHERE workspace_id=$1 FOR UPDATE",
      [workspace],
    );
    const next = fn(await knowledgeOf(client, workspace));
    await client.query(
      "UPDATE tend_knowledge SET data=$2 WHERE workspace_id=$1",
      [workspace, JSON.stringify(next)],
    );
    if (!db) await client.query("COMMIT");
    return next;
  } catch (e) {
    if (!db) await client.query("ROLLBACK");
    throw e;
  } finally {
    if (!db) client.release();
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const markOf = (bytes: string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** Reads whatever it has not read yet. A file is read once for good. */
async function study(s: State, was: Knowledge): Promise<Knowledge> {
  if (s.memoryOff) return was;
  const files = [
    ...(s.importedWorkbook
      ? [
          {
            name: s.importedName ?? "This workbook",
            workbook: s.importedWorkbook,
          },
        ]
      : []),
    ...(await otherWorkbooks()),
  ].filter((file) => !was.read.includes(markOf(file.workbook)));
  if (!files.length) return was;
  const noticed = files.flatMap((file) => {
    const model = decode(file.workbook);
    try {
      return TOPICS.flatMap((topic) =>
        topic.notice({ model, name: file.name, today: today() }),
      );
    } catch {
      // One file it cannot make sense of does not keep it from the others.
      return [];
    } finally {
      model.free();
    }
  });
  const marks = files.map((file) => markOf(file.workbook));
  return change((now) => ({
    ...take(now, noticed),
    read: [...now.read, ...marks].slice(-60),
  }));
}

type Seen = {
  sheet: string;
  row: number;
  date: string;
  amount: number | null;
  currency: string;
};
const seen = (row: Row): Seen => ({
  sheet: row.sheet,
  row: row.row,
  date: row.date,
  amount: row.net ?? row.gross,
  currency: row.currency,
});
type Item = { topic: string; subject: string; name: string; lines: Seen[] };
export type Brief = {
  revision: number;
  bank: boolean;
  /** Known already, and only waiting to be written down. */
  known: (Item & { belief: Belief })[];
  questions: (Item & { guess: Belief | null })[];
  nudge: number;
};
const booksOf = (s: State, model: Books["model"]): Books => ({
  model,
  name: s.importedName ?? "This workbook",
  today: today(),
  settled: (date) => !!closeOn(s, date.slice(0, 7)),
});

/** What it knows, what it would ask, and how much of that it may bring up. */
export async function brief(): Promise<Brief> {
  const s = await getState();
  const quiet = {
    revision: s.revision,
    bank: false,
    known: [],
    questions: [],
    nudge: 0,
  };
  if (!s.importedWorkbook) return quiet;
  const knowledge = await study(s, await knowledgeOf());
  const model = decode(s.importedWorkbook);
  try {
    const books = booksOf(s, model);
    if (!looksLikeBank(model).length) return quiet;
    const rows = unplaced(books);
    const out = decide(
      TOPICS.flatMap((topic) => topic.gaps(books)),
      knowledge,
      new Date(),
    );
    const item = (one: { topic: string; subject: string }): Item => {
      const lines = rows.get(one.subject) ?? [];
      return {
        topic: one.topic,
        subject: one.subject,
        name: lines[0]?.party || lines[0]?.description || one.subject,
        lines: lines.map(seen),
      };
    };
    return {
      revision: s.revision,
      bank: true,
      known: out.known.map((one) => ({ ...item(one), belief: one.belief })),
      questions: out.questions.map((one) => ({
        ...item(one),
        guess: one.guess,
      })),
      nudge: out.nudge,
    };
  } finally {
    model.free();
  }
}

/** Writes answers beside the payments they are about, all in one change. */
async function writeDown(
  revision: number,
  says: { subject: string; value: string }[],
  what: string,
  after?: (now: Knowledge) => Knowledge,
) {
  return mutate(revision, async (s, db) => {
    if (!s.importedWorkbook)
      throw new Error("There is no workbook open to write that into.");
    const model = decode(s.importedWorkbook);
    try {
      const rows = unplaced(booksOf(s, model));
      let n = 0;
      for (const { subject, value } of says)
        for (const row of rows.get(subject) ?? []) {
          recordDecision(model, row.sheet, row.row, value);
          n++;
        }
      if (!n) throw new Error("Those payments already have a name.");
      s.importedWorkbook = encode(model);
      event(s, `${what} (${n} ${n === 1 ? "payment" : "payments"})`);
    } finally {
      model.free();
    }
    if (after) await change(after, db);
  });
}

export async function answer(revision: number, subject: string, value: string) {
  const at = new Date();
  return writeDown(
    revision,
    [{ subject, value }],
    `Said what money from ${subject} is: ${value}`,
    (now) =>
      asked(
        take(now, [
          {
            topic: "payment",
            subject,
            value,
            by: "you",
            from: "an answer",
            at: at.toISOString(),
          },
        ]),
        { topic: "payment", subject },
        "answered",
        at,
      ),
  );
}
export const skip = (subject: string) =>
  change((now) =>
    asked(now, { topic: "payment", subject }, "skipped", new Date()),
  );
/** All of it, to be looked over and put right. */
export const learned = async () => knows(await knowledgeOf());
export const unlearn = (topic: string, subject: string) =>
  change((now) => forget(now, { topic, subject }));

/** Fills in everything it already knows, when somebody says yes to that. */
export async function fillIn(revision: number) {
  const { known } = await brief();
  return writeDown(
    revision,
    known.map((one) => ({ subject: one.subject, value: one.belief.value })),
    "Filled in payments the way you told me before",
  );
}
