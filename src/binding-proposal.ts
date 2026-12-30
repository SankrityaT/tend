import type { ColumnBindings } from "../server/domain";
import {
  BINDING_ALIASES,
  BINDING_FIELDS,
  BINDING_FIELD_LABELS,
  BINDING_INPUT_FIELDS,
  normalizeHeader,
} from "../server/binding-aliases";

/**
 * Fin's reading of an imported workbook, built from the server's header
 * inspection without a model. The card in the thread shows it; the owner
 * confirms it, corrects it in a sentence, or adjusts it in the wizard.
 */
export type InspectedSheet = {
  name: string;
  maxRow: number;
  maxCol: number;
  headers: {
    row: number;
    values: { column: number; value: string }[];
    columns: Partial<ColumnBindings>;
  }[];
  sample?: {
    row: number;
    column: number;
    value: string;
    formula: string | null;
  }[];
};

export type BindingDraft = {
  sourceDigest?: string;
  sheet: string;
  headerRow: number;
  totalRow: number;
  projectId: string;
  projectName: string;
  period: string;
  currency: "USD";
  columns: ColumnBindings;
};

export type MappingProposal = {
  binding: BindingDraft;
  /** Fields whose column came from a recognized header or the owner's note. */
  known: (keyof ColumnBindings)[];
};

export const columnLetter = (n: number): string =>
  n > 26
    ? columnLetter(Math.floor((n - 1) / 26)) + columnLetter(((n - 1) % 26) + 1)
    : String.fromCharCode(64 + n);

export const columnNumber = (letters: string): number =>
  letters
    .toUpperCase()
    .split("")
    .reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0);

const TOTAL = /^(grand\s+|project\s+|sub\s*)?totals?$/i;

function findTotalRow(
  sheet: InspectedSheet,
  columns: ColumnBindings,
  headerRow: number,
): number | null {
  const hit = sheet.sample
    ?.filter(
      (c) =>
        c.row > headerRow &&
        (c.column === columns.code || c.column === columns.name) &&
        TOTAL.test(c.value.trim()),
    )
    .sort((a, b) => a.row - b.row)[0];
  return hit?.row ?? null;
}

/** Fill the fields a header row did not name with columns past the data. */
export function initialBinding(sheet: InspectedSheet): BindingDraft {
  return proposeFromSheet(sheet).binding;
}

export function proposeFromSheet(
  sheet: InspectedSheet,
  headerRow?: number,
): MappingProposal {
  const header =
    sheet.headers.find((h) => h.row === headerRow) ?? sheet.headers[0];
  const columns = { ...header?.columns } as ColumnBindings;
  const known = BINDING_FIELDS.filter((field) => columns[field]);
  // Header detection may leave fields undefined; only real columns count.
  const used = new Set<number>(
    Object.values(columns).filter((value): value is number =>
      Number.isInteger(value),
    ),
  );
  let next = Math.max(sheet.maxCol, ...used) + 1;
  for (const field of BINDING_FIELDS)
    if (!columns[field]) {
      while (used.has(next)) next++;
      columns[field] = next;
      used.add(next);
      next++;
    }
  const row = header?.row ?? 1;
  return {
    binding: {
      sheet: sheet.name,
      headerRow: row,
      totalRow: findTotalRow(sheet, columns, row) ?? sheet.maxRow + 1,
      projectId: "PROJECT",
      projectName: sheet.name,
      period: new Date().toISOString().slice(0, 7),
      currency: "USD",
      columns,
    },
    known,
  };
}

/** Pick the sheet whose header row names the most business meanings. */
export function proposeBinding(sheets: InspectedSheet[]): MappingProposal {
  const ranked = sheets
    .map((sheet) => ({
      sheet,
      score: Math.max(
        0,
        ...sheet.headers.map((h) => Object.keys(h.columns).length),
      ),
    }))
    .sort((a, b) => b.score - a.score);
  return proposeFromSheet(ranked[0]?.sheet ?? sheets[0]);
}

export function projectIdFromName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toUpperCase()
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "PROJECT";
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function monthNumber(word: string): number {
  const index = MONTHS.findIndex((m) => m.startsWith(word.toLowerCase()));
  return index < 0 ? 0 : index + 1;
}

export type HintResult = {
  proposal: MappingProposal;
  applied: string[];
};

/**
 * "Explain it once" without a model: read column letters, the total or
 * header row, the project name or ID and the baseline month out of a
 * sentence. Anything it cannot read is left untouched and reported as null
 * so the caller can say so instead of guessing.
 */
