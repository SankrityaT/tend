import { decode, encode } from "./calculation.js";
import { event } from "./domain.js";
import { following } from "./follow.js";
import { Conflict, getState, mutate } from "./store.js";
import { editsOf } from "./live-books.js";
import {
  claim,
  credentialOf,
  dueConnections,
  dueEverywhere,
  feedNamed,
  getConnection,
  refillSince,
  release,
  type Connection,
} from "./connections.js";
import { currentWorkspaceId, requestScope } from "./context.js";
import { wireFor } from "./sign-in.js";
import { lockOf } from "./closing.js";
import { drainable, forget, hold, MAX_HELD } from "./held.js";
import { FeedError, hide, type Wire } from "./feeds.js";
import { keepLines, linesSince } from "./ledger.js";
import { noteLanding } from "./landed.js";
import {
  collectFeed,
  linesHere,
  mergeLines,
  web,
  type Merged,
} from "./sync.js";

/**
 * Running a connection against the workbook it feeds. Two things are kept
 * apart on purpose. Going out to a provider is slow and may fail for
 * reasons that have nothing to do with us, so it happens first and
 * touches nothing; landing what came back is fast and happens inside the
 * lock everything else here uses.
 *
 * The cursor moves only once the lines are saved. Every other order of
 * events has the same failure: the run is interrupted between taking the
 * lines and writing them, the cursor has already moved on, and a day of
 * takings is simply missing from the books with nothing to show it ever
 * existed. Asking twice is free here, because a line is known by the
 * provider's own id; losing a line is not.
 */

export type Outcome = Merged & {
  connection: string;
  feed: string;
  pages: number;
  /** More is waiting: the next run carries on from here. */
  more: boolean;
  took: number;
};

/** How many times a save will stand aside for someone else's edit. */
const PATIENCE = 4;

