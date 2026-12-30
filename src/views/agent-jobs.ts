import type { AgentDef } from "../../server/agent-defs";

/**
 * Jobs a new agent can start from, in the words somebody would use for them.
 * Each is only what could have been typed by hand: it gives an agent nothing
 * it would not otherwise have, and every word of it can be changed.
 */
export type AgentJob = Pick<
  AgentDef,
  "name" | "title" | "description" | "instructions"
> & {
  /** What the button says. */
  says: string;
  can: { edit: boolean; sources: boolean; dashboards: boolean };
};

export const JOBS: readonly AgentJob[] = [
  {
    says: "Who owes me money",
    name: "Penny",
    title: "Who still owes you",
    description:
      "Tells me who hasn’t paid me yet, how much, and how late they are.",
    instructions:
      "Start with whoever owes the most.\nSay how many days late each one is.\nIf a payment might belong to an unpaid bill, ask me.",
    can: { edit: false, sources: true, dashboards: false },
  },
  {
    says: "Check my bills",
    name: "Dot",
    title: "Bills, before you pay",
    description:
      "Checks the bills in my sheet for mistakes, and for anything billed twice.",
    instructions:
      "Show me both rows when something looks billed twice.\nTell me when a price went up since last time.",
    can: { edit: true, sources: true, dashboards: false },
  },
  {
    says: "Explain my month",
    name: "Mo",
    title: "Your month in plain words",
    description:
      "Tells me how the month went in plain words, and what changed from the month before.",
    instructions:
      "No accounting words.\nKeep it short, with only the numbers that matter.\nSay so when something looks off.",
    can: { edit: false, sources: false, dashboards: false },
  },
  {
    says: "Tidy my sheet",
    name: "Tess",
    title: "Keeps the sheet tidy",
    description:
      "Finds blanks, odd dates and names spelled two ways, and suggests how to fix them.",
    instructions: "Never guess a missing number. Ask me for it.",
    can: { edit: true, sources: false, dashboards: false },
  },
];
