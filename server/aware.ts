import { feedNamed, listConnections, troubled } from "./connections.js";
import { seesMoney } from "./context.js";
import { lately, type Arrived } from "./ledger.js";

/**
 * What an agent knows about the accounts before anybody says anything:
 * which there are, whether they can be relied on just now, and what came in.
 */
export type Aware = {
  /** The kind, which is also what to ask for by. */
  account: string;
  name: string;
  /** The sheet it writes on. */
  sheet: string;
  /** It is somebody's books and not a place money moves. */
  writesDownWhatHappenedElsewhere?: true;
  hears: "as it happens" | "on a timer" | "only when asked";
  working: boolean;
  /** Why not, in words for the owner. */
  trouble: string | null;
  lastAnswered: string | null;
  lastSevenDays: Omit<Arrived, "feed">[];
};

export async function aware(): Promise<Aware[]> {
  const [connections, wrong, arrived] = await Promise.all([
    listConnections(),
    troubled(),
    lately(),
  ]);
  return connections.map((one) => ({
    account: one.feed,
    name: one.label,
    sheet: one.sheet,
    ...(feedNamed(one.feed)?.copies
      ? { writesDownWhatHappenedElsewhere: true as const }
      : {}),
    hears:
      one.bell === "on"
        ? "as it happens"
        : one.every
          ? "on a timer"
          : "only when asked",
    working: one.status !== "failed" && one.status !== "paused",
    trouble:
      one.status === "paused"
        ? "The owner paused it."
        : (wrong.find((w) => w.id === one.id)?.says ?? null),
    lastAnswered: one.lastOkAt,
    lastSevenDays: (seesMoney() ? arrived : [])
      .filter((row) => row.feed === one.feed)
      .map(({ feed: _feed, ...row }) => row),
  }));
}
