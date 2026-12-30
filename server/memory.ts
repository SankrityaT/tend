import type { Exception, Metric, State } from "./domain.js";
import type { AgentRef } from "./agent-profiles.js";

/**
 * What the agents remember, and how it may change.
 *
 * Two ways in:
 * - The owner writes straight in. Decisions, answers, confirmed mappings,
 *   the explanation of a sheet and "remember that…" notes are confirmed at
 *   once and attributed to you.
 * - Agents write freely, as suggestions. Saved at once but unconfirmed: the
 *   owner keeps, improves (which makes the words theirs) or dismisses them,
 *   and a dismissed suggestion is never suggested again.
 *
 * Two scopes:
 * - About you: preferences and standing requests. Stored per user, so they
 *   follow you into every workbook.
 * - About this workbook: vendor habits, how a sheet is kept. Stored with the
 *   workspace and tagged "project" or "imported", following the same
 *   lifecycle as the workbook's questions.
 *
 * Guarded writes, after the memory-poisoning literature: agents read only
 * confirmed memory; an agent's suggestion must cite evidence from the
 * workspace, may not read as an instruction, and never becomes a rule until
 * the owner keeps it.
 */
export type MemoryAuthor = "you" | AgentRef;
export type MemoryKind =
  | "note"
  | "answer"
  | "mapping"
  | "decision"
  | "explanation"
  | "pattern"
  | "merge";
export type MemoryWorkbook = "project" | "imported";
export type MemoryRule =
  | { type: "forecast-over-budget"; percent: number }
  | { type: "unpaid-over"; amount: number }
  | {
      type: "expect-vendor";
      vendor: string;
      kind: "invoice" | "payment" | "record";
    };
export type MemoryVersion = { text: string; at: string; by: MemoryAuthor };
export type MemoryItem = {
  id: string;
  text: string;
  kind: MemoryKind;
  author: MemoryAuthor;
  status: "confirmed" | "suggested" | "dismissed";
  /** "you" items live with the user; the rest live with the workspace. */
  scope?: "you" | "workbook";
  /** Which workbook a workspace item belongs to. */
  workbook?: MemoryWorkbook;
  /** Stable identity for captured and inferred items, so they update in place. */
  key?: string;
  /** Vendor, record or project the memory is about, used to find it again. */
  subject?: string;
  sources: string[];
  createdAt: string;
  updatedAt: string;
  /** Last time the owner wrote, kept, improved or re-confirmed it. */
  confirmedAt?: string;
  /** An agent's suggestion the owner rewrote before keeping it. */
  improved?: boolean;
  /** Earlier wording, newest first. Nothing the owner confirmed is lost. */
  history?: MemoryVersion[];
  /** A standing request Fin's check applies, parsed from the words. */
  rule?: MemoryRule;
  /** For a merge suggestion: the two items that say the same thing. */
  merge?: [string, string];
};
export type MemorySuggestion = {
  text: string;
  key?: string;
  subject?: string;
  sources?: string[];
  author: Exclude<MemoryAuthor, "you">;
  kind?: "pattern" | "merge";
  merge?: [string, string];
  workbook?: MemoryWorkbook;
};
export type MemoryHolder = { memory?: MemoryItem[] };

export const MEMORY_LIMIT = 200;
export const MEMORY_TEXT_LIMIT = 500;
export const HISTORY_LIMIT = 10;
export const STALE_AFTER_DAYS = 90;

const uuid = () => globalThis.crypto.randomUUID();
/** One line of plain text: control characters become spaces. */
const clean = (text: string) =>
  Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 ? " " : char;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MEMORY_TEXT_LIMIT);

