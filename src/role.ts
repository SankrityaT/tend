import { atLeast, type Role } from "../server/rights";
import type { WorkspaceData } from "./types";

export type { Role };
type Has = Pick<WorkspaceData, "access"> | null | undefined;
export const roleIn = (data: Has): Role => data?.access?.role ?? "owner";
/** Whether something is worth offering. The server decides whether it is
 *  allowed; this only keeps a button that would be refused off the screen. */
export const can = (data: Has, least: Role) => atLeast(roleIn(data), least);

/** What each is let do, said once and the same everywhere. */
export const ROLES: Record<
  Role,
  { name: string; may: string; /** Said to them. */ you: string }
> = {
  owner: { name: "Owner", may: "Everything", you: "" },
  editor: {
    name: "Can edit",
    may: "Change the sheet and say yes to agents",
    you: "You can change the sheet and say yes or no to what the agents suggest.",
  },
  commenter: {
    name: "Can ask",
    may: "Look, and ask the agents. They only suggest",
    you: "You can look around and ask the agents. Somebody who can edit decides what changes.",
  },
  viewer: {
    name: "Can look",
    may: "See the sheet and the conversation",
    you: "You can look around, and change nothing.",
  },
};
/** "Ana", "Ana and Ben": what somebody's workspace is called. */
export const whose = (owner: string | null | undefined) =>
  `${owner?.trim() || "Somebody"}’s workspace`;