export function applyMappingNote(
  note: string,
  proposal: MappingProposal,
  sheets: InspectedSheet[] = [],
): HintResult | null {
  const text = note.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  let binding: BindingDraft = {
    ...proposal.binding,
    columns: { ...proposal.binding.columns },
  };
  const known = new Set(proposal.known);
  const applied: string[] = [];

  // Sheet: "sheet Project Ledger", "on the Costs sheet".
  const sheetHit =
    /\bsheet\s+(?:is\s+|called\s+|named\s+|:\s*)?["“']?([^"”',.;]+?)["”']?(?=\s*(?:[,.;]|$|\b(?:headers?|totals?|project|baseline|period|budget|column)\b))/i.exec(
      text,
    ) ??
    /\b(?:on|use|using|from|in|the)\s+(?:the\s+)?["“']?([^"”',.;]+?)["”']?\s+sheet\b/i.exec(
      text,
    );
  if (sheetHit) {
    const wanted = sheetHit[1].trim().toLowerCase();
    const sheet = sheets.find((s) => s.name.trim().toLowerCase() === wanted);
    if (sheet && sheet.name !== binding.sheet) {
      const fresh = proposeFromSheet(sheet);
      binding = {
        ...fresh.binding,
        sourceDigest: binding.sourceDigest,
        projectId: binding.projectId,
        projectName:
          binding.projectName === proposal.binding.sheet
            ? fresh.binding.projectName
            : binding.projectName,
        period: binding.period,
      };
      known.clear();
      fresh.known.forEach((field) => known.add(field));
      applied.push(`Sheet → ${sheet.name}`);
    }
  }

  // Columns: "budget is in column F", "column F is budget", "paid = C".
  // One scan over every alias, longest first, so "unpaid invoices" is not
  // read as "invoices".
  const escape = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const aliasTable = BINDING_FIELDS.flatMap((field) =>
    [...BINDING_ALIASES[field], BINDING_FIELD_LABELS[field]].map((alias) => ({
      field,
      alias: normalizeHeader(alias),
    })),
  ).sort((a, b) => b.alias.length - a.alias.length);
  const aliasPattern = aliasTable.map((entry) => escape(entry.alias)).join("|");
  const fieldFor = (alias: string) =>
    aliasTable.find((entry) => entry.alias === normalizeHeader(alias))!.field;
  const forward = new RegExp(
    `\\b(${aliasPattern})\\b\\s*(?:is|are|=|:|in|lives in|sits in|goes in)?\\s*(?:in\\s+)?(column\\s+)?([A-Za-z]{1,2})\\b`,
    "gi",
  );
  const backward = new RegExp(
    `\\b(column\\s+)([A-Za-z]{1,2})\\b\\s*(?:is|=|:|has|holds|contains|for)?\\s*(?:the\\s+)?(${aliasPattern})\\b`,
    "gi",
  );
  const columnHints = new Map<keyof ColumnBindings, string>();
  for (const hit of text.matchAll(backward))
    columnHints.set(fieldFor(hit[3]), hit[2]);
  for (const hit of text.matchAll(forward)) {
    const field = fieldFor(hit[1]);
    if (columnHints.has(field)) continue;
    // A bare lowercase word such as "a" or "is" is not a column letter
    // unless "column" introduced it.
    if (!hit[2] && hit[3] !== hit[3].toUpperCase()) continue;
    columnHints.set(field, hit[3]);
  }
  for (const [field, raw] of columnHints) {
    const column = columnNumber(raw);
    if (column < 1 || column > 60) continue;
    if (binding.columns[field] !== column || !known.has(field)) {
      binding.columns[field] = column;
      known.add(field);
      applied.push(
        `${BINDING_FIELD_LABELS[field]} → column ${raw.toUpperCase()}`,
      );
    }
  }

  // Rows: "totals on row 15", "total row is 15", "headers on row 8".
  const totalHit =
    /\btotals?\s*(?:row)?\s*(?:is|are|on|in|at|=|:)?\s*(?:row\s*)?(\d{1,4})\b/i.exec(
      lower,
    ) ??
    /\brow\s*(\d{1,4})\s*(?:is|has|holds)\s*(?:the\s+)?totals?\b/i.exec(lower);
  if (totalHit) {
    const row = Number(totalHit[1]);
    if (row >= 2 && row <= 3000 && row !== binding.totalRow) {
      binding.totalRow = row;
      applied.push(`Total row → ${row}`);
    }
  }
  const headerHit =
    /\bheaders?\s*(?:row)?\s*(?:is|are|on|in|at|=|:)?\s*(?:row\s*)?(\d{1,3})\b/i.exec(
      lower,
    );
  if (headerHit) {
    const row = Number(headerHit[1]);
    if (row >= 1 && row <= 100 && row !== binding.headerRow) {
      binding.headerRow = row;
      applied.push(`Header row → ${row}`);
    }
  }

  // Baseline period: "baseline January 2026", "period 2026-01".
  const isoHit = /\b(\d{4})-(0[1-9]|1[0-2])\b/.exec(text);
  const monthHit =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i.exec(
      text,
    );
  const period = isoHit
    ? `${isoHit[1]}-${isoHit[2]}`
    : monthHit
      ? `${monthHit[2]}-${String(monthNumber(monthHit[1])).padStart(2, "0")}`
      : null;
  if (period && period !== binding.period) {
    binding.period = period;
    applied.push(`Baseline → ${period}`);
  }

  // Project: "project Meadow Works", "for the Meadow Works project",
  // "project id MEADOW".
  const idHit =
    /\b(?:project\s+)?id\s*(?:is|=|:)?\s*["“']?([A-Za-z0-9_-]{1,40})["”']?/i.exec(
      text,
    );
  const nameHit =
    /\bproject\s+(?!id\b)(?:is\s+|called\s+|named\s+|name\s+is\s+|:\s*)?["“']?([^"”',.;]+?)["”']?(?=\s*(?:[,.;]|$|\b(?:baseline|period|headers?|totals?|sheet|budget|id)\b))/i.exec(
      text,
    ) ??
    /\b(?:for|of|the)\s+(?:the\s+)?["“']?([^"”',.;]+?)["”']?\s+project\b/i.exec(
      text,
    );
  if (nameHit) {
    const name = nameHit[1].trim().slice(0, 100);
    if (name && name.toLowerCase() !== "id" && name !== binding.projectName) {
      binding.projectName = name;
      if (!idHit) binding.projectId = projectIdFromName(name);
      applied.push(
        `Project → ${name}${idHit ? "" : ` (${binding.projectId})`}`,
      );
    }
  }
  if (idHit) {
    const id = idHit[1].toUpperCase();
    if (id !== binding.projectId) {
      binding.projectId = id;
      applied.push(`Project ID → ${id}`);
    }
  }

  if (!applied.length) return null;
  return { proposal: { binding, known: [...known] }, applied };
}

