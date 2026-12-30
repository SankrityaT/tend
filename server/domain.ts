import type { MemoryItem } from "./memory.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { guest } from "./context.js";
import type { AgentDef } from "./agent-defs.js";
import type { Dashboard } from "./dashboard-spec.js";
import type { AgentRef } from "./agent-profiles.js";

export const PERIODS = ["2026-01", "2026-02", "2026-03"] as const;
export const recordSchema = z.object({
  id: z.string().min(1).max(80),
  revision: z.number().int().min(1).max(10000),
  project: z.string().min(1).max(80),
  code: z.string().max(40),
  vendor: z.string().max(120),
  kind: z.enum(["commitment", "invoice", "payment", "budget_change"]),
  amount: z.number().int().min(0).max(100_000_000_000).nullable(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  reference: z.string().max(80),
  approved: z.boolean(),
  attachment: z.string().max(200),
  source: z.string().max(240),
  sourceId: z.string().uuid().optional(),
});
export type CostRecord = z.infer<typeof recordSchema>;
export type Project = {
  id: string;
  name: string;
  address: string;
  lines: {
    code: string;
    name: string;
    budget: number;
    remaining: number;
    baseline?: { committed: number; invoiced: number; paid: number };
  }[];
  baselinePeriod?: string;
};
export type ColumnBindings = {
  code: number;
  name: number;
  budget: number;
  committed: number;
  invoiced: number;
  paid: number;
  remaining: number;
  forecast: number;
  variance: number;
  outstanding: number;
};
export type WorkbookBinding = {
  sheet: string;
  sheetIndex: number;
  headerRow: number;
  totalRow: number;
  columns: ColumnBindings;
  rows: { code: string; row: number }[];
  confirmedAt: string;
};
export type Rules = {
  accountableUserId?: string;
  confirmed: boolean;
  owner: string;
  confirmedAt: string | null;
  mappings: Record<string, { vendor: string; code: string }>;
};
export type Exception = {
  id: string;
  record: CostRecord;
  reason: string;
  assignee: string;
  status: "open" | "closed";
  closure?: string;
};
export type Activity = {
  id: string;
  at: string;
  actor: string;
  /** Who, where it was a person who is not the owner. */
  by?: string;
  action: string;
  sources: string[];
};
export type Report = {
  originalId?: string | null;
  id: string;
  period: string;
  at: string;
  owner: string;
  workbook: string;
  metrics: Metric[];
  exceptions: number;
  recordIds: string[];
  revision: number;
  sourceRecords: CostRecord[];
  excludedRecords: Exception[];
  rules: Rules;
  lastImportAt?: string | null;
};
/**
 * A month somebody said was finished. It is a statement about the
 * workspace's history rather than about the bytes of the workbook, which
 * is why it lives here and not inside the file: replacing the workbook
 * does not unsay it, and the person who said it stays named.
 */
export type Close = {
  period: string;
  at: string;
  by: string;
  /** The sheet the reconciliation was written onto. */
  sheet: string;
  /**
   * Which sheets it was worked out over. Kept because a later check has
   * to be made the same way it was made: asked about a wider set than it
   * was closed under, a month reports a change that never happened to
   * it.
   */
  scope: { bank: string[]; from: string[] };
  /** What the period held when it was signed, so a change afterwards can
   *  be seen. The tie-out sheet shows where; this shows that. */
  covered: { rows: number; total: number; mark: string };
  /** Things still outstanding that the owner closed over anyway. */
  closedOver: string[];
  /**
   * Changes made to this month after it was signed, newest first. Not
   * refusals: these are things a person did deliberately, which is
   * allowed. What is not allowed is for them to be invisible.
   */
  touches?: {
    at: string;
    by: string;
    /** What they were doing, in the words the work record uses. */
    what: string;
    /** How the month moved, as a sentence. */
    says: string;
  }[];
  reopenedAt?: string;
  reopenedBy?: string;
  reopenedWhy?: string;
};
export type Metric = {
  project: string;
  budget: number;
  committed: number;
  invoiced: number;
  paid: number;
  forecast: number;
  variance: number;
  outstanding: number;
  cells: Record<string, string>;
};
export type State = {
  lastSourceImportAt?: string | null;
  importedAt?: string | null;
  importedFictional?: boolean;
  independentOrigin?: "created" | "imported";
  independentCreatedAt?: string | null;
  projectWorkbookHidden?: boolean;
  /** The owner's agents; absent means the two starters, unchanged. */
  agents?: AgentDef[];
  /** Dashboards the agents built; each reads the workbook live. */
  dashboards?: Dashboard[];
  /** Requests the owner saved to make again with one click. */
  routines?: import("./routines.js").Routine[];
  archiveMode?: "project" | "independent";
  archivedName?: string;
  importedOriginalId?: string | null;
  workbookOriginalId?: string | null;
  workbookName?: string | null;
  workbookCompatibility?: string[];
  binding?: WorkbookBinding;
  fictional?: boolean;
  revision: number;
  period: string;
  projects: Project[];
  rules: Rules;
  records: CostRecord[];
  pending: CostRecord[];
  exceptions: Exception[];
  reports: Report[];
  /** Months signed off as finished, newest first. */
  closes?: Close[];
  activity: Activity[];
  workbook: string;
  importedWorkbook: string | null;
  importedName: string | null;
  compatibility: string[];
  paused: boolean;
  explanation: string | null;
  explanationSources: string[];
  explanationMode: "deterministic" | "openai" | null;
  explanationRevision: number | null;
  explanationReportId?: string | null;
  dashboard?: {
    title: string;
    metrics: (
      "budget" | "committed" | "invoiced" | "paid" | "forecast" | "variance"
    )[];
  };
  /** What the agents remember about this workspace; see server/memory.ts. */
  memory?: MemoryItem[];
  /** The owner turned memory off for this workspace. */
  memoryOff?: boolean;
  /**
   * Run snapshots only: the owner's "about you" memory, loaded for the run.
   * Never persisted; it lives in tend_user_memory.
   */
  youMemory?: MemoryItem[];
  questions?: {
    agentId?: AgentRef;
    workbook?: "project" | "imported";
    id: string;
    text: string;
    assignee: string;
    status: "open" | "answered";
    answer?: string;
    sources: string[];
    period: string;
  }[];
  /** Request-scoped source status for agents, not a replacement business model. */
  /** The conversation so far on this workbook, oldest first. Travels with a
   *  run only, so a follow-up ("fix what you found") has what it refers to. */
  recentTurns?: {
    agent: string;
    question: string;
    answer: string;
    at: string;
  }[];
  /** The dashboard the owner is looking at or changing, if any. Travels
   *  with a run only. */
  dashboardInView?: string;
  /** The saved routine this question runs, with what it said last time.
   *  Travels with a run only. */
  routine?: {
    id: string;
    title: string;
    monthly: boolean;
    last: { at: string; answer: string } | null;
  };
  /** A document the owner attached to this question: its text, and how it
   *  compares with the workbook. Travels with a run only. */
  document?: {
    id: string;
    name: string;
    text: import("./documents.js").DocumentText;
    comparison: import("./documents.js").Comparison | null;
  };
  /** The owner's other recent workbooks, newest first. Travels with a run
   *  only, so a check can notice an entry already counted in one. */
  otherWorkbooks?: { name: string; workbook: string }[];
  /** The workbooks this question named with @, by name, so the agent knows
   *  which of the ones in reach the owner meant. */
  mentioned?: string[];
  /** Every workbook the owner could name, for the agent to offer. */
  inReach?: { name: string; savedAt: string }[];
  /** The last version a person or an agent made, and what connected accounts
   *  have written on top of it since. */
  sinceHand?: {
    revision: number;
    landed: import("./landed.js").Landing[];
    /** The sheets there were then. */
    sheets?: string[];
    /** How far the typing had got then, where people type together. */
    edits?: { doc: string; seq: number };
  };
  /** Agents of people's own that have worked here, by name and face. */
  visiting?: import("./agent-defs.js").AgentDef[];
  /** Only whoever asked reads the answer. Travels with a run only. */
  private?: boolean;
  /** What whoever the agent belongs to may do, which is as much as it may.
   *  Travels with a run only. */
  within?: { role: import("./rights.js").Role; money: boolean };
  /** From this version on nothing has happened but agents answering, so one
   *  that read it then is not out of date. */
  answersSince?: number;
  /**
   * How much of what people typed together is in the workbook here: which run
   * of changes, the last one in it, and the last that moved rows, columns or
   * sheets. Putting another workbook in its place starts another run.
   */
  edits?: {
    doc: string;
    seq: number;
    shifted: number;
    /** The last change Tend itself made on each sheet, by its name: a payment
     *  that came in, or work that was said yes to. */
    arrived?: Record<string, number>;
    /** The last change that somebody typed. */
    typed?: number;
  };
  /** The connected accounts as they are right now, and what came in lately.
   *  Travels with a run only. */
  accounts?: import("./aware.js").Aware[];
  ingestionContext?: {
    type: "workbook" | "records";
    period: string | null;
    status: "processing" | "succeeded" | "failed" | "interrupted";
    startedAt: string;
    finishedAt: string | null;
    appliedRevision: number | null;
  }[];
};
export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export function key(r: CostRecord) {
  return `${r.project}:${r.id}`;
}
function signature(r: CostRecord) {
  const { source: _source, sourceId: _sourceId, ...value } = r;
  // PostgreSQL JSONB does not preserve object insertion order. A record's
  // semantic identity must remain stable before and after persistence.
  return digest(
    Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  );
}
export function recordKey(r: CostRecord) {
  return `${key(r)}:${r.revision}:${signature(r).slice(0, 10)}`;
}
export function event(
  s: State,
  action: string,
  sources: string[] = [],
  actor?: string,
) {
  // Written from the owner's side: "You" is them, and anybody else who did
  // something is named, with who they are, so a name cannot be borrowed.
  const by = actor ? null : guest();
  s.activity.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actor: actor ?? by?.name ?? "You",
    ...(by ? { by: by.id } : {}),
    action,
    sources,
  });
  s.activity = s.activity.slice(0, 100);
}
const cents = (v: number) => Math.round(v * 100);
export const PROJECTS: Project[] = [
  {
    id: "AC",
    name: "Alder Court",
    address: "12 townhomes · Fictional project",
    lines: [
      {
        code: "100",
        name: "Site works",
        budget: cents(150000),
        remaining: cents(30000),
      },
      {
        code: "200",
        name: "Structure",
        budget: cents(450000),
        remaining: cents(20000),
      },
      {
        code: "300",
        name: "Services",
        budget: cents(150000),
        remaining: cents(10000),
      },
    ],
  },
  {
    id: "CH",
    name: "Canal House",
    address: "8 apartments · Fictional project",
    lines: [
      {
        code: "100",
        name: "Site works",
        budget: cents(100000),
        remaining: cents(15000),
      },
      {
        code: "200",
        name: "Structure",
        budget: cents(300000),
        remaining: cents(15000),
      },
      {
        code: "300",
        name: "Services",
        budget: cents(100000),
        remaining: cents(10000),
      },
    ],
  },
];
const vendors: Record<string, string> = {
  "100": "Terra Works",
  "200": "Frame & Co",
  "300": "Flow Services",
};
function rec(
  id: string,
  project: string,
  code: string,
  kind: CostRecord["kind"],
  amount: number | null,
  period: string,
  extra: Partial<CostRecord> = {},
): CostRecord {
  return {
    id,
    revision: 1,
    project,
    code,
    vendor: vendors[code] ?? "Unmapped vendor",
    kind,
    amount: amount === null ? null : cents(amount),
    period,
    reference: "",
    approved: true,
    attachment: `${id}.pdf`,
    source: `fictional-${period}.csv`,
    ...extra,
  };
}
export function fixture(period: string): CostRecord[] {
  if (period === "2026-01")
    return [
      rec("C-100", "AC", "100", "commitment", 120000, period),
      rec("C-200", "AC", "200", "commitment", 400000, period),
      rec("C-300", "AC", "300", "commitment", 100000, period),
      rec("I-001", "AC", "100", "invoice", 30000, period),
      rec("I-002", "AC", "200", "invoice", 50000, period),
      rec("P-001", "AC", "100", "payment", 25000, period, {
        reference: "I-001",
      }),
      rec("C-100", "CH", "100", "commitment", 90000, period),
      rec("C-200", "CH", "200", "commitment", 260000, period),
      rec("C-300", "CH", "300", "commitment", 80000, period),
      rec("I-001", "CH", "100", "invoice", 40000, period),
      rec("P-001", "CH", "100", "payment", 15000, period, {
        reference: "I-001",
      }),
    ];
  if (period === "2026-02")
    return [
      rec("I-001", "AC", "100", "invoice", 30000, "2026-01", {
        source: "fictional-2026-02.csv",
      }),
      rec("I-003", "AC", "100", "invoice", 20000, period),
      rec("I-004", "AC", "200", "invoice", 60000, period, {
        vendor: "Frame and Company",
      }),
      rec("P-002", "AC", "100", "payment", 5000, period, {
        reference: "I-001",
      }),
      rec("C-200", "AC", "200", "commitment", 425000, period, { revision: 2 }),
      rec("B-001", "AC", "200", "budget_change", 30000, period),
      rec("B-002", "AC", "300", "budget_change", 15000, period, {
        approved: false,
      }),
      rec("I-005", "AC", "300", "invoice", null, period),
      rec("I-099", "UNKNOWN", "100", "invoice", 9000, period),
      rec("I-002", "CH", "200", "invoice", 35000, period),
      rec("P-002", "CH", "100", "payment", 10000, period, {
        reference: "I-001",
      }),
    ];
  if (period === "2026-03")
    return [
      rec("I-002", "AC", "200", "invoice", 55000, "2026-01", {
        revision: 2,
        source: "fictional-2026-03.csv",
      }),
      rec("I-006", "AC", "200", "invoice", 40000, period, {
        vendor: "Frame and Company",
      }),
      rec("I-007", "AC", "300", "invoice", 18000, period, { attachment: "" }),
      rec("P-003", "AC", "200", "payment", 50000, period, {
        reference: "I-002",
      }),
      rec("I-003-A", "CH", "100", "invoice", 5000, period, {
        attachment: "I-003.pdf",
        reference: "I-003",
      }),
      rec("I-003-B", "CH", "300", "invoice", 7000, period, {
        attachment: "I-003.pdf",
        reference: "I-003",
      }),
    ];
  throw new Error("No fictional dataset exists for that month.");
}
export function newState(): State {
  return {
    revision: 0,
    period: "2026-01",
    projects: structuredClone(PROJECTS),
    rules: {
      confirmed: false,
      owner: "Local owner",
      confirmedAt: null,
      mappings: {
        "Terra Works": { vendor: "Terra Works", code: "100" },
        "Frame & Co": { vendor: "Frame & Co", code: "200" },
        "Flow Services": { vendor: "Flow Services", code: "300" },
      },
    },
    records: [],
    pending: fixture("2026-01"),
    exceptions: [],
    reports: [],
    activity: [],
    workbook: "",
    importedWorkbook: null,
    importedName: null,
    compatibility: [],
    paused: false,
    explanation: null,
    explanationSources: [],
    explanationMode: null,
    explanationRevision: null,
  };
}
export type Reconciliation = {
  records: CostRecord[];
  accepted: CostRecord[];
  duplicates: CostRecord[];
  exceptions: Exception[];
};
export function reconcile(s: State): Reconciliation {
  const map = new Map(s.records.map((r) => [key(r), r]));
  // Re-key legacy saved exceptions from their records so assignment/closure
  // survives the move from insertion-order hashes to canonical signatures.
  const priorExceptions = new Map(
    s.exceptions.map((e) => [recordKey(e.record), e]),
  );
  const paidByInvoice = new Map<string, number>();
  for (const r of s.records)
    if (r.kind === "payment") {
      const id = `${r.project}:${r.reference}`;
      paidByInvoice.set(id, (paidByInvoice.get(id) ?? 0) + (r.amount ?? 0));
    }
  const accepted: CostRecord[] = [],
    duplicates: CostRecord[] = [],
    exceptions: Exception[] = [];
  const fail = (r: CostRecord, reason: string) => {
    const prior = priorExceptions.get(recordKey(r));
    exceptions.push({
      id: recordKey(r),
      record: r,
      reason,
      assignee: prior?.assignee ?? s.rules.owner,
      status: prior?.status ?? "open",
      closure: prior?.closure,
    });
  };
  // Non-payment records first, independent of CSV row order.
  const sorted = [...s.pending].sort(
    (a, b) => Number(a.kind === "payment") - Number(b.kind === "payment"),
  );
  const conflicts = new Set<string>();
  const revisions = new Map<string, string>();
  for (const r of sorted) {
    const id = `${key(r)}:${r.revision}`,
      hash = signature(r);
    if (revisions.has(id) && revisions.get(id) !== hash) conflicts.add(id);
    else revisions.set(id, hash);
  }
  for (const r of sorted) {
    const existing = map.get(key(r));
    if (conflicts.has(`${key(r)}:${r.revision}`)) {
      fail(r, "Conflicting records share the same identity and revision.");
      continue;
    }
    if (existing && r.revision === existing.revision) {
      if (signature(r) === signature(existing)) duplicates.push(r);
      else
        fail(
          r,
          "This revision differs from the accepted record. Provide a higher revision.",
        );
      continue;
    }
    if (existing && r.revision < existing.revision) {
      fail(r, "An older revision cannot replace a newer record.");
      continue;
    }
    if (existing && (existing.kind !== r.kind || existing.code !== r.code)) {
      fail(
        r,
        "A correction changes record type or cost code. Resolve the identity explicitly.",
      );
      continue;
    }
    const project = s.projects.find((p) => p.id === r.project);
    if (!project) {
      fail(
        r,
        "Unknown project. Select a known project before including this record.",
      );
      continue;
    }
    if (
      project.baselinePeriod &&
      r.period <= project.baselinePeriod &&
      !existing
    ) {
      fail(
        r,
        "This record predates the imported baseline. Reconcile it separately before adding it to current totals.",
      );
      continue;
    }
    if (!project.lines.some((l) => l.code === r.code)) {
      fail(r, "Unknown cost code. Confirm its workbook mapping.");
      continue;
    }
    if (
      !s.rules.mappings[r.vendor] ||
      s.rules.mappings[r.vendor].code !== r.code
    ) {
      fail(r, "Vendor mapping needs confirmation.");
      continue;
    }
    if (r.amount === null) {
      fail(
        r,
        "Cost is missing. This amount is excluded, not assumed to be zero.",
      );
      continue;
    }
    if (r.period > s.period) {
      fail(r, "Record belongs to a future reporting period.");
      continue;
    }
    if (!r.approved) {
      fail(
        r,
        "Source change is not approved. It cannot change the budget or committed cost.",
      );
      continue;
    }
    if (!r.attachment && r.kind === "invoice") {
      fail(r, "Invoice evidence is missing. Add its source reference.");
      continue;
    }
    if (r.kind === "payment") {
      const invoice = map.get(`${r.project}:${r.reference}`);
      if (!invoice || invoice.kind !== "invoice" || invoice.code !== r.code) {
        fail(
          r,
          "Payment does not match an invoice in this project and cost code.",
        );
        continue;
      }
      const paid =
        (paidByInvoice.get(`${r.project}:${r.reference}`) ?? 0) -
        (existing?.kind === "payment" && existing.reference === r.reference
          ? (existing.amount ?? 0)
          : 0);
      if (paid + r.amount > (invoice.amount ?? 0)) {
        fail(r, "Payments would exceed the referenced invoice.");
        continue;
      }
    }
    if (r.kind === "invoice") {
      const paid = paidByInvoice.get(`${r.project}:${r.id}`) ?? 0;
      if (paid > r.amount) {
        fail(r, "Corrected invoice would be below payments already recorded.");
        continue;
      }
    }
    if (r.kind === "payment") {
      if (existing?.kind === "payment") {
        const oldId = `${existing.project}:${existing.reference}`;
        paidByInvoice.set(
          oldId,
          (paidByInvoice.get(oldId) ?? 0) - (existing.amount ?? 0),
        );
      }
      const invoiceId = `${r.project}:${r.reference}`;
      paidByInvoice.set(
        invoiceId,
        (paidByInvoice.get(invoiceId) ?? 0) + r.amount,
      );
    }
    map.set(key(r), r);
    accepted.push(r);
  }
  return { records: [...map.values()], accepted, duplicates, exceptions };
}
export function stage(s: State, records: CostRecord[], period: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || period < s.period)
    throw new Error(
      "Import into the current or a later period. Approved history is read-only.",
    );
  if (s.reports.some((r) => r.period === period))
    throw new Error(
      "This reporting period is approved. Choose the next period for corrections.",
    );
  s.period = period;
  const seen = new Set(s.pending.map(recordKey));
  for (const r of records)
    if (!seen.has(recordKey(r))) {
      s.pending.push(r);
      seen.add(recordKey(r));
    }
  if (s.pending.length > 10000)
    throw new Error(
      "Resolve pending work before importing more than 10,000 pending records.",
    );
  s.explanation = null;
  s.explanationRevision = null;
  s.lastSourceImportAt = new Date().toISOString();
  event(
    s,
    `Imported ${records.length} source records for ${period}`,
    records.map(key),
  );
  s.exceptions = reconcile(s).exceptions;
}
/** Only successful source ingestion refreshes business figures. Opening an
 * unrelated independent workbook must not advance this clock. Older saved
 * states use the corresponding source or confirmed-baseline event. */
export function sourceImportedAt(s: State): string | null {
  if (s.lastSourceImportAt !== undefined) return s.lastSourceImportAt;
  return (
    s.activity.find(
      (a) =>
        /^Imported \d+ source records for /.test(a.action) ||
        a.action.startsWith("Confirmed imported workbook meanings"),
    )?.at ?? null
  );
}
export function lineInputs(s: State, records: CostRecord[], project: Project) {
  return project.lines.map((l) => {
    const rows = records.filter(
      (r) => r.project === project.id && r.code === l.code,
    );
    const sum = (kind: CostRecord["kind"]) =>
      rows
        .filter((r) => r.kind === kind)
        .reduce((a, r) => a + (r.amount ?? 0), 0) / 100;
    return {
      code: l.code,
      name: l.name,
      budget: l.budget / 100 + sum("budget_change"),
      committed: (l.baseline?.committed ?? 0) / 100 + sum("commitment"),
      invoiced: (l.baseline?.invoiced ?? 0) / 100 + sum("invoice"),
      paid: (l.baseline?.paid ?? 0) / 100 + sum("payment"),
      remaining: l.remaining / 100,
      sources: rows.map(key),
    };
  });
}
