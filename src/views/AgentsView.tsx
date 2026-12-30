import { Fragment } from "react";
import { Plus } from "lucide-react";
import type { AgentMode } from "../../server/agent-profiles";
import { activeAgents, nameOf } from "../agents";
import { AgentFace } from "../ui/AgentAvatar";
import type { WorkspaceData } from "../types";
import "./agents.css";

/**
 * Who works here. Changing one of them, or making another, is done in a
 * window of its own (AgentWindow): it wants more room than a conversation has.
 */
export function AgentsView({
  data,
  onlyFor = null,
  others,
  sample,
  onOpen,
  onOpenMemory,
}: {
  data: WorkspaceData;
  /** Who alone can change the workspace's, where that is somebody else. */
  onlyFor?: string | null;
  /** Other people are in this workspace. */
  others: boolean;
  /** Somebody looking around, who has nothing of their own. */
  sample: boolean;
  /** Opens one of them, or a new one. */
  onOpen: (id: AgentMode | "new") => void;
  /** What they have been told and have noticed. */
  onOpenMemory: () => void;
}) {
  const agents = activeAgents(data);
  const here = agents.filter((agent) => !agent.owner),
    mine = agents.filter((agent) => agent.owner?.you),
    theirs = agents.filter((agent) => agent.owner && !agent.owner.you);

  return (
    <section className="agents" aria-label="Your agents">
      <p className="tend-quiet">
        {onlyFor
          ? `Only ${onlyFor} can change the ones that belong to this workspace. You can bring your own. Nothing an agent does changes the workbook until somebody who can edit says yes.`
          : others
            ? "Its name, how it works and what it may do are yours to say. Nothing an agent does changes the workbook until somebody who can edit says yes."
            : "Each one is yours: its name, how it works and what it may do. Nothing an agent does changes your workbook until you approve it."}{" "}
        <button type="button" className="t-link-button" onClick={onOpenMemory}>
          What they remember
        </button>
      </p>

      <div className="agents-layout">
        <nav className="agents-list" aria-label="Agents">
          {[
            { title: "Everybody’s in this workspace", list: here },
            { title: "Yours, wherever you go", list: mine },
            { title: "Other people’s you can ask", list: theirs },
          ].map(
            ({ title, list }) =>
              list.length > 0 && (
                <Fragment key={title}>
                  {list.length < agents.length && (
                    <h3 className="agents-whose">{title}</h3>
                  )}
                  {list.map((agent) => (
                    <button
                      type="button"
                      key={agent.id}
                      className="agents-row"
                      aria-haspopup="dialog"
                      onClick={() => onOpen(agent.id)}
                    >
                      <AgentFace def={agent} size={34} />
                      <span>
                        <strong>{nameOf(agent, agents)}</strong>
                        <small>
                          {agent.title ||
                            agent.description ||
                            "Press to say what it does"}
                          {agent.owner?.you && agent.open
                            ? " · others here can ask it"
                            : ""}
                        </small>
                      </span>
                    </button>
                  ))}
                </Fragment>
              ),
          )}
          {!(sample && onlyFor) && (
            <button
              type="button"
              className="agents-row agents-row-new"
              aria-haspopup="dialog"
              onClick={() => onOpen("new")}
            >
              <span className="agents-plus" aria-hidden="true">
                <Plus size={16} strokeWidth={1.75} />
              </span>
              <span>
                <strong>New agent</strong>
                <small>Tell it what to do</small>
              </span>
            </button>
          )}
        </nav>
      </div>
    </section>
  );
}
