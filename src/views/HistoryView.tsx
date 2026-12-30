import type { Activity } from "../../server/domain";
import { PersonFace } from "../ui/PersonFace";
import { placed } from "../place";
import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Clock3,
  FileClock,
  FileSpreadsheet,
} from "lucide-react";
import type { WorkspaceData, OriginalFile, WorkbookArchive } from "../types";
import { month } from "../api";
import { IngestionHistory } from "./IngestionHistory";
import { Connections } from "./Connections";
import { VersionsView } from "./VersionsView";
import type { Place } from "../chat/refs";
import type { IngestionReceipt } from "../types";
import {
  EmptyState,
  SourceButton,
  Status,
  timestamp,
  formatAmount as money,
  useActiveTabVisibility,
} from "./shared";
import { AgentFace } from "../ui/AgentAvatar";
import { useAgents } from "../AgentsContext";
import { useInitial } from "../SessionGate";
import { told } from "./told";
import { Icon } from "../ui/Icon";
import { ForGood } from "../ui/ForGood";
import { Menu } from "../ui/Menu";
import type { AgentDef } from "../../server/agent-defs";

export type HistoryViewProps = {
  receipts?: IngestionReceipt[];
  onRefreshImports?: () => void;
  /** A connected account brought something in, and the sheet has it. */
  onArrived?: () => void;
  data: WorkspaceData;
  projectId: string;
  reportId?: string | null;
  originals: OriginalFile[];
  archives: WorkbookArchive[];
  busy?: boolean;
  initialTab?: "reports" | "sources" | "activity" | "versions";
  onTabChange?: (tab: "reports" | "sources" | "activity" | "versions") => void;
  onOpenReport: (id: string) => void;
  onInspect: (address: string) => void;
  onOpenArchive?: (id: string) => void;
  /** Deleting for good. Both resolve false when it was refused. */
  onDeleteFile?: (id: string) => Promise<boolean>;
  onDeleteArchive?: (id: string) => Promise<boolean>;
  /** The owner's own workbook keeps versions; the cost report keeps months. */
  own?: boolean;
  workbookName?: string;
  onRestoreVersion?: (id: string) => Promise<boolean>;
  onOpenPlace?: (place: Place) => void;
};

/** Activity by an agent shows its face; people keep their initial. Activity
 *  records the agent's name at the time, so it is matched by name. */
function faceFor({ actor, by }: Activity, agents: AgentDef[]) {
  // A person may be called what an agent is. They are still a person.
  if (by) return null;
  if (actor === "Rey + Fin" || actor === "Together") {
    const rey = agents.find((a) => a.id === "reconcile");
    const fin = agents.find((a) => a.id === "fin");
    return rey && fin ? { pair: [rey, fin] as [AgentDef, AgentDef] } : null;
  }
  const def = agents.find((a) => a.name === actor);
  return def ? { def } : null;
}

