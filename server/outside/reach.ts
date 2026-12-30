import { randomUUID } from "node:crypto";
import type { AgentAnswer } from "../agent.js";
import {
  forWhoever,
  openTools,
  type LoopResult,
  type Proposal,
} from "../agent-loop.js";
import type { AgentTool } from "../agent-profiles.js";
import { resolve, type ResolvedAgent } from "../agents.js";
import { aware } from "../aware.js";
import { appOrigin } from "../config.js";
import { currentWorkspaceId } from "../context.js";
import type { State } from "../domain.js";
import { outdated } from "../edit-marks.js";
import { editsOf } from "../live-books.js";
import { memoryForAgents } from "../memory.js";
import { atLeast } from "../rights.js";
import {
  finished,
  getRun,
  snapshotOf,
  startRun,
  withOtherWorkbooks,
} from "../runs.js";
import { Conflict, getState, pool, reachableWorkbooks } from "../store.js";
import { countSuggestion, type Outsider } from "./links.js";
import { readFirst, type Reach } from "./tools.js";

/** The agents' tools that an AI outside can come to use, and no others. */
const TOOLS: AgentTool[] = [
  "inspect_workbook",
  "check_workbook",
  "read_range",
  "query_table",
  "find_cells",
  "trace_dependencies",
  "why_not_found",
  "solve_for",
  "compare_workbooks",
  "what_came_in",
  "what_a_month_came_to",
  "tie_out",
  "propose_edits",
  "propose_cleanup",
];
/** What is in the tables, for the card and for whoever asks how it went. */
export type SuggestionRow = {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  rationale: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  base_revision: number;
  base_edits: { doc: string; seq: number } | null;
};
export type Standing = "waiting" | "yes" | "no" | "taken_back" | "out_of_date";
const standingOf = (row: SuggestionRow, s: State): Standing =>
  row.status === "approved"
    ? "yes"
    : row.status === "rejected"
      ? "no"
      : row.status === "withdrawn"
        ? "taken_back"
        : outdated(row, { revision: s.revision, edits: editsOf(s) })
          ? "out_of_date"
          : "waiting";

/** Where in Tend a person says yes. */
export const TEND = `${appOrigin}/#home`;
const SHOWN = 12;

/** A suggestion as somebody reads it: what is there, and what would be. */
export function cardOf(row: SuggestionRow, s: State) {
  const p = row.payload as {
    title?: string;
    changes?: {
      cell: string;
      before: string;
      beforeValue?: string;
      after: string;
      afterValue?: string;
    }[];
    fills?: { range: string; formula: string }[];
    new_sheets?: string[];
    steps?: {
      changed: number;
      samples?: { cell: string; before: string; after: string }[];
    }[];
    changed?: number;
  };
  const all = p.steps
    ? p.steps.flatMap((step) => step.samples ?? [])
    : (p.changes ?? []).map((one) => ({
        cell: one.cell,
        before: one.beforeValue ?? one.before,
        after: one.afterValue ?? one.after,
      }));
  return {
    kind: "suggestion" as const,
    id: row.id,
    title: p.title ?? "A change",
    why: row.rationale,
    workbook: s.importedName ?? "Workbook",
    status: standingOf(row, s),
    changes: all.slice(0, SHOWN),
    more: Math.max(0, (p.steps ? (p.changed ?? 0) : all.length) - SHOWN),
    newSheets: p.new_sheets ?? [],
    formulas: (p.fills ?? []).map(({ range, formula }) => ({ range, formula })),
    openAt: TEND,
  };
}
export type Card = ReturnType<typeof cardOf>;

const SAID: Record<Standing, string> = {
  waiting:
    "Waiting. Nothing has changed yet. The person says yes or no in Tend, in the conversation.",
  yes: "They said yes, and it is in the workbook.",
  no: "They said no. Nothing changed.",
  taken_back: "It was taken back. Nothing changed.",
  out_of_date:
    "The sheet changed after this was suggested, so it can't be said yes to any more. Look again and make a fresh one if it is still wanted.",
};
export const told = (card: Card) => ({
  id: card.id,
  title: card.title,
  status: card.status,
  what_that_means: SAID[card.status],
});

