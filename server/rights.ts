/**
 * Who may do what.
 *
 * Every route there is stands in this list with the least somebody has to be
 * to use it. One that is not here is the owner's alone, so forgetting to add
 * one keeps people out rather than letting them in.
 */

export type Role = "owner" | "editor" | "commenter" | "viewer";
/** What somebody can be let in as. Nobody is let in as the owner. */
export const LET_IN_AS = ["editor", "commenter", "viewer"] as const;

const RANK: Record<Role, number> = {
  viewer: 0,
  commenter: 1,
  editor: 2,
  owner: 3,
};
export const atLeast = (role: Role, least: Role) => RANK[role] >= RANK[least];

export type Rule = {
  method: "GET" | "POST";
  /** As it is written on the server, without /api. */
  path: string;
  least: Role;
  /** Also needs to be let see the money accounts, which the owner always is. */
  money?: true;
};
const on =
  (method: Rule["method"], least: Role, extra: { money?: true } = {}) =>
  (...paths: string[]): Rule[] =>
    paths.map((path) => ({ method, path, least, ...extra }));

export const RULES: Rule[] = [
  // Looking.
  ...on("GET", "viewer")(
    "/state",
    "/outside",
    "/pulse",
    "/people",
    "/live",
    "/live/edits",
    "/evidence",
    "/proposals",
    "/reports/:id",
    "/versions",
    "/versions/:id",
    "/workbook/inspect",
    "/agent/runs",
    "/agent/runs/latest",
    "/agent/runs/:id",
    "/agent/thread",
    "/archives",
    "/archives/:id/context",
    "/originals",
    "/documents",
    "/documents/:id",
    "/ingestion/receipts",
    "/books",
    "/months",
    "/close",
    "/reconcile",
    "/knowledge",
    "/knowledge/learned",
    "/records/template",
    "/fixtures/:period",
  ),
  ...on("POST", "viewer")(
    "/people/leave",
    "/live/here",
    // Theirs, and so not a change to the workspace. What an AI of theirs may
    // do here is what they may.
    "/outside",
    "/outside/:id/remove",
    "/agents/mine",
    "/agents/mine/:id/remove",
  ),

  // Asking. What an agent does about it is a suggestion somebody else takes.
  ...on("POST", "commenter")(
    "/agent/runs",
    "/agent/runs/:id/cancel",
    // Notes about themselves. Notes about the workbook are checked there.
    "/memory",
    "/memory/:id",
  ),

  // Working in it.
  ...on("GET", "editor")("/export", "/archives/:id/export", "/originals/:id"),
  ...on("POST", "editor")(
    "/workbook/save",
    "/live/edits",
    "/workbook/create",
    "/workbook/starter",
    "/import/:type",
    "/archives/:id/open",
    "/versions/:id/restore",
    "/proposals/:id/decision",
    "/questions/:id",
    "/records/:id",
    "/exceptions/:id",
    "/fixtures/:period",
    "/documents",
    "/documents/:id/remove",
    "/dashboards/:id/rename",
    "/dashboards/:id/remove",
    "/routines",
    "/routines/:id/update",
    "/routines/:id/remove",
    "/knowledge/answer",
    "/knowledge/fill",
    "/knowledge/skip",
    "/knowledge/forget",
    "/reconcile/file",
    "/reconcile/decide",
    "/connections/:id/sync",
  ),
  ...on("GET", "editor", { money: true })("/connections"),

  // Answering for it.
  ...on("GET", "owner")("/workspace/export"),
  ...on("POST", "owner")(
    "/people/:id",
    "/people/:id/remove",
    "/invites",
    "/invites/:id/cancel",
    "/workspace/delete",
    "/workbook/rename",
    "/workbook/remove",
    "/workbook/bind",
    "/archives/:id/remove",
    "/originals/:id/remove",
    "/rules",
    "/mappings",
    "/approve",
    "/dashboard",
    "/agents",
    "/agents/:id/remove",
    "/agent/pause",
    "/agent/ask",
    "/memory-settings",
    "/close",
    "/close/reopen",
    "/connections",
    "/connections/sign-in/start",
    "/connections/sign-in/state",
    "/connections/sign-in/finish",
    "/connections/bank/start",
    "/connections/bank/state",
    "/connections/bank/finish",
    "/connections/:id/key",
    "/connections/:id/sheet",
    "/connections/:id/bell",
    "/connections/:id/bell/off",
    "/connections/:id/pause",
    "/connections/:id/remove",
  ),
];

const parts = (path: string) => path.split("/").filter(Boolean);
/** The rule for a request. A path written out beats one with a blank in it,
 *  whichever order they are listed in. */
export function ruleFor(method: string, path: string): Rule | null {
  const asked = parts(path);
  // Answering a HEAD is answering a GET without the last part of it.
  const how = method === "HEAD" ? "GET" : method;
  let best: Rule | null = null;
  let exact = -1;
  for (const rule of RULES) {
    if (rule.method !== how) continue;
    const mine = parts(rule.path);
    if (mine.length !== asked.length) continue;
    // Express takes /State for /state, so this has to as well.
    if (
      !mine.every(
        (part, i) => part.startsWith(":") || part === asked[i].toLowerCase(),
      )
    )
      continue;
    const said = mine.filter((part) => !part.startsWith(":")).length;
    if (said > exact) {
      best = rule;
      exact = said;
    }
  }
  return best;
}

const SAYS: Record<Exclude<Role, "viewer">, string> = {
  commenter:
    "You can look at this workspace but not ask in it. Its owner can change that.",
  editor:
    "You can’t change this workspace. Its owner can let you, under Share.",
  owner: "Only the owner of this workspace can do that.",
};

/** Null when they may, and otherwise why not, in words for them. */
export function refusal(
  method: string,
  path: string,
  role: Role,
  money: boolean,
): string | null {
  if (role === "owner") return null;
  const rule = ruleFor(method, path);
  const least = rule?.least ?? "owner";
  if (!atLeast(role, least)) return SAYS[least as Exclude<Role, "viewer">];
  if (rule?.money && !money)
    return "Only the owner can see the money accounts. They can let you, under Share.";
  return null;
}
