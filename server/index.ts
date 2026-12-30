import {
  parseRule,
  rememberFromOwner,
  scopeOf,
  updateMemory,
  type MemoryItem,
} from "./memory.js";
import express from "express";
import type pg from "pg";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile, chmod } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { z, ZodError } from "zod";
import { agentRunRequestSchema, questionWithSelection } from "./agent-input.js";
import { createWorkbook } from "./create-workbook.js";
import {
  FEEDS,
  MAX_CONNECTIONS,
  addConnection,
  credentialOf,
  changeSheet,
  feedNamed,
  getConnection,
  listConnections,
  pauseConnection,
  removeConnection,
  replaceCredential,
  seal,
  troubled,
  unseal,
} from "./connections.js";
import { migrateConnections } from "./connections.js";
import {
  linkName,
  listLinks,
  makeLink,
  migrateOutside,
  removeLink,
} from "./outside/links.js";
import { migrateCards } from "./outside/cards.js";
import { serveOutside } from "./outside/serve.js";
import {
  forgetConnection,
  heldByPeriod,
  heldLines,
  migrateHeld,
} from "./held.js";
import { taxLook } from "./tax-checks.js";
import { booksState, monthsState } from "./books.js";
import { monthSummary } from "./month.js";
import { syncConnection, startSyncing } from "./sync-run.js";
import {
  feedSheets,
  inShort,
  looksLikeBank,
  reconcile as tieOut,
  recordDecision,
} from "./reconcile.js";
import { planTieOut } from "./tie-out.js";
import {
  closeOn,
  coverOf,
  driftFrom,
  notingDrift,
  readyToClose,
  reopen as reopenPeriod,
  signOff,
} from "./closing.js";
import {
  exchange,
  plaidFeed,
  signingState,
  startSigning,
} from "./feed-plaid.js";
import { sheetFor, web } from "./sync.js";
import { applyStarter, findStarter } from "./starters.js";
import {
  migrateIngestionReceipts,
  startReceipt,
  completeReceipt,
  failReceipt,
  renewReceiptLease,
  listReceipts,
} from "./ingestion-receipts.js";
import {
  migrate,
  getState,
  mutate,
  pool,
  Conflict,
  deleteWorkspace,
  finishPendingDeletions,
  cleanFailedUpload,
  archiveWorkspace,
  otherWorkbooks,
  loadDocument,
  updateMemoryState,
  updateUserMemory,
} from "./store.js";
import {
  BY_HAND,
  doerFor,
  goBackTo,
  listVersions,
  openVersion,
} from "./versions.js";
import { takeout } from "./takeout.js";
import {
  fixture,
  reconcile,
  stage,
  event,
  lineInputs,
  key,
  recordKey,
  recordSchema,
  sourceImportedAt,
  type State,
} from "./domain.js";
import {
  buildCostWorkbook,
  encode,
  decode,
  metrics,
  checkCostStructure,
  layout,
  numeric,
  cellRef,
} from "./calculation.js";
import { trace } from "./evidence.js";
import {
  type Compatibility,
  RECORD_HEADERS,
  recordsCsv,
  graftSheets,
  MAX_FILE_BYTES,
  populated,
} from "./files.js";
import { MAX_ORIGINAL_BYTES, MAX_ORIGINALS, mb } from "./limits.js";
import { letGoOfFile, letGoOfWorkbook } from "./let-go.js";
import * as knowledge from "./knowledge/service.js";
import {
  BELLS,
  hangBell,
  keepBellSecret,
  ring,
  takeBellDown,
} from "./doorbell.js";
import { onlyFrom, lately } from "./ledger.js";
import {
  canSignIn,
  endSignIn,
  learnedFrom,
  openedBy,
  signInState,
  startSignIn,
  wireFor,
} from "./sign-in.js";
import { canSend } from "./mail.js";
import { withWhatArrived } from "./landed.js";
import { analyze } from "./agent.js";
import { fileJob, keepReady } from "./file-jobs.js";
import type { CostRecord } from "./domain.js";
import {
  auth,
  toNodeHandler,
  requireWorkspace,
  migrateAuth,
  sessionFor,
} from "./auth.js";
import {
  calledSafely,
  currentWorkspaceId,
  currentActor,
  currentRole,
  guest,
  seesMoney,
} from "./context.js";
import {
  asReadBy,
  cancelInvite,
  changePerson,
  invite,
  invites,
  join as joinWorkspace,
  lookAt,
  people,
  placesOf,
  removePerson,
  standingIn,
} from "./members.js";
import { atLeast, LET_IN_AS } from "./rights.js";
import { agentsHere, ownAgents, removeOwn, saveOwn } from "./own-agents.js";
import { closeAll, letGo, listen, stand, tell } from "./live.js";
import { editsAfter, editsOf, takeEdits, writeAllDown } from "./live-books.js";
import { appOrigin, hookOrigin, publicMode, trustedOrigins } from "./config.js";
import { modelFor } from "./models.js";
import { inspect, bindWorkbook } from "./bindings.js";
import {
  agentInputSchema,
  agentName,
  AGENT_MODE,
  AGENT_REF,
  removeAgent,
  saveAgent,
  type AgentDef,
} from "./agents.js";
import {
  auditWorkbook,
  mapWorkbook,
  type Finding,
  type WorkbookMap,
} from "./workbook-map.js";
import { recalculationDifference } from "./workbook-save.js";
import { seenBefore } from "./seen-before.js";
import type { DocumentText } from "./documents.js";
import {
  MAX_TRANSCRIBED_PAGES,
  transcribeImage,
  transcribePdf,
} from "./transcribe.js";
import { inMB, MAX_PICTURE_BYTES, pictureType } from "./pictures.js";
import {
  addRoutine,
  changeRoutine,
  removeRoutine,
  routineChange,
  routineInput,
  type Routine,
} from "./routines.js";
import {
  startRun,
  getRun,
  cancelRun,
  setAgentPaused,
  decideProposal,
  migrateRuns,
} from "./runs.js";
const app = express();
app.disable("x-powered-by");
const port = Number(process.env.PORT ?? 4317);
const dataDir = resolve(".data/originals");
/**
 * Where Stripe, Square and Plaid ring. They have no session and cannot send
 * the header the rest of this asks for, so it stands ahead of all that, and
 * a signature over the exact bytes is what lets them in.
 */
app.post(
  "/api/hooks/:door",
  express.raw({ type: () => true, limit: "1mb" }),
  async (req, res) => {
    const what = hookOrigin
      ? await ring(
          String(req.params.door),
          {
            header: (name) => req.get(name),
            body: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          },
          hookOrigin,
          web,
        )
      : "nobody";
    res.setHeader("Cache-Control", "no-store");
    res
      .status(what === "heard" ? 200 : what === "refused" ? 401 : 404)
      .json({ ok: what === "heard" });
  },
);
app.use((req, res, next) => {
  const host = req.hostname;
  if (
    !["127.0.0.1", "localhost", "::1", new URL(appOrigin).hostname].includes(
      host,
    )
  )
    return res.status(403).json({ error: "Local access only." });
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  if (process.env.NODE_ENV === "production") {
    // Inline styles are required for virtualized cell positioning. JavaScript
    // stays same-origin; only WASM compilation, not arbitrary eval, is allowed.
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
  }
  if (
    req.path.startsWith("/api") &&
    !req.path.startsWith("/api/auth/") &&
    !["GET", "HEAD"].includes(req.method)
  ) {
    const origin = req.headers.origin;
    if (
      req.headers["x-tend-client"] !== "local-ui" ||
      (origin && !trustedOrigins.includes(origin))
    )
      return res.status(403).json({ error: "Untrusted request origin." });
  }
  next();
});
app.all(
  [
    "/api/auth/*splat",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server/api/auth",
  ],
  toNodeHandler(auth),
);
app.get("/api/me", async (req, res) => {
  if (process.env.TEND_WORKSPACE_ID && !publicMode)
    return res.json({
      user: { id: "test", name: "Test owner", email: null },
      sample: false,
      test: true,
      workspaces: [],
    });
  const session = await sessionFor(req);
  res.json(
    session
      ? {
          user: {
            id: session.user.id,
            name: session.user.name,
            email: session.user.isAnonymous ? null : session.user.email,
          },
          sample: !!session.user.isAnonymous,
          workspaces: session.user.isAnonymous
            ? []
            : await placesOf(session.user.id),
        }
      : null,
  );
});
// Somebody's own AI, asking from outside. It has a key and no session.
app.all("/mcp", express.json({ limit: "1mb" }), serveOutside);
app.use(express.json({ limit: "48mb" }));
const revision = (body: unknown) =>
  z.object({ revision: z.number().int().min(0) }).parse(body).revision;
function draft(s: State, validatedSaveBytes?: string) {
  const r = reconcile(s);
  const m = validatedSaveBytes
    ? decode(validatedSaveBytes)
    : buildCostWorkbook(s, r.records, s.workbook);
  try {
    return { r, m, metrics: metrics(m, s) };
  } catch (e) {
    m.free();
    throw e;
  }
}
/** Whose name goes on a change: theirs, or the person this workbook says
 *  answers for it. */
const byWhom = (s: State) =>
  guest()?.name ?? (s.rules.owner || currentActor()?.userId || "You");
/** Whoever is asking, where the workspace is somebody else's. */
const reader = () => {
  const me = guest();
  return me && { id: me.id, owner: currentActor()?.ownerName ?? "The owner" };
};
/**
 * The engine writes the same workbook down in another order every time. To the
 * page other bytes are another workbook: it opens the sheet anew and whoever is
 * in it loses their place and what they had half typed. So the same workbook is
 * handed out as it was the last time.
 */
const handedOut = new Map<string, string>();
function sameBytes(
  s: State,
  records: Parameters<typeof lineInputs>[1],
  bytes: () => string,
) {
  const key = createHash("sha256")
      .update(
        JSON.stringify([
          s.binding,
          s.period,
          s.projects.map((p) => [p.id, p.name, lineInputs(s, records, p)]),
        ]),
      )
      .update(s.workbook)
      .digest("hex"),
    is = handedOut.get(key) ?? bytes();
  handedOut.delete(key);
  handedOut.set(key, is);
  if (handedOut.size > 16) handedOut.delete(handedOut.keys().next().value!);
  return is;
}
function publicState(s: State, validatedSaveBytes?: string) {
  const d = draft(s, validatedSaveBytes);
  const numericView = decode(encode(d.m));
  try {
    const out = {
      ...s,
      sinceHand: undefined,
      edits: s.importedWorkbook ? editsOf(s) : undefined,
      // Always the full list, starters included, removed ones marked.
      agents: agentsHere(
        s,
        currentActor()?.agents ?? [],
        currentActor()?.userId,
      ),
      visiting: undefined,
      answersSince: undefined,
      youMemory: currentActor()?.you ?? [],
      reports: s.reports.map((r) => ({
        id: r.id,
        period: r.period,
        at: r.at,
        owner: r.owner,
        metrics: r.metrics,
        exceptions: r.exceptions,
        revision: r.revision,
        lastImportAt: r.lastImportAt,
        sourceRecordCount: r.sourceRecords.length,
      })),
      lastImportAt: sourceImportedAt(s),
      workbook: sameBytes(
        s,
        d.r.records,
        () => validatedSaveBytes ?? encode(d.m),
      ),
      metrics: d.metrics,
      lineMetrics: s.projects.flatMap((p, index) => {
        const b = layout(s, index);
        return p.lines.map((l) => {
          const row = b.rows.find((r) => r.code === l.code)!.row;
          return {
            project: p.id,
            code: l.code,
            name: l.name,
            ...Object.fromEntries(
              (
                [
                  "budget",
                  "committed",
                  "invoiced",
                  "paid",
                  "remaining",
                  "forecast",
                  "variance",
                  "outstanding",
                ] as const
              ).map((field) => [
                field,
                numeric(d.m, b.sheetIndex, row, b.columns[field], numericView),
              ]),
            ),
            cell: cellRef(b.sheet, row, b.columns.forecast),
          };
        });
      }),
      activity: asReadBy(s.activity),
      access: {
        sample: currentActor()?.sample ?? false,
        role: currentRole(),
        money: seesMoney(),
        owner: currentActor()?.ownerName ?? null,
      },
      review: {
        accepted: d.r.accepted,
        duplicates: d.r.duplicates,
        exceptions: d.r.exceptions,
      },
      provider: {
        configured: !!process.env.OPENAI_API_KEY,
        /** Private, offline workspace: no model provider can be reached. */
        offline: process.env.TEND_OFFLINE === "1",
        model: modelFor("work").model,
      },
    };
    return out;
  } finally {
    numericView.free();
    d.m.free();
  }
}
app.get("/api/health", async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({
    ok: true,
    database: "PostgreSQL",
    engine: "IronCalc 0.8.4",
    mode: "local-fictional",
    email: canSend(),
  });
});
/** Opening a link somebody was sent. They are not in that workspace yet, so
 *  this stands ahead of what asks which one they are in. */
