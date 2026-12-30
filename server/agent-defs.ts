import type { AgentRef } from "./agent-profiles.js";

/**
 * What an agent is, with nothing that needs a server: shared by the API and
 * the page. Colours are a fixed palette stored by name, so nothing the owner
 * types ever reaches CSS.
 */
export const AVATAR_SHAPES = [
  "cell",
  "receipt",
  "blob",
  "pebble",
  "arch",
  "hex",
  "note",
] as const;
export type AvatarShapeName = (typeof AVATAR_SHAPES)[number];
/** A fixed palette: stored by name, so no stored value reaches CSS raw. */
export const AVATAR_COLORS = {
  orange: "#f2935f",
  blue: "#7eaaf5",
  violet: "#a996ef",
  pink: "#ef93b8",
  teal: "#5cc5b3",
  amber: "#f3c450",
  green: "#78c795",
  slate: "#a2aebd",
} as const;
export type AvatarColorName = keyof typeof AVATAR_COLORS;
/** Each colour, deep enough to carry white text: an agent's tag in the grid
 *  and its marks on cells. Orange and blue are the accent and focus colours
 *  Fin and Rey have always had. */
export const TAG_COLORS: Record<AvatarColorName, string> = {
  orange: "#c2622f",
  blue: "#2f6fd6",
  violet: "#6a4cc2",
  pink: "#b3457a",
  teal: "#1d8574",
  amber: "#9c6d12",
  green: "#2b8150",
  slate: "#566174",
};

export type AgentDef = {
  id: AgentRef;
  name: string;
  title: string;
  description: string;
  instructions: string;
  avatar: { shape: AvatarShapeName; color: AvatarColorName };
  /** edit: may propose changes to cells. sources: may check source records
   *  and propose matches. Reading, checking and suggesting memories are
   *  always allowed; nothing is ever changed without the owner's approval. */
  can: { edit: boolean; sources: boolean; dashboards?: boolean };
  removed?: boolean;
  /** Whose it is, where it is a person's and not the workspace's. */
  owner?: { id: string; name: string; you: boolean };
  /** Anybody in this workspace may ask it. */
  open?: boolean;
  /** It worked here once and can't be asked now. */
  away?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export const MAX_AGENTS = 12;

export const STARTERS: readonly AgentDef[] = Object.freeze([
  {
    id: "fin",
    name: "Fin",
    title: "Workbook review",
    description:
      "Learns what your workbook is for from the workbook itself, checks its numbers, and proposes changes for your approval.",
    instructions: "",
    avatar: { shape: "cell", color: "orange" },
    can: { edit: true, sources: true },
  },
  {
    id: "reconcile",
    name: "Rey",
    title: "Bank and source checks",
    description:
      "Checks where the numbers came from: source files, records and the rows that should agree with them. Proposes matches for your approval.",
    instructions: "",
    avatar: { shape: "receipt", color: "blue" },
    can: { edit: false, sources: true },
  },
  {
    id: "dashboards",
    name: "Benji",
    title: "Dashboards",
    description:
      "Turns your workbook into the dashboard you describe: the figures you care about, the charts you want, laid out properly. Reads only; changes nothing.",
    instructions: "",
    // A hundred-dollar bill, for the one who makes the numbers look good.
    avatar: { shape: "note", color: "green" },
    can: { edit: false, sources: false, dashboards: true },
  },
]);

/** Every agent reference and run mode a request may name. */
export const AGENT_REF = /^(fin|reconcile|dashboards|a-[a-f0-9]{12})$/;
export const AGENT_MODE = /^(fin|reconcile|dashboards|team|a-[a-f0-9]{12})$/;

/**
 * The looks an agent the owner makes can wear: a stamp, a sticky note, a
 * folder or a price tag, in six paper colours. Every pair is drawn to work,
 * so looks are dealt, not picked; the cell and the receipt stay Fin's and
 * Rey's, and orange and blue stay theirs too.
 */
export const CUSTOM_SHAPES = ["blob", "pebble", "arch", "hex"] as const;
export const CUSTOM_COLORS = [
  "violet",
  "pink",
  "teal",
  "amber",
  "green",
  "slate",
] as const;
export type AgentLook = AgentDef["avatar"];

export const isCustomLook = (look: AgentLook) =>
  (CUSTOM_SHAPES as readonly string[]).includes(look.shape) &&
  (CUSTOM_COLORS as readonly string[]).includes(look.color);

/**
 * Deal a look nobody has. A new agent gets the shape and colour used least,
 * so it stands apart from the rest; a shuffle (`from`) changes both the
 * shape and the colour, so every press is plainly a new look.
 */
export function dealLook(
  taken: readonly AgentLook[],
  random: () => number = Math.random,
  from?: AgentLook,
): AgentLook {
  const same = (a: AgentLook, b: AgentLook) =>
    a.shape === b.shape && a.color === b.color;
  const looks = CUSTOM_SHAPES.flatMap((shape) =>
    CUSTOM_COLORS.map((color): AgentLook => ({ shape, color })),
  );
  const free = looks.filter((look) => !taken.some((t) => same(t, look)));
  const pool = free.length ? free : looks;
  let candidates: AgentLook[];
  if (from) {
    const fresh = pool.filter(
      (look) => look.shape !== from.shape && look.color !== from.color,
    );
    candidates = fresh.length
      ? fresh
      : pool.filter((look) => !same(look, from));
  } else {
    const use = (look: AgentLook) =>
      taken.filter((t) => t.shape === look.shape).length * 3 +
      taken.filter((t) => t.color === look.color).length;
    const least = Math.min(...pool.map(use));
    candidates = pool.filter((look) => use(look) === least);
  }
  if (!candidates.length) candidates = pool;
  return candidates[Math.floor(random() * candidates.length)] ?? pool[0];
}