export async function suggestionBy(agent: string, id: string) {
  const { rows } = await pool.query<SuggestionRow>(
    "SELECT id,kind,payload,rationale,status,base_revision,base_edits FROM tend_proposals WHERE workspace_id=$1 AND agent_id=$2 AND id=$3",
    [currentWorkspaceId(), agent, id],
  );
  if (!rows[0]) throw new Error("You have made no suggestion with that id.");
  return cardOf(rows[0], await getState());
}

/** What a run asked from outside leaves behind: the work, and one line. */
function resultOf(proposals: Proposal[], events: LoopResult["events"]) {
  const title = String(proposals[0]?.payload.title ?? "A change");
  return {
    answer: {
      summary: title,
      sources: proposals.flatMap((one) => one.sources).slice(0, 20),
      questions: [],
      mappings: [],
      dashboard: null,
      workbookMapping: null,
      mode: "outside",
      tokens: 0,
    } as unknown as AgentAnswer,
    proposals,
    events,
    inputTokens: 0,
    outputTokens: 0,
    model: "outside",
  } satisfies LoopResult;
}

/**
 * The books, opened for one request from outside and shut after it.
 *
 * Whoever it is stands in the workspace as the person whose AI it is
 * (`requestScope` is theirs by now), so what they can't see it can't either.
 */
