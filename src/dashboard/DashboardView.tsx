import type { Model } from "@ironcalc/wasm";
import { ArrowUpRight } from "lucide-react";
import { Icon } from "../ui/Icon";
import type { Dashboard, DashboardChart } from "../../server/dashboard-spec";
import { agentDef, agentLabel } from "../agents";
import type { WorkspaceData } from "../types";
import { AgentFace } from "../ui/AgentAvatar";
import {
  Bars,
  Columns,
  Donut,
  Gauge,
  Heatmap,
  Kpi,
  Lines,
  Ranked,
  Stacked,
  Table,
} from "./charts";
import { PALETTE, chartData } from "./data";
import "./dashboard.css";

/** One chart, drawn from the workbook as it is now. */
export function ChartBody({
  model,
  chart,
  palette,
}: {
  model: Model;
  chart: DashboardChart;
  palette: Dashboard["palette"];
}) {
  const data = chartData(model, chart);
  const tone = PALETTE[palette] ?? PALETTE.ember;
  const props = { chart, data, colors: tone.colors, deep: tone.deep };
  switch (chart.kind) {
    case "kpi":
      return <Kpi {...props} />;
    case "ranked":
      return <Ranked {...props} />;
    case "gauge":
      return <Gauge {...props} />;
    case "column":
      return <Columns {...props} />;
    case "stacked":
      return <Stacked {...props} />;
    case "heatmap":
      return <Heatmap {...props} />;
    case "bar":
      return <Bars {...props} />;
    case "line":
      return <Lines {...props} area={false} />;
    case "area":
      return <Lines {...props} area />;
    case "donut":
      return <Donut {...props} />;
    default:
      return <Table {...props} />;
  }
}

function ChartCard({
  model,
  chart,
  palette,
  onSource,
}: {
  model: Model;
  chart: DashboardChart;
  palette: Dashboard["palette"];
  onSource: (range: string) => void;
}) {
  return (
    <figure className={`dash-card is-${chart.kind} is-${chart.width}`}>
      <header>
        <h3>{chart.title}</h3>
        {chart.note && <p>{chart.note}</p>}
      </header>
      <ChartBody model={model} chart={chart} palette={palette} />
      <figcaption>
        <span>Live from</span>
        {chart.query?.sheet ? (
          <button
            type="button"
            onClick={() => onSource(`${chart.query!.sheet}!A1`)}
          >
            {`${chart.query.fn} of ${chart.query.measure}${chart.query.group_by ? ` by ${chart.query.group_by}${chart.query.by_month ? " (month)" : ""}` : ""}, ${chart.query.sheet}`}
          </button>
        ) : (
          chart.series.map((s) => (
            <button
              key={s.range}
              type="button"
              onClick={() => onSource(s.range)}
            >
              {s.range}
            </button>
          ))
        )}
      </figcaption>
    </figure>
  );
}

/**
 * A dashboard an agent built from the owner's description. It holds no
 * figures of its own: every chart reads its cells as they are now, so it
 * stays current as the workbook changes.
 */
export function DashboardView({
  data,
  model,
  dashboard,
  workbookName,
  onOpenRange,
  onAsk,
}: {
  data: WorkspaceData;
  model: Model | null;
  dashboard: Dashboard | undefined;
  /** What the workbook it reads is called today. */
  workbookName: string;
  onOpenRange: (range: string) => void;
  onAsk: (agent: string) => void;
}) {
  if (!dashboard)
    return (
      <section className="dash-page" aria-label="Dashboard">
        <div className="dash-inner">
          <header className="tend-page-head">
            <h1>This dashboard is no longer here</h1>
            <p>Ask for a new one: say what you want to see, in your words.</p>
          </header>
          <button
            type="button"
            className="t-button t-button-primary dash-again"
            onClick={() => onAsk("dashboards")}
          >
            Ask for a dashboard
          </button>
        </div>
      </section>
    );
  const def = agentDef(data, dashboard.agentId);
  return (
    <section className="dash-page" aria-labelledby="dash-title">
      <div className="dash-inner">
        <header className="tend-page-head is-split">
          <div>
            <h1 id="dash-title">{dashboard.title}</h1>
            {dashboard.subtitle && <p>{dashboard.subtitle}</p>}
          </div>
          <div className="dash-actions">
            <button
              type="button"
              className="t-button"
              onClick={() => window.print()}
            >
              <Icon name="print" size={16} />
              Print
            </button>
            <button
              type="button"
              className="t-button t-button-primary"
              onClick={() => onAsk(dashboard.agentId)}
            >
              Ask {agentLabel(data, dashboard.agentId)} to change it
            </button>
          </div>
        </header>
        <p className="dash-live">
          {def && <AgentFace def={def} size={20} />}
          <span>
            Made by {agentLabel(data, dashboard.agentId)}, live from{" "}
            <button type="button" onClick={() => onOpenRange("")}>
              {workbookName}
            </button>
            . It changes as the figures do.
          </span>
        </p>
        {model ? (
          <div className="dash-grid">
            {dashboard.charts.map((chart, i) => (
              <ChartCard
                key={i}
                model={model}
                chart={chart}
                palette={dashboard.palette}
                onSource={onOpenRange}
              />
            ))}
          </div>
        ) : (
          <p className="tend-quiet">Opening the workbook…</p>
        )}
      </div>
    </section>
  );
}

/** A dashboard in the conversation: its name, a glimpse, and a way in. */
export function DashboardCard({
  model,
  dashboard,
  workbookName,
  onOpen,
}: {
  model: Model | null;
  dashboard: Dashboard;
  workbookName: string;
  onOpen: () => void;
}) {
  const glimpse = dashboard.charts
    .filter((chart) => chart.kind !== "table")
    .slice(0, 3);
  return (
    <button type="button" className="dash-inline" onClick={onOpen}>
      <span className="dash-inline-head">
        <span>
          <strong>{dashboard.title}</strong>
          <small>
            {dashboard.charts.length}{" "}
            {dashboard.charts.length === 1 ? "chart" : "charts"}, live from{" "}
            {workbookName}
          </small>
        </span>
        <span className="dash-inline-go">
          Open dashboard
          <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </span>
      {model && (
        <span className="dash-inline-glimpse" aria-hidden="true">
          {glimpse.map((chart, i) => (
            <span key={i} className={`dash-inline-chart is-${chart.kind}`}>
              <small>{chart.title}</small>
              <ChartBody
                model={model}
                chart={chart}
                palette={dashboard.palette}
              />
            </span>
          ))}
        </span>
      )}
    </button>
  );
}
