import { ArrowRight, Check, FileSpreadsheet, Plus } from "lucide-react";
import type { WorkspaceData } from "../types";
import { month } from "../api";
import { Button } from "./Button";
import { AgentAvatar } from "./AgentAvatar";

export function WorkbookBrief({
  data,
  projectId,
  approved,
  busy,
  onReview,
  onAddRecords,
  onResponsibility,
}: {
  data: WorkspaceData;
  projectId: string;
  approved: boolean;
  busy: boolean;
  onReview: () => void;
  onAddRecords: () => void;
  onResponsibility: () => void;
}) {
  const project = data.projects.find((p) => p.id === projectId);
  const owner = data.rules.confirmed
    ? data.rules.owner
    : "Responsibility not confirmed";
  return (
    <header className="t-workbook-brief">
      <div className="t-workbook-heading">
        <span className="t-artifact-icon">
          <FileSpreadsheet size={23} />
        </span>
        <div>
          <h2>Monthly cost workbook</h2>
          <p>
            {month(data.period)}
            <span /> {project?.lines.length ?? 0} work packages
            <span />
            USD
            {data.fictional !== false && (
              <>
                <span />
                <b>Fictional sample</b>
              </>
            )}
          </p>
        </div>
      </div>
      <div className="t-workbook-brief-actions">
        <button
          className="t-responsibility-chip"
          onClick={onResponsibility}
          title={owner}
        >
          <span className="t-supervisor-avatar">
            {data.rules.confirmed
              ? data.rules.owner.slice(0, 1).toUpperCase()
              : "?"}
          </span>
          <span className="t-assistant-avatar" aria-hidden="true">
            <AgentAvatar agent="fin" size={20} />
          </span>
          <span className="t-responsibility-label">
            <strong>{data.rules.confirmed ? "Fin" : "Assign Fin"}</strong>
            <small>
              {data.rules.confirmed ? "Rules remembered" : "Set the rules"}
            </small>
          </span>
        </button>
        {approved ? (
          <Button variant="primary" disabled={busy} onClick={onAddRecords}>
            <Plus size={14} />
            Add next period
          </Button>
        ) : (
          <Button variant="primary" disabled={busy} onClick={onReview}>
            Review updates
            <ArrowRight size={14} />
          </Button>
        )}
      </div>
    </header>
  );
}

export function ApprovedNextPeriod({
  period,
  onAddRecords,
  busy,
}: {
  period: string;
  onAddRecords: () => void;
  busy: boolean;
}) {
  return (
    <section className="t-next-period">
      <span className="t-complete-mark">
        <Check size={19} />
      </span>
      <div>
        <h3>{month(period)} is preserved.</h3>
        <p>
          Your rules are ready for the next cycle. New records will start a
          separate draft.
        </p>
      </div>
      <Button onClick={onAddRecords} disabled={busy}>
        Add next period
        <ArrowRight size={14} />
      </Button>
    </section>
  );
}