export function HistoryView({
  receipts = [],
  onRefreshImports,
  onArrived,
  data,
  projectId,
  reportId,
  originals,
  archives,
  busy = false,
  initialTab,
  own = false,
  workbookName = "This workbook",
  onRestoreVersion,
  onOpenPlace,
  onTabChange,
  onOpenReport,
  onInspect,
  onOpenArchive,
  onDeleteFile,
  onDeleteArchive,
}: HistoryViewProps) {
  const agents = useAgents();
  const me = useInitial();
  // A workbook of one's own has versions; a cost report has approved months.
  const opening =
    initialTab === "sources"
      ? "files"
      : own
        ? initialTab === "activity"
          ? "activity"
          : "versions"
        : initialTab === "versions" || !initialTab
          ? "reports"
          : initialTab;
  const [section, setSection] = useState<
    "reports" | "files" | "activity" | "versions"
  >(opening);
  const [query, setQuery] = useState("");
  const tabsRef = useActiveTabVisibility(section);
  const [activityLimit, setActivityLimit] = useState(25);
  /** How many accounts feed this workbook, which changes what the file
   *  history below can truthfully claim. */
  const [connected, setConnected] = useState(0);
  /** What was asked to be deleted for good, until it is held or kept. */
  const [going, setGoing] = useState<{
    what: string;
    says: string;
    go: () => Promise<boolean>;
  } | null>(null);
  useEffect(() => {
    setSection(opening);
    setQuery("");
  }, [opening]);
  const reports = [...data.reports]
    .filter((r) => r.metrics.some((m) => m.project === projectId))
    .sort(
      (a, b) => b.period.localeCompare(a.period) || b.at.localeCompare(a.at),
    );
  const search = query.trim().toLowerCase();
  const filteredReports = reports.filter((r) =>
    `${month(r.period)} ${r.period} ${r.owner}`.toLowerCase().includes(search),
  );
  const filteredOriginals = originals.filter((o) =>
    o.name.toLowerCase().includes(search),
  );
  const filteredArchives = archives.filter((a) =>
    `${a.name} ${a.period}`.toLowerCase().includes(search),
  );
  const activity = data.activity.filter((a) =>
    `${a.actor} ${a.action} ${a.sources.join(" ")}`
      .toLowerCase()
      .includes(search),
  );
  // The same thing twice: a page of its own for a cost report's months, and
  // what was asked for in the conversation, which has its name on it already.
  const inside = section === "files" || own;
  return (
    <section
      className={inside ? "tend-history" : "tend-history tend-scroll"}
      aria-label={
        section === "files"
          ? "Accounts & files"
          : own
            ? "Every version"
            : "Reporting history"
      }
    >
      <div className={inside ? "tend-inside" : "tend-page"}>
        {!inside && (
          <header className="tend-page-head">
            <h1>Reporting history</h1>
            <p>
              {section === "reports"
                ? "Each approved month, with its numbers, sources and decisions as they were."
                : "What happened here, who did it, and when."}
            </p>
          </header>
        )}
        {section !== "files" && (
          <div
            ref={tabsRef}
            className="tv-review-tabs"
            aria-label="History sections"
          >
            {(own
              ? ([
                  { id: "versions", label: "Versions", count: null },
                  {
                    id: "activity",
                    label: "Work record",
                    count: data.activity.length,
                  },
                ] as const)
              : ([
                  { id: "reports", label: "Reports", count: reports.length },
                  {
                    id: "activity",
                    label: "Activity",
                    count: data.activity.length,
                  },
                ] as const)
            ).map(({ id, label, count }) => (
              <button
                type="button"
                key={id}
                aria-pressed={section === id}
                className={section === id ? "is-active" : ""}
                onClick={() => {
                  setSection(id);
                  setQuery("");
                  onTabChange?.(id);
                }}
              >
                <span>{label}</span>
                {!!count && <b>{count}</b>}
              </button>
            ))}
          </div>
        )}
        {(section === "activity" ||
          (section === "reports" && reports.length > 5) ||
          (section === "files" && originals.length + archives.length > 5)) && (
          <label className="tend-find">
            <Icon name="search" size={15} />
            <input
              aria-label={`Search ${section}`}
              placeholder={
                section === "reports"
                  ? "Find a month or who approved it"
                  : section === "files"
                    ? "Find a file"
                    : "Find something that happened"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear history search"
                onClick={() => setQuery("")}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </label>
        )}
        {section === "versions" && onRestoreVersion && onOpenPlace && (
          <VersionsView
            revision={data.revision}
            workbookName={workbookName}
            busy={busy}
            onRestore={onRestoreVersion}
            onOpen={onOpenPlace}
          />
        )}
        {section === "reports" &&
          (filteredReports.length ? (
            <div className="tv-table-scroll tv-reports-desktop">
              <table className="tv-table tv-report-table">
                <thead>
                  <tr>
                    <th scope="col">Reporting period</th>
                    <th scope="col">Forecast at completion</th>
                    <th scope="col">Approved by</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">
                      <span className="tv-sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredReports.map((r) => (
                    <tr
                      key={r.id}
                      className={r.id === reportId ? "is-selected" : ""}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          className="tv-report-open"
                          disabled={busy}
                          onClick={() => onOpenReport(r.id)}
                        >
                          <span className="tv-report-icon">
                            <FileSpreadsheet size={19} />
                          </span>
                          <span>
                            <strong>{month(r.period)}</strong>
                            <small>
                              Version {r.revision}
                              {r.id === reportId ? " · Currently viewing" : ""}
                            </small>
                          </span>
                        </button>
                      </th>
                      <td className="tv-amount">
                        {money(
                          r.metrics.find((m) => m.project === projectId)!
                            .forecast,
                        )}
                      </td>
                      <td>
                        {r.owner}
                        <small>{timestamp(r.at)}</small>
                      </td>
                      <td>
                        <Status
                          status={r.exceptions ? "attention" : "approved"}
                        >
                          {r.exceptions
                            ? `${r.exceptions} excluded`
                            : "Complete for supplied records"}
                        </Status>
                      </td>
                      <td>
                        <div className="tv-inline-actions">
                          <button
                            type="button"
                            className="tv-button tv-button--small"
                            disabled={busy}
                            onClick={() => onOpenReport(r.id)}
                          >
                            Open report
                            <ArrowUpRight size={13} />
                          </button>
                          <a
                            className="tv-icon-button"
                            href={placed(
                              `/api/export?report=${encodeURIComponent(r.id)}`,
                            )}
                            aria-label={`Export ${month(r.period)} report`}
                            title="Export workbook"
                          >
                            <ArrowDownToLine size={15} />
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="tv-reports-mobile">
                {filteredReports.map((r) => (
                  <article
                    key={r.id}
                    className={r.id === reportId ? "is-selected" : ""}
                  >
                    <div className="tv-mobile-report-heading">
                      <span className="tv-report-icon">
                        <FileSpreadsheet size={18} />
                      </span>
                      <div>
                        <strong>{month(r.period)}</strong>
                        <small>
                          Version {r.revision}
                          {r.id === reportId ? " · Currently viewing" : ""}
                        </small>
                      </div>
                      <span className="tv-mobile-report-forecast">
                        <strong>
                          {money(
                            r.metrics.find((m) => m.project === projectId)!
                              .forecast,
                          )}
                        </strong>
                        <small>Forecast</small>
                      </span>
                    </div>
                    <p>
                      Approved by {r.owner} · {timestamp(r.at)}
                    </p>
                    <Status status={r.exceptions ? "attention" : "approved"}>
                      {r.exceptions
                        ? `${r.exceptions} excluded`
                        : "Complete for supplied records"}
                    </Status>
                    <div className="tv-mobile-report-actions">
                      <button
                        type="button"
                        className="tv-button tv-button--small"
                        disabled={busy}
                        onClick={() => onOpenReport(r.id)}
                      >
                        Open report
                        <ArrowUpRight size={13} />
                      </button>
                      <a
                        className="tv-button tv-button--small"
                        href={placed(
                          `/api/export?report=${encodeURIComponent(r.id)}`,
                        )}
                        aria-label={`Export ${month(r.period)} report`}
                      >
                        <ArrowDownToLine size={14} />
                        Export
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<FileClock size={27} />}
              title={
                query
                  ? "No reports match this search"
                  : "Your reporting history starts here"
              }
            >
              {query
                ? "Search by reporting month or accountable owner."
                : "Approve the first monthly review to preserve its numbers, sources, rules, and unresolved items. Future months will compare against it."}
            </EmptyState>
          ))}
        {section === "files" && (
          <>
            {data.access?.money === false ? (
              <p className="tend-quiet">
                Only {data.access.owner ?? "the owner"} can see the connected
                accounts here. They can let you, under Share. What the accounts
                brought in is in the sheet.
              </p>
            ) : (
              <Connections onChanged={onArrived} onCount={setConnected} />
            )}
            <IngestionHistory
              receipts={receipts}
              onRefresh={onRefreshImports}
              live={connected > 0}
            />
            <section className="tend-part" aria-label="Files you brought in">
              <header className="tend-part-head">
                <div>
                  <h2>Files you brought in</h2>
                  <p>Exact copies. Nothing here is ever changed.</p>
                </div>
              </header>
              <ul className="tend-rows">
                {!filteredOriginals.length && (
                  <li>
                    <p>
                      {query
                        ? "No file is called that."
                        : data.fictional !== false && !own
                          ? "The sample uses built-in made-up records. Files you bring in are kept here, unchanged."
                          : "None yet. Every file you bring in is kept here, unchanged."}
                    </p>
                  </li>
                )}
                {filteredOriginals.map((original) => (
                  <li key={original.id}>
                    <div className="tend-row">
                      <span className="tend-row-mark" aria-hidden="true">
                        <Icon name="file" size={16} />
                      </span>
                      <span className="tend-row-text">
                        <b>{original.name}</b>
                        <small>
                          {original.created_at
                            ? `Brought in ${timestamp(original.created_at)}`
                            : "Kept as it arrived"}
                        </small>
                      </span>
                      <span className="tend-row-end">
                        <a
                          className="t-button t-button-small"
                          href={placed(
                            `/api/originals/${encodeURIComponent(original.id)}`,
                          )}
                          aria-label={`Download ${original.name}`}
                        >
                          Download
                        </a>
                        {onDeleteFile && (
                          <Menu
                            label={`More for ${original.name}`}
                            className="t-thread-more"
                            trigger={<Icon name="more" size={16} />}
                            items={[
                              {
                                label: "Delete for good…",
                                icon: "bin",
                                disabled: busy,
                                onSelect: () =>
                                  setGoing({
                                    what: original.name,
                                    says: "The file is deleted from Tend. What was made from it stays. It cannot be undone.",
                                    go: () => onDeleteFile(original.id),
                                  }),
                              },
                            ]}
                          />
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            {(filteredArchives.length > 0 ||
              (archives.length > 0 && query)) && (
              <section className="tend-part" aria-label="Earlier workbooks">
                <header className="tend-part-head">
                  <div>
                    <h2>Earlier workbooks</h2>
                    <p>
                      Kept when another one took their place. Any of them can be
                      opened again.
                    </p>
                  </div>
                </header>
                <ul className="tend-rows">
                  {!filteredArchives.length && (
                    <li>
                      <p>No earlier workbook is called that.</p>
                    </li>
                  )}
                  {filteredArchives.map((archive) => (
                    <li key={archive.id}>
                      <div className="tend-row">
                        <span className="tend-row-mark" aria-hidden="true">
                          <Icon name="archive" size={16} />
                        </span>
                        <span className="tend-row-text">
                          <b>{archive.name}</b>
                          <small>
                            {month(archive.period)}
                            {archive.reports
                              ? `, ${archive.reports} ${archive.reports === 1 ? "report" : "reports"} kept`
                              : ""}
                            {archive.created_at
                              ? ` · Put away ${timestamp(archive.created_at)}`
                              : ""}
                          </small>
                        </span>
                        <span className="tend-row-end">
                          {onOpenArchive && (
                            <button
                              type="button"
                              className="t-button t-button-small"
                              disabled={busy}
                              aria-label={`Look at ${archive.name}`}
                              onClick={() => onOpenArchive(archive.id)}
                            >
                              Look at it
                            </button>
                          )}
                          <a
                            className="t-button t-button-ghost t-button-small t-icon-button"
                            href={placed(
                              `/api/archives/${encodeURIComponent(archive.id)}/export`,
                            )}
                            aria-label={`Export archived workbook ${archive.name}`}
                            title="Download as Excel"
                          >
                            <Icon name="download" size={16} />
                          </a>
                          {onDeleteArchive && (
                            <Menu
                              label={`More for ${archive.name}`}
                              className="t-thread-more"
                              trigger={<Icon name="more" size={16} />}
                              items={[
                                {
                                  label: "Delete for good…",
                                  icon: "bin",
                                  disabled: busy,
                                  onSelect: () =>
                                    setGoing({
                                      what: archive.name,
                                      says: `The saved workbook and every version of it are deleted${archive.reports ? `, and with it the ${archive.reports === 1 ? "month" : `${archive.reports} months`} you approved in it, which ${archive.reports === 1 ? "is" : "are"} kept nowhere else` : ""}. The file it came from is kept until you delete that as well. It cannot be undone.`,
                                      go: () => onDeleteArchive(archive.id),
                                    }),
                                },
                              ]}
                            />
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {going && (
          <ForGood
            what={going.what}
            says={going.says}
            onDelete={going.go}
            onClose={() => setGoing(null)}
          />
        )}
        {section === "activity" && (
          <div className="tv-activity-list">
            {activity.length ? (
              <>
                {activity.slice(0, activityLimit).map((item) => (
                  <article className="tv-activity-item" key={item.id}>
                    <span
                      className={`tv-activity-avatar${faceFor(item, agents) || (item.by && item.actor !== "You") ? " is-agent" : ""}`}
                      aria-hidden="true"
                    >
                      {faceFor(item, agents) ? (
                        <AgentFace {...faceFor(item, agents)} size={26} />
                      ) : item.actor === "You" ? (
                        me
                      ) : item.by ? (
                        <PersonFace name={item.actor} size={26} />
                      ) : (
                        item.actor.slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <div>
                      <p>
                        <strong>{item.actor}</strong> {told(item.action)}
                      </p>
                      <time dateTime={item.at}>{timestamp(item.at)}</time>
                      {item.sources.length > 0 && (
                        <div className="tv-inline-sources">
                          {item.sources.map((source) => (
                            <SourceButton
                              key={source}
                              address={source}
                              onInspect={onInspect}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
                {activity.length > activityLimit && (
                  <button
                    type="button"
                    className="tv-button tv-show-more"
                    onClick={() => setActivityLimit((n) => n + 25)}
                  >
                    Show 25 more events
                  </button>
                )}
              </>
            ) : (
              <EmptyState
                icon={<Clock3 size={25} />}
                title={
                  query ? "No matching activity" : "No recorded activity yet"
                }
              >
                {query
                  ? "Try a different action, source, or person."
                  : "Imports, confirmed rules, agent work, corrections, and approvals will be recorded here when they happen."}
              </EmptyState>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