const linkToken = z.object({ token: z.string().min(20).max(100) });
app.post("/api/invites/look", async (req, res) =>
  res.json(await lookAt(linkToken.parse(req.body).token)),
);
app.post("/api/invites/join", async (req, res) => {
  const { token } = linkToken.parse(req.body);
  const session = await sessionFor(req);
  if (!session)
    return res.status(401).json({
      error: "Sign in or create an account first, then open the link.",
      code: "SIGN_IN_REQUIRED",
    });
  res.json({
    workspace: await joinWorkspace(token, {
      id: session.user.id,
      email: session.user.email,
      sample: !!session.user.isAnonymous,
    }),
  });
});
app.use("/api", requireWorkspace);
/** Who this workspace is open to, and the links that would open it. */
const who = async () => ({
  people: await people(),
  invites: currentRole() === "owner" ? await invites() : [],
});
const letInAs = z.object({
  role: z.enum(LET_IN_AS),
  money: z.boolean().default(false),
});
app.get("/api/people", async (_req, res) => res.json(await who()));
/** The AIs of theirs that may look in here from outside. */
const outsideNow = async () => ({
  links: await listLinks(),
  address: `${appOrigin}/mcp`,
  // Claude's and ChatGPT's own computers can only reach what is online.
  online: publicMode,
});
app.get("/api/outside", async (_req, res) => res.json(await outsideNow()));
app.post("/api/outside", async (req, res) => {
  const { name } = z.object({ name: linkName }).parse(req.body);
  const { key } = await makeLink(name);
  res.json({ ...(await outsideNow()), key });
});
app.post("/api/outside/:id/remove", async (req, res) => {
  await removeLink(z.uuid().parse(req.params.id));
  res.json(await outsideNow());
});
/** Who else has this open and where they are, for as long as the page is. */
const tab = z.string().regex(/^[\w-]{8,64}$/);
const spot = z.object({
  book: z.string().max(200),
  sheet: z.string().max(200),
  range: z.string().regex(/^[A-Z]{1,3}\d{1,7}(:[A-Z]{1,3}\d{1,7})?$/),
  typing: z.boolean(),
});
app.get("/api/live", async (req, res) => {
  const me = currentActor()!,
    workspace = currentWorkspaceId(),
    role = currentRole();
  listen(res, {
    workspace,
    person: me.userId,
    name: calledSafely(me.name),
    role,
    tab: tab.parse(req.query.tab),
  });
  // Taken out between being let through and being listened for, nobody would
  // have known to end their line.
  if (
    role !== "owner" &&
    (await standingIn(me.userId, workspace))?.role !== role
  )
    letGo(workspace, me.userId);
});
/**
 * Typing together. What somebody did comes here, gets its place in the
 * order, and goes to everybody down the line they have open.
 */
const area = z.object({
  sheet: z.number().int().min(0).max(1000),
  top: z.number().int(),
  left: z.number().int(),
  bottom: z.number().int(),
  right: z.number().int(),
});
const typed = z.object({
  doc: z.string().max(64),
  base: z.number().int().min(0),
  groups: z
    .array(
      z.object({
        id: z.string().regex(/^[\w-]{8,64}:\d{1,9}$/),
        diffs: z.array(z.string().max(12_000_000)).min(1).max(200),
        touches: z.array(area).max(200).nullable(),
        shifts: z
          .array(
            z.union([
              z.object({ sheets: z.literal(true) }),
              z.object({
                sheet: z.number().int().min(0).max(1000),
                axis: z.enum(["row", "column"]),
                at: z.number().int(),
                count: z.number().int(),
              }),
            ]),
          )
          .max(200),
      }),
    )
    .min(1)
    .max(200),
});
app.get("/api/live/edits", async (req, res) => {
  const { doc, after } = z
    .object({ doc: z.string().max(64), after: z.coerce.number().int().min(0) })
    .parse(req.query);
  res.json(
    (await editsAfter(currentWorkspaceId(), doc, after)) ?? { doc: null },
  );
});
app.post("/api/live/edits", async (req, res) => {
  const asked = typed.parse(req.body);
  try {
    res.json(await takeEdits(currentWorkspaceId(), asked));
  } catch (e) {
    // Said as something to try again. Nobody looks at what they typed and
    // sees that it was refused for what was wrong here.
    console.error("What was typed has to be sent again:", (e as Error).message);
    res.status(503).json({ error: "That did not go in yet." });
  }
});
app.post("/api/live/here", (req, res) => {
  const said = z.object({ tab, at: spot.nullable() }).parse(req.body);
  res.json({
    here: stand(
      currentWorkspaceId(),
      currentActor()!.userId,
      said.tab,
      said.at,
    ),
  });
});
app.post("/api/people/leave", async (_req, res) => {
  const me = guest();
  if (!me) throw new Error("This is your own workspace.");
  await removePerson(me.id);
  res.json({ ok: true });
});
app.post("/api/people/:id", async (req, res) => {
  await changePerson(String(req.params.id), letInAs.parse(req.body));
  res.json(await who());
});
app.post("/api/people/:id/remove", async (req, res) => {
  await removePerson(String(req.params.id));
  res.json(await who());
});
app.post("/api/invites", async (req, res) => {
  const b = letInAs
    .extend({
      email: z
        .string()
        .trim()
        .max(254)
        .regex(/^\S+@\S+\.\S+$/, "That doesn’t look like an email address.")
        .nullable()
        .default(null),
    })
    .parse(req.body);
  const { id, token } = await invite(b);
  // What follows the # stays in the browser: it is in no server's log.
  res.json({ id, link: `${appOrigin}/#join=${token}`, ...(await who()) });
});
app.post("/api/invites/:id/cancel", async (req, res) => {
  await cancelInvite(z.string().uuid().parse(req.params.id));
  res.json(await who());
});
app.get("/api/ingestion/receipts", async (_req, res) =>
  res.json(await listReceipts()),
);
app.post("/api/agent/runs", async (req, res) => {
  const b = agentRunRequestSchema.parse(req.body);
  res
    .status(202)
    .json(
      await startRun(
        b.revision,
        questionWithSelection(b),
        b.requestId,
        undefined,
        b.target,
        b.agentId,
        b.document,
        b.routine,
        b.dashboard,
        b.mentions,
        b.private,
      ),
    );
});
const runFilter = z.object({
  agent: z.string().regex(AGENT_MODE).optional(),
  target: z.enum(["project", "imported"]).optional(),
});
app.get("/api/agent/runs", async (req, res) => {
  const filter = runFilter.parse(req.query);
  res.json(
    (
      await pool.query(
        "SELECT id,agent_id,target,status,base_revision,question,created_at,finished_at,private FROM tend_runs WHERE workspace_id=$1 AND ($2::text IS NULL OR agent_id=$2) AND ($3::text IS NULL OR target=$3) AND (NOT private OR asked_by IS NOT DISTINCT FROM $4) ORDER BY created_at DESC LIMIT 24",
        [
          currentWorkspaceId(),
          filter.agent ?? null,
          filter.target ?? null,
          guest()?.id ?? null,
        ],
      )
    ).rows,
  );
});
// The conversation for one workbook: its recent runs, oldest first, each with
// the question, the answer and a short record of the work.
app.get("/api/agent/thread", async (req, res) => {
  const target = z
    .enum(["project", "imported"])
    .default("imported")
    .parse(req.query.target);
  const { rows } = await pool.query(
    "SELECT id,agent_id,status,question,error,created_at,finished_at,output->'answer' AS answer,output->'document' AS document,output->'routine' AS routine,output->'participants' AS participants,events,asked_by,asked_name,private FROM tend_runs WHERE workspace_id=$1 AND target=$2 AND (NOT private OR asked_by IS NOT DISTINCT FROM $3) ORDER BY created_at DESC LIMIT 30",
    [currentWorkspaceId(), target, guest()?.id ?? null],
  );
  res.json(
    rows.reverse().map(({ asked_by, asked_name, ...row }) => ({
      ...row,
      // Who asked, where it was not whoever is reading.
      asked:
        (asked_by ?? null) === (guest()?.id ?? null)
          ? null
          : asked_by
            ? (asked_name ?? "Somebody")
            : (currentActor()?.ownerName ?? "The owner"),
      // Each agent's own finding in a joint run: what it said and cited.
      participants: Array.isArray(row.participants)
        ? row.participants.map(
            (p: {
              agentId: string;
              answer?: {
                summary?: string;
                sources?: string[];
                questions?: string[];
              };
            }) => ({
              agentId: p.agentId,
              summary: String(p.answer?.summary ?? "").slice(0, 1500),
              sources: (p.answer?.sources ?? []).slice(0, 8),
              questions: (p.answer?.questions ?? []).slice(0, 6),
            }),
          )
        : undefined,
      events: (Array.isArray(row.events) ? row.events : [])
        .slice(-24)
        .map(
          (e: {
            name: string;
            status: string;
            detail?: string;
            sources?: string[];
            agentId?: string;
            at?: string;
          }) => ({
            name: e.name,
            status: e.status,
            detail: String(e.detail ?? "").slice(0, 300),
            sources: (e.sources ?? []).slice(0, 8),
            agentId: e.agentId,
            at: e.at,
          }),
        ),
    })),
  );
});
app.get("/api/agent/runs/latest", async (req, res) => {
  const filter = runFilter.parse(req.query);
  const { rows } = await pool.query(
    "SELECT id FROM tend_runs WHERE workspace_id=$1 AND ($2::text IS NULL OR agent_id=$2) AND ($3::text IS NULL OR target=$3) AND (NOT private OR asked_by IS NOT DISTINCT FROM $4) ORDER BY created_at DESC LIMIT 1",
    [
      currentWorkspaceId(),
      filter.agent ?? null,
      filter.target ?? null,
      guest()?.id ?? null,
    ],
  );
  res.json(rows.length ? await getRun(rows[0].id) : null);
});
app.get("/api/agent/runs/:id", async (req, res) =>
  res.json(await getRun(String(req.params.id))),
);
app.post("/api/agent/runs/:id/cancel", async (req, res) => {
  await cancelRun(String(req.params.id));
  res.json({ cancelled: true });
});
app.get("/api/proposals", async (_req, res) =>
  res.json(
    (
      await pool.query(
        "SELECT p.id,p.kind,p.payload,p.rationale,p.sources,p.status,p.base_revision,p.agent_id,p.conflict_key,p.base_edits,p.run_id,r.target,r.private FROM tend_proposals p JOIN tend_runs r ON r.id=p.run_id AND r.workspace_id=p.workspace_id WHERE p.workspace_id=$1 AND p.status<>'withdrawn' AND (NOT r.private OR r.asked_by IS NOT DISTINCT FROM $2) ORDER BY p.decided_at DESC NULLS FIRST",
        [currentWorkspaceId(), guest()?.id ?? null],
      )
    ).rows,
  ),
);
app.post("/api/proposals/:id/decision", async (req, res) => {
  const b = z
    .object({ revision: z.number().int(), approve: z.boolean() })
    .parse(req.body);
  res.json(
    publicState(
      await decideProposal(String(req.params.id), b.revision, b.approve),
    ),
  );
});
app.get("/api/archives", async (_req, res) =>
  res.json(
    (
      await pool.query(
        "SELECT id,created_at,state->>'period' AS period,coalesce(state->>'archivedName',state->'projects'->0->>'name') AS name,jsonb_array_length(state->'reports') AS reports FROM tend_workbook_archives WHERE workspace_id=$1 ORDER BY created_at DESC",
        [currentWorkspaceId()],
      )
    ).rows,
  ),
);
app.get("/api/archives/:id/context", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id,state FROM tend_workbook_archives WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), req.params.id],
  );
  if (!rows.length)
    return res.status(404).json({ error: "Archived workbook not found." });
  const s = rows[0].state as State,
    r = reconcile(s);
  res.json({
    id: rows[0].id,
    fictional: s.fictional !== false,
    name: s.archivedName ?? s.projects[0]?.name ?? "Archived workbook",
    mode: s.archiveMode ?? "project",
    period: s.period,
    revision: s.revision,
    owner: s.rules.owner,
    rules: s.rules,
    questions: s.questions ?? [],
    exceptions: r.exceptions,
    reports: s.reports.map((p) => ({
      id: p.id,
      period: p.period,
      at: p.at,
      owner: p.owner,
      metrics: p.metrics,
      exceptions: p.exceptions,
      revision: p.revision,
      lastImportAt: p.lastImportAt,
      sourceRecordCount: p.sourceRecords.length,
    })),
    originalId: s.workbookOriginalId ?? null,
    lastImport: sourceImportedAt(s),
    readyUpdateCount: r.accepted.length,
    duplicateCount: r.duplicates.length,
  });
});
app.post("/api/archives/:id/open", async (req, res) => {
  const state = await mutate(revision(req.body), async (s, client) => {
    // Under the lock that deleting it for good takes as well, so that it
    // can't be opened and deleted in the same moment.
    const { rows } = await client.query(
      "SELECT state FROM tend_workbook_archives WHERE workspace_id=$1 AND id=$2",
      [currentWorkspaceId(), req.params.id],
    );
    if (!rows.length) throw new Error("Archived workbook not found.");
    const archived = rows[0].state as State;
    const d = archived.archiveMode === "independent" ? null : draft(archived);
    const bytes = d ? encode(d.m) : archived.workbook;
    d?.m.free();
    if (s.importedWorkbook && s.importedWorkbook !== bytes)
      await archiveWorkspace(client, s, "independent");
    s.importedWorkbook = bytes;
    s.importedName =
      archived.archivedName ??
      archived.workbookName ??
      (archived.projects[0]?.name ?? "Archived workbook") + ".xlsx";
    s.importedOriginalId = archived.workbookOriginalId ?? null;
    s.importedAt = sourceImportedAt(archived);
    s.importedFictional = archived.fictional !== false;
    s.independentOrigin =
      archived.archiveMode === "independent"
        ? (archived.independentOrigin ?? "imported")
        : "imported";
    s.independentCreatedAt =
      s.independentOrigin === "created"
        ? archived.independentCreatedAt
        : undefined;
    s.compatibility = archived.workbookCompatibility ?? archived.compatibility;
    s.memory = [
      ...(s.memory ?? []).filter(
        (item) => (item.workbook ?? "project") !== "imported",
      ),
      ...(archived.memory ?? []).map((item) => ({
        ...item,
        workbook: "imported" as const,
      })),
    ];
    s.questions = [
      ...(s.questions ?? []).filter((q) => q.workbook !== "imported"),
      ...(archived.questions ?? []).map((q) => ({
        ...q,
        id: randomUUID(),
        workbook: "imported" as const,
      })),
    ];
    event(s, "Opened an archived workbook as an independent editable copy");
  });
  res.json(publicState(state));
});
app.get("/api/archives/:id/export", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT state FROM tend_workbook_archives WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), req.params.id],
  );
  if (!rows.length) throw new Error("Archive not found.");
  const state = rows[0].state as State;
  const report = req.query.report
    ? state.reports.find((r) => r.id === req.query.report)
    : null;
  if (req.query.report && !report)
    throw new Error("Report not found in this archived workbook.");
  const d = report || state.archiveMode === "independent" ? null : draft(state);
  const bytes = report ? report.workbook : d ? encode(d.m) : state.workbook;
  d?.m.free();
  res
    .attachment(
      report
        ? `tend-${report.period}-approved-archive.xlsx`
        : "tend-archived-working-copy.xlsx",
    )
    .send(Buffer.from(await fileJob<Uint8Array>({ kind: "export", bytes })));
});
app.get("/api/reports/:id", async (req, res) => {
  const s = await getState(),
    r = s.reports.find((r) => r.id === req.params.id);
  if (!r) throw new Error("Report not found.");
  res.json(r);
});
/** Everything here that is the owner's, as one file they can keep. */
app.get("/api/workspace/export", async (_req, res) => {
  const s = await getState();
  const { zip, missed } = await takeout(
    pool,
    currentWorkspaceId(),
    s,
    currentActor()?.you ?? [],
    (state) => {
      const d = draft(state);
      try {
        return encode(d.m);
      } finally {
        d.m.free();
      }
    },
  );
  res.attachment(
    `Everything from Tend ${new Date().toISOString().slice(0, 10)}.zip`,
  );
  // Said on the page as well as in the file: the next button along deletes.
  res.setHeader("X-Tend-Missed", String(missed.length));
  zip
    .generateNodeStream({ type: "nodebuffer", streamFiles: true })
    .on("error", (error) => res.destroy(error))
    .pipe(res);
});
app.post("/api/workspace/delete", async (req, res) => {
  z.object({ confirmation: z.literal("DELETE WORKSPACE") }).parse(req.body);
  await deleteWorkspace();
  res.json({
    deleted: true,
    backups:
      "Existing operator backups expire separately; they are not deleted by this action.",
  });
});
// Renaming is a label, not a change to the workbook: it does not move the
// version, so an answer about the numbers is not made stale by it.
app.post("/api/workbook/rename", async (req, res) => {
  const body = z
    .object({
      workbook: z.enum(["imported", "project"]),
      name: z
        .string()
        .trim()
        .min(1, "Give the workbook a name.")
        .max(120)
        .refine((name) => !/[\\/:*?"<>|]/.test(name), {
          message: 'A workbook name cannot contain \\ / : * ? " < > or |.',
        }),
    })
    .parse(req.body);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        if (body.workbook === "imported") {
          if (!s.importedWorkbook)
            throw new Error("That workbook no longer exists.");
          const before = s.importedName ?? "the workbook";
          s.importedName = body.name;
          event(s, `Renamed ${before} to ${body.name}`);
        } else {
          const before = s.workbookName ?? "the project workbook";
          s.workbookName = body.name;
          event(s, `Renamed ${before} to ${body.name}`);
        }
      }),
    ),
  );
});
// Deleting the owner's own workbook moves it to the archive, where History
// can restore it. A workspace is never left without a workbook: when the
// owner's was the only one, a blank one takes its place.
app.post("/api/workbook/remove", async (req, res) => {
  const body = z.object({ revision: z.number().int().min(0) }).parse(req.body);
  const state = await mutate(body.revision, async (s, client) => {
    if (!s.importedWorkbook) throw new Error("That workbook no longer exists.");
    if (s.binding)
      throw new Conflict(
        "This workbook feeds the monthly review. Replace it with another file instead of deleting it.",
      );
    const name = s.importedName ?? "The workbook";
    if (s.projectWorkbookHidden) {
      await createWorkbook(s, client, "Untitled workbook");
    } else {
      await archiveWorkspace(client, s, "independent");
      s.importedWorkbook = null;
      s.importedName = null;
      s.importedOriginalId = null;
      s.importedAt = null;
      s.importedFictional = false;
      s.independentOrigin = undefined;
      s.independentCreatedAt = undefined;
      s.compatibility = [];
      s.memory = (s.memory ?? []).filter(
        (item) => (item.workbook ?? "project") !== "imported",
      );
      s.questions = (s.questions ?? []).filter(
        (question) => question.workbook !== "imported",
      );
    }
    event(
      s,
      `Deleted ${name}. It is kept under Accounts & files and can be opened again.`,
    );
  });
  res.json(publicState(state));
});
app.post("/api/workbook/create", async (req, res) => {
  const body = z
    .object({
      revision: z.number().int().min(0),
      name: z.string().trim().min(1).max(120),
    })
    .parse(req.body);
  const state = await mutate(body.revision, (s, client) =>
    createWorkbook(s, client, body.name),
  );
  res.json(publicState(state));
});
app.post("/api/workbook/starter", async (req, res) => {
  const body = z
    .object({
      revision: z.number().int().min(0),
      starter: z.string().trim().min(1).max(40),
    })
    .parse(req.body);
  const starter = findStarter(body.starter);
  if (!starter) {
    res.status(400).json({ error: "Unknown starter structure." });
    return;
  }
  // Fin proposed the structure as a preview; this request is the owner's
  // approval. It only fills a workbook created inside Tend that is still
  // empty, and it records the write as Fin's action in the activity log.
  const state = await mutate(body.revision, (s) => {
    if (!s.importedWorkbook || s.independentOrigin !== "created")
      throw new Error(
        "Starter structures apply to a workbook created inside Tend.",
      );
    const m = decode(s.importedWorkbook);
    try {
      const filled = m
        .getWorksheetsProperties()
        .some((_sheet, sh) => populated(m, sh).length > 0);
      if (filled)
        throw new Error(
          "This sheet already has content. Starters only fill an empty workbook.",
        );
      applyStarter(m, starter);
      s.importedWorkbook = encode(m);
    } finally {
      m.free();
    }
    event(
      s,
      `Wrote the "${starter.label}" starter structure into ${starter.sheet} after your approval`,
      [],
      "Fin",
    );
  });
  res.json(publicState(state));
});
/** Every version of the workbook in hand, newest first. */
app.get("/api/versions", async (_req, res) =>
  res.json(
    (await listVersions(pool, currentWorkspaceId(), await getState())).map(
      (one) => ({ ...one, doer: doerFor(one.doer, reader()) }),
    ),
  ),
);
const versionId = z.string().uuid("That is not a version.");
/** One of them, to look at before deciding anything. */
app.get("/api/versions/:id", async (req, res) =>
  res.json(
    await openVersion(
      pool,
      currentWorkspaceId(),
      await getState(),
      versionId.parse(req.params.id),
    ),
  ),
);
/**
 * Going back to one. It is a change like any other: the workbook as it is
 * now is kept as a version too, so going back can itself be taken back, and
 * a month that was signed off says so if this moves it.
 */
