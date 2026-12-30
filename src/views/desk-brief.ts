import type { Report } from "../../server/domain";
import { agentOptions } from "../agents";
import {
  evaluateRules,
  isStale,
  memoryAbout,
  memoryInScope,
} from "../../server/memory";
import type { AgentRun, WorkspaceData } from "../types";
import { money, month } from "../api";

/**
 * What the desk says about a workspace: the brief (a headline and a line
 * under it), the cost position, what the owner told the agents and what it
 * finds in today's numbers, and the next steps in order. Derived from saved
 * state, recorded runs and memory; the desk and the conversation both show
 * it.
 */
export type ReviewFilter = "ready" | "exceptions" | "duplicates" | "questions";

export type Step = {
  id: string;
  title: string;
  detail: string;
  action: string;
  onClick: () => void;
};

export function ago(iso: string | undefined | null, now = Date.now()): string {
  if (!iso) return "";
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export type BriefInput = {
  data: WorkspaceData;
  projectId: string;
  independent: boolean;
  report?: Report | null;
  run: AgentRun | null;
  running: boolean;
  starting: boolean;
  pendingProposals: number;
  mapping: {
    sheet: string;
    missing: number;
    costLike: boolean;
    sheets: number;
    findings: number;
    name: string;
  } | null;
  firstRun: boolean;
  onReview: (filter: ReviewFilter) => void;
  onChanges: () => void;
  onSetup: () => void;
  onConfirmMeanings: () => void;
  onStartWorkbook: () => void;
  onAddRecords: () => void;
};

export function deskBrief({
  data,
  projectId,
  independent,
  report,
  run,
  running,
  starting,
  pendingProposals,
  mapping,
  firstRun,
  onReview,
  onChanges,
  onSetup,
  onConfirmMeanings,
  onStartWorkbook,
  onAddRecords,
}: BriefInput) {
  const project = data.projects.find((p) => p.id === projectId);
  const period = report?.period ?? data.period;
  const metric = (report?.metrics ?? data.metrics).find(
    (m) => m.project === projectId,
  );
  const ready = independent
    ? 0
    : data.review.accepted.filter((r) => r.project === projectId).length;
  const openExceptions = independent
    ? []
    : data.review.exceptions.filter(
        (e) => e.status === "open" && e.record.project === projectId,
      );
  const exceptions = openExceptions.length;
  const duplicates = independent
    ? 0
    : data.review.duplicates.filter((r) => r.project === projectId).length;
  const questions = independent
    ? 0
    : (data.questions ?? []).filter(
        (q) => q.status === "open" && (q.workbook ?? "project") === "project",
      ).length;
  const overBudget =
    metric && metric.budget > 0
      ? (metric.forecast - metric.budget) / metric.budget
      : null;
  const agentActivity = data.activity
    .filter((entry) => !entry.by && entry.actor !== "You")
    .slice(0, 3);
  const lastFinRun =
    run && (run.agent_id ?? "fin") !== "reconcile" ? run : null;
  const finCells = lastFinRun
    ? new Set(
        lastFinRun.events
          .filter(
            (event) =>
              event.status === "completed" &&
              ["read_range", "trace_dependencies"].includes(event.name),
          )
          .flatMap((event) => event.sources),
      ).size
    : 0;
  const configured = data.provider.configured;
  const options = agentOptions(data);
  const fin = options.find((option) => option.value === "fin")?.def;
  const finName = fin?.name ?? "Fin";
  const others = options.filter((option) => option.value !== "fin");

  // ------------------------------------------------------------ memory
  const memoryOff = !!data.memoryOff;
  const memory = memoryOff
    ? []
    : memoryInScope(
        data.memory,
        data.youMemory,
        independent ? "imported" : "project",
      ).filter((item) => item.status !== "dismissed");
  const suggestions = memory.filter((item) => item.status === "suggested");
  const confirmed = memory.filter((item) => item.status === "confirmed");
  const stale = confirmed.filter((item) => isStale(item));
  const fresh = confirmed.filter((item) => !isStale(item));
  const heldVendors = new Set(
    openExceptions.map((e) => e.record.vendor.toLowerCase()),
  );
  // The one memory worth saying out loud today: something about a vendor
  // that is held right now, the owner's words first.
  const recalled = memoryAbout({ memory }, [...heldVendors])[0] ?? null;
  // The owner's standing requests, applied to today's numbers.
  const findings =
    independent || report
      ? []
      : evaluateRules(memory, {
          period: data.period,
          metrics: data.metrics
            .filter((metric) => metric.project === projectId)
            .map((metric) => ({
              project: metric.project,
              name:
                data.projects.find((p) => p.id === metric.project)?.name ??
                metric.project,
              budget: metric.budget,
              forecast: metric.forecast,
              outstanding: metric.outstanding,
            })),
          records: [...data.records, ...data.pending].map((record) => ({
            vendor: record.vendor,
            kind: record.kind,
            period: record.period,
          })),
        });

  // ------------------------------------------------------------ the brief
  let eyebrow: string;
  let headline: string;
  let summary: string;
  if (firstRun) {
    eyebrow = `${finName} · new workbook`;
    headline = "This workbook is empty. Tell me what it should keep track of.";
    summary =
      "Describe it in a sentence, pick a starter structure, or bring a file. I write nothing until you approve it.";
  } else if (independent && mapping && !mapping.costLike) {
    // Read in its own terms: no business assumed.
    eyebrow = `${finName} · imported workbook`;
    headline = mapping.findings
      ? `I read “${mapping.name}”. ${mapping.findings === 1 ? "One thing looks" : `${mapping.findings} things look`} worth checking.`
      : `I read “${mapping.name}”. Nothing looks off.`;
    summary = `${plural(mapping.sheets, "sheet")}, checked for totals that skip rows, formulas that break their column's pattern, and numbers typed over formulas. Nothing changes unless you approve it.`;
  } else if (independent && mapping) {
    eyebrow = `${finName} · imported workbook`;
    headline = mapping.missing
      ? `I read part of “${mapping.sheet}” as a project-cost sheet.`
      : `I read “${mapping.sheet}” as a project-cost sheet.`;
    summary = mapping.missing
      ? `${plural(mapping.missing, "meaning")} I could not find. Confirm the columns and I start checking the numbers every month.`
      : "Confirm the meanings and I start checking the numbers. Nothing is written until you do.";
  } else if (independent) {
    eyebrow = `${finName} · imported workbook`;
    headline = "I have this workbook open and unmapped.";
    summary =
      "Confirm what its columns mean and I can check it like a project-cost sheet.";
  } else if (report) {
    eyebrow = `${finName} · preserved`;
    headline = `${month(report.period)} is preserved.`;
    summary =
      "This snapshot does not change. Current questions and changes stay in the working workbook.";
  } else {
    const waiting = ready + exceptions + duplicates + questions;
    eyebrow = `${finName} · ${lastFinRun?.finished_at ? `checked ${ago(lastFinRun.finished_at)}` : running || starting ? "checking now" : "not checked yet"}`;
    headline =
      waiting === 0
        ? `${month(period)}: nothing is waiting for you.`
        : ready > 0
          ? `${month(period)}: ${plural(ready, "change")} waiting for your approval.`
          : `${month(period)}: ${plural(waiting, "item")} need you.`;
    const position =
      metric && overBudget !== null
        ? `Forecast ${money(metric.forecast)} against ${money(metric.budget)} approved, ${Math.abs(overBudget * 100).toFixed(1)}% ${overBudget > 0 ? "over" : "under"}.`
        : "";
    summary =
      (exceptions
        ? `${plural(exceptions, "record")} held out of the totals. `
        : "The saved numbers add up. ") + position;
  }

  // ------------------------------------------------------------ the work
  const steps: Step[] = [];
  if (firstRun)
    steps.push({
      id: "start",
      title: "Start this workbook",
      detail: "Four starters, a sentence, or a file you already use.",
      action: "Choose",
      onClick: onStartWorkbook,
    });
  if (independent && !firstRun && mapping && !mapping.costLike)
    steps.push({
      id: "reading",
      title: mapping.findings
        ? `See what ${finName} found`
        : `See how ${finName} read it`,
      detail: mapping.findings
        ? `${plural(mapping.findings, "thing")} worth checking, each with the cells it is about.`
        : "Its sheets, headings, totals and links, in the workbook's own words.",
      action: "Open",
      onClick: onConfirmMeanings,
    });
  else if (independent && !firstRun)
    steps.push({
      id: "meanings",
      title: "Confirm workbook meanings",
      detail: mapping
        ? `${finName}'s reading is ready to confirm or correct.`
        : "Map the columns so the numbers can be checked.",
      action: "Open",
      onClick: onConfirmMeanings,
    });
  if (!independent && !report) {
    if (!data.rules.confirmed)
      steps.push({
        id: "responsibility",
        title: "Name the accountable human",
        detail: "Approvals need a named owner before anything is preserved.",
        action: "Set up",
        onClick: onSetup,
      });
    if (ready)
      steps.push({
        id: "ready",
        title: `Approve ${plural(ready, "change")}`,
        detail: "Source amounts matched and ready for your decision.",
        action: "Review",
        onClick: () => onReview("ready"),
      });
    if (exceptions)
      steps.push({
        id: "exceptions",
        title: plural(exceptions, "held record"),
        detail: "Excluded from the totals until you resolve them.",
        action: "Open",
        onClick: () => onReview("exceptions"),
      });
    if (duplicates)
      steps.push({
        id: "duplicates",
        title: plural(duplicates, "possible duplicate"),
        detail: "Same source seen twice; nothing counted twice yet.",
        action: "Open",
        onClick: () => onReview("duplicates"),
      });
    if (questions)
      steps.push({
        id: "questions",
        title: plural(questions, "open question"),
        detail: `${finName} could not settle these from the workbook.`,
        action: "Answer",
        onClick: () => onReview("questions"),
      });
    if (pendingProposals)
      steps.push({
        id: "proposals",
        title: `${plural(pendingProposals, "proposal")} to decide`,
        detail: "Vendor mappings, formula patches or record matches.",
        action: "Open thread",
        onClick: onChanges,
      });
    if (!steps.length)
      steps.push({
        id: "records",
        title: "Add this month's records",
        detail: "Bring the next CSV or invoices and I stage the changes.",
        action: "Add records",
        onClick: onAddRecords,
      });
  }
  return {
    project,
    period,
    metric,
    ready,
    openExceptions,
    exceptions,
    duplicates,
    questions,
    overBudget,
    agentActivity,
    lastFinRun,
    finCells,
    configured,
    options,
    fin,
    finName,
    others,
    memoryOff,
    memory,
    suggestions,
    confirmed,
    stale,
    fresh,
    heldVendors,
    recalled,
    findings,
    eyebrow,
    headline,
    summary,
    steps,
  };
}
