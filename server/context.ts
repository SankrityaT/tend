import { AsyncLocalStorage } from "node:async_hooks";
import type { MemoryItem } from "./memory.js";
import type { OwnAgent } from "./own-agents.js";
import type { Role } from "./rights.js";
export type Scope = {
  id: string;
  userId: string;
  sample: boolean;
  /** The user's "about you" memory, loaded for this request. */
  you?: MemoryItem[];
  /**
   * Whose memory "about you" is. The signed-in user; in local test mode,
   * where every workspace shares the user "test", one per workspace so test
   * runs never touch a preview's memory.
   */
  memoryUser?: string;
  /** Agents that are people's and can be called here, theirs first. */
  agents?: OwnAgent[];
  /** What they are here. Nothing said is the owner: work with no request
   *  behind it is done for the person whose workspace it is. */
  role?: Role;
  /** Whether they may see the money accounts. The owner always may. */
  money?: boolean;
  /** What they are called, for the record of who did what. */
  name?: string;
  /** What the owner is called, where that is somebody else. */
  ownerName?: string;
};
export const requestScope = new AsyncLocalStorage<Scope>();
export function currentWorkspaceId() {
  return (
    requestScope.getStore()?.id ?? process.env.TEND_WORKSPACE_ID ?? "local"
  );
}
export function currentActor() {
  return requestScope.getStore();
}
export const currentRole = (): Role => requestScope.getStore()?.role ?? "owner";
export const seesMoney = () =>
  currentRole() === "owner" || !!requestScope.getStore()?.money;
/** Whoever is doing this, where it is not the owner. */
export function guest(): { id: string; name: string } | null {
  const scope = requestScope.getStore();
  return scope?.role && scope.role !== "owner"
    ? { id: scope.userId, name: calledSafely(scope.name) }
    : null;
}
/** "You" in the record is whoever is reading it, so nobody can be called it. */
export const calledSafely = (name = "") =>
  /^(you|the owner)?$/i.test(name.trim())
    ? name.trim()
      ? `Somebody called “${name.trim()}”`
      : "Somebody"
    : name.trim();