app.post("/api/versions/:id/restore", async (req, res) => {
  const id = versionId.parse(req.params.id);
  const state = await mutate(revision(req.body), async (s, client) => {
    const { version, workbook } = await goBackTo(
      client,
      currentWorkspaceId(),
      s,
      id,
    );
    if (workbook === s.importedWorkbook)
      throw new Error("The workbook already looks like that version.");
    notingDrift(
      s,
      "went back to an earlier version",
      byWhom(s),
      new Date().toISOString(),
      () => {
        s.importedWorkbook = workbook;
      },
    );
    event(s, `Went back to an earlier version: ${version.says}`);
  });
  res.json(publicState(state));
});
app.get("/api/workbook/inspect", async (_req, res) => {
  const s = await getState();
  // What the workbook itself says, and what any workbook can get wrong,
  // with no assumption about what business it is for.
  let reading: { map: WorkbookMap; findings: Finding[] } | null = null;
  if (s.importedWorkbook) {
    const m = decode(s.importedWorkbook);
    // Last month's bill and the like, to notice an entry counted in both.
    const others = (await otherWorkbooks()).map((o) => ({
      name: o.name,
      model: decode(o.workbook),
    }));
    try {
      reading = {
        map: mapWorkbook(m),
        findings: [...auditWorkbook(m), ...seenBefore(m, others)],
      };
    } finally {
      m.free();
      for (const o of others) o.model.free();
    }
  }
  res.json(
    s.importedWorkbook
      ? {
          ...reading,
          sheets: inspect(s.importedWorkbook),
          source: "column-label suggestion",
          confirmed: false,
          revision: s.revision,
          sourceDigest: createHash("sha256")
            .update(Buffer.from(s.importedWorkbook, "base64"))
            .digest("hex"),
        }
      : null,
  );
});
app.post("/api/workbook/bind", async (req, res) => {
  const expected = revision(req.body);
  const s = await mutate(expected, async (s, client) => {
    const sourceDigest = z
      .string()
      .regex(
        /^[a-f0-9]{64}$/,
        "Reopen workbook meanings to inspect the current source file.",
      )
      .parse(req.body.sourceDigest);
    if (
      !s.importedWorkbook ||
      sourceDigest !==
        createHash("sha256")
          .update(Buffer.from(s.importedWorkbook, "base64"))
          .digest("hex")
    )
      throw new Conflict(
        "This workbook changed after it was inspected. Reopen workbook meanings before confirming.",
      );
    if (
      s.reports.length ||
      s.records.length ||
      s.rules.confirmed ||
      s.questions?.length ||
      s.binding ||
      s.workbookOriginalId ||
      s.activity.some((a) => a.action.startsWith("Saved human workbook"))
    )
      await archiveWorkspace(client, s);
    bindWorkbook(s, req.body.binding);
    s.projectWorkbookHidden = false;
    const note = z.string().trim().max(1000).optional().parse(req.body.note);
    if (note)
      capture(s, {
        kind: "explanation",
        key: `explanation:${s.binding?.sheet ?? "workbook"}`,
        subject: s.binding?.sheet,
        text: `How "${s.binding?.sheet ?? "the workbook"}" works, in your words: ${note}`,
      });
    await fileJob<Uint8Array>({ kind: "export", bytes: s.workbook });
  });
  res.json(publicState(s));
});
/** Whether anything is different from what a page is showing. Asked often,
 *  so it is small: a page fetches the rest only if this says to. */