export async function open(outsider: Outsider) {
  const original = await getState();
  const { agent } = outsider,
    given: ResolvedAgent = { ...resolve(agent), tools: TOOLS };
  const target = original.importedWorkbook ? "imported" : "project";
  const snapshot = snapshotOf(original, target);
  snapshot.within = agent.within;
  snapshot.accounts = [];
  const canSuggest =
    atLeast(agent.within.role, "commenter") &&
    target === "imported" &&
    !original.paused;

  let tools: ReturnType<typeof openTools> | undefined;
  const named = async (name: unknown) => {
    const wanted = typeof name === "string" ? name.trim().toLowerCase() : "";
    const there = wanted
      ? (await reachableWorkbooks()).find(
          (one) => one.name.toLowerCase() === wanted,
        )
      : undefined;
    return there ? [there.id] : [];
  };
  const opened = async (args: Record<string, unknown>) => {
    if (!tools) {
      await withOtherWorkbooks(
        snapshot,
        target,
        currentWorkspaceId(),
        await named(args.workbook),
      );
      tools = openTools(snapshot, forWhoever(snapshot, given), async () => {});
    }
    return tools;
  };
  const answered = (text: string) => {
    const said = JSON.parse(text) as { error?: string };
    if (said && typeof said === "object" && typeof said.error === "string")
      throw new Error(said.error);
    return said as unknown;
  };

  const reach: Reach = {
    s: snapshot,
    use: async (tool, args) =>
      answered(
        await (
          await opened(args)
        ).execute(tool, { ...args, version: snapshot.revision }),
      ),

    connected: async () => (await aware()).length,

    async around() {
      const looked = (await reach.use("inspect_workbook", {})) as {
        map: {
          sheets: {
            name: string;
            rows: number;
            columns: number;
            headerRow: number | null;
            headers: string[];
          }[];
        };
      };
      const [accounts, others, mine] = await Promise.all([
        aware(),
        reachableWorkbooks(),
        reach.status(),
      ]);
      return {
        today: new Date().toISOString().slice(0, 10),
        workbook: {
          name: original.importedName ?? original.workbookName ?? "Workbook",
          ...(target === "project"
            ? {
                note: "This is a made-up sample. Changes can't be suggested to it.",
              }
            : {}),
          sheets: looked.map.sheets.map((one) => ({
            sheet: one.name,
            rows: one.rows,
            columns: one.columns,
            header_row: one.headerRow,
            headings: one.headers,
          })),
        },
        other_workbooks: others.map((one) => one.name),
        ...(accounts.length
          ? {}
          : {
              no_accounts:
                "Nothing brings payments in by itself here. What there is to know is in the sheets.",
            }),
        accounts: accounts.map((one) => ({
          ...one,
          ...(one.writesDownWhatHappenedElsewhere
            ? {
                careful:
                  "These are books and not money moving. An invoice, its payment and the deposit are three rows about one sale, so never add its rows together or to another account's.",
              }
            : {}),
        })),
        what_they_told_tend: memoryForAgents(snapshot, "imported")
          .confirmedByOwner,
        your_suggestions: mine,
        you_may: {
          look: true,
          see_payments: agent.within.money,
          suggest_changes: canSuggest,
          change_anything_yourself: false,
        },
      };
    },

    async suggest({ tool, title, why, args, reads }) {
      if (!canSuggest)
        throw new Error(
          original.paused
            ? "The owner has paused the agents, so nothing can be suggested just now."
            : target === "project"
              ? "This is a made-up sample. Changes can only be suggested to a workbook of theirs."
              : "They can only look at this workbook, so nothing can be suggested in it for them.",
        );
      const runner = (async (
        s: State,
        _question: string,
        emit: Parameters<typeof openTools>[2],
        _transport: unknown,
        _signal: unknown,
        who: ResolvedAgent,
      ) => {
        const here = openTools(
          s,
          forWhoever(s, { ...who, tools: TOOLS }),
          emit,
        );
        try {
          const inRun: Reach = {
            ...reach,
            s,
            use: async (name, a) =>
              answered(await here.execute(name, { ...a, version: s.revision })),
          };
          // What it rests on is read in the same breath, so the rule that a
          // suggestion can only rest on what was read holds here as well.
          const rests = [...new Set(reads)];
          for (const range of rests) await readFirst(inRun, range);
          await inRun.use(tool, {
            ...args,
            rationale: why,
            evidence_refs: rests.length
              ? rests.slice(0, 10)
              : await aCellOf(inRun),
          });
          return resultOf(here.proposals, here.events);
        } finally {
          here.close();
        }
      }) as unknown as Parameters<typeof startRun>[3];

      let id: string;
      for (let go = 0; ; go++)
        try {
          ({ id } = await startRun(
            (go ? await getState() : original).revision,
            title,
            randomUUID(),
            runner,
            "imported",
            agent.id,
            undefined,
            undefined,
            undefined,
            undefined,
            false,
            true,
          ));
          break;
        } catch (e) {
          // Somebody typed or a payment landed in between. It is read again.
          if (!(e instanceof Conflict) || go > 3) throw e;
        }
      await finished(id);
      const run = (await getRun(id)) as { status: string; error?: string };
      // One that could not be made is between it and Tend. Left in the
      // conversation it would look like something of theirs had gone wrong.
      if (run.status !== "completed")
        await pool.query(
          "DELETE FROM tend_runs WHERE workspace_id=$1 AND id=$2",
          [currentWorkspaceId(), id],
        );
      if (run.status !== "completed")
        throw new Error(run.error ?? "That could not be suggested. Try again.");
      const { rows } = await pool.query<SuggestionRow>(
        "SELECT id,kind,payload,rationale,status,base_revision,base_edits FROM tend_proposals WHERE workspace_id=$1 AND run_id=$2",
        [currentWorkspaceId(), id],
      );
      await countSuggestion(outsider.link.id);
      return cardOf(rows[0], await getState());
    },

    async status(id) {
      if (id) return told(await suggestionBy(agent.id, id));
      const { rows } = await pool.query<SuggestionRow>(
        `SELECT p.id,p.kind,p.payload,p.rationale,p.status,p.base_revision,p.base_edits FROM tend_proposals p
         JOIN tend_runs r ON r.id=p.run_id WHERE p.workspace_id=$1 AND p.agent_id=$2 ORDER BY r.created_at DESC LIMIT 10`,
        [currentWorkspaceId(), agent.id],
      );
      const now = await getState();
      return { suggestions: rows.map((row) => told(cardOf(row, now))) };
    },

    async takeBack(id) {
      const { rowCount } = await pool.query(
        "UPDATE tend_proposals SET status='withdrawn',decided_at=now() WHERE workspace_id=$1 AND agent_id=$2 AND id=$3 AND status='pending'",
        [currentWorkspaceId(), agent.id, id],
      );
      const card = await suggestionBy(agent.id, id);
      if (!rowCount && card.status !== "taken_back")
        throw new Error(
          `It is too late to take that back. ${SAID[card.status]}`,
        );
      return told(card);
    },
  };
  return { reach, close: () => tools?.close() };
}

/** A new sheet rests on nothing that was read. It is suggested beside what is
 *  there, so the top of the first sheet is looked at. */
async function aCellOf(reach: Reach) {
  const { map } = (await reach.use("inspect_workbook", {})) as {
    map: { sheets: { name: string }[] };
  };
  const ref = `'${map.sheets[0].name.replaceAll("'", "''")}'!A1`;
  await readFirst(reach, ref);
  return [ref];
}
