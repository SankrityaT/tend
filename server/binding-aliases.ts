import type { ColumnBindings } from "./domain.js";

/**
 * Header labels Tend recognizes for each business meaning. Shared by the
 * server's header inspection and by the client's proposal card and the
 * "explain it once" note parser, so both sides read a sheet the same way.
 */
export const BINDING_ALIASES: Record<keyof ColumnBindings, string[]> = {
  code: ["cost code", "code", "category code"],
  name: ["work package", "description", "category", "task", "cost item"],
  budget: ["approved budget", "budget", "current budget"],
  committed: ["committed", "commitments", "contract", "contract value"],
  invoiced: ["invoiced", "invoice total", "invoices"],
  paid: ["paid", "payments", "paid to date"],
  remaining: [
    "uncommitted etc",
    "to complete",
    "remaining forecast",
    "additional forecast",
  ],
  forecast: ["forecast", "forecast at completion", "estimated total"],
  variance: ["budget remaining", "variance", "headroom"],
  outstanding: ["unpaid invoices", "outstanding", "unpaid"],
};

export const BINDING_FIELDS = Object.keys(
  BINDING_ALIASES,
) as (keyof ColumnBindings)[];

/** Fields that must exist in the sheet; the rest can be added as formulas. */
export const BINDING_INPUT_FIELDS: (keyof ColumnBindings)[] = [
  "code",
  "name",
  "budget",
  "committed",
  "invoiced",
  "paid",
  "remaining",
  "forecast",
];

export const BINDING_FIELD_LABELS: Record<keyof ColumnBindings, string> = {
  code: "Cost code",
  name: "Work package",
  budget: "Approved budget",
  committed: "Commitments",
  invoiced: "Invoiced to date",
  paid: "Paid to date",
  remaining: "Additional forecast work",
  forecast: "Forecast at completion",
  variance: "Budget remaining",
  outstanding: "Unpaid invoices",
};

export const normalizeHeader = (s: string) =>
  s.trim().toLowerCase().replace(/[_\n]/g, " ").replace(/\s+/g, " ");