app.get("/api/pulse", async (_req, res) => {
  const { rows } = await pool.query(
    "SELECT (state->>'revision')::int AS revision,state->'activity'->0 AS last FROM tend_workspaces WHERE id=$1",
    [currentWorkspaceId()],
  );
  res.json({
    revision: rows[0]?.revision ?? 0,
    last: rows[0]?.last?.action ?? "",
    // Changed while somebody has it open, the page has to catch up.
    role: currentRole(),
    money: seesMoney(),
  });
});
app.get("/api/state", async (_req, res) =>
  res.json(publicState(await getState())),
);
app.get("/api/fixtures/:period", async (req, res) =>
  res
    .type("text/csv")
    .attachment(`fictional-${req.params.period}.csv`)
    .send(recordsCsv(fixture(String(req.params.period)))),
);
app.get("/api/records/template", (_req, res) =>
  res
    .type("text/csv")
    .attachment("tend-cost-records-template.csv")
    .send(RECORD_HEADERS.join(",") + "\n"),
);
app.post("/api/fixtures/:period", async (req, res) => {
  const period = String(req.params.period);
  const before = await getState();
  if (before.fictional === false)
    throw new Error(
      "Built-in sample records cannot be mixed into an imported workbook.",
    );
  const records = fixture(period).filter(
    (r) =>
      before.projects.some((p) => p.id === r.project) ||
      r.project === "UNKNOWN",
  );
  const s = await mutate(revision(req.body), (s) => stage(s, records, period));
  res.json(publicState(s));
});
app.post("/api/rules", async (req, res) => {
  const b = z
    .object({ revision: z.number(), owner: z.string().trim().min(1).max(80) })
    .parse(req.body);
  const s = await mutate(b.revision, (s) => {
    s.rules.confirmed = true;
    s.rules.owner = b.owner;
    capture(s, {
      kind: "decision",
      key: "owner",
      subject: b.owner,
      text: `${b.owner} is the accountable human who approves each month.`,
    });
    s.rules.accountableUserId = currentActor()?.userId;
    s.rules.confirmedAt = new Date().toISOString();
    event(s, "Confirmed project mappings and cost-reporting rules");
  });
  res.json(publicState(s));
});
app.post("/api/mappings", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      alias: z.string().trim().min(1).max(120),
      vendor: z.string().min(1).max(120),
      code: z.string().min(1).max(40),
    })
    .parse(req.body);
  const s = await mutate(b.revision, (s) => {
    if (!s.rules.confirmed) throw new Error("Confirm workbook rules first.");
    if (!s.projects.some((p) => p.lines.some((l) => l.code === b.code)))
      throw new Error("This cost code is not in the confirmed workbook.");
    s.rules.mappings[b.alias] = { vendor: b.vendor, code: b.code };
    capture(s, {
      kind: "mapping",
      key: `mapping:${b.alias.toLowerCase()}`,
      subject: b.alias,
      text: `"${b.alias}" on records means ${b.vendor}, cost code ${b.code}.`,
    });
    event(
      s,
      `Confirmed vendor mapping: ${b.alias} → ${b.vendor}, code ${b.code}`,
    );
    s.exceptions = reconcile(s).exceptions;
  });
  res.json(publicState(s));
});
app.post("/api/exceptions/:id", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      assignee: z.string().max(80).optional(),
      reason: z.string().trim().min(3).max(500).optional(),
    })
    .parse(req.body);
  const s = await mutate(b.revision, (s) => {
    s.exceptions = reconcile(s).exceptions;
    const e = s.exceptions.find((e) => e.id === req.params.id);
    if (!e) throw new Error("Exception no longer exists.");
    if (b.assignee) e.assignee = b.assignee;
    if (b.reason) {
      e.status = "closed";
      e.closure = b.reason;
      capture(s, {
        kind: "decision",
        key: `exception:${key(e.record)}`,
        subject: e.record.vendor,
        text: `${e.record.vendor} ${e.record.id} (${e.record.period}) was closed by ${guest()?.name ?? "you"}: ${b.reason}`,
        sources: [key(e.record)],
      });
    }
    event(
      s,
      b.reason
        ? `Closed exception with reason: ${b.reason}`
        : "Reassigned exception",
      [key(e.record)],
    );
  });
  res.json(publicState(s));
});
app.post("/api/records/:id", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      record: recordSchema,
      reason: z.string().trim().min(3).max(500),
    })
    .parse(req.body);
  const s = await mutate(b.revision, (s) => {
    if (s.reports.some((r) => r.period === s.period))
      throw new Error(
        "Start the next period before correcting carried records.",
      );
    const i = s.pending.findIndex((r) => recordKey(r) === req.params.id);
    if (i < 0) throw new Error("Record is no longer pending.");
    s.pending[i] = {
      ...b.record,
      source: s.pending[i].source,
      sourceId: s.pending[i].sourceId,
    };
    event(s, `Corrected pending record: ${b.reason}`, [key(b.record)]);
    s.exceptions = reconcile(s).exceptions;
  });
  res.json(publicState(s));
});
app.post("/api/approve", async (req, res) => {
  const b = z
    .object({ revision: z.number(), acknowledgeExceptions: z.boolean() })
    .parse(req.body);
  const s = await mutate(b.revision, async (s) => {
    if (!s.rules.confirmed)
      throw new Error("Confirm business rules and mappings before approval.");
    if (s.reports.length >= 120)
      throw new Error(
        "This local build supports 120 approved reporting periods. Export an archive before expanding the dataset.",
      );
    if (s.reports.some((r) => r.period === s.period))
      throw new Error("This period already has an approved report.");
    const d = draft(s);
    try {
      if (d.r.exceptions.length && !b.acknowledgeExceptions)
        throw new Error(
          "Review and acknowledge excluded exceptions before approving an incomplete report.",
        );
      if (d.r.records.length > 25000)
        throw new Error(
          "This local build supports 25,000 accepted source records.",
        );
      await fileJob<Uint8Array>({ kind: "export", bytes: encode(d.m) });
      s.records = d.r.records;
      s.pending = d.r.exceptions.map((e) => e.record);
      s.exceptions = d.r.exceptions;
      s.workbook = encode(d.m);
      s.reports.push({
        id: randomUUID(),
        period: s.period,
        at: new Date().toISOString(),
        owner: s.rules.owner,
        workbook: s.workbook,
        metrics: d.metrics,
        exceptions: d.r.exceptions.length,
        recordIds: s.records.map(recordKey),
        revision: s.revision + 1,
        sourceRecords: structuredClone(s.records),
        originalId: s.workbookOriginalId ?? null,
        excludedRecords: structuredClone(d.r.exceptions),
        rules: structuredClone(s.rules),
        lastImportAt: sourceImportedAt(s),
      });
      event(
        s,
        `Approved ${s.period} report${d.r.exceptions.length ? " with excluded exceptions" : ""}`,
        d.r.accepted.map(key),
      );
    } finally {
      d.m.free();
    }
  });
  res.json(publicState(s));
});
app.post("/api/workbook/save", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      bytes: z.string().max(11_000_000),
      independent: z.boolean(),
      /** How far the typing had got in the copy this was made from. */
      edits: z.object({ doc: z.string(), seq: z.number() }).optional(),
    })
    .parse(req.body);
  /** A whole copy takes the place of what is there, so it has to have been
   *  made from everything people typed together. */
  const madeFrom = (s: State, read = b.edits) => {
    const now = editsOf(s);
    // One that doesn't say what it was made from can only be right where
    // nothing has been typed.
    if (read ? now.doc !== read.doc || now.seq !== read.seq : now.typed)
      throw new Conflict(
        "Somebody else changed this workbook. Reload the latest state before applying your edit.",
      );
  };
  const m = decode(b.bytes);
  try {
    for (let sh = 0; sh < m.getWorksheetsProperties().length; sh++)
      populated(m, sh);
    const change =
      (bytes: string, read = b.edits) =>
      (s: State) => {
        if (b.independent) {
          madeFrom(s, read);
          // Validation above reads this model without changing it. IronCalc's
          // equivalent formula tables may serialize in a different order after
          // decode. Preserve the exact validated input, including client history
          // identity, instead of treating that byte reorder as a changed sheet.
          //
          // The owner may edit any month they like, including one they
          // have signed off. What they may not do is change it without it
          // being said, so if a signed month moved, their name goes on it.
          notingDrift(
            s,
            "saved edits in the workbook",
            byWhom(s),
            new Date().toISOString(),
            () => {
              s.importedWorkbook = bytes;
            },
          );
          event(s, BY_HAND);
          return;
        }
        if (s.reports.some((r) => r.period === s.period))
          throw new Error(
            "This period is approved. Start the next month to edit its working model.",
          );
        checkCostStructure(m, s);
        const r = reconcile(s);
        s.projects.forEach((p, index) =>
          lineInputs(s, r.records, p).forEach((l, i) => {
            const binding = layout(s, index),
              sh = binding.sheetIndex,
              row = binding.rows.find((r) => r.code === l.code)!.row,
              c = binding.columns;
            for (const [col, expected] of [
              [c.committed, l.committed],
              [c.invoiced, l.invoiced],
              [c.paid, l.paid],
            ])
              if (Number(m.getCellContent(sh, row, col)) !== expected)
                throw new Error(
                  "Committed, invoiced, and paid inputs come from source records. Correct the source record instead.",
                );
            for (const col of [c.budget, c.remaining])
              if (m.getCellContent(sh, row, col).startsWith("="))
                throw new Error(
                  "Budget and remaining-cost inputs must be numeric in this bound template. Formula edits belong in the calculated columns.",
                );
            const budget = numeric(m, sh, row, c.budget),
              remaining = numeric(m, sh, row, c.remaining);
            const name = m.getFormattedCellValue(sh, row, c.name).trim();
            if (!name || name.length > 120)
              throw new Error(
                "Each work package needs a name of 1 to 120 characters.",
              );
            p.lines[i].name = name;
            if (
              !Number.isFinite(budget) ||
              !Number.isFinite(remaining) ||
              budget < 0 ||
              remaining < 0
            )
              throw new Error(
                "Budget and remaining cost must be nonnegative numbers.",
              );
            const change = l.budget - p.lines[i].budget / 100;
            p.lines[i].budget = Math.round((budget - change) * 100);
            p.lines[i].remaining = Math.round(remaining * 100);
          }),
        );
        metrics(m, s);
        const recalculated = buildCostWorkbook(s, r.records, b.bytes);
        try {
          const changed = recalculationDifference(m, recalculated);
          if (changed)
            throw new Error(
              `The saved model would change ${changed} during recalculation. Check managed labels, USD precision, and formulas before saving. Your edit has not been committed.`,
            );
        } finally {
          recalculated.free();
        }
        s.workbook = b.bytes;
        event(
          s,
          "Saved human workbook edits (including any manual formula overrides)",
        );
      };
    const s = await mutate(b.revision, change(b.bytes)).catch(
      async (e: unknown) => {
        // A payment that landed while they were typing is no reason to lose
        // what they typed. Any other change still is, and says so.
        if (!(e instanceof Conflict) || !b.independent) throw e;
        for (let attempt = 0; ; attempt++) {
          const both = await withWhatArrived(b.bytes, b.revision, b.edits);
          try {
            return await mutate(both.revision, change(both.bytes, both.edits));
          } catch (again) {
            if (!(again instanceof Conflict) || attempt > 2) throw again;
          }
        }
      },
    );
    res.json(publicState(s, b.independent ? undefined : b.bytes));
  } finally {
    m.free();
  }
});
app.post(
  "/api/import/:type",
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body))
      throw new Error("Upload a file as application/octet-stream.");
    const expected = Number(req.headers["x-tend-revision"]);
    if (!Number.isInteger(expected))
      throw new Error("Missing workspace revision.");
    const name = basename(
      decodeURIComponent(String(req.headers["x-file-name"] ?? "workbook.xlsx")),
    ).slice(0, 180);
    const id = randomUUID(),
      path = resolve(dataDir, id),
      sha = createHash("sha256").update(req.body).digest("hex");
    const type = z.enum(["records", "workbook"]).parse(req.params.type);
    const requestId = z
      .string()
      .uuid()
      .parse(req.headers["x-tend-request-id"] ?? randomUUID());
    const started = await startReceipt({
      requestId,
      sha256: sha,
      name,
      type,
      period: type === "records" ? String(req.headers["x-period"]) : null,
      baseRevision: expected,
    });
    res.setHeader("X-Tend-Import-Request", requestId);
    if (!started.claimed) {
      if (started.receipt.status === "succeeded") {
        res.setHeader("X-Tend-Import-Replayed", "true");
        res.setHeader(
          "X-Tend-Import-Applied-Version",
          String(started.receipt.appliedRevision),
        );
        return res.json(publicState(await getState()));
      }
      return res.status(409).json({
        error:
          started.receipt.status === "processing"
            ? "This import is still processing. Check Import history before retrying the same request."
            : "This import attempt did not complete. Reload the saved version and submit a new attempt.",
        code:
          started.receipt.status === "processing"
            ? "IMPORT_RUNNING"
            : "IMPORT_NOT_COMPLETED",
      });
    }
    const lease = setInterval(() => {
      void renewReceiptLease(started.receipt.id).catch(() => {});
    }, 30000);
    let originalWritten = false;
    const preserve = async (client: pg.PoolClient) => {
      const usage = await client.query(
        "SELECT count(*)::int AS n,coalesce(sum(size_bytes),0)::bigint AS bytes FROM tend_originals WHERE workspace_id=$1",
        [currentWorkspaceId()],
      );
      if (
        usage.rows[0].n >= MAX_ORIGINALS ||
        Number(usage.rows[0].bytes) + req.body.length > MAX_ORIGINAL_BYTES
      )
        throw new Error(
          `There is no room for another file: Tend keeps ${MAX_ORIGINALS} of them, or ${mb(MAX_ORIGINAL_BYTES)}. Nothing was brought in. Delete one you no longer need under Accounts & files, then try again.`,
        );
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      await chmod(dataDir, 0o700);
      await writeFile(path, req.body, { flag: "wx", mode: 0o600 });
      originalWritten = true;
      await client.query(
        "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,$3,$4,$5,$6)",
        [id, currentWorkspaceId(), name, sha, path, req.body.length],
      );
    };
    let s: State;
    try {
      if ((await getState()).revision !== expected)
        throw new Conflict(
          "The workspace changed before this import began. Reload before submitting a new attempt.",
        );
      if (req.params.type === "records") {
        const records = (
          await fileJob<CostRecord[]>({ kind: "records", data: req.body, name })
        ).map((r) => ({
          ...r,
          sourceId: id,
        }));
        const period = String(req.headers["x-period"]);
        s = await mutate(expected, async (s, client) => {
          stage(s, records, period);
          await preserve(client);
          await completeReceipt(client, started.receipt.id, s.revision + 1, id);
        });
      } else if (req.params.type === "workbook") {
        const { bytes, report, statement } = await fileJob<{
          bytes: string;
          report: Compatibility;
          statement: boolean;
        }>({ kind: "import", data: req.body, name });
        // A bank's own download is not somebody's workbook. Its whole
        // purpose is to sit beside the takings and be tied to them, so
        // it joins the workbook that is already open rather than
        // replacing it and putting the takings in an archive.
        if (statement) {
          s = await mutate(expected, async (s, client) => {
            // Decided here rather than before, under the same lock that
            // writes: with nothing open yet the statement simply becomes
            // the workbook, and which of those it is can change between
            // reading and writing.
            if (!s.importedWorkbook) {
              s.importedWorkbook = bytes;
              s.importedName = name;
              s.importedAt = new Date().toISOString();
              s.importedFictional = false;
              s.importedOriginalId = id;
              s.independentOrigin = "imported";
              s.compatibility = [...report.warnings, ...report.errors];
              await preserve(client);
              await completeReceipt(
                client,
                started.receipt.id,
                s.revision + 1,
                id,
              );
              event(s, `Imported independent workbook: ${name}`);
              return;
            }
            const into = decode(s.importedWorkbook);
            const from = decode(bytes);
            let added: string[] = [];
            try {
              // A statement covering a month already signed off does
              // move it, and that is the owner's to do. What they may
              // not do is move it without it being said, so their name
              // and this file go on it.
              notingDrift(
                s,
                `brought in ${name}`,
                byWhom(s),
                new Date().toISOString(),
                () => {
                  added = graftSheets(into, from);
                  s.importedWorkbook = encode(into);
                },
              );
            } finally {
              into.free();
              from.free();
            }
            s.compatibility = [...report.warnings, ...report.errors];
            await preserve(client);
            await completeReceipt(
              client,
              started.receipt.id,
              s.revision + 1,
              id,
            );
            event(
              s,
              `Brought in ${name}: ${added.length === 1 ? added[0] : `${added.length} accounts`}, beside what was already here`,
            );
          });
          res.json(publicState(s));
          return;
        }
        {
          s = await mutate(expected, async (s, client) => {
            if (s.importedWorkbook)
              await archiveWorkspace(client, s, "independent");
            s.importedWorkbook = bytes;
            s.importedName = name;
            s.importedAt = new Date().toISOString();
            s.importedFictional = false;
            s.importedOriginalId = id;
            s.independentOrigin = "imported";
            s.independentCreatedAt = undefined;
            s.questions = (s.questions ?? []).filter(
              (q) => q.workbook !== "imported",
            );
            s.memory = (s.memory ?? []).filter(
              (item) => (item.workbook ?? "project") !== "imported",
            );
            s.compatibility = [...report.warnings, ...report.errors];
            await preserve(client);
            await completeReceipt(
              client,
              started.receipt.id,
              s.revision + 1,
              id,
            );
            event(s, `Imported independent workbook: ${name}`);
          });
        }
      } else throw new Error("Unknown import type.");
    } catch (e) {
      if (originalWritten) await cleanFailedUpload(path);
      await failReceipt(started.receipt.id, e);
      throw e;
    } finally {
      clearInterval(lease);
    }
    res.json(publicState(s));
  },
);
app.get("/api/originals", async (_req, res) =>
  res.json(
    (
      await pool.query(
        "SELECT id,name,sha256,created_at FROM tend_originals WHERE workspace_id=$1 ORDER BY created_at DESC",
        [currentWorkspaceId()],
      )
    ).rows,
  ),
);
app.get("/api/originals/:id", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT name,path FROM tend_originals WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), req.params.id],
  );
  if (!rows.length)
    return res.status(404).json({ error: "Original not found." });
  res.attachment(rows[0].name).send(await readFile(rows[0].path));
});
/** Deleted for good, by hand and one at a time. */
app.post("/api/originals/:id/remove", async (req, res) =>
  res.json(
    publicState(await letGoOfFile(z.string().uuid().parse(req.params.id))),
  ),
);
app.post("/api/archives/:id/remove", async (req, res) =>
  res.json(
    publicState(await letGoOfWorkbook(z.string().uuid().parse(req.params.id))),
  ),
);
app.get("/api/export", async (req, res) => {
  const s = await getState();
  if (
    !req.query.report &&
    req.query.revision !== undefined &&
    Number(req.query.revision) !== s.revision
  )
    throw new Conflict(
      "The workbook changed before export. Reload the current version and try again.",
    );
  let bytes: string,
    exportName = `tend-${s.period}-draft`;
  if (req.query.report) {
    const report = s.reports.find((r) => r.id === req.query.report);
    if (!report) throw new Error("Report not found.");
    bytes = report.workbook;
    exportName = `tend-${report.period}-approved`;
  } else if (req.query.independent === "true") {
    if (!s.importedWorkbook) throw new Error("No independent workbook loaded.");
    bytes = s.importedWorkbook;
    exportName =
      (s.importedName ?? "workbook").replace(/\.[^.]+$/, "") + "-tend-copy";
  } else {
    const approved = s.reports.find((r) => r.period === s.period);
    if (approved) {
      bytes = approved.workbook;
      exportName = `tend-${approved.period}-approved`;
    } else {
      const d = draft(s);
      bytes = encode(d.m);
      d.m.free();
    }
  }
  const m = decode(bytes);
  try {
    const sheet =
      req.query.format === "csv" ? Number(req.query.sheet ?? 0) : undefined;
    if (
      sheet !== undefined &&
      (!Number.isInteger(sheet) ||
        sheet < 0 ||
        sheet >= m.getWorksheetsProperties().length)
    )
      throw new Error("Invalid sheet.");
    const result = Buffer.from(
      await fileJob<Uint8Array>({ kind: "export", bytes, sheet }),
    );
    res
      .attachment(`${exportName}.${sheet === undefined ? "xlsx" : "csv"}`)
      .send(result);
  } finally {
    m.free();
  }
});
app.get("/api/evidence", async (req, res) => {
  const s = await getState(),
    report = s.reports.find((r) => r.id === req.query.report);
  if (req.query.report && !report) throw new Error("Report not found.");
  const independent = req.query.independent === "true";
  if (independent && (report || !s.importedWorkbook))
    throw new Error("The imported workbook is not available in this scope.");
  const d = report || independent ? null : draft(s),
    m = report
      ? decode(report.workbook)
      : independent
        ? decode(s.importedWorkbook!)
        : d!.m;
  try {
    res.json({
      address: String(req.query.cell),
      independent,
      period: report?.period ?? s.period,
      revision: report?.revision ?? s.revision,
      owner: report?.owner ?? s.rules.owner,
      originalId: independent
        ? (s.importedOriginalId ?? null)
        : report
          ? (report.originalId ?? null)
          : (s.workbookOriginalId ?? null),
      ...trace(
        independent ? { ...s, projects: [], records: [], pending: [] } : s,
        m,
        report?.sourceRecords ?? d?.r.records ?? [],
        String(req.query.cell),
      ),
      lastImport: report
        ? (report.lastImportAt ?? null)
        : independent
          ? (s.importedAt ?? null)
          : sourceImportedAt(s),
      note: independent
        ? "Independent imported workbook. These cells have not been bound to approved business meanings."
        : "Baseline balances and remaining-work assumptions come from the confirmed workbook. Source document names are references, not verified attachments.",
    });
  } finally {
    m.free();
  }
});
app.post("/api/dashboard", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      title: z.string().trim().min(1).max(80),
      metrics: z
        .array(
          z.enum([
            "budget",
            "committed",
            "invoiced",
            "paid",
            "forecast",
            "variance",
          ]),
        )
        .min(1)
        .max(6),
    })
    .parse(req.body);
  res.json(
    publicState(
      await mutate(b.revision, (s) => {
        s.dashboard = { title: b.title, metrics: [...new Set(b.metrics)] };
        event(s, "Confirmed a review view using existing metric bindings");
      }),
    ),
  );
});
app.post("/api/questions/:id", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      answer: z.string().trim().min(3).max(1000),
    })
    .parse(req.body);
  res.json(
    publicState(
      await mutate(b.revision, (s) => {
        const q = s.questions?.find((q) => q.id === req.params.id);
        if (!q) throw new Error("Question not found.");
        q.answer = b.answer;
        q.status = "answered";
        capture(s, {
          kind: "answer",
          workbook: q.workbook ?? "project",
          key: `question:${q.id}`,
          text: `Asked: ${q.text} ${guest()?.name ?? "You"} answered: ${b.answer}`,
          sources: q.sources,
        });
        event(s, "Answered an assigned question", q.sources);
      }),
    ),
  );
});
/** Vendor names Tend already knows in this workspace, longest first. */
function knownVendors(s: State): string[] {
  return [
    ...new Set([
      ...[...s.records, ...s.pending].map((r) => r.vendor),
      ...Object.keys(s.rules.mappings ?? {}),
      ...Object.values(s.rules.mappings ?? {}).map((m) => m.vendor),
    ]),
  ]
    .filter((name) => name && name !== "Unmapped vendor")
    .sort((a, b) => b.length - a.length);
}
/** Save what the owner decided, unless they turned memory off. */
function capture(s: State, input: Parameters<typeof rememberFromOwner>[1]) {
  if (s.memoryOff) return null;
  return rememberFromOwner(s, { knownVendors: knownVendors(s), ...input });
}
/** A note about the workbook is for everybody in it, so it takes somebody who
 *  may change it. A note about themselves is only theirs. */
