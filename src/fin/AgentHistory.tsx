"use client";

import { CircleAlert, History } from "lucide-react";
import type { AgentMode } from "../../server/agent-profiles";
import { nameIn, useAgents } from "../AgentsContext";

export type AgentHistoryRun = {
  id: string;
  agent_id?: AgentMode;
  status: string;
  question?: string;
  created_at?: string;
};

export type AgentHistoryProps = {
  disabled?: boolean;
  runs: AgentHistoryRun[];
  selectedId?: string;
  onSelect: (id: string) => void;
  loading: boolean;
  error?: string;
};

const statusLabels: Record<string, string> = {
  running: "Working",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Stopped",
  interrupted: "Interrupted",
  queued: "Queued",
};

const timeFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function AgentHistory({
  disabled = false,
  runs,
  selectedId,
  onSelect,
  loading,
  error,
}: AgentHistoryProps) {
  const agents = useAgents();
  return (
    <section
      className="t-agent-history min-w-0 text-[14px] leading-5 text-ink"
      aria-label="Agent run history"
      aria-busy={loading}
    >
      {loading ? (
        <p className="flex items-center gap-2 px-2 py-4 text-dim" role="status">
          <i className="t-now" aria-hidden="true" />
          Loading saved requests…
        </p>
      ) : error ? (
        <div className="flex items-start gap-2 px-2 py-4" role="alert">
          <CircleAlert
            size={16}
            className="mt-0.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="m-0 font-medium">History could not be loaded.</p>
            <p className="m-0 text-[13px] wrap-anywhere text-soft">{error}</p>
          </div>
        </div>
      ) : runs.length === 0 ? (
        <div className="flex items-start gap-2 px-2 py-4">
          <History
            size={16}
            className="mt-0.5 shrink-0 text-soft"
            aria-hidden="true"
          />
          <div>
            <p className="m-0 font-medium">No saved requests yet</p>
            <p className="m-0 text-[13px] text-dim">
              Started requests will appear here with their recorded work.
            </p>
          </div>
        </div>
      ) : (
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {runs.map((run) => {
            const actor = run.agent_id
              ? run.agent_id === "team"
                ? "Together · Rey then Fin"
                : nameIn(agents, run.agent_id)
              : undefined;
            const question = run.question?.trim();
            const at = run.created_at ? new Date(run.created_at) : null;
            const validTime = at && Number.isFinite(at.getTime());
            const statusColor =
              run.status === "failed"
                ? "bg-danger-soft text-danger"
                : run.status === "running"
                  ? "bg-ink text-page"
                  : run.status === "interrupted"
                    ? "bg-held-soft text-held"
                    : "bg-wash text-soft";
            return (
              <li key={run.id}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-current={run.id === selectedId ? "true" : undefined}
                  onClick={() => onSelect(run.id)}
                  className="w-full cursor-pointer rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left hover:bg-wash aria-[current=true]:bg-ink/8"
                >
                  <span className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    <span className="min-w-0 flex-1 text-dim">
                      {actor ?? "Agent not recorded"}
                    </span>
                    <span
                      className={`max-w-full rounded-md px-1.5 text-[12px] leading-[18px] font-medium wrap-anywhere ${statusColor}`}
                    >
                      {statusLabels[run.status] ??
                        (run.status || "Status not recorded")}
                    </span>
                  </span>
                  <span className="block text-[14px] leading-5 font-medium wrap-anywhere text-ink">
                    <span className="line-clamp-2" title={question}>
                      {question || "Request text unavailable"}
                    </span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-[13px] text-dim">
                    {validTime ? (
                      <time dateTime={at.toISOString()}>
                        {timeFormat.format(at)}
                      </time>
                    ) : (
                      <span>Time not recorded</span>
                    )}
                    {!question && (
                      <span title={run.id}>Run {run.id.slice(0, 8)}</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
