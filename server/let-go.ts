import { currentWorkspaceId } from "./context.js";
import { event, type State } from "./domain.js";
import {
  Conflict,
  finishDeletion,
  forgetFile,
  updateMemoryState,
} from "./store.js";
import { bookOf } from "./versions.js";

/**
 * Deleting for good.
 *
 * Everything else here that says "delete" puts something away: the workbook
 * goes to the archive, a version stays in the history. That is the right
 * thing for a slip of the hand and the wrong one for somebody who means it,
 * and there is only so much room. After thirty saved workbooks nothing new
 * could be started, and there was no way to make any.
 *
 * Nothing that is still needed can be deleted: not the file the workbook in
 * hand came from, not one a saved workbook or an approved report points at.
 * It says which, instead of leaving a link that goes nowhere.
 */

type Kept = {
  id: string;
  name: string | null;
  independentOrigin: State["independentOrigin"] | null;
  independentCreatedAt: string | null;
  importedAt: string | null;
  importedOriginalId: string | null;
};
/** Enough of each saved copy to tell them apart, without reading them. */
const COPIES = `SELECT id,
  coalesce(state->>'archivedName',state->'projects'->0->>'name') AS name,
  state->>'independentOrigin' AS "independentOrigin",
  state->>'independentCreatedAt' AS "independentCreatedAt",
  state->>'lastSourceImportAt' AS "importedAt",
  state->>'workbookOriginalId' AS "importedOriginalId"
  FROM tend_workbook_archives WHERE workspace_id=$1`;
const named = (name: string | null) =>
  (name ?? "The workbook").replace(/\.(xlsx|csv)$/i, "");

/**
 * Whether anything in a workspace still leads to this file: the workbook it
 * was, or a record whose evidence opens it. A record keeps the file's id
 * wherever it goes, into what waits, what was accepted and every report that
 * was approved with it, so it is looked for in all of it at once. An id is
 * its own search term, and nothing else reads like one.
 */
const leadsTo = (s: State, id: string) =>
  JSON.stringify({
    ...s,
    workbook: null,
    importedWorkbook: null,
    activity: null,
  }).includes(id);

/** A saved workbook, and every version of it, unless the same workbook is
 *  open again or saved a second time. */
export async function letGoOfWorkbook(
  id: string,
  workspace = currentWorkspaceId(),
): Promise<State> {
  return updateMemoryState(async (s, db) => {
    const { rows } = await db.query<Kept>(COPIES, [workspace]);
    const gone = rows.find((one) => one.id === id);
    if (!gone) throw new Error("That workbook is not here any more.");
    const book = (one: Kept) =>
      bookOf({
        importedWorkbook: "kept",
        independentOrigin: one.independentOrigin ?? "imported",
        independentCreatedAt: one.independentCreatedAt ?? undefined,
        importedAt: one.importedAt,
        importedOriginalId: one.importedOriginalId,
      });
    await db.query(
      "DELETE FROM tend_workbook_archives WHERE workspace_id=$1 AND id=$2",
      [workspace, id],
    );
    const same = book(gone);
    const still = [
      bookOf(s),
      ...rows.filter((one) => one.id !== id).map(book),
    ].includes(same);
    if (!still)
      await db.query(
        "DELETE FROM tend_versions WHERE workspace_id=$1 AND book=$2",
        [workspace, same],
      );
    event(s, `Deleted ${named(gone.name)} for good`);
  }, workspace);
}

/** One file somebody brought in, from the list and from the disk. */
export async function letGoOfFile(
  id: string,
  workspace = currentWorkspaceId(),
): Promise<State> {
  let pending = "",
    what = "";
  const state = await updateMemoryState(async (s, db) => {
    const { rows } = await db.query<{ name: string; path: string }>(
      "SELECT name,path FROM tend_originals WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
      [workspace, id],
    );
    if (!rows.length) throw new Error("That file is not here any more.");
    const { name, path } = rows[0];
    what = name;
    if (s.importedOriginalId === id)
      throw new Conflict(
        `The workbook you have open came from ${name}, so the file is kept for as long as the workbook is.`,
      );
    if (leadsTo(s, id))
      throw new Conflict(
        `Your cost report rests on ${name}, so the file is kept with it.`,
      );
    const copies = await db.query<Kept & { came: boolean }>(
      `SELECT *,"importedOriginalId"=$2 AS came FROM (${COPIES} AND strpos(state::text,$2)>0) one LIMIT 1`,
      [workspace, id],
    );
    if (copies.rows.length)
      throw new Conflict(
        `${named(copies.rows[0].name)} ${copies.rows[0].came ? "came from this file" : `rests on ${name}`}. Delete that workbook first, then the file.`,
      );
    await db.query(
      "DELETE FROM tend_originals WHERE workspace_id=$1 AND id=$2",
      [workspace, id],
    );
    pending = await forgetFile(db, path);
    event(s, `Deleted the file ${name} for good`);
  }, workspace);
  await finishDeletion(pending).catch((cause) => {
    // It is written down, and tried again the next time Tend starts. Until
    // then it would be wrong to say that it is gone.
    throw new Error(
      `${what} is off your list, but another program has it open, so it is still on this computer. It is deleted the next time Tend starts.`,
      { cause },
    );
  });
  return state;
}