function mayNote() {
  if (!atLeast(currentRole(), "editor"))
    throw new Error(
      "Only somebody who can edit this workbook can leave notes on it.",
    );
}
/** Keep the request's copy of the user's memory in step with what was saved. */
function refreshYou(memory: MemoryItem[]) {
  const scope = currentActor();
  if (scope) scope.you = memory;
}
app.post("/api/memory", async (req, res) => {
  const b = z
    .object({
      text: z.string().trim().min(3).max(500),
      workbook: z.enum(["project", "imported"]).default("project"),
      scope: z.enum(["you", "workbook"]).optional(),
      /** Nobody else is to hear of it, not even that there was something. */
      private: z.boolean().default(false),
    })
    .parse(req.body);
  const actor = currentActor();
  const s = await getState();
  if (s.memoryOff)
    throw new Error(
      "Memory is off for this workspace. Turn it on in What Fin remembers.",
    );
  const vendors = knownVendors(s);
  const lower = b.text.toLowerCase();
  // A note about a vendor Tend already knows is filed under it, so the desk
  // and Fin's answers can recall it when that vendor comes up.
  const subject = vendors.find((name) => lower.includes(name.toLowerCase()));
  const scope = b.private
    ? "you"
    : (b.scope ?? scopeOf(b.text, parseRule(b.text, vendors)));
  if (scope !== "you") mayNote();
  if (scope === "you" && actor)
    refreshYou(
      await updateUserMemory(actor.memoryUser ?? actor.userId, (holder) => {
        rememberFromOwner(holder, {
          kind: "note",
          text: b.text,
          subject,
          scope: "you",
          knownVendors: vendors,
        });
      }),
    );
  res.json(
    publicState(
      await updateMemoryState((s) => {
        if (scope !== "you" || !actor)
          rememberFromOwner(s, {
            kind: "note",
            text: b.text,
            subject,
            workbook: b.workbook,
            knownVendors: vendors,
          });
        if (!b.private)
          event(
            s,
            // What somebody says about themselves is theirs, the owner's too,
            // and this is read by everybody the workspace is open to.
            scope === "you"
              ? "Told Fin something personal"
              : `Told Fin to remember: ${b.text.slice(0, 160)}`,
          );
      }),
    ),
  );
});
app.post("/api/memory/:id", async (req, res) => {
  const b = z
    .object({
      action: z.enum(["keep", "edit", "dismiss", "forget", "merge", "move"]),
      text: z.string().trim().max(500).optional(),
      scope: z.enum(["you", "workbook"]).optional(),
      workbook: z.enum(["project", "imported"]).default("project"),
    })
    .parse(req.body);
  const id = String(req.params.id);
  const actor = currentActor();
  const vendors = knownVendors(await getState());
  const change =
    b.action === "edit"
      ? { action: "edit" as const, text: b.text ?? "" }
      : b.action === "move"
        ? null
        : { action: b.action };
  const label = (text?: string) => (text ?? "").slice(0, 120);
  const describe = (text: string) =>
    b.action === "keep"
      ? `Kept: ${label(text)}`
      : b.action === "edit"
        ? `Improved and kept: ${label(b.text)}`
        : b.action === "dismiss"
          ? `Dismissed a suggestion: ${label(text)}`
          : b.action === "merge"
            ? "Merged two memories that said the same thing"
            : b.action === "move"
              ? `Moved to ${b.scope === "you" ? "about you" : "this workbook"}: ${label(text)}`
              : `Asked Fin to forget: ${label(text)}`;
  // "About you" items live with the user.
  const mine = actor?.you?.find((item) => item.id === id);
  if (!mine || (b.action === "move" && b.scope !== "you")) mayNote();
  if (mine && actor) {
    let moved: MemoryItem | undefined;
    refreshYou(
      await updateUserMemory(actor.memoryUser ?? actor.userId, (holder) => {
        if (b.action === "move") {
          if (b.scope === "you") return;
          moved = holder.memory.find((item) => item.id === id);
          holder.memory = holder.memory.filter((item) => item.id !== id);
          return;
        }
        updateMemory(holder, id, change!, vendors);
      }),
    );
    res.json(
      publicState(
        await updateMemoryState((s) => {
          if (moved) {
            s.memory = [
              {
                ...moved,
                scope: undefined,
                workbook: b.workbook,
                updatedAt: new Date().toISOString(),
              },
              ...(s.memory ?? []),
            ];
          }
          // Theirs, unless they moved it here.
          event(s, moved ? describe(mine.text) : "Changed a personal note");
        }),
      ),
    );
    return;
  }
  let movedOut: MemoryItem | undefined;
  const state = await updateMemoryState((s) => {
    const before = s.memory?.find((item) => item.id === id);
    if (!before) throw new Error("That memory no longer exists.");
    if (b.action === "move") {
      if (b.scope !== "you") return;
      if (before.status !== "confirmed")
        throw new Error("Keep a suggestion before moving it.");
      movedOut = before;
      s.memory = (s.memory ?? []).filter((item) => item.id !== id);
    } else updateMemory(s, id, change!, vendors);
    event(
      s,
      b.action === "move" ? "Made a note personal" : describe(before.text),
    );
  });
  if (movedOut && actor) {
    const item = movedOut;
    refreshYou(
      await updateUserMemory(actor.memoryUser ?? actor.userId, (holder) => {
        holder.memory.unshift({
          ...item,
          scope: "you",
          workbook: undefined,
          updatedAt: new Date().toISOString(),
        });
      }),
    );
  }
  res.json(publicState(state));
});
// The owner's agents. Changing who they are is configuration, not workbook
// data, so it never moves the workbook version or makes an answer stale.
app.post("/api/agents", async (req, res) => {
  const input = agentInputSchema.parse(req.body?.agent);
  let saved: AgentDef | null = null;
  const state = await updateMemoryState((s) => {
    const before = input.id ? agentName(s, input.id) : null;
    saved = saveAgent(s, input);
    event(
      s,
      before
        ? `Changed the agent ${before === saved.name ? saved.name : `${before}, now ${saved.name}`}`
        : `Added the agent ${saved.name}`,
    );
  });
  res.json({ ...publicState(state), savedAgent: saved });
});
/** One's own agents. They are nobody else's business until opened to the
 *  people here, and nothing of the workspace changes either way. */
