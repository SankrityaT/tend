import { aware } from "./aware.js";
import { rememberFromOwner, rememberSuggestion } from "./memory.js";
import { randomUUID } from "node:crypto";
import {
  pool,
  migrating,
  getState,
  mutate,
  Conflict,
  archiveWorkspace,
  otherWorkbooks,
  reachableWorkbooks,
  workbooksByIds,
  loadDocument,
  updateMemoryState,
} from "./store.js";
import { compareDocument } from "./documents.js";
import { decode } from "./calculation.js";
import { planCopy } from "./workbook-copy.js";
import { planEdits } from "./sheet-tools.js";
import { planFormat, type FormatPlan } from "./sheet-format.js";
import { planStructure, type StructurePlan } from "./sheet-structure.js";
import { planSummary, type SummaryPlan } from "./sheet-summary.js";
import { planTieOut, type TieOutPlan } from "./tie-out.js";
import { marksOf, sayDrift } from "./closing.js";
import { planValidation, type ValidationPlan } from "./sheet-validation.js";
import { planCleanup, type CleanupPlan } from "./sheet-cleanup.js";
import { MAX_DASHBOARDS } from "./dashboard-spec.js";
import {
  calledSafely,
  currentWorkspaceId,
  currentActor,
  currentRole,
  guest,
} from "./context.js";
import { tell } from "./live.js";
import { atLeast } from "./rights.js";
import {
  agentLoop,
  cellEdit,
  formulaPatch,
  type ToolEvent,
} from "./agent-loop.js";
import { runAgents } from "./team-loop.js";
import { type AgentMode } from "./agent-profiles.js";
import {
  agentName,
  agentsOf,
  callable,
  findAgent,
  resolve,
  teamAvailable,
} from "./agents.js";
import { inFull, remember } from "./own-agents.js";
import { ON_THE_SHEET, outdated } from "./edit-marks.js";
import {
  listReceipts,
  migrateIngestionReceipts,
} from "./ingestion-receipts.js";
import { event, key, reconcile, type State } from "./domain.js";
import { editsOf } from "./live-books.js";
import type pg from "pg";
const controllers = new Map<string, AbortController>();
/** How much of a workspace's day one person who is not its owner may use. */
export const A_GUEST_A_DAY = 10;
/** Agents at work at once: everywhere, and in one workspace, where each
 *  person has one at a time. */
const MOST_AT_WORK = 8,
  MOST_AT_WORK_HERE = 4;
/** When a run that never said it ended is taken for lost, because the server
 *  stopped under it. After the longest it is given to work, or it takes away
 *  an answer that was still coming. */
const LOST =
  "(CASE WHEN agent_id='team' THEN interval '12 minutes' ELSE interval '6 minutes' END)";