export async function syncConnection(
  id: string,
  wire: Wire = web,
): Promise<Outcome> {
  const connection = await getConnection(id);
  if (!connection) throw new Error("That connection is no longer here.");
  const feed = feedNamed(connection.feed);
  if (!feed)
    throw new Error(
      `This workspace holds a connection to ${connection.feed}, which this version no longer knows how to read.`,
    );
  // One run at a time: a scheduled run and one the owner asked for must
  // not both be writing the same sheet.
  if (!(await claim(id)))
    throw new Error(`${connection.label} is already being brought in.`);

  const started = Date.now();
  let credential: Record<string, string> = {};
  try {
    credential = await credentialOf(id);
    const got = await collectFeed(
      feed,
      credential,
      connection.cursor,
      wireFor(credential, currentWorkspaceId(), wire),
    );
    // Kept first, as it came. The sheet is where it is worked on, and what
    // happens to a row there must not decide whether it was ever received.
    await keepLines(feed.id, got.lines, got.removed);

    // Anything this connection was holding for a month that has since
    // been opened again goes in first, ahead of what has just arrived,
    // because it happened first. They are only forgotten once the
    // workbook that took them is saved.
    const nowClosed = lockOf(await getState());
    const opened = await drainable(id, (period) =>
      Boolean(nowClosed.on(`${period}-01`)),
    );
    const waiting = opened.filter((one) => one.line);
    if (waiting.length)
      got.lines = [
        ...waiting.map((one) => one.line as (typeof got.lines)[number]),
        ...got.lines,
      ];
    const backAgain = opened
      .filter((one) => one.kind === "withdrawal")
      .map((one) => one.lineId);
    if (backAgain.length) got.removed = [...got.removed, ...backAgain];

    // Nothing to write is still a successful run, and says so plainly:
    // "nothing new" and "it did not run" look the same from outside and
    // mean entirely different things.
    let landed: Merged = {
      sheet: connection.sheet,
      added: 0,
      changed: 0,
      again: 0,
      waiting: 0,
      held: [],
      gone: 0,
      fresh: [],
      restated: [],
      taken: [],
      notes: [],
    };
    const since = await refillSince(id);
    const again = since ? await linesSince(feed.id, since) : [];
    if (got.lines.length || got.removed.length || again.length) {
      await following(async () => {
        for (let attempt = 0; ; attempt++) {
          const state = await getState();
          if (!state.importedWorkbook)
            throw new Error(
              "There is no workbook here for these lines to go into. Open or create one first.",
            );
          const m = decode(state.importedWorkbook);
          try {
            // Built here, inside the retry, not once before it: a month can
            // be signed between one attempt and the next, and each attempt
            // re-reads the state, so a stale lock can never be the one that
            // commits.
            const sheets = m.getWorksheetsProperties().map((one) => one.name);
            // After going back to an earlier version, what came since is put in
            // again from what was kept. Only what is missing: a row that is here
            // may have been put right by hand.
            const here = again.length ? linesHere(m) : null;
            landed = mergeLines(
              m,
              connection.sheet,
              here
                ? [
                    ...again.filter((one) => !here.has(one.lineId)),
                    ...got.lines,
                  ]
                : got.lines,
              got.removed,
              lockOf(state),
            );
            // An overlapping window that turned out to hold nothing new is
            // the ordinary case, not an edit. Saving here anyway would move
            // the workbook's version every hour for no reason, telling
            // everyone with it open that it had changed under them.
            //
            // Held lines are deliberately not counted here. A run that
            // refused everything changed nothing, and must leave the bytes
            // and the version exactly as they were.
            if (!landed.added && !landed.changed && !landed.gone) break;
            const bytes = encode(m);
            await mutate(state.revision, async (s, client) => {
              // Somebody typed while this was being worked out. That doesn't
              // move the revision, and this would write over it.
              const was = editsOf(state),
                is = editsOf(s);
              if (is.doc !== was.doc || is.seq !== was.seq)
                throw new Conflict("Somebody typed in the workbook meanwhile.");
              s.importedWorkbook = bytes;
              noteLanding(s, landed, sheets);
              // What was waiting is only forgotten in the same breath as
              // the workbook that finally took it.
              await forget(
                opened.map((one) => one.id),
                client,
              );
              event(
                s,
                `${feed.title}: ${said(landed)} on ${landed.sheet}`,
                [],
                connection.label,
              );
              return { feed: connection.label };
            });
            break;
          } catch (e) {
            // Somebody saved while this was merging. The merge is the same
            // whichever order it happens in, so it is simply done again on
            // top of their version rather than overwriting it.
            if (e instanceof Conflict && attempt < PATIENCE) {
              await new Promise((go) => setTimeout(go, 150 * (attempt + 1)));
              continue;
            }
            throw e;
          } finally {
            m.free();
          }
        }
      });
    }

    // Kept after the save and outside its transaction: losing this
    // costs a repeat next run, and the same refusal derives again.
    const keeping = landed.held.length
      ? await hold(id, landed.held).catch(() => ({ kept: 0, full: false }))
      : { kept: 0, full: false };
    const notes = [...got.notes, ...landed.notes];
    if (keeping.full)
      notes.push(
        `There are now ${MAX_HELD} lines waiting on closed months, which is as many as this keeps. Open the months they belong to, or take them off the connection.`,
      );
    if (waiting.length)
      notes.push(
        `${waiting.length} ${waiting.length === 1 ? "line that was" : "lines that were"} held back for a month that has since been opened went in with this run.`,
      );

    const outcome: Outcome = {
      ...landed,
      notes,
      connection: id,
      feed: feed.id,
      pages: got.pages,
      more: got.more,
      took: Date.now() - started,
    };
    await release(id, {
      // Only now, with the lines saved, is it safe to say they were taken.
      cursor: got.cursor,
      from: connection.cursor,
      added: landed.added,
      again: landed.again + landed.changed,
      took: outcome.took,
      error: null,
      more: got.more,
      refilled: since,
      tell: got.tell,
    });
    return outcome;
  } catch (e) {
    const why = hide(e instanceof Error ? e.message : String(e), credential);
    // Kept here, where the failure is still an object that knows what it
    // was. By the time it is a row in a table it is a sentence written
    // for whoever wrote the integration, and what the owner needs is
    // not in it.
    const status = e instanceof FeedError ? e.status : 0;
    await release(id, {
      // The cursor stays where it was: whatever was missed is asked for
      // again next time rather than stepped over.
      cursor: connection.cursor,
      from: connection.cursor,
      added: 0,
      again: 0,
      took: Date.now() - started,
      error: why.slice(0, 500),
      kind:
        status === 401 || status === 403
          ? "refused"
          : status === 0
            ? "unreachable"
            : "other",
    });
    throw e instanceof FeedError ? e : new Error(why, { cause: e });
  }
}