const whoseAgents = () => {
  const me = currentActor()!;
  return me.memoryUser ?? me.userId;
};
async function withOwnAgents() {
  currentActor()!.agents = await ownAgents(whoseAgents(), currentWorkspaceId());
  // Whoever has this open sees one come or go.
  tell(currentWorkspaceId(), { type: "people" });
  return publicState(await getState());
}
app.post("/api/agents/mine", async (req, res) => {
  const { agent, open } = z
    .object({ agent: agentInputSchema, open: z.boolean().default(false) })
    .parse(req.body);
  if (currentActor()!.sample)
    throw new Error("Create an account to make agents of your own.");
  const saved = await saveOwn(whoseAgents(), currentWorkspaceId(), agent, open);
  res.json({ ...(await withOwnAgents()), savedAgent: saved });
});
app.post("/api/agents/mine/:id/remove", async (req, res) => {
  await removeOwn(
    whoseAgents(),
    z.string().regex(AGENT_REF).parse(req.params.id),
  );
  res.json(await withOwnAgents());
});
// Dashboards: renamed or removed from anywhere they are listed. They hold
// no figures, so neither touches the workbook or its version.
const dashboardId = z.string().regex(/^[0-9a-f-]{36}$/);
app.post("/api/dashboards/:id/rename", async (req, res) => {
  const id = dashboardId.parse(req.params.id);
  const title = z
    .string()
    .trim()
    .min(1, "Give the dashboard a name.")
    .max(80)
    // eslint-disable-next-line no-control-regex
    .refine((value) => !/[\x00-\x1f]/.test(value), "Remove unusual characters.")
    .parse(req.body?.title);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        const found = (s.dashboards ?? []).find((d) => d.id === id);
        if (!found) throw new Error("That dashboard is no longer here.");
        found.title = title;
      }),
    ),
  );
});
// Routines: requests saved to make again with one click. They hold no
// figures, so none of this touches the workbook or its version.
const routineId = z.string().uuid();
app.post("/api/routines", async (req, res) => {
  const input = routineInput.parse(req.body);
  // Saved from an answer: that run counts as this month's, if it was this
  // workspace's and finished.
  const ran = input.fromRun
    ? (
        await pool.query(
          "SELECT id,finished_at FROM tend_runs WHERE workspace_id=$1 AND id=$2 AND status='completed' AND NOT private",
          [currentWorkspaceId(), input.fromRun],
        )
      ).rows.map((row) => ({
        id: String(row.id),
        at: new Date(row.finished_at).toISOString(),
      }))[0]
    : undefined;
  let made: Routine | undefined;
  const state = await updateMemoryState((s) => {
    made = addRoutine(s, input, ran);
    event(s, `Saved the routine ${made.title}.`);
  });
  res.json({ ...publicState(state), savedRoutine: made });
});
app.post("/api/routines/:id/update", async (req, res) => {
  const id = routineId.parse(req.params.id);
  const change = routineChange.parse(req.body);
  res.json(
    publicState(
      await updateMemoryState((s) => void changeRoutine(s, id, change)),
    ),
  );
});
app.post("/api/routines/:id/remove", async (req, res) => {
  const id = routineId.parse(req.params.id);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        const removed = removeRoutine(s, id);
        event(s, `Removed the routine ${removed.title}.`);
      }),
    ),
  );
});
// Documents brought to check against the workbook: a bill that went out, a
// payment advice, a statement. Read in the file worker (bounded time and
// memory); only their text is kept, never the file.
const MAX_DOCUMENTS = 30;
const documentId = z.string().uuid();
app.post(
  "/api/documents",
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new Error("Upload the file as application/octet-stream.");
    const name = basename(
      decodeURIComponent(String(req.headers["x-file-name"] ?? "document.pdf")),
    ).slice(0, 180);
    // A picture is a document too: a screenshot of a portal, a photo of a
    // bill. It carries no text of its own, so it takes the same road as a
    // scan, which the owner has to agree to.
    const picture = pictureType(name);
    if (!picture && !/\.pdf$/i.test(name))
      throw new Error(
        "Bring a PDF or a picture: a bill, a statement, a payment advice, a screenshot.",
      );
    const workspace = currentWorkspaceId();
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM tend_documents WHERE workspace_id=$1",
      [workspace],
    );
    if (rows[0].n >= MAX_DOCUMENTS)
      throw new Error(
        `This workspace holds up to ${MAX_DOCUMENTS} documents. Remove one before adding another.`,
      );
    let text: DocumentText = picture
      ? { pages: [{ number: 1, lines: [] }], chars: 0 }
      : await fileJob<DocumentText>({
          kind: "document",
          data: new Uint8Array(req.body),
        });
    // Pictures of pages with no text: the model reads them, but only when
    // the owner has said yes, since the pages go to the model provider.
    if (!text.chars) {
      if (req.headers["x-tend-transcribe"] !== "yes")
        return res.status(422).json({
          error: picture
            ? req.body.length > MAX_PICTURE_BYTES
              ? `${name} is a picture of ${inMB(req.body.length)}MB, and Tend reads pictures up to ${inMB(MAX_PICTURE_BYTES)}MB. Send a smaller one.`
              : `${name} is a picture. The words in it have to be read out before Tend can use them.`
            : `${name} is a picture of ${text.pages.length === 1 ? "a page" : `${text.pages.length} pages`} with no text in it.`,
          code: "NO_TEXT_LAYER",
          pages: text.pages.length,
          canRead:
            !!process.env.OPENAI_API_KEY &&
            text.pages.length <= MAX_TRANSCRIBED_PAGES &&
            // Offering to read a picture too big to send would be
            // answered, after the wait, by a refusal.
            (!picture || req.body.length <= MAX_PICTURE_BYTES),
        });
      text = picture
        ? await transcribeImage(new Uint8Array(req.body), picture)
        : await transcribePdf(
            new Uint8Array(req.body),
            name,
            text.pages.length,
          );
      if (!text.chars)
        throw new Error(
          picture
            ? "The model found no words in that picture. Nothing was added."
            : "The model found no text on these pages. Nothing was added.",
        );
    }
    const id = randomUUID();
    const sha = createHash("sha256").update(req.body).digest("hex");
    await pool.query(
      "INSERT INTO tend_documents(id,workspace_id,name,sha256,size_bytes,pages,chars,content) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        id,
        workspace,
        name,
        sha,
        req.body.length,
        text.pages.length,
        text.chars,
        JSON.stringify(text),
      ],
    );
    res.json({
      id,
      name,
      pages: text.pages.length,
      chars: text.chars,
      transcribed: !!text.transcribed,
      created_at: new Date().toISOString(),
    });
  },
);
app.get("/api/documents", async (_req, res) => {
  res.json(
    (
      await pool.query(
        "SELECT id,name,pages,chars,created_at FROM tend_documents WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT $2",
        [currentWorkspaceId(), MAX_DOCUMENTS],
      )
    ).rows,
  );
});
app.get("/api/documents/:id", async (req, res) => {
  const doc = await loadDocument(documentId.parse(req.params.id));
  res.json({ id: doc.id, name: doc.name, pages: doc.text.pages });
});
app.post("/api/documents/:id/remove", async (req, res) => {
  const { rowCount } = await pool.query(
    "DELETE FROM tend_documents WHERE workspace_id=$1 AND id=$2",
    [currentWorkspaceId(), documentId.parse(req.params.id)],
  );
  if (!rowCount) throw new Error("That document is no longer here.");
  res.json({ removed: true });
});
app.post("/api/dashboards/:id/remove", async (req, res) => {
  const id = dashboardId.parse(req.params.id);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        const found = (s.dashboards ?? []).find((d) => d.id === id);
        if (!found) throw new Error("That dashboard is no longer here.");
        s.dashboards = (s.dashboards ?? []).filter((d) => d.id !== id);
        event(s, `Removed the dashboard ${found.title}.`);
      }),
    ),
  );
});
app.post("/api/agents/:id/remove", async (req, res) => {
  const id = z.string().regex(AGENT_REF).parse(req.params.id);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        const removed = removeAgent(s, id);
        event(
          s,
          `Removed the agent ${removed.name}. Its past work keeps its name.`,
        );
      }),
    ),
  );
});
app.post("/api/memory-settings", async (req, res) => {
  const b = z.object({ enabled: z.boolean() }).parse(req.body);
  res.json(
    publicState(
      await updateMemoryState((s) => {
        s.memoryOff = !b.enabled;
        event(
          s,
          b.enabled
            ? "Turned memory on for this workspace"
            : "Turned memory off for this workspace. Nothing is used or saved until it is on again.",
        );
      }),
    ),
  );
});
app.post("/api/agent/pause", async (req, res) => {
  const b = z
    .object({ revision: z.number(), paused: z.boolean() })
    .parse(req.body);
  res.json(publicState(await setAgentPaused(b.revision, b.paused)));
});
app.post("/api/agent/ask", async (req, res) => {
  if (!process.env.TEND_WORKSPACE_ID)
    return res.status(410).json({
      error:
        "Use the bounded /api/agent/runs endpoint. Legacy unmetered analysis is disabled.",
    });
  const b = z
    .object({
      revision: z.number(),
      question: z.string().trim().min(1).max(1500),
      reportId: z.string().nullable().optional(),
    })
    .parse(req.body);
  const current = await getState();
  if (current.revision !== b.revision)
    throw new Conflict(
      "Workspace changed before analysis. Reload and try again.",
    );
  const report = current.reports.find((r) => r.id === b.reportId);
  if (b.reportId && !report) throw new Error("Report not found.");
  const d = draft(current);
  const snapshotMetrics = report?.metrics ?? d.metrics;
  const inspected = report ? decode(report.workbook) : d.m;
  const formulas = current.projects.flatMap((_p, index) => {
    const b = layout(current, index);
    return [...b.rows.map((r) => r.row), b.totalRow].flatMap((row) =>
      [b.columns.forecast, b.columns.variance, b.columns.outstanding].map(
        (col) => ({
          cell: cellRef(b.sheet, row, col),
          formula: inspected.getCellContent(b.sheetIndex, row, col),
        }),
      ),
    );
  });
  if (report) inspected.free();
  d.m.free();
  const context = report
    ? {
        ...current,
        period: report.period,
        rules: report.rules,
        records: report.sourceRecords,
        pending: [],
        exceptions: report.excludedRecords,
      }
    : current;
  const answer = await analyze(context, snapshotMetrics, b.question, formulas);
  const s = await mutate(b.revision, (s) => {
    if (s.paused)
      throw new Error("Fin was paused before the answer completed.");
    s.explanation = answer.summary;
    s.explanationSources = answer.sources;
    s.explanationMode = answer.mode === "outside" ? null : answer.mode;
    s.explanationRevision = s.revision + 1;
    s.explanationReportId = b.reportId ?? null;
    if (answer.mode === "openai") {
      s.questions ??= [];
      for (const text of answer.questions)
        if (!s.questions.some((q) => q.text === text && q.status === "open"))
          s.questions.push({
            id: randomUUID(),
            text,
            assignee: s.rules.owner,
            status: "open",
            sources: answer.sources,
            period: context.period,
          });
    }
    event(
      s,
      `Reviewed ${context.period} (${answer.mode}, ${answer.tokens} tokens)`,
      answer.sources,
      "Fin",
    );
  });
  res.json({ state: publicState(s), answer });
});
// The application is served only by Next. Never revive a stale Vite dist when
// an old bookmark hits the API port after the migration.
/**
 * Connections: the standing arrangements that keep the workbook fed. A
 * key goes in through here and never comes back out; everything else
 * about a connection is answerable at any time.
 */