export async function migrateRuns() {
  await migrateIngestionReceipts();
  await migrating(async (db) => {
    await db.query(
      "CREATE TABLE IF NOT EXISTS tend_run_budget(run_id uuid PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query(`CREATE TABLE IF NOT EXISTS tend_runs(id uuid PRIMARY KEY,workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,request_id text NOT NULL,base_revision integer NOT NULL,status text NOT NULL,events jsonb NOT NULL DEFAULT '[]',output jsonb,error text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,UNIQUE(workspace_id,request_id));
CREATE TABLE IF NOT EXISTS tend_proposals(id uuid PRIMARY KEY,workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,run_id uuid NOT NULL REFERENCES tend_runs(id) ON DELETE CASCADE,base_revision integer NOT NULL,kind text NOT NULL,payload jsonb NOT NULL,rationale text NOT NULL,sources jsonb NOT NULL,status text NOT NULL DEFAULT 'pending',decided_at timestamptz);`);
    await db.query(
      "ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS target text NOT NULL DEFAULT 'project'",
    );
    await db.query(`ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS agent_id text NOT NULL DEFAULT 'fin';
    ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS question text;
    ALTER TABLE tend_proposals ADD COLUMN IF NOT EXISTS agent_id text NOT NULL DEFAULT 'fin';
    ALTER TABLE tend_proposals ADD COLUMN IF NOT EXISTS conflict_key text;
    ALTER TABLE tend_run_budget ADD COLUMN IF NOT EXISTS units integer NOT NULL DEFAULT 1;
    ALTER TABLE tend_run_budget ADD COLUMN IF NOT EXISTS workspace_id text;
    -- A private run goes with whoever asked it, and what it cost does not.
    ALTER TABLE tend_run_budget ADD COLUMN IF NOT EXISTS asked_by text;
    -- Who asked and who said yes. Nobody named is the owner.
    ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS asked_by text;
    ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS asked_name text;
    ALTER TABLE tend_proposals ADD COLUMN IF NOT EXISTS decided_by text;
    ALTER TABLE tend_proposals ADD COLUMN IF NOT EXISTS base_edits jsonb;
    -- Only whoever asked may read it. Every query here says what it does
    -- about these, and tests/private-runs.test.ts reads that they do.
    ALTER TABLE tend_runs ADD COLUMN IF NOT EXISTS private boolean NOT NULL DEFAULT false;`);
    // Older runs identify unmapped snapshots in their first recorded event.
    await db.query(
      "UPDATE tend_runs SET target='imported' WHERE target='project' AND events->0->>'name'='snapshot' AND events->0->>'detail' LIKE 'Opened workspace revision %; unmapped workbook.'",
    );
  });
}
/** The workspace as a run on one of its workbooks is shown it: with nothing
 *  of the other one's. */
export function snapshotOf(original: State, target: "project" | "imported") {
  return target === "project"
    ? {
        ...original,
        importedWorkbook: null,
        questions: (original.questions ?? []).filter(
          (q) => q.workbook !== "imported",
        ),
      }
    : ({
        ...original,
        workbook: original.importedWorkbook!,
        workbookOriginalId: original.importedOriginalId ?? null,
        workbookName: original.importedName,
        workbookCompatibility: original.compatibility,
        lastSourceImportAt: original.importedAt ?? null,
        fictional: original.importedFictional ?? false,
        projects: [],
        records: [],
        pending: [],
        exceptions: [],
        reports: [],
        activity: [],
        questions: (original.questions ?? []).filter(
          (q) => q.workbook === "imported",
        ),
        dashboard: undefined,
        explanation: null,
        explanationSources: [],
        explanationRevision: null,
        binding: undefined,
        rules: {
          ...original.rules,
          confirmed: false,
          confirmedAt: null,
          mappings: {},
        },
      } as State);
}
/** The other workbooks a run can read: the ones it was pointed at, and the
 *  latest few. */
export async function withOtherWorkbooks(
  snapshot: State,
  target: "project" | "imported",
  workspace: string,
  mentions: string[] = [],
) {
  if (target === "project") snapshot.otherWorkbooks = [];
  else {
    const named = await workbooksByIds(mentions, workspace);
    const recent = await otherWorkbooks(workspace);
    const byName = new Map<string, { name: string; workbook: string }>();
    for (const book of [...named, ...recent])
      if (!byName.has(book.name.toLowerCase()))
        byName.set(book.name.toLowerCase(), {
          name: book.name,
          workbook: book.workbook,
        });
    snapshot.otherWorkbooks = [...byName.values()].slice(0, 6);
    snapshot.mentioned = named.map((book) => book.name);
    snapshot.inReach = (await reachableWorkbooks(workspace)).map((book) => ({
      name: book.name,
      savedAt: book.savedAt,
    }));
  }
}
/** Runs that are at work here, by id, until they are done. */
const atWork = new Map<string, Promise<void>>();
/** Settles when a run started here has ended, however it ended. */
export const finished = (id: string) => atWork.get(id) ?? Promise.resolve();

export async function startRun(
  expected: number,
  question: string,
  requestId: string,
  runner?: typeof agentLoop,
  target: "project" | "imported" = "project",
  agentId: AgentMode = "fin",
  documentId?: string,
  routineId?: string,
  dashboardId?: string,
  /** Other workbooks the question pointed at with @, by archive id. */
  mentions?: string[],
  /** Only for whoever asks, of whom nobody else hears. */
  priv = false,
  /** Somebody's own AI, from outside Tend. No model of Tend's is asked, so
   *  it costs nothing and waits for nobody. */
  outside = false,
) {
  const workspace = currentWorkspaceId(),
    actor = currentActor(),
    asker = guest();
  const existing = await pool.query(
    "SELECT id,status,agent_id,target,question,base_revision FROM tend_runs WHERE workspace_id=$1 AND request_id=$2",
    [workspace, requestId],
  );
  const reuse = (row: Record<string, unknown>) => {
    if (
      row.agent_id !== agentId ||
      row.target !== target ||
      row.question !== question ||
      row.base_revision !== expected
    )
      throw new Conflict(
        "This request ID already belongs to a different agent task. Start a new request.",
      );
    return {
      id: String(row.id),
      status: String(row.status),
      agent_id: agentId,
    };
  };
  if (existing.rows.length) return reuse(existing.rows[0]);
  if (agentId !== "fin" && !process.env.OPENAI_API_KEY && !runner)
    throw new Error(
      "Configure the OpenAI provider before asking Rey or running a coordinated review. Local checks are not multiple AI agents.",
    );
  const original = await getState(workspace);
  if (target === "imported" && !original.importedWorkbook)
    throw new Error("No imported workbook is available in this workspace.");
  // The agent must still be one of the owner's, before any budget is spent.
  if (
    agentId === "team" ? !teamAvailable(original) : !callable(original, agentId)
  )
    throw new Error(
      agentId === "team"
        ? "Together needs both Fin and Rey."
        : "That agent no longer exists.",
    );
  /** A person's own, theirs or one opened to them here. */
  const own = findAgent(original, agentId)
    ? undefined
    : actor?.agents?.find((one) => one.id === agentId);
  /** It is the workspace owner's, whose record this is. */
  const ownersOwn = own?.within.role === "owner";
  const label = own ? inFull(own, ownersOwn) : agentName(original, agentId);
  const snapshot = snapshotOf(original, target);
  if (priv) snapshot.private = true;
  if (own) {
    // It stands beside the team's for this one run, as whose it is made it.
    const { within, open: _open, ...def } = own;
    snapshot.agents = [...agentsOf(original), def];
    snapshot.within = within;
  }
  if (snapshot.revision !== expected)
    throw new Conflict("Workspace changed. Reload before asking Fin.");
  if (snapshot.paused) throw new Error("Fin is paused.");
  // The owner's "about you" memory travels with the run, never into state.
  // Not where other people read the answer: an agent that was told something
  // in confidence could say it in front of them.
  snapshot.youMemory =
    !priv && (await isShared(workspace)) ? [] : (currentActor()?.you ?? []);
  // So does the recent conversation on this workbook: what was asked and
  // answered, trimmed, for follow-ups that point back at it.
  snapshot.recentTurns = (
    await pool.query(
      "SELECT agent_id,question,left(output->'answer'->>'summary',700) AS answer,finished_at FROM tend_runs WHERE workspace_id=$1 AND target=$2 AND status='completed' AND (NOT private OR ($3 AND asked_by IS NOT DISTINCT FROM $4)) ORDER BY created_at DESC LIMIT 4",
      // What was said in private is not repeated in front of the others.
      [workspace, target, priv, asker?.id ?? null],
    )
  ).rows
    .reverse()
    .map((row) => ({
      agent: String(row.agent_id),
      question: String(row.question ?? "").slice(0, 400),
      answer: String(row.answer ?? ""),
      at: row.finished_at ? new Date(row.finished_at).toISOString() : "",
    }));
  // So do the owner's other recent workbooks (last month's bill, say), so
  // a check can notice an entry counted in both, and any the question
  // pointed at with @, which the agent can read, total and compare.
  await withOtherWorkbooks(snapshot, target, workspace, mentions);
  if (
    dashboardId &&
    (original.dashboards ?? []).some((d) => d.id === dashboardId)
  )
    snapshot.dashboardInView = dashboardId;
  // A routine brings what it answered last time, so the work comes out the
  // same way this time.
  if (routineId) {
    const routine = (original.routines ?? []).find((r) => r.id === routineId);
    if (!routine) throw new Error("That routine is no longer here.");
    const last = routine.lastRunId
      ? (
          await pool.query(
            "SELECT finished_at,left(output->'answer'->>'summary',900) AS answer FROM tend_runs WHERE workspace_id=$1 AND id=$2 AND status='completed' AND NOT private",
            [workspace, routine.lastRunId],
          )
        ).rows[0]
      : undefined;
    snapshot.routine = {
      id: routine.id,
      title: routine.title,
      monthly: routine.monthly,
      last: last
        ? {
            at: new Date(last.finished_at).toISOString(),
            answer: String(last.answer ?? ""),
          }
        : null,
    };
  }
  // A document attached to the question, read beside the workbook. The
  // comparison is Tend's own, so the owner sees it whatever the agent says.
  if (documentId) {
    const doc = await loadDocument(documentId, workspace);
    const bytes = snapshot.importedWorkbook ?? snapshot.workbook;
    const m = bytes ? decode(bytes) : null;
    try {
      snapshot.document = {
        ...doc,
        comparison: m ? compareDocument(m, doc.name, doc.text) : null,
      };
    } finally {
      m?.free();
    }
  }
  // What is connected, how fresh it is and what it brought lately, so that
  // nobody has to tell an agent that money came in.
  snapshot.accounts = await aware();
  if (snapshot.within?.money === false)
    snapshot.accounts = snapshot.accounts.map((one) => ({
      ...one,
      lastSevenDays: [],
    }));
  snapshot.ingestionContext = (await listReceipts())
    .filter((receipt) =>
      target === "project"
        ? receipt.type === "records" && receipt.period === snapshot.period
        : receipt.type === "workbook" &&
          receipt.startedAt >=
            (original.independentCreatedAt ?? original.importedAt ?? ""),
    )
    .slice(0, 10)
    .map(
      ({ type, period, status, startedAt, finishedAt, appliedRevision }) => ({
        type,
        period,
        status,
        startedAt,
        finishedAt,
        appliedRevision,
      }),
    );
  const client = await pool.connect();
  const id = randomUUID();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(7463621)");
    const prior = await client.query(
      "SELECT id,status,agent_id,target,question,base_revision FROM tend_runs WHERE workspace_id=$1 AND request_id=$2",
      [workspace, requestId],
    );
    if (prior.rows.length) {
      const repeated = reuse(prior.rows[0]);
      await client.query("COMMIT");
      return repeated;
    }
    // They may have been taken out, or let do less, since they pressed send.
    // Whoever changes that holds the workspace while they do, so this waits
    // for them, or they for this.
    if (asker) {
      await client.query(
        "SELECT id FROM tend_workspaces WHERE id=$1 FOR KEY SHARE",
        [workspace],
      );
      const { rows } = await client.query(
        "SELECT role,money FROM tend_members WHERE workspace_id=$1 AND user_id=$2",
        [workspace, asker.id],
      );
      if (rows[0]?.role !== actor?.role || rows[0]?.money !== actor?.money)
        throw new Error(
          "What you can do in this workspace just changed. Reload it, then ask again.",
        );
    }
    const allDaily = await client.query(
      "SELECT coalesce(sum(units),0)::int AS n FROM tend_run_budget WHERE created_at>now()-interval '1 day'",
    );
    const dailyLimit = Math.min(
      100,
      Math.max(1, Number(process.env.TEND_DAILY_RUN_LIMIT) || 20),
    );
    const units = outside ? 0 : agentId === "team" ? 2 : 1;
    if (!outside && allDaily.rows[0].n + units > dailyLimit)
      throw new Error(
        "This installation has reached its daily agent budget. Try again after the rolling daily window.",
      );
    await client.query(
      `UPDATE tend_runs SET status='interrupted',error='The run exceeded its lifetime. No changes were committed.',finished_at=now() WHERE status='running' AND created_at<now()-${LOST}`,
    );
    const running = await client.query(
      "SELECT count(*)::int AS n FROM tend_runs WHERE status='running'",
    );
    if (!outside && running.rows[0].n >= MOST_AT_WORK)
      throw new Error("Fin is busy with other runs. Try again shortly.");
    const here = await client.query(
      "SELECT count(*)::int AS n,count(*) FILTER (WHERE asked_by IS NOT DISTINCT FROM $2)::int AS mine FROM tend_runs WHERE workspace_id=$1 AND status='running'",
      [workspace, asker?.id ?? null],
    );
    if (!outside && here.rows[0].mine)
      throw new Error(
        "An agent is already working for you in this workspace. Wait or stop that run before starting another.",
      );
    if (!outside && here.rows[0].n >= MOST_AT_WORK_HERE)
      throw new Error(
        "As many agents as can are working in this workspace just now. Try again shortly.",
      );
    const daily = await client.query(
      "SELECT coalesce(sum(units),0)::int AS n FROM tend_run_budget WHERE workspace_id=$1 AND created_at>now()-interval '1 day'",
      [workspace],
    );
    if (!outside && daily.rows[0].n + units > (actor?.sample ? 3 : 20))
      throw new Error("This workspace has reached its daily agent limit.");
    // What agents cost is the owner's, so nobody they let in can use it up.
    if (asker && !outside) {
      const theirs = await client.query(
        "SELECT coalesce(sum(units),0)::int AS n FROM tend_run_budget WHERE workspace_id=$1 AND asked_by=$2 AND created_at>now()-interval '1 day'",
        [workspace, asker.id],
      );
      if (theirs.rows[0].n + units > A_GUEST_A_DAY)
        throw new Error(
          `You’ve asked ${A_GUEST_A_DAY} times today, which is as many as one person can in a workspace that is not their own. Try again tomorrow.`,
        );
    }
    await client.query(
      "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question,asked_by,asked_name,private) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        id,
        workspace,
        requestId,
        expected,
        "running",
        target,
        agentId,
        question,
        asker?.id ?? null,
        asker?.name ?? null,
        priv,
      ],
    );
    // Whose run it was. The cap itself is the whole installation's, and
    // stays that way: this is so a day's cost can be attributed, and so
    // a workspace that goes away can take its rows with it rather than
    // charging an installation for runs nobody can look at any more.
    if (!outside)
      await client.query(
        "INSERT INTO tend_run_budget(run_id,units,workspace_id,asked_by) VALUES($1,$2,$3,$4)",
        [id, units, workspace, asker?.id ?? null],
      );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  // Everybody else who has it open sees it working, and for whom.
  const def = own ?? findAgent(original, agentId);
  const working = (running: boolean) =>
    !priv &&
    tell(
      workspace,
      {
        type: "run",
        id,
        agent: agentId,
        called: own ? inFull(own, false) : label,
        ...(def ? { avatar: def.avatar } : {}),
        name: calledSafely(actor?.name),
        running,
      },
      actor?.userId,
    );
  working(true);
  // Past the loop's own limit, so a run that overruns ends by saying so
  // rather than being cut off mid-sentence. A team run is two agents one
  // after the other, so it gets both their budgets and a little over.
  const timer = setTimeout(
    () => controller.abort(),
    agentId === "team" ? 640000 : 320000,
  );
  const work = (async () => {
    try {
      const emit = async (e: ToolEvent) => {
        await pool.query(
          "UPDATE tend_runs SET events=events||$3::jsonb WHERE workspace_id=$1 AND id=$2 AND status='running'",
          [workspace, id, JSON.stringify([e])],
        );
        working(true);
      };
      const result = runner
        ? await runner(
            snapshot,
            question,
            emit,
            undefined,
            controller.signal,
            outside
              ? resolve(own!)
              : agentId === "reconcile"
                ? "reconcile"
                : "fin",
          )
        : await runAgents(
            snapshot,
            question,
            emit,
            undefined,
            controller.signal,
            agentId,
          );
      const finish = async (s: State, db: pg.PoolClient) => {
        const run = await db.query(
          "SELECT status FROM tend_runs WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
          [workspace, id],
        );
        if (run.rows[0]?.status !== "running" || s.paused)
          throw new Error("Run was cancelled or paused.");
        // A private one leaves the workspace on the version it is on.
        // On the project's workbook it was of the version that was read,
        // and has to say so, because there nothing else would.
        const version = !priv
          ? s.revision + 1
          : target === "project"
            ? expected
            : s.revision;
        if (!priv) s.answersSince = s.revision;
        // Another copy of the workbook took its place meanwhile, or a payment
        // came in. The answer is of what was read, and doesn't stand as the
        // latest word.
        const read = editsOf(original),
          now = editsOf(s),
          older =
            target === "imported" &&
            (now.doc !== read.doc ||
              Object.values(now.arrived ?? {}).some((seq) => seq > read.seq));
        // What another AI suggests is not Tend's word on the workbook.
        if (!priv && !older && !outside) {
          s.explanation = result.answer.summary;
          s.explanationSources = result.answer.sources;
          s.explanationMode =
            result.answer.mode === "outside" ? null : result.answer.mode;
          s.explanationRevision = version;
          s.explanationReportId = null;
          s.questions ??= [];
          for (const text of result.answer.questions)
            if (
              !s.questions.some(
                (q) =>
                  q.text === text &&
                  q.status === "open" &&
                  (q.workbook ?? "project") === target,
              )
            )
              s.questions.push({
                id: randomUUID(),
                text,
                assignee: s.rules.owner,
                status: "open",
                sources: result.answer.sources,
                period: s.period,
                workbook: target,
                agentId:
                  result.participants?.find((participant) =>
                    participant.answer.questions.includes(text),
                  )?.agentId ?? (agentId === "team" ? "fin" : agentId),
              });
        }
        if (own && !priv) remember(s, own, ownersOwn);
        for (const p of result.proposals)
          await db.query(
            "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,agent_id,conflict_key,base_edits) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
            [
              p.id,
              workspace,
              id,
              version,
              p.kind,
              p.payload,
              p.rationale,
              JSON.stringify(p.sources),
              p.agentId ?? (agentId === "team" ? "fin" : agentId),
              p.conflictKey ?? null,
              // How far the typing had got in what the agent read.
              target === "imported" ? JSON.stringify(editsOf(original)) : null,
            ],
          );
        // A routine remembers when it last ran, and which run to learn from.
        const routine = (s.routines ?? []).find(
          (r) => r.id === snapshot.routine?.id,
        );
        if (routine && !priv) {
          routine.lastRunAt = new Date().toISOString();
          routine.lastRunId = id;
        }
        // Dashboards read the workbook live; the newest twenty are kept.
        // A changed dashboard replaces its old version where it was.
        if (result.dashboards?.length) {
          const list = [...(s.dashboards ?? [])];
          for (const d of result.dashboards) {
            const at = list.findIndex((old) => old.id === d.id);
            if (at >= 0) list[at] = { ...d, runId: id };
            else list.push({ ...d, runId: id });
          }
          s.dashboards = list.slice(-MAX_DASHBOARDS);
        }
        if (!s.memoryOff && !priv)
          for (const suggestion of result.memories ?? [])
            rememberSuggestion(s, {
              ...suggestion,
              workbook:
                suggestion.workbook ??
                (target === "imported" ? "imported" : "project"),
            });
        if (!priv)
          event(
            s,
            outside
              ? `${label} suggested “${result.answer.summary}”`
              : result.answer.mode === "deterministic"
                ? `${label} completed a local check of the saved workbook (no model used)`
                : `${label} completed a ${result.model} review (${result.answer.tokens} tokens)`,
            result.answer.sources,
            label,
          );
        await db.query(
          "UPDATE tend_runs SET status='completed',output=$3,finished_at=now() WHERE workspace_id=$1 AND id=$2",
          [
            workspace,
            id,
            JSON.stringify({
              ...result,
              baseRevision: older ? expected : version,
              target,
              agentId,
              ...(snapshot.routine
                ? {
                    routine: {
                      id: snapshot.routine.id,
                      title: snapshot.routine.title,
                    },
                  }
                : {}),
              ...(snapshot.document
                ? {
                    document: {
                      id: snapshot.document.id,
                      name: snapshot.document.name,
                      pages: snapshot.document.text.pages.length,
                      transcribed: !!snapshot.document.text.transcribed,
                      comparison: snapshot.document.comparison,
                    },
                  }
                : {}),
            }),
          ],
        );
      };
      // Somebody else may have asked something, or answered a question, while
      // this was working. That is no reason to throw the answer away, as long
      // as the workbook it is about is still the one that was read.
      // Or the workbook may be another copy by now. What was answered was
      // true of the one that was read, and the suggestions with it say by
      // themselves that they are out of date.
      if (priv) {
        // Nothing of the workspace changes, so nobody's page has news.
        await updateMemoryState(finish, workspace);
      } else
        for (let at = expected, go = 0; ; go++)
          try {
            await mutate(at, finish, workspace);
            break;
          } catch (e) {
            if (!(e instanceof Conflict) || go > 8) throw e;
            const now = await getState(workspace);
            // The project's workbook is worked out from what is around it.
            // Another answer changes none of that, and anything else might.
            if (
              target !== "imported" &&
              !(now.answersSince !== undefined && expected >= now.answersSince)
            )
              throw e;
            at = now.revision;
          }
    } catch (e) {
      const error =
        e instanceof Conflict
          ? "The workbook changed during this run. This answer was not applied."
          : e instanceof Error
            ? e.message
            : "Fin could not finish.";
      await pool
        .query(
          "UPDATE tend_runs SET status=$3,error=$4,finished_at=now() WHERE workspace_id=$1 AND id=$2 AND status='running'",
          [
            workspace,
            id,
            controller.signal.aborted ? "cancelled" : "failed",
            error.slice(0, 1000),
          ],
        )
        .catch(() => {});
    } finally {
      clearTimeout(timer);
      controllers.delete(id);
      atWork.delete(id);
      working(false);
    }
  })();
  atWork.set(id, work);
  return { id, status: "running", agent_id: agentId };
}
export async function getRun(id: string) {
  await pool.query(
    `UPDATE tend_runs SET status='interrupted',error='The run did not finish within its lifetime. No changes were committed.',finished_at=now() WHERE workspace_id=$1 AND id=$2 AND status='running' AND created_at<now()-${LOST}`,
    [currentWorkspaceId(), id],
  );
  const { rows } = await pool.query(
    "SELECT id,asked_by,base_revision,status,target,agent_id,question,events,output,error,created_at,finished_at,private FROM tend_runs WHERE workspace_id=$1 AND id=$2 AND (NOT private OR asked_by IS NOT DISTINCT FROM $3)",
    [currentWorkspaceId(), id, guest()?.id ?? null],
  );
  if (!rows.length) throw new Error("Run not found.");
  return rows[0];
}
export async function cancelRun(id: string) {
  const run = await getRun(id),
    me = guest();
  // Somebody who may only ask stops what they asked, not what others did.
  if (me && run.asked_by !== me.id && !atLeast(currentRole(), "editor"))
    throw new Error("Only whoever asked this can stop it.");
  controllers.get(id)?.abort();
  await pool.query(
    "UPDATE tend_runs SET status='cancelled',finished_at=now() WHERE workspace_id=$1 AND id=$2 AND status='running'",
    [currentWorkspaceId(), id],
  );
}
export async function setAgentPaused(expected: number, paused: boolean) {
  const state = await mutate(expected, (s) => {
    s.paused = paused;
    event(
      s,
      paused ? "Paused all workspace agents" : "Resumed workspace agents",
    );
  });
  if (paused) {
    // Private ones as well. Whose they are is not said to anybody.
    const { rows } = await pool.query<{ id: string }>(
      "UPDATE tend_runs SET status='cancelled',finished_at=now() WHERE workspace_id=$1 AND status='running' RETURNING id",
      [currentWorkspaceId()],
    );
    abortRuns(rows.map((row) => row.id));
  }
  return state;
}
/** Whether anybody but its owner reads what is said in a workspace. */
const isShared = async (workspace: string) =>
  !!(
    await pool.query(
      "SELECT 1 FROM tend_members WHERE workspace_id=$1 LIMIT 1",
      [workspace],
    )
  ).rows.length;
/** Stops these where they are, rather than when they notice. */
export function abortRuns(ids: string[]) {
  for (const id of ids) controllers.get(id)?.abort();
}
const yesBy = () => {
  const by = guest();
  return by ? { yes: { person: by.id, name: by.name } } : {};
};
export async function decideProposal(
  id: string,
  expected: number,
  approve: boolean,
) {
  const workspace = currentWorkspaceId();
  // Saying no to what only they were shown is nobody else's to hear of.
  if (!approve) {
    const { rows } = await pool.query(
      "SELECT 1 FROM tend_proposals p JOIN tend_runs r ON r.id=p.run_id AND r.workspace_id=p.workspace_id WHERE p.workspace_id=$1 AND p.id=$2 AND r.private AND r.asked_by IS NOT DISTINCT FROM $3",
      [workspace, id, guest()?.id ?? null],
    );
    if (rows.length)
      return updateMemoryState(async (_s, db) => {
        const { rowCount } = await db.query(
          "UPDATE tend_proposals SET status='rejected',decided_at=now(),decided_by=$3 WHERE workspace_id=$1 AND id=$2 AND status='pending'",
          [workspace, id, guest()?.id ?? null],
        );
        if (!rowCount) throw new Error("Proposal already decided.");
      }, workspace);
  }
  return mutate(
    expected,
    async (s, db) => {
      const { rows } = await db.query(
        "SELECT * FROM tend_proposals WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
        [workspace, id],
      );
      const p = rows[0];
      const run = p
        ? (
            await db.query(
              "SELECT private,asked_by FROM tend_runs WHERE workspace_id=$1 AND id=$2",
              [workspace, p.run_id],
            )
          ).rows[0]
        : null;
      if (!p || (run?.private && run.asked_by !== (guest()?.id ?? null)))
        throw new Error("Proposal not found.");
      if (p.status === "withdrawn")
        throw new Error(
          "Whoever asked for this has left, and it went with them.",
        );
      if (p.status !== "pending") throw new Error("Proposal already decided.");
      // Saying yes is doing it, so it takes whoever could have done it.
      if (approve && p.kind === "mapping" && currentRole() !== "owner")
        throw new Error(
          "This changes a rule of the workspace, so its owner has to say yes.",
        );
      if (approve) {
        if (p.conflict_key) {
          const alternatives = await db.query(
            "SELECT id FROM tend_proposals WHERE workspace_id=$1 AND run_id=$2 AND conflict_key=$3 AND id<>$4 AND status<>'rejected'",
            [workspace, p.run_id, p.conflict_key, id],
          );
          if (alternatives.rows.length)
            throw new Conflict(
              "These agents proposed different changes to the same target. Reject the alternatives, then request a fresh review before approving.",
            );
        }
        // An agent that may not edit never gets an edit applied, even if a
        // proposal somehow exists.
        const proposer = agentsOf(s).find((agent) => agent.id === p.agent_id);
        if (
          (p.kind === "formula" ||
            p.kind === "cell" ||
            p.kind === "edits" ||
            p.kind === "format" ||
            p.kind === "structure" ||
            p.kind === "summary" ||
            p.kind === "tie_out" ||
            p.kind === "validation" ||
            p.kind === "cleanup" ||
            p.kind === "workbook_copy") &&
          (proposer ? !proposer.can.edit : p.agent_id === "reconcile")
        )
          throw new Error(`${agentName(s, p.agent_id)} may not change cells.`);
        if (outdated(p, { revision: expected, edits: editsOf(s) }))
          throw new Conflict(
            ON_THE_SHEET.has(p.kind) && p.base_edits
              ? "The sheet changed after this was suggested. Ask for a fresh one."
              : "Proposal is based on an older workbook. Ask Fin to review the current version.",
          );
        const a = p.payload;
        // Approving is a person deciding, so it is never refused, even
        // into a month they have signed. It is simply said, with their
        // name and what they approved.
        const before = marksOf(s);
        if (p.kind === "mapping") {
          if (
            !s.projects.some((project) =>
              project.lines.some((l) => l.code === a.code),
            )
          )
            throw new Error("Cost mapping no longer exists.");
          s.rules.mappings[a.alias] = { vendor: a.vendor, code: a.code };
        }
        if (p.kind === "formula")
          s.workbook = formulaPatch(s, a.cell, a.formula).preview;
        if (p.kind === "cell") {
          // Applied only to the cell as it was when proposed.
          const edit = cellEdit(s, a.cell, a.after);
          if (edit.before !== a.before)
            throw new Conflict(
              `${a.cell} changed after this was proposed. Ask for a fresh review.`,
            );
          s.importedWorkbook = edit.preview;
        }
        if (p.kind === "edits") {
          // Done on the workbook as it is now, only if every cell it
          // overwrites still holds what it did when proposed.
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to change.");
          const proposed = (a.changes ?? []) as {
            cell: string;
            before: string;
            after: string;
          }[];
          const done = planEdits(s.importedWorkbook, {
            title: String(a.title ?? "Changes"),
            changes: proposed.map((c) => ({ cell: c.cell, content: c.after })),
            fills: (
              (a.fills ?? []) as { range: string; formula: string }[]
            ).map((f) => ({ range: f.range, formula: f.formula })),
            new_sheets: (a.new_sheets ?? []) as string[],
          });
          const moved = done.changes.find(
            (c) => proposed.find((x) => x.cell === c.cell)?.before !== c.before,
          );
          if (moved)
            throw new Conflict(
              `${moved.cell} changed after this was proposed. Ask for a fresh one.`,
            );
          s.importedWorkbook = done.preview;
        }
        if (p.kind === "format") {
          // Only the look changes, so this is applied to the workbook as
          // it stands, whatever has been typed into it since.
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to change.");
          const plan = a.plan as FormatPlan | undefined;
          if (!plan) throw new Error("This formatting can no longer be read.");
          s.importedWorkbook = planFormat(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "structure") {
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to change.");
          const plan = a.plan as StructurePlan | undefined;
          if (!plan) throw new Error("This change can no longer be read.");
          s.importedWorkbook = planStructure(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "summary") {
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to summarise.");
          const plan = a.plan as SummaryPlan | undefined;
          if (!plan) throw new Error("This summary can no longer be read.");
          s.importedWorkbook = planSummary(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "tie_out") {
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to write this into.");
          const plan = a.plan as TieOutPlan | undefined;
          if (!plan)
            throw new Error("This reconciliation can no longer be read.");
          // Worked out again from the workbook as it stands, not replayed
          // from what it looked like when it was proposed: the base
          // revision is checked above, so this is the same answer, and
          // deriving it again is what keeps it honest.
          s.importedWorkbook = planTieOut(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "validation") {
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to set rules on.");
          const plan = a.plan as ValidationPlan | undefined;
          if (!plan) throw new Error("These rules can no longer be read.");
          s.importedWorkbook = planValidation(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "cleanup") {
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to tidy.");
          const plan = a.plan as CleanupPlan | undefined;
          if (!plan) throw new Error("This tidying can no longer be read.");
          s.importedWorkbook = planCleanup(s.importedWorkbook, plan).preview;
        }
        if (p.kind === "workbook_copy") {
          // Made from the workbook as it is now, exactly as proposed. This
          // one is kept in the owner's workbooks; the new one opens.
          if (!s.importedWorkbook)
            throw new Error("There is no workbook to make a copy of.");
          const changes = (a.changes ?? []) as {
            cell: string;
            after: string;
          }[];
          const made = planCopy(s.importedWorkbook, {
            name: a.name,
            changes: changes.map((c) => ({ cell: c.cell, content: c.after })),
            clear: (a.clear ?? []) as string[],
          });
          const from = s.importedName ?? "the previous workbook";
          await archiveWorkspace(db, s, "independent");
          s.importedWorkbook = made.preview;
          s.importedName = made.name;
          s.importedOriginalId = null;
          s.importedAt = null;
          s.independentOrigin = "created";
          s.independentCreatedAt = new Date().toISOString();
          // What the agents know about this workbook carries over: it is
          // the same bill, a month on.
          event(s, `Made ${made.name} from ${from}`);
        }
        if (p.kind === "record_match") {
          const record = s.pending.find((r) => key(r) === a.recordId);
          if (!record) throw new Error("Pending record no longer exists.");
          if (a.field === "code") record.code = a.value;
          else if (a.field === "reference") record.reference = a.value;
          else throw new Error("Unsupported match field.");
        }
        s.exceptions = reconcile(s).exceptions;
        sayDrift(
          s,
          before,
          `approved ${agentName(s, p.agent_id)}'s ${p.kind} proposal`,
          guest()?.name ?? (s.rules.owner || "You"),
          new Date().toISOString(),
        );
      }
      await db.query(
        "UPDATE tend_proposals SET status=$3,decided_at=now(),decided_by=$4 WHERE workspace_id=$1 AND id=$2",
        [workspace, id, approve ? "approved" : "rejected", guest()?.id ?? null],
      );
      // A declined proposal is remembered so the agents do not offer it again.
      if (!approve && !s.memoryOff)
        rememberFromOwner(s, {
          kind: "decision",
          key: `proposal:${p.kind}:${JSON.stringify(p.payload)}`,
          subject:
            (p.payload?.alias as string | undefined) ??
            (p.payload?.recordId as string | undefined),
          text: `${guest()?.name ?? "You"} declined ${agentName(s, p.agent_id)}'s ${p.kind === "record_match" ? "record match" : p.kind === "cell" ? "cell edit" : p.kind === "workbook_copy" ? "new version" : p.kind === "edits" ? "changes" : p.kind === "format" ? "formatting" : p.kind === "structure" ? "rows and columns" : p.kind === "summary" ? "summary" : p.kind === "tie_out" ? "reconciliation" : p.kind === "validation" ? "entry rules" : p.kind === "cleanup" ? "tidying" : p.kind} proposal: ${String(p.rationale ?? "").slice(0, 300)}`,
          sources: p.sources ?? [],
        });
      event(
        s,
        `${approve ? "Approved" : "Rejected"} ${agentName(s, p.agent_id)}'s ${p.kind === "cell" ? `edit to ${String(p.payload?.cell ?? "a cell")}` : p.kind === "workbook_copy" ? `new version, ${String(p.payload?.name ?? "")}` : p.kind === "edits" ? `work: ${String(p.payload?.title ?? "")}` : p.kind === "format" || p.kind === "structure" || p.kind === "summary" || p.kind === "tie_out" || p.kind === "validation" || p.kind === "cleanup" ? `${String(p.payload?.title ?? "")}` : `${p.kind} proposal`}`,
        p.sources,
      );
      // The owner said yes, and the agent did it: its version says so.
      if (approve)
        return {
          agent: String(p.agent_id ?? "fin"),
          name: agentName(s, p.agent_id),
          proposal: id,
          ...yesBy(),
        };
    },
    workspace,
  );
}