/** What happened, in the words someone would use about their own books. */
export function said(m: Merged) {
  const parts: string[] = [];
  if (m.added) parts.push(`${m.added} new`);
  if (m.changed) parts.push(`${m.changed} changed`);
  if (m.gone) parts.push(`${m.gone} withdrawn`);
  if (!parts.length) return "nothing new";
  return parts.join(", ");
}

export type Ran = { label: string; outcome?: Outcome; error?: string };

/**
 * The connections whose turn it is in this workspace, one after another
 * rather than all at once: they all end up writing the same workbook, so
 * racing them would only make them queue behind each other's locks.
 */
export async function syncDue(wire: Wire = web) {
  const done: Ran[] = [];
  for (const connection of await dueConnections())
    done.push(await runOne(connection, wire));
  return done;
}

async function runOne(connection: Connection, wire: Wire): Promise<Ran> {
  try {
    return {
      label: connection.label,
      outcome: await syncConnection(connection.id, wire),
    };
  } catch (e) {
    return {
      label: connection.label,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * How many connections one turn of the clock will run. A ceiling rather
 * than a target: everything not reached is reached on the next turn,
 * oldest first, so nothing is left out, only late.
 */
const PER_TICK = 24;

/**
 * Every connection anywhere on this server whose turn it has come.
 *
 * The clock has no request behind it, so it has no workspace either, and
 * everything under it has to be told whose books it is working on. This
 * is the only thing in the product that runs with nobody watching, and
 * it is the whole reason a connected account is worth having: if it runs
 * for the wrong workspace it runs for nobody, and every account anyone
 * connected simply never updates.
 */
export async function syncEveryoneDue(wire: Wire = web) {
  const done: Ran[] = [];
  for (const waiting of await dueEverywhere(PER_TICK))
    done.push(
      await requestScope.run(
        {
          id: waiting.workspace,
          userId: waiting.userId,
          sample: waiting.sample,
        },
        () => runOne(waiting.connection, wire),
      ),
    );
  return done;
}

/**
 * The clock. It checks far more often than any connection asks to be
 * run, so that a connection set to every fifteen minutes is late by
 * seconds rather than by a whole period of its own, and one that has just
 * rung is answered while somebody might still be looking.
 */
const TICK = 15_000;
let timer: NodeJS.Timeout | null = null;
/** One turn at a time. A slow turn must not have the next one start on
 *  top of it, or the same connection is asked twice at once. */
let turning = false;

export function startSyncing() {
  if (timer) return;
  timer = setInterval(() => {
    if (turning) return;
    turning = true;
    void syncEveryoneDue()
      .catch(() => {
        // A failed run is already recorded against its own connection,
        // with why. The clock's job is only to come back again.
      })
      .finally(() => {
        turning = false;
      });
  }, TICK);
  // The process should not be held open by a clock that is only waiting.
  timer.unref?.();
}

export function stopSyncing() {
  if (timer) clearInterval(timer);
  timer = null;
  turning = false;
}

export type { Connection };