app.get("/api/connections", async (_req, res) => {
  // The sheets there are, so a connection pointing at one that is no
  // longer here can say so. Renaming a sheet in the grid leaves the
  // connection naming what it used to be called.
  let sheets: string[] = [];
  try {
    const state = await getState();
    if (state.importedWorkbook) {
      const m = decode(state.importedWorkbook);
      sheets = m.getWorksheetsProperties().map((one) => one.name);
      m.free();
    }
  } catch {
    // A workbook this cannot open is not a reason to hide what is
    // connected; it only means nothing can be said about its sheets.
  }
  res.json({
    sheets,
    connections: await listConnections(),
    // What has been refused, by month, so a person who does not yet know
    // which month to look at can still see there is something.
    waiting: await heldByPeriod().catch(() => ({})),
    // What came in lately, each account on its own.
    lately: await lately().catch(() => []),
    // Whether anything outside can reach this copy to ring it.
    canBeCalled: !!hookOrigin,
    hookOrigin,
    // What could be connected, and what each one would want, so the
    // choosing happens against real requirements rather than a promise.
    feeds: FEEDS.map((feed) => ({
      id: feed.id,
      title: feed.title,
      brings: feed.brings,
      firstReach: feed.firstReach,
      ...(feed.notYet ? { notYet: feed.notYet } : {}),
      ...(feed.bySignInOnly && !canSignIn(feed.id)
        ? { notYet: feed.bySignInOnly }
        : {}),
      ...(feed.beforeYouAllow ? { beforeYouAllow: feed.beforeYouAllow } : {}),
      ...(feed.copies ? { copies: true } : {}),
      bell: BELLS[feed.id]
        ? { secret: BELLS[feed.id].secret, steps: BELLS[feed.id].steps }
        : null,
      needs: feed.needs,
      signIn: canSignIn(feed.id),
    })),
    most: MAX_CONNECTIONS,
  });
});

app.post("/api/connections", async (req, res) => {
  const b = z
    .object({
      feed: z.string().max(40),
      label: z.string().trim().max(80).optional(),
      credential: z.record(z.string().max(60), z.string().max(400)).default({}),
      sheet: z.string().trim().min(1).max(31),
      every: z.number().int().min(0).max(10080).default(60),
    })
    .parse(req.body);
  const feed = feedNamed(b.feed);
  if (!feed) throw new Error(`There is no ${b.feed} to connect to.`);
  if (feed.bySignInOnly)
    throw new Error(`${feed.title} is connected by signing in to it.`);
  // The key is tried before it is kept, so a mistyped one is found out
  // here rather than silently failing every hour from now on.
  const checked = await feed.check(b.credential, web);
  const made = await addConnection({
    feed: b.feed,
    label: b.label || checked.account,
    credential: b.credential,
    sheet: b.sheet,
    every: b.every,
  });
  res.json({ connection: made, checked });
});

/**
 * Connecting by signing in. The page is the provider's; what comes back here
 * is only whether it was finished, asked for the way the bank's is. What is
 * handed to the browser meanwhile is sealed and says whose it is, so a
 * sign-in can only be finished in the workspace that started it.
 */
app.post("/api/connections/sign-in/start", async (req, res) => {
  const { feed } = z.object({ feed: z.string().max(40) }).parse(req.body);
  const started = await startSignIn(feed, currentWorkspaceId(), web);
  res.json({
    page: started.page,
    holding: seal({
      signIn: started.signIn,
      feed,
      workspace: currentWorkspaceId(),
      until: signingEndsAt(),
    }),
  });
});
const signInHeld = (body: unknown) => {
  const held = heldKeys(
    z.object({ holding: z.string().min(1).max(4000) }).parse(body).holding,
  );
  if (held.workspace !== currentWorkspaceId() || !held.signIn)
    throw new Error(
      "That sign-in is not one this workspace started. Start it again.",
    );
  return held;
};
app.post("/api/connections/sign-in/state", async (req, res) =>
  res.json({ state: await signInState(signInHeld(req.body).signIn, web) }),
);
app.post("/api/connections/sign-in/finish", async (req, res) => {
  const { signIn, feed: asked } = signInHeld(req.body);
  if ((await signInState(signIn, web)) !== "done")
    throw new Error(
      "That sign-in is not finished yet. Nothing has been connected.",
    );
  const credential = { signIn, ...(await learnedFrom(asked, signIn, web)) };
  const through = wireFor(credential, currentWorkspaceId(), web);
  const before = await listConnections();
  const made: string[] = [];
  try {
    // One sign-in at Square is both what was sold and what reached the bank.
    for (const id of openedBy(asked)) {
      const feed = feedNamed(id);
      if (!feed) continue;
      const there = before.find((one) => one.feed === id);
      // One that works on a key of its own is left as it is, unless it is the
      // one that was asked for.
      if (there && id !== asked && there.status !== "failed") continue;
      const checked = await feed.check(credential, through);
      // Going on from where another company's books had got to would leave most
      // of this one's out, and mix the two on one sheet.
      if (there && "company" in credential) {
        const { company } = await credentialOf(there.id);
        if (company && company !== credential.company)
          throw new Error(
            `That is ${checked.account}, and what is connected here is another company. To change over, disconnect ${there.label} first.`,
          );
      }
      let sheet = feed.title.slice(0, 31);
      const start = feed.idsStart?.(credential);
      if (start && !there) {
        await onlyFrom(id, start);
        const { importedWorkbook } = await getState();
        if (importedWorkbook) {
          const m = decode(importedWorkbook);
          sheet = sheetFor(m, sheet, start, checked.account);
          m.free();
        }
      }
      const one = there
        ? await replaceCredential(there.id, credential)
        : await addConnection({
            feed: id,
            label: checked.account,
            credential,
            sheet,
            every: feed.every ?? 15,
          });
      made.push(one.id);
    }
  } catch (e) {
    // Nothing here will ever use it, so it is not left open at the other end.
    if (!made.length) await endSignIn(signIn, web).catch(() => {});
    throw e;
  }
  res.json({ made });
});

/** A new key for a connection that already has one. */
app.post("/api/connections/:id/key", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z
    .object({
      credential: z.record(z.string().max(60), z.string().max(400)).default({}),
    })
    .parse(req.body);
  const existing = await getConnection(id);
  if (!existing) throw new Error("That connection is no longer here.");
  const feed = feedNamed(existing.feed);
  if (!feed) throw new Error(`There is no ${existing.feed} to connect to.`);
  if (feed.bySignInOnly)
    throw new Error(`${feed.title} is connected by signing in to it.`);
  // Tried before it is kept, the same as a new connection: a mistyped
  // replacement must not quietly become the reason it keeps failing.
  const checked = await feed.check(b.credential, web);
  const connection = await replaceCredential(id, b.credential);
  // A bank signed in to again is a new one to Plaid, and has to be told
  // where to ring as the last one was.
  if (existing.door && hookOrigin && !BELLS[existing.feed]?.secret)
    await hangBell(id, hookOrigin, web).catch(() => {});
  res.json({ connection, checked });
});

/** Where a connection lands its lines. */
app.post("/api/connections/:id/sheet", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z
    .object({ sheet: z.string().trim().min(1).max(31) })
    .parse(req.body);
  res.json({ connection: await changeSheet(id, b.sheet) });
});

/** Has it tell Tend when something happens. Asked twice, it is the same
 *  address: what was pasted at the other end must go on working. */
app.post("/api/connections/:id/bell", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  if (!hookOrigin)
    throw new Error(
      "This copy of Tend is on your own computer, where nothing outside can reach it. It asks on its own instead.",
    );
  const b = z
    .object({ secret: z.string().trim().min(8).max(200).optional() })
    .parse(req.body);
  if (b.secret) await keepBellSecret(id, b.secret);
  else await hangBell(id, hookOrigin, web);
  res.json({ connection: await getConnection(id) });
});
app.post("/api/connections/:id/bell/off", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await takeBellDown(id, web);
  res.json({ connection: await getConnection(id) });
});

app.post("/api/connections/:id/sync", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  res.json({ outcome: await syncConnection(id) });
});

app.post("/api/connections/:id/pause", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({ paused: z.boolean() }).parse(req.body);
  await pauseConnection(id, b.paused);
  res.json({ connection: await getConnection(id) });
});

app.post("/api/connections/:id/remove", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  // What it was holding goes with it: those lines belong to a feed that
  // is no longer here, and nothing could ever apply them.
  await forgetConnection(id).catch(() => {});
  const { signIn } = await credentialOf(id);
  await removeConnection(id);
  // The sign-in ends too, once nothing here uses it any more.
  if (signIn) {
    const others = await Promise.all(
      (await listConnections()).map((one) => credentialOf(one.id)),
    );
    if (!others.some((one) => one.signIn === signIn))
      await endSignIn(signIn, web).catch(() => {});
  }
  res.json({ connections: await listConnections() });
});

/**
 * Whether the money ties out. Read-only, and worked out from what is in
 * the workbook rather than from the providers, so it says the same thing
 * whether or not anything is reachable just now.
 */
app.get("/api/reconcile", async (req, res) => {
  const named = z
    .string()
    .max(200)
    .optional()
    .parse(req.query.bank as string | undefined);
  const state = await getState();
  // The version this answer was worked out from. A decision made about
  // these rows is made against this version, so that deciding twice in a
  // row does not fail on a version the second decision never saw.
  const revision = state.revision;
  if (!state.importedWorkbook)
    return res.json({
      ready: false,
      revision,
      why: "There is no workbook open to reconcile.",
      couldBeBank: [],
    });
  const m = decode(state.importedWorkbook);
  try {
    const sheets = feedSheets(m);
    const couldBe = looksLikeBank(m);
    const bank = named
      ? named
          .split(",")
          .map((one) => one.trim())
          .filter(Boolean)
      : couldBe;
    if (!bank.length)
      return res.json({
        ready: false,
        revision,
        why: sheets.length
          ? "Nothing here reads like a bank statement. Reconciling needs the bank's own entries: connect the account, or bring in the statement as a file."
          : "There is nothing here to tie together yet. Connect the till or the card processor and the bank, or bring in a statement as a file.",
        couldBeBank: couldBe,
        sheets,
      });
    if (!named && couldBe.length > 1)
      return res.json({
        ready: false,
        revision,
        why: "More than one sheet could be the bank. Say which one.",
        couldBeBank: couldBe,
        sheets,
      });
    return res.json({
      ready: true,
      revision,
      bank,
      couldBeBank: couldBe,
      sheets,
      // The same shape the agents are given: what ties needs no
      // discussion, so what comes back is what does not.
      ...inShort(tieOut(m, { bank })),
    });
  } finally {
    m.free();
  }
});

/**
 * What state the books are in, in one answer. Somebody opening the app
 * has one question, and it is never "what does this screen do".
 */
app.get("/api/books", async (_req, res) => {
  const state = await getState();
  if (!state.importedWorkbook)
    return res.json({
      bank: false,
      months: [],
      silent: [],
      needing: 0,
      next: null,
      nextAt: null,
    });
  const m = decode(state.importedWorkbook);
  try {
    return res.json(
      booksState(
        state,
        m,
        new Date().toISOString().slice(0, 10),
        await heldByPeriod().catch(() => ({})),
        await troubled().catch(() => []),
        // Not every gap is worth a question, and not all of them today.
        await knowledge
          .brief()
          .then((out) => out.nudge + (out.known.length ? 1 : 0))
          .catch(() => 0),
      ),
    );
  } catch {
    // A question this cannot answer is answered with silence, not with
    // an error on the first screen somebody sees.
    return res.json({
      bank: false,
      months: [],
      silent: [],
      needing: 0,
      next: null,
      nextAt: null,
    });
  } finally {
    m.free();
  }
});

/** What Tend knows about the payments here, and what it would ask. */
app.get("/api/knowledge", async (_req, res) =>
  res.json(await knowledge.brief()),
);
app.get("/api/knowledge/learned", async (_req, res) =>
  res.json(await knowledge.learned()),
);
const subject = z.string().trim().min(1).max(200);
app.post("/api/knowledge/answer", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      subject,
      value: z.string().trim().min(1).max(120),
    })
    .parse(req.body);
  const state = await knowledge.answer(b.revision, b.subject, b.value);
  res.json({ revision: state.revision });
});
app.post("/api/knowledge/fill", async (req, res) => {
  const state = await knowledge.fillIn(revision(req.body));
  res.json({ revision: state.revision });
});
app.post("/api/knowledge/skip", async (req, res) => {
  await knowledge.skip(z.object({ subject }).parse(req.body).subject);
  res.json({ ok: true });
});
app.post("/api/knowledge/forget", async (req, res) => {
  await knowledge.unlearn(
    "payment",
    z.object({ subject }).parse(req.body).subject,
  );
  res.json({ ok: true });
});

/** A year of months at a glance: which are signed, which need something. */
app.get("/api/months", async (_req, res) => {
  const state = await getState();
  if (!state.importedWorkbook) return res.json([]);
  const m = decode(state.importedWorkbook);
  try {
    return res.json(
      monthsState(state, m, new Date().toISOString().slice(0, 10), 12),
    );
  } finally {
    m.free();
  }
});

/**
 * Whether a month is finished, and what is in the way. Read-only: it
 * says the same thing however many times it is asked.
 */
