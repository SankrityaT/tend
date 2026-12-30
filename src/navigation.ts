import type { CardWant } from "./chat/wants";
import type { WorkspaceView } from "./types";
export type WorkspaceRoute = {
  view: WorkspaceView;
  project?: string;
  report?: string;
  independent?: boolean;
  filter?: "ready" | "exceptions" | "duplicates" | "questions";
  tab?: "reports" | "activity";
  /** Something to bring into the conversation on arriving there. It is done
   *  once and is not part of the address. */
  card?: CardWant;
  /** Which dashboard, on the dashboard view. */
  dashboard?: string;
};
const views = new Set([
  "home",
  "sheet",
  "overview",
  "review",
  "history",
  "dashboard",
]);
/** These were pages once, and there are links to them: in bookmarks, in what
 *  the server says is worth doing. Each now stands in the conversation. */
function cardAt(path: string, params: URLSearchParams): CardWant | undefined {
  const period = params.get("period") ?? "";
  if (path === "month")
    return {
      kind: "month",
      ...(/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? { period } : {}),
    };
  if (
    path === "money" ||
    path === "agents" ||
    path === "memory" ||
    path === "settings"
  )
    return { kind: path };
  if (path !== "history") return undefined;
  if (params.get("tab") === "sources") return { kind: "accounts" };
  // Only a cost report has a history that is a page: its approved months.
  return params.get("workbook") === "imported"
    ? { kind: "versions" }
    : undefined;
}
export function parseRoute(hash: string): WorkspaceRoute {
  const [path, query = ""] = hash.replace(/^#/, "").split("?"),
    params = new URLSearchParams(query);
  const card = cardAt(path, params);
  const view = card
    ? "home"
    : views.has(path)
      ? (path as WorkspaceView)
      : path === "exceptions"
        ? "review"
        : "home";
  const project = params.get("project") ?? undefined,
    report = params.get("report") ?? undefined,
    filter = params.get("filter");
  return {
    view,
    project,
    report,
    independent: params.get("workbook") === "imported",
    filter:
      path === "exceptions"
        ? "exceptions"
        : filter &&
            ["ready", "exceptions", "duplicates", "questions"].includes(filter)
          ? (filter as WorkspaceRoute["filter"])
          : undefined,
    tab:
      !card && ["reports", "activity"].includes(params.get("tab") ?? "")
        ? (params.get("tab") as WorkspaceRoute["tab"])
        : undefined,
    ...(card ? { card } : {}),
    ...(/^[0-9a-f-]{36}$/.test(params.get("id") ?? "")
      ? { dashboard: params.get("id")! }
      : {}),
  };
}
export function routeHash(route: WorkspaceRoute) {
  const p = new URLSearchParams();
  if (route.project) p.set("project", route.project);
  if (route.report) p.set("report", route.report);
  if (route.independent) p.set("workbook", "imported");
  if (route.filter) p.set("filter", route.filter);
  if (route.tab) p.set("tab", route.tab);
  if (route.view === "dashboard" && route.dashboard)
    p.set("id", route.dashboard);
  return "#" + route.view + (p.size ? "?" + p.toString() : "");
}