export type MappingSummary = {
  sheet: string;
  headerRow: number;
  totalRow: number;
  costRows: number;
  columns: {
    key: keyof ColumnBindings;
    label: string;
    letter: string;
    header: string;
    status: "found" | "formula" | "missing";
  }[];
  missingInputs: string[];
  duplicates: string[];
  projectName: string;
  projectId: string;
  period: string;
};

/** What the card shows: every meaning with its column and how sure Fin is. */
export function summarizeProposal(
  proposal: MappingProposal,
  sheets: InspectedSheet[],
): MappingSummary {
  const { binding, known } = proposal;
  const sheet = sheets.find((s) => s.name === binding.sheet);
  const header = sheet?.headers.find((h) => h.row === binding.headerRow);
  const headerText = (column: number) =>
    header?.values.find((v) => v.column === column)?.value.trim() ??
    sheet?.sample
      ?.find((c) => c.row === binding.headerRow && c.column === column)
      ?.value.trim() ??
    "";
  const columns = BINDING_FIELDS.map((key) => {
    const column = binding.columns[key];
    const isKnown = known.includes(key);
    return {
      key,
      label: BINDING_FIELD_LABELS[key],
      letter: columnLetter(column),
      header: headerText(column),
      status: isKnown
        ? ("found" as const)
        : BINDING_INPUT_FIELDS.includes(key)
          ? ("missing" as const)
          : ("formula" as const),
    };
  });
  const seen = new Map<number, string[]>();
  for (const entry of columns)
    seen.set(binding.columns[entry.key], [
      ...(seen.get(binding.columns[entry.key]) ?? []),
      entry.label,
    ]);
  const duplicates = [...seen.entries()]
    .filter(([, labels]) => labels.length > 1)
    .map(
      ([column, labels]) =>
        `${labels.join(" and ")} both point at column ${columnLetter(column)}`,
    );
  const costRows = new Set(
    sheet?.sample
      ?.filter(
        (c) =>
          c.column === binding.columns.code &&
          c.row > binding.headerRow &&
          c.row < binding.totalRow &&
          c.value.trim(),
      )
      .map((c) => c.row),
  ).size;
  return {
    sheet: binding.sheet,
    headerRow: binding.headerRow,
    totalRow: binding.totalRow,
    costRows,
    columns,
    missingInputs: columns
      .filter((c) => c.status === "missing")
      .map((c) => c.label),
    duplicates,
    projectName: binding.projectName,
    projectId: binding.projectId,
    period: binding.period,
  };
}