app.get("/api/close", async (req, res) => {
  const period = z
    .string()
    .regex(/^\d{4}-\d{2}$/, "A period is a month, written like 2026-04.")
    .parse(req.query.period);
  const named = z
    .string()
    .max(200)
    .optional()
    .parse(req.query.bank as string | undefined);
  const state = await getState();
  if (!state.importedWorkbook)
    return res.json({ ready: false, why: "There is no workbook open." });
  const m = decode(state.importedWorkbook);
  try {
    const open = closeOn(state, period);
    return res.json({
      revision: state.revision,
      closed: open ?? null,
      // Lines something automatic tried to put into this month and was
      // refused. They are the reason to open it again, so they belong
      // on the screen where that decision is made.
      held: seesMoney() ? await heldLines(period).catch(() => []) : [],
      // What the month came to. Arithmetic, on the screen where
      // somebody is about to say the month is finished.
      came: (() => {
        try {
          return monthSummary(m, period, {
            bank: named
              ? named
                  .split(",")
                  .map((one) => one.trim())
                  .filter(Boolean)
              : looksLikeBank(m),
          });
        } catch {
          return null;
        }
      })(),
      // What the tax in the month looks like. Observations about the
      // figures, never a return and never advice.
      tax: (() => {
        try {
          return taxLook(m, period, {
            bank: named
              ? named
                  .split(",")
                  .map((one) => one.trim())
                  .filter(Boolean)
              : looksLikeBank(m),
          });
        } catch {
          return null;
        }
      })(),
      // A signed month that has moved since must say so. Nothing stops a
      // person correcting their own books; it only must not be invisible.
      drift: open
        ? driftFrom(
            open,
            coverOf(m, period, {
              bank: named
                ? named
                    .split(",")
                    .map((one) => one.trim())
                    .filter(Boolean)
                : [],
            }),
          )
        : null,
      ...readyToClose(m, period, {
        bank: named
          ? named
              .split(",")
              .map((one) => one.trim())
              .filter(Boolean)
          : [],
      }),
    });
  } finally {
    m.free();
  }
});

/**
 * Signing a month off. It files the reconciliation and records who said
 * the month was finished, when, and anything they knowingly closed over.
 * Closing a month that is already closed replaces the record, because
 * that is what happens after somebody goes and fixes what was wrong.
 */
app.post("/api/close", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      bank: z.array(z.string().trim().max(31)).max(4).default([]),
      from: z.array(z.string().trim().max(31)).max(8).default([]),
    })
    .parse(req.body);
  let said = { sheet: "", deposits: 0, tied: 0, over: 0 };
  const state = await mutate(b.revision, (s) => {
    const who = byWhom(s);
    const { close, made } = signOff(
      s,
      b.period,
      { bank: b.bank, from: b.from },
      who,
      new Date().toISOString(),
    );
    said = {
      sheet: made.sheet,
      deposits: made.deposits,
      tied: made.tied,
      over: close.closedOver.length,
    };
    event(
      s,
      `Closed ${b.period}: ${made.deposits} ${made.deposits === 1 ? "deposit" : "deposits"}, ${made.tied} tying${close.closedOver.length ? `, ${close.closedOver.length} still open` : ""}`,
      [made.range],
    );
  });
  res.json({ ...said, revision: state.revision });
});

/** Reopening a month. Deliberate, and it says why. */
app.post("/api/close/reopen", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      why: z.string().trim().min(1).max(200),
    })
    .parse(req.body);
  const state = await mutate(b.revision, (s) => {
    reopenPeriod(s, b.period, b.why, byWhom(s), new Date().toISOString());
    event(s, `Reopened ${b.period}: ${b.why}`);
  });
  res.json({ revision: state.revision });
});

/**
 * Filing the reconciliation as a sheet of its own. This is the thing an
 * accountant keeps: dated, with every amount pointing at the row it came
 * from, so it says the same thing in a year and stops tying by itself if
 * anything under it changes.
 */
app.post("/api/reconcile/file", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      // Empty lets the sheet title itself from the period it covers.
      title: z.string().trim().max(120).default(""),
      bank: z.array(z.string().trim().max(31)).min(1).max(4),
      from: z.array(z.string().trim().max(31)).max(8).default([]),
      place: z.string().trim().min(1).max(31),
      period: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional(),
    })
    .parse(req.body);
  let filed = { sheet: b.place, newSheet: false, deposits: 0, tied: 0 };
  const state = await mutate(b.revision, (s) => {
    if (!s.importedWorkbook)
      throw new Error("There is no workbook to write this into.");
    const made = planTieOut(s.importedWorkbook, {
      title: b.title,
      bank: b.bank,
      from: b.from,
      place: b.place,
      ...(b.period ? { period: b.period } : {}),
      // Whoever this workbook says is answerable, and today.
      ...((guest()?.name ?? s.rules.owner)
        ? { by: guest()?.name ?? s.rules.owner }
        : {}),
      on: new Date().toISOString().slice(0, 10),
    });
    s.importedWorkbook = made.preview;
    filed = {
      sheet: made.sheet,
      newSheet: made.newSheet,
      deposits: made.deposits,
      tied: made.tied,
    };
    event(
      s,
      `${made.newSheet ? "Wrote" : "Rewrote"} ${made.sheet}: ${made.deposits} ${made.deposits === 1 ? "deposit" : "deposits"}, ${made.tied} tying`,
      [made.range],
    );
  });
  res.json({ ...filed, revision: state.revision });
});

/**
 * Writing down what the owner decided a bank entry is, so that nothing
 * here ever asks them again. It goes into the workbook like any other
 * edit, under their own name, and can be changed or taken back.
 */
app.post("/api/reconcile/decide", async (req, res) => {
  const b = z
    .object({
      revision: z.number(),
      sheet: z.string().trim().min(1).max(31),
      row: z.number().int().min(2).max(20000),
      /** The deposit this entry is, or what it was instead. Empty takes
       *  the decision back. */
      says: z.string().trim().max(120),
    })
    .parse(req.body);
  let told = { sheet: b.sheet, row: b.row, was: "" };
  const state = await mutate(b.revision, (s) => {
    if (!s.importedWorkbook)
      throw new Error("There is no workbook open to write that into.");
    notingDrift(
      s,
      b.says
        ? `said row ${b.row} of ${b.sheet} is ${b.says}`
        : `took back what row ${b.row} of ${b.sheet} was said to be`,
      byWhom(s),
      new Date().toISOString(),
      () => {
        const m = decode(s.importedWorkbook!);
        try {
          told = recordDecision(m, b.sheet, b.row, b.says);
          s.importedWorkbook = encode(m);
        } finally {
          m.free();
        }
      },
    );
    event(
      s,
      b.says
        ? `Said row ${told.row} of ${told.sheet} is ${b.says}`
        : `Took back what row ${told.row} of ${told.sheet} was said to be`,
      [cellRef(told.sheet, told.row, 1)],
    );
  });
  res.json({ ...told, revision: state.revision });
});

/**
 * Connecting a bank, which is the one that cannot be done by pasting a
 * key. The owner signs in to their bank at their bank, through Plaid; the
 * password never comes here, and what comes back is a token that can read
 * the account and nothing else.
 */
app.post("/api/connections/bank/start", async (req, res) => {
  const b = z
    .object({
      clientId: z.string().min(1).max(200),
      secret: z.string().min(1).max(400),
      environment: z.enum(["sandbox", "production"]).default("production"),
      countries: z.string().max(40).optional(),
    })
    .parse(req.body);
  const credential = {
    clientId: b.clientId,
    secret: b.secret,
    environment: b.environment,
    ...(b.countries ? { countries: b.countries } : {}),
  };
  const signing = await startSigning(
    credential,
    web,
    currentWorkspaceId(),
    // Plaid will only send somebody back to an address registered in
    // their dashboard, which is not something this can do on anybody's
    // behalf. Left out unless it has been set up; without it they are
    // told to come back here themselves, and this notices either way.
    process.env.TEND_PLAID_RETURN_URL,
  );
  res.json({
    ...signing,
    environment: b.environment,
    // The keys, sealed, so asking how the sign-in is going does not
    // mean sending the secret again. Waiting for somebody to finish at
    // their bank means asking every few seconds for as long as they
    // take, and a secret that crosses the wire four hundred times has
    // four hundred chances to end up somewhere it should not.
    holding: seal({ ...credential, until: signingEndsAt() }),
  });
});

/** What became of a sign-in, asked rather than waited for. */
/**
 * How long the sealed keys handed to the browser are good for. Longer
 * than the sign-in page they belong to, so a slow sign-in is never cut
 * off, and not much longer: it is the same keys, and something that
 * never stops working never stops being worth stealing.
 */
const SIGNING_GOOD_FOR = 2 * 60 * 60 * 1000;
const signingEndsAt = () =>
  new Date(Date.now() + SIGNING_GOOD_FOR).toISOString();

/** The keys back out of what was handed to the browser, or nothing. */
function heldKeys(holding: string) {
  let opened;
  try {
    opened = unseal(holding);
  } catch {
    throw new Error(
      "That sign-in is not one this workspace started. Start it again.",
    );
  }
  const { until, ...credential } = opened;
  if (!until || Date.parse(until) < Date.now())
    throw new Error(
      "That sign-in has been open too long to finish. Start it again.",
    );
  return credential;
}

app.post("/api/connections/bank/state", async (req, res) => {
  const b = z
    .object({
      /** What /bank/start handed back: the keys, sealed. */
      holding: z.string().min(1).max(4000),
      linkToken: z.string().min(1).max(400),
    })
    .parse(req.body);
  const said = await signingState(heldKeys(b.holding), web, b.linkToken);
  // The token itself never goes back to the browser: it is of no use
  // there and every step it travels is a step it can be caught on.
  res.json(
    said.state === "done"
      ? { state: "done" }
      : said.state === "stopped"
        ? { state: "stopped", says: said.says }
        : { state: "waiting" },
  );
});

app.post("/api/connections/bank/finish", async (req, res) => {
  const b = z
    .object({
      /** What /bank/start handed back, or the keys themselves for a
       *  token got some other way, such as from Plaid's dashboard. */
      holding: z.string().min(1).max(4000).optional(),
      clientId: z.string().min(1).max(200).optional(),
      secret: z.string().min(1).max(400).optional(),
      environment: z.enum(["sandbox", "production"]).default("production"),
      /** One of these: the sign-in this app started, or a public token
       *  got some other way. */
      linkToken: z.string().min(1).max(400).optional(),
      publicToken: z.string().min(1).max(400).optional(),
      sheet: z.string().trim().min(1).max(31).default("Bank"),
      every: z.number().int().min(0).max(10080).default(180),
    })
    .parse(req.body);
  let opening: Record<string, string>;
  if (b.holding) {
    opening = heldKeys(b.holding);
  } else if (b.clientId && b.secret) {
    opening = {
      clientId: b.clientId,
      secret: b.secret,
      environment: b.environment,
    };
  } else {
    throw new Error("There are no keys here to reach the bank with.");
  }
  let publicToken = b.publicToken;
  if (!publicToken) {
    if (!b.linkToken) throw new Error("There is no sign-in here to finish.");
    const said = await signingState(opening, web, b.linkToken);
    if (said.state === "stopped") throw new Error(said.says);
    if (said.state !== "done")
      throw new Error(
        "That sign-in is not finished yet. Nothing has been connected.",
      );
    publicToken = said.publicToken;
  }
  const { accessToken } = await exchange(opening, web, publicToken);
  const credential = { ...opening, accessToken };
  const checked = await plaidFeed.check(credential, web);
  const made = await addConnection({
    feed: plaidFeed.id,
    label: checked.account,
    credential,
    sheet: b.sheet,
    every: b.every,
  });
  // A bank needs nothing pasted for this, so it is simply done. If it cannot
  // be, the bank is connected all the same and is asked on the clock.
  if (hookOrigin) await hangBell(made.id, hookOrigin, web).catch(() => {});
  res.json({ connection: made, checked });
});

app.get("/", (_req, res) => {
  const frontend = new URL(appOrigin);
  if (!publicMode && frontend.port === String(port))
    frontend.port = process.env.TEND_UI_PORT ?? "5173";
  res.redirect(307, frontend.origin);
});
app.use(
  (
    error: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    // What is said to the owner is the message. Where something else knew
    // more (a provider's own words, written for whoever set the key up),
    // that stays here, on the machine running Tend, rather than being
    // thrown away or put on their screen.
    const cause = error instanceof Error ? error.cause : null;
    if (cause)
      console.error(
        `${req.method} ${req.path}:`,
        cause instanceof Error ? cause.message : cause,
      );
    const status =
      error instanceof Conflict ? 409 : error instanceof ZodError ? 400 : 400;
    const message =
      error instanceof ZodError
        ? "Invalid request: " +
          error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .slice(0, 3)
            .join("; ")
        : error instanceof Error
          ? error.message
          : "Operation failed.";
    res.status(status).json({ error: message.slice(0, 1200) });
  },
);
await migrate();
await migrateIngestionReceipts();
await migrateAuth();
await migrateRuns();
await migrateConnections();
await migrateHeld();
await migrateOutside();
await migrateCards();
await knowledge.migrateKnowledge();
await finishPendingDeletions();
await writeAllDown();
startSyncing();
keepReady();
const server = app.listen(
  port,
  // Always. The web server is on the same machine and is the only way in, so
  // nobody can come round it and say they are somebody else.
  "127.0.0.1",
  (error?: Error) => {
    // Express hands a port that is already taken to this same callback. Said
    // as if it had started, it sends people looking everywhere else.
    if (error) {
      console.error(
        (error as NodeJS.ErrnoException).code === "EADDRINUSE"
          ? `Port ${port} is already in use, so the Tend API did not start. Another copy may be running; stop it, or set PORT to a free one.`
          : `The Tend API did not start: ${error.message}`,
      );
      process.exit(1);
    }
    console.log(
      `Tend API http://127.0.0.1:${port} (local-only; PostgreSQL; ${process.env.OPENAI_API_KEY ? "OpenAI configured" : "deterministic mode"})`,
    );
  },
);
// The web server keeps its connections here open and uses them again. Node
// closes an idle one after five seconds, and a request sent in that moment
// fails for no reason anybody can see. This side waits longer.
server.keepAliveTimeout = 75_000;
server.headersTimeout = 80_000;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    // Held open for as long as anybody looks, so it would never close.
    closeAll();
    server.close(() => void writeAllDown().finally(() => pool.end()));
  });