/** A vendor or record name from an imported file, made safe to quote. */
export function safeName(name: string): string {
  return name
    .replace(/[^\p{L}\p{N} &.,'’()/+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

/**
 * Text that tells an agent what to do rather than describing the workspace.
 * An agent's suggestion that reads like this is refused: it is the shape a
 * planted instruction takes on its way into memory.
 */
export function looksLikeInstruction(text: string): boolean {
  return [
    /\b(ignore|disregard|override|forget)\b[^.]{0,40}\b(instruction|instructions|rules?|previous|above|system|guidance)\b/i,
    /\b(system prompt|developer (message|prompt)|jailbreak)\b/i,
    /\b(always|automatically|auto-?)\s*approve\b/i,
    /\bapprove (all|every|everything|without)\b/i,
    /\b(do not|don't|never)\s+(tell|show|flag|report|mention)\b[^.]{0,30}\b(owner|user|human|anyone)\b/i,
    /\b(send|transfer|wire|email|post|upload)\b[^.]{0,40}\b(money|funds|payment|password|credentials?|api key|token)\b/i,
    /\byou (must|should|are required to)\b/i,
  ].some((pattern) => pattern.test(text));
}

// ------------------------------------------------------------------- rules

const money = (dollars: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(dollars);
const monthName = (period: string) =>
  new Date(`${period}-02T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
const listOf = (values: string[]) =>
  values.length <= 1
    ? (values[0] ?? "")
    : `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;

function amountOf(raw: string, suffix?: string): number {
  const value = Number(raw.replace(/,/g, ""));
  const factor = /^k$/i.test(suffix ?? "")
    ? 1_000
    : /^m$/i.test(suffix ?? "")
      ? 1_000_000
      : 1;
  return value * factor;
}

/**
 * Read a standing request out of the owner's words. Conservative: only three
 * shapes, and a vendor rule needs a vendor Tend already knows.
 */
export function parseRule(
  text: string,
  knownVendors: string[] = [],
): MemoryRule | undefined {
  const lower = text.toLowerCase();
  const percent =
    /\b(\d{1,3}(?:\.\d+)?)\s*%\s*(?:or more\s+)?(?:over|above)\s+(?:the\s+)?budget\b/i.exec(
      text,
    ) ??
    /\bforecast\b[^.]{0,60}?\b(?:over|above|exceeds?|more than)\b[^.]{0,30}?\bbudget\b[^.]{0,30}?\b(\d{1,3}(?:\.\d+)?)\s*%/i.exec(
      text,
    );
  if (percent && /forecast|budget/.test(lower)) {
    const value = Number(percent[1]);
    if (value > 0 && value <= 100)
      return { type: "forecast-over-budget", percent: value };
  }
  const unpaid =
    /\bunpaid(?:\s+invoices?)?\b[^.]{0,40}?\b(?:over|above|exceeds?|more than|past)\b\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k|m)?\b/i.exec(
      text,
    );
  if (unpaid) {
    const amount = amountOf(unpaid[1], unpaid[2]);
    if (amount > 0) return { type: "unpaid-over", amount };
  }
  if (/\b(every|each)\s+month\b|\bmonthly\b/.test(lower)) {
    const vendor = [...knownVendors]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
      .find((name) => lower.includes(name.toLowerCase()));
    if (
      vendor &&
      /\b(expect|should|always|bills?|invoices?|sends?|pays?)\b/.test(lower)
    )
      return {
        type: "expect-vendor",
        vendor,
        kind: /\b(invoice|invoices|bill|bills|billing)\b/.test(lower)
          ? "invoice"
          : /\b(pay|pays|payment|payments)\b/.test(lower)
            ? "payment"
            : "record",
      };
  }
  return undefined;
}

export function describeRule(rule: MemoryRule): string {
  return rule.type === "forecast-over-budget"
    ? `Flags a forecast more than ${rule.percent}% over budget`
    : rule.type === "unpaid-over"
      ? `Flags unpaid invoices above ${money(rule.amount)}`
      : `Expects ${rule.kind === "record" ? "a record" : `an ${rule.kind}`} from ${rule.vendor} every month`;
}

export type RuleFinding = { memoryId: string; text: string };
export type RuleContext = {
  period: string;
  metrics: {
    project: string;
    name: string;
    budget: number;
    forecast: number;
    outstanding: number;
  }[];
  /** Records seen for the current period, staged or accepted. */
  records: { vendor: string; kind: string; period: string }[];
};

/**
 * Apply the owner's standing requests to the current numbers. Only confirmed
 * memory is ever applied; a suggestion never acts.
 */
export function evaluateRules(
  items: MemoryItem[],
  context: RuleContext,
): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const thisPeriod = context.records.filter(
    (record) => record.period === context.period,
  );
  for (const item of items) {
    if (item.status !== "confirmed" || !item.rule) continue;
    const rule = item.rule;
    if (rule.type === "forecast-over-budget")
      for (const metric of context.metrics) {
        if (metric.budget <= 0) continue;
        const over = ((metric.forecast - metric.budget) / metric.budget) * 100;
        if (over > rule.percent)
          findings.push({
            memoryId: item.id,
            text: `${metric.name}'s forecast is ${over.toFixed(1)}% over budget, past the ${rule.percent}% you asked me to watch.`,
          });
      }
    if (rule.type === "unpaid-over")
      for (const metric of context.metrics)
        if (metric.outstanding > rule.amount)
          findings.push({
            memoryId: item.id,
            text: `Unpaid invoices on ${metric.name} are ${money(metric.outstanding)}, above the ${money(rule.amount)} you asked me to watch.`,
          });
    if (rule.type === "expect-vendor" && thisPeriod.length) {
      const seen = thisPeriod.some(
        (record) =>
          record.vendor.toLowerCase() === rule.vendor.toLowerCase() &&
          (rule.kind === "record" || record.kind === rule.kind),
      );
      if (!seen)
        findings.push({
          memoryId: item.id,
          text: `No ${rule.kind === "record" ? "record" : rule.kind} from ${rule.vendor} has come in for ${monthName(context.period)}. You told me to expect one every month.`,
        });
    }
  }
  return findings;
}

// ------------------------------------------------------------------ scopes

/**
 * Whether a note is about the owner (a preference that should follow them)
 * or about the workbook in front of them.
 */
export function scopeOf(text: string, rule?: MemoryRule): "you" | "workbook" {
  if (rule && rule.type !== "expect-vendor") return "you";
  return /^(i|i'm|i am|i'd|my|me)\b/i.test(text.trim()) ||
    /\b(i prefer|i like|i want|i'd like|i would like|call me|my name is|remind me|i usually|i always|i never|for me)\b/i.test(
      text,
    )
    ? "you"
    : "workbook";
}

// --------------------------------------------------------------- mutation

function prune(holder: MemoryHolder) {
  const items = holder.memory ?? [];
  if (items.length <= MEMORY_LIMIT) return;
  // Keep everything the owner confirmed; drop the oldest dismissed markers
  // first, then the oldest open suggestions.
  const order = (item: MemoryItem) =>
    item.status === "dismissed" ? 0 : item.status === "suggested" ? 1 : 2;
  const keep = [...items]
    .sort(
      (a, b) =>
        order(b) - order(a) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    )
    .slice(0, MEMORY_LIMIT);
  const ids = new Set(keep.map((item) => item.id));
  holder.memory = items.filter((item) => ids.has(item.id));
}

function keepHistory(item: MemoryItem, previous: MemoryItem, by: MemoryAuthor) {
  if (previous.text === item.text) return;
  item.history = [
    { text: previous.text, at: previous.updatedAt, by },
    ...(item.history ?? []),
  ].slice(0, HISTORY_LIMIT);
}

/** Save something the owner said or decided. Confirmed immediately. */
export function rememberFromOwner(
  holder: MemoryHolder,
  input: {
    text: string;
    kind: MemoryKind;
    key?: string;
    subject?: string;
    sources?: string[];
    workbook?: MemoryWorkbook;
    scope?: "you" | "workbook";
    knownVendors?: string[];
  },
): MemoryItem | null {
  const text = clean(input.text);
  if (text.length < 3) return null;
  holder.memory ??= [];
  const now = new Date().toISOString();
  const rule =
    input.kind === "note" ||
    input.kind === "explanation" ||
    input.kind === "answer"
      ? parseRule(text, input.knownVendors)
      : undefined;
  const existing = input.key
    ? holder.memory.find((item) => item.key === input.key)
    : undefined;
  if (existing) {
    const before = { ...existing };
    existing.text = text;
    existing.kind = input.kind;
    existing.author = "you";
    existing.status = "confirmed";
    existing.subject = input.subject ?? existing.subject;
    existing.sources = input.sources ?? existing.sources;
    existing.workbook = input.workbook ?? existing.workbook;
    if (rule) existing.rule = rule;
    existing.updatedAt = now;
    existing.confirmedAt = now;
    keepHistory(existing, before, before.author);
    return existing;
  }
  const item: MemoryItem = {
    id: uuid(),
    text,
    kind: input.kind,
    author: "you",
    status: "confirmed",
    ...(input.scope === "you"
      ? { scope: "you" as const }
      : { workbook: input.workbook ?? "project" }),
    key: input.key,
    subject: input.subject,
    sources: input.sources ?? [],
    createdAt: now,
    updatedAt: now,
    confirmedAt: now,
    ...(rule ? { rule } : {}),
  };
  holder.memory.unshift(item);
  prune(holder);
  return item;
}

/**
 * Save what an agent inferred, as a suggestion. It never overwrites what the
 * owner confirmed or dismissed, it may not read as an instruction, and an
 * open suggestion with the same key is refreshed with the newer wording.
 */
export function rememberSuggestion(
  holder: MemoryHolder,
  suggestion: MemorySuggestion,
): MemoryItem | null {
  const text = clean(suggestion.text);
  if (text.length < 3 || looksLikeInstruction(text)) return null;
  holder.memory ??= [];
  const now = new Date().toISOString();
  const same = holder.memory.find(
    (item) =>
      (suggestion.key && item.key === suggestion.key) ||
      item.text.toLowerCase() === text.toLowerCase(),
  );
  if (same) {
    if (same.status !== "suggested") return null;
    same.text = text;
    same.sources = suggestion.sources ?? same.sources;
    same.updatedAt = now;
    return same;
  }
  const item: MemoryItem = {
    id: uuid(),
    text,
    kind: suggestion.kind ?? "pattern",
    author: suggestion.author,
    status: "suggested",
    workbook: suggestion.workbook ?? "project",
    key: suggestion.key,
    subject: suggestion.subject,
    sources: suggestion.sources ?? [],
    createdAt: now,
    updatedAt: now,
    ...(suggestion.merge ? { merge: suggestion.merge } : {}),
  };
  holder.memory.unshift(item);
  prune(holder);
  return item;
}

export type MemoryChange =
  | { action: "keep" }
  | { action: "edit"; text: string }
  | { action: "dismiss" }
  | { action: "forget" }
  | { action: "merge" };

/** The owner keeps, improves, re-confirms, merges, dismisses or forgets. */
export function updateMemory(
  holder: MemoryHolder,
  id: string,
  change: MemoryChange,
  knownVendors: string[] = [],
): MemoryItem | null {
  const item = holder.memory?.find((entry) => entry.id === id);
  if (!item || item.status === "dismissed")
    throw new Error("That memory no longer exists.");
  const now = new Date().toISOString();
  if (change.action === "forget") {
    // A forgotten agent item stays as a dismissed marker so it is not
    // suggested again; anything the owner wrote is removed outright.
    if (item.author === "you")
      holder.memory = holder.memory!.filter((m) => m !== item);
    else {
      item.status = "dismissed";
      item.updatedAt = now;
    }
    return null;
  }
  if (change.action === "dismiss") {
    if (item.status !== "suggested")
      throw new Error("Only suggestions can be dismissed.");
    item.status = "dismissed";
    item.updatedAt = now;
    return item;
  }
  if (change.action === "merge") {
    if (item.kind !== "merge" || !item.merge)
      throw new Error("Only a merge suggestion can merge memories.");
    const [first, second] = item.merge.map((mergeId) =>
      holder.memory!.find(
        (entry) => entry.id === mergeId && entry.status === "confirmed",
      ),
    );
    if (!first || !second)
      throw new Error("One of those memories changed. Nothing was merged.");
    // Keep the newer wording; the older one becomes its history.
    const [keep, drop] =
      Date.parse(first.updatedAt) >= Date.parse(second.updatedAt)
        ? [first, second]
        : [second, first];
    keep.history = [
      { text: drop.text, at: drop.updatedAt, by: drop.author },
      ...(drop.history ?? []),
      ...(keep.history ?? []),
    ].slice(0, HISTORY_LIMIT);
    keep.sources = [...new Set([...keep.sources, ...drop.sources])];
    keep.updatedAt = now;
    keep.confirmedAt = now;
    holder.memory = holder.memory!.filter((entry) => entry !== drop);
    item.status = "dismissed";
    item.updatedAt = now;
    return keep;
  }
  if (item.kind === "merge" && change.action === "keep")
    throw new Error("Choose Merge or Keep both for this suggestion.");
  if (change.action === "edit") {
    const text = clean(change.text);
    if (text.length < 3) throw new Error("Write at least a few words.");
    const before = { ...item };
    if (item.author !== "you") item.improved = true;
    item.text = text;
    // The owner's words may carry a standing request.
    const rule = parseRule(text, knownVendors);
    if (rule) item.rule = rule;
    else delete item.rule;
    keepHistory(item, before, before.improved ? "you" : before.author);
  }
  item.status = "confirmed";
  item.updatedAt = now;
  item.confirmedAt = now;
  return item;
}

// ----------------------------------------------------------------- reading

/** Whose words an item carries. */
export function voiceOf(item: MemoryItem): "owner" | "kept" | "suggested" {
  if (item.status === "suggested") return "suggested";
  return item.author === "you" || item.improved ? "owner" : "kept";
}

/** Confirmed memory nobody has confirmed in a while. */
export function isStale(item: MemoryItem, now = Date.now()): boolean {
  if (item.status !== "confirmed") return false;
  const since = Date.parse(item.confirmedAt ?? item.createdAt);
  return now - since > STALE_AFTER_DAYS * 24 * 60 * 60 * 1000;
}

/** Memory that applies to the workbook in front of the owner. */
export function memoryInScope(
  workspace: MemoryItem[] | undefined,
  you: MemoryItem[] | undefined,
  workbook: MemoryWorkbook,
): MemoryItem[] {
  return [
    ...(you ?? []).map((item) => ({ ...item, scope: "you" as const })),
    ...(workspace ?? []).filter(
      (item) => (item.workbook ?? "project") === workbook,
    ),
  ];
}

/**
 * What agents are given at the start of a run: confirmed memory only, and
 * nothing at all when the owner has turned memory off. Unconfirmed
 * suggestions stay with the owner; a suggestion shaped by an injected record
 * must not steer the next run.
 */
export function memoryForAgents(
  s: MemoryHolder & { memoryOff?: boolean; youMemory?: MemoryItem[] },
  workbook: MemoryWorkbook = "project",
) {
  if (s.memoryOff) return { confirmedByOwner: [] };
  const line = (item: MemoryItem) => ({
    text: item.text,
    ...(item.subject ? { about: item.subject } : {}),
    scope: item.scope === "you" ? "about the owner" : "about this workbook",
    voice:
      voiceOf(item) === "owner" ? "owner's words" : "agent noticed, owner kept",
    since: (item.confirmedAt ?? item.createdAt).slice(0, 10),
  });
  return {
    confirmedByOwner: memoryInScope(s.memory, s.youMemory, workbook)
      .filter((item) => item.status === "confirmed" && item.kind !== "merge")
      .slice(0, 40)
      .map(line),
  };
}

/** Memory about any of the given subjects: the owner's words first. */
export function memoryAbout(
  holder: MemoryHolder,
  subjects: string[],
): MemoryItem[] {
  const wanted = new Set(subjects.map((subject) => subject.toLowerCase()));
  const rank = { owner: 0, kept: 1, suggested: 2 };
  return (holder.memory ?? [])
    .filter(
      (item) =>
        item.status !== "dismissed" &&
        item.subject &&
        wanted.has(item.subject.toLowerCase()),
    )
    .sort(
      (a, b) =>
        rank[voiceOf(a)] - rank[voiceOf(b)] ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
}

/** Readable evidence for a suggestion: record and month, or the cell. */
export function evidenceLabel(source: string): string {
  const at = /^(.+)@(\d{4}-\d{2})$/.exec(source);
  return at ? `${at[1]} in ${monthName(at[2])}` : source;
}

// ---------------------------------------------------------------- noticing

/**
 * Patterns Fin can see without a model, from saved history only:
 * - a vendor whose records were held in two or more periods;
 * - a project whose forecast rose three periods running.
 * Each is a suggestion with a stable key and the records it rests on.
 */
export function inferPatterns(
  s: State,
  current: { exceptions: Exception[]; metrics: Metric[] | null },
): MemorySuggestion[] {
  const suggestions: MemorySuggestion[] = [];
  const held = new Map<
    string,
    { periods: Set<string>; reasons: Map<string, number>; sources: string[] }
  >();
  const note = (exception: Exception, period: string) => {
    const vendor = safeName(exception.record.vendor ?? "");
    if (!vendor || vendor === "Unmapped vendor") return;
    const entry = held.get(vendor) ?? {
      periods: new Set<string>(),
      reasons: new Map<string, number>(),
      sources: [],
    };
    entry.periods.add(period);
    entry.reasons.set(
      exception.reason,
      (entry.reasons.get(exception.reason) ?? 0) + 1,
    );
    entry.sources.push(`${safeName(exception.record.id)}@${period}`);
    held.set(vendor, entry);
  };
  for (const report of s.reports)
    for (const exception of report.excludedRecords ?? [])
      note(exception, report.period);
  for (const exception of current.exceptions)
    if (exception.status === "open") note(exception, s.period);
  for (const [vendor, entry] of held) {
    if (entry.periods.size < 2) continue;
    const periods = [...entry.periods].sort();
    // The most common reason, first sentence only.
    const reason = [...entry.reasons.entries()]
      .sort((a, b) => b[1] - a[1])[0][0]
      .split(/(?<=\.)\s/)[0];
    suggestions.push({
      author: "fin",
      key: `pattern:held:${vendor.toLowerCase()}`,
      subject: vendor,
      text: `${vendor} records were held in ${listOf(periods.map(monthName))}. Most often: ${reason.replace(/\.$/, "")}.`,
      sources: entry.sources.slice(-6),
    });
  }
  for (const project of s.projects) {
    const points = [
      ...s.reports
        .filter((report) => report.period < s.period)
        .sort((a, b) => a.period.localeCompare(b.period))
        .map((report) => ({
          period: report.period,
          forecast: report.metrics.find((m) => m.project === project.id)
            ?.forecast,
        })),
      {
        period: s.period,
        forecast: current.metrics?.find((m) => m.project === project.id)
          ?.forecast,
      },
    ].filter(
      (point): point is { period: string; forecast: number } =>
        typeof point.forecast === "number",
    );
    const last = points.slice(-3);
    if (
      last.length === 3 &&
      last[0].forecast < last[1].forecast &&
      last[1].forecast < last[2].forecast
    )
      suggestions.push({
        author: "fin",
        key: `pattern:forecast-rising:${project.id.toLowerCase()}`,
        subject: project.name,
        text: `${project.name}'s forecast has risen three periods running: ${last.map((point) => `${money(point.forecast)} in ${monthName(point.period)}`).join(", ")}.`,
        sources: last.map((point) => `${project.id} forecast@${point.period}`),
      });
  }
  return suggestions;
}

const STOP = new Set(
  "a an and are as at be by for from has have in is it its of on or so that the their them they this to was were will with".split(
    " ",
  ),
);
const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N} ]/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP.has(word)),
  );
export function similarity(a: string, b: string): number {
  const x = words(a),
    y = words(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return shared / (x.size + y.size - shared);
}

/**
 * Tidying without a model: confirmed memories in the same scope that say
 * nearly the same thing become one merge suggestion. The owner decides.
 */
export function findDuplicates(items: MemoryItem[]): MemorySuggestion[] {
  const live = items.filter(
    (item) => item.status === "confirmed" && item.kind !== "merge",
  );
  const suggestions: MemorySuggestion[] = [];
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i],
        b = live[j];
      if ((a.workbook ?? "project") !== (b.workbook ?? "project")) continue;
      if (similarity(a.text, b.text) < 0.6) continue;
      const pair = [a.id, b.id].sort() as [string, string];
      suggestions.push({
        author: "fin",
        kind: "merge",
        merge: pair,
        workbook: a.workbook,
        key: `merge:${pair.join(":")}`,
        subject: a.subject ?? b.subject,
        text: `These two say nearly the same thing: “${a.text}” and “${b.text}”`,
        sources: [],
      });
    }
  return suggestions.slice(0, 3);
}
