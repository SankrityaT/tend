import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { State } from "./domain.js";
import { AGENT_MODE } from "./agent-defs.js";

/**
 * Routines: requests the owner makes again and again, saved so one click
 * makes them. "Make next month's bill", "Check the bill I sent against the
 * workbook", "Sales by region this month". A routine is the owner's own
 * words, the agent that does it, whether it needs a document each time, and
 * whether it comes round monthly. Running one gives the agent what it
 * answered last time, so the work comes out the same way.
 *
 * Nothing here knows what a routine is for; the owner names it.
 */
export type Routine = {
  id: string;
  title: string;
  question: string;
  agent: string;
  /** Asks for a document (a PDF) each time it runs. */
  document: boolean;
  /** Due again each calendar month until it has run in it. */
  monthly: boolean;
  target: "imported" | "project";
  createdAt: string;
  lastRunAt?: string | null;
  lastRunId?: string | null;
};

export const MAX_ROUTINES = 20;

const text = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(1, empty)
    .max(max)
    .refine(
      // eslint-disable-next-line no-control-regex
      (value) => !/[\x00-\x08\x0b-\x1f]/.test(value),
      "Remove unusual characters.",
    );

export const routineInput = z.object({
  title: text(60, "Give the routine a name."),
  question: text(1500, "Say what the routine asks."),
  agent: z.string().regex(AGENT_MODE),
  document: z.boolean().default(false),
  monthly: z.boolean().default(false),
  target: z.enum(["imported", "project"]).default("imported"),
  /** The answer it is saved from, which counts as its run. */
  fromRun: z.string().uuid().optional(),
});
export const routineChange = z.object({
  title: text(60, "Give the routine a name.").optional(),
  monthly: z.boolean().optional(),
  document: z.boolean().optional(),
});

export function addRoutine(
  s: State,
  { fromRun, ...input }: z.infer<typeof routineInput>,
  ran?: { at: string; id: string },
) {
  const list = s.routines ?? [];
  if (list.length >= MAX_ROUTINES)
    throw new Error(
      `A workspace keeps up to ${MAX_ROUTINES} routines. Remove one first.`,
    );
  if (list.some((r) => r.title.toLowerCase() === input.title.toLowerCase()))
    throw new Error(`You already have a routine called ${input.title}.`);
  const routine: Routine = {
    id: randomUUID(),
    ...input,
    createdAt: new Date().toISOString(),
    lastRunAt: ran && fromRun === ran.id ? ran.at : null,
    lastRunId: ran && fromRun === ran.id ? ran.id : null,
  };
  s.routines = [...list, routine];
  return routine;
}

export function changeRoutine(
  s: State,
  id: string,
  change: z.infer<typeof routineChange>,
) {
  const found = (s.routines ?? []).find((r) => r.id === id);
  if (!found) throw new Error("That routine is no longer here.");
  if (
    change.title &&
    (s.routines ?? []).some(
      (r) =>
        r.id !== id && r.title.toLowerCase() === change.title!.toLowerCase(),
    )
  )
    throw new Error(`You already have a routine called ${change.title}.`);
  Object.assign(found, change);
  return found;
}

export function removeRoutine(s: State, id: string) {
  const found = (s.routines ?? []).find((r) => r.id === id);
  if (!found) throw new Error("That routine is no longer here.");
  s.routines = (s.routines ?? []).filter((r) => r.id !== id);
  return found;
}

export { isDue } from "./routine-due.js";
