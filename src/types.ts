import type { Role } from "../server/rights";
import type { MemoryItem } from "../server/memory";
import type {
  State,
  Metric,
  CostRecord,
  Exception,
  Report,
} from "../server/domain";
import type { AgentAnswer } from "../server/agent";
import type { ToolEvent, LoopResult } from "../server/agent-loop";
import type { AgentMode, AgentRef } from "../server/agent-profiles";

export type WorkspaceView =
  "home" | "sheet" | "overview" | "review" | "history" | "dashboard";
export type IngestionReceipt = {
  id: string;
  requestId: string;
  name: string;
  type: "workbook" | "records";
  period: string | null;
  status: "processing" | "succeeded" | "failed" | "interrupted";
  baseRevision: number;
  appliedRevision: number | null;
  originalId: string | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
};
export type ReportSummary = Pick<
  Report,
  | "id"
  | "period"
  | "at"
  | "owner"
  | "metrics"
  | "exceptions"
  | "revision"
  | "lastImportAt"
> & { sourceRecordCount?: number };
export type WorkspaceData = Omit<State, "reports"> & {
  /** The owner's "about you" memory, loaded per request. */
  youMemory?: MemoryItem[];
  reports: ReportSummary[];
  lastImportAt: string | null;
  metrics: Metric[];
  lineMetrics: {
    project: string;
    code: string;
    name: string;
    budget: number;
    committed: number;
    invoiced: number;
    paid: number;
    remaining: number;
    forecast: number;
    variance: number;
    outstanding: number;
    cell: string;
  }[];
  review: {
    accepted: CostRecord[];
    duplicates: CostRecord[];
    exceptions: Exception[];
  };
  provider: { configured: boolean; model: string; offline?: boolean };
  access?: {
    sample: boolean;
    /** What the person reading this is here. */
    role?: Role;
    money?: boolean;
    /** What the owner is called, where that is somebody else. */
    owner?: string | null;
  };
};
export type EvidenceDetails = {
  independent?: boolean;
  originalId?: string | null;
  address: string;
  period: string;
  revision: number;
  owner: string;
  cells: { address: string; formula: string; value: string }[];
  records: CostRecord[];
  note?: string;
  lastImport?: string | null;
};
export type OriginalFile = {
  id: string;
  name: string;
  created_at?: string;
  sha256?: string;
};
export type WorkbookArchive = {
  id: string;
  name: string;
  period: string;
  reports: number;
  created_at?: string;
};
export type ArchivedContext = {
  mode?: "project" | "independent";
  fictional?: boolean;
  id: string;
  name: string;
  period: string;
  revision: number;
  owner: string;
  rules: State["rules"];
  questions: State["questions"];
  exceptions: Exception[];
  reports: ReportSummary[];
  originalId?: string | null;
  lastImport?: string | null;
  readyUpdateCount?: number;
  duplicateCount?: number;
};
export type AgentRun = {
  agent_id?: AgentMode;
  question?: string;
  target?: "project" | "imported";
  id: string;
  status: string;
  base_revision?: number;
  events: ToolEvent[];
  output?: LoopResult & {
    baseRevision: number;
    target?: "project" | "imported";
  };
  error?: string;
  created_at?: string;
  finished_at?: string;
  /** Nobody but whoever asked sees it. */
  private?: boolean;
};
export type AgentProposal = {
  agent_id?: AgentRef;
  conflict_key?: string | null;
  run_id?: string;
  target?: "project" | "imported";
  id: string;
  kind: string;
  payload: Record<string, string>;
  rationale: string;
  sources: string[];
  status: string;
  base_revision: number;
  /** How far the typing had got in the sheet it was worked out from. */
  base_edits?: { doc: string; seq: number } | null;
};
export type ScopedAnswer = AgentAnswer & {
  scopeAgentId?: AgentMode;
  scopeRunId?: string;
  scopeWorkbook?: "project" | "imported";
  scopeReportId: string | null;
  scopeRevision: number;
};
