import type { Report } from "../../server/domain";
import type { ScopedAnswer, WorkspaceData } from "../types";

/** Presentation only. Historical context comes exclusively from the saved
 * report; an unbound workbook must not inherit the project's business rules. */
export function finScope(
  data: WorkspaceData,
  projectId: string,
  independent: boolean,
  report?: Report | null,
) {
  const snapshot = !independent && report ? report : null;
  const project = data.projects.find((item) => item.id === projectId);
  const knownProjects = new Set(
    snapshot
      ? snapshot.metrics.map((item) => item.project)
      : data.projects.map((item) => item.id),
  );
  const rules = snapshot?.rules ?? data.rules;
  return {
    snapshot,
    name: independent
      ? (data.importedName ?? "Independent workbook")
      : snapshot
        ? "Project " + projectId
        : (project?.name ?? projectId),
    period: independent ? null : (snapshot?.period ?? data.period),
    revision: snapshot?.revision ?? data.revision,
    owner:
      independent || !rules.confirmed
        ? "Not confirmed"
        : (snapshot?.owner ?? rules.owner),
    confirmed: !independent && rules.confirmed,
    mappings: independent
      ? []
      : Object.entries(rules.mappings).sort(([a], [b]) => a.localeCompare(b)),
    ready: independent
      ? []
      : (snapshot?.sourceRecords ?? data.review.accepted).filter(
          (record) => record.project === projectId,
        ),
    exceptions: independent
      ? []
      : (snapshot?.excludedRecords ?? data.review.exceptions).filter(
          (item) =>
            (snapshot || item.status === "open") &&
            (item.record.project === projectId ||
              !knownProjects.has(item.record.project)),
        ),
    questions: snapshot
      ? []
      : (data.questions ?? []).filter(
          (item) =>
            item.status === "open" &&
            (independent
              ? item.workbook === "imported"
              : item.workbook !== "imported"),
        ),
    lastApproved: independent
      ? undefined
      : data.reports
          .filter(
            (item) =>
              item.period < (snapshot?.period ?? data.period) &&
              item.metrics.some((metric) => metric.project === projectId),
          )
          .sort(
            (a, b) =>
              b.period.localeCompare(a.period) || b.at.localeCompare(a.at),
          )[0],
    lastImport: independent
      ? data.importedAt
      : snapshot
        ? snapshot.lastImportAt
        : data.lastImportAt,
  };
}

export function currentFinAnswer(
  answer: ScopedAnswer | null,
  revision: number,
  independent: boolean,
  snapshotRequested: boolean,
) {
  return !snapshotRequested &&
    answer &&
    answer.scopeRevision === revision &&
    answer.scopeReportId === null &&
    (answer.scopeWorkbook ?? "project") ===
      (independent ? "imported" : "project")
    ? answer
    : null;
}
