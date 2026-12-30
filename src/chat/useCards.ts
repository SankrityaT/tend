import { useCallback, useState } from "react";
import type { Card, CardWant } from "./wants";

/** Enough to look back over, and not so many that nobody finds anything. */
const MOST = 8;

function read(key: string): Card[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(kept) ? (kept as Card[]) : [];
  } catch {
    return [];
  }
}

/**
 * What was asked for and stands in a conversation. It lasts as long as the
 * tab does: these are ways to do something, not a record of what was said,
 * and what was done with them is in the workbook and its history.
 */
export function useCards(conversation: string) {
  const key = `tend:cards:${conversation}`;
  const [all, setAll] = useState<Record<string, Card[]>>({});
  const cards = all[key] ?? read(key);
  const change = useCallback(
    (next: (was: Card[]) => Card[]) =>
      setAll((was) => {
        const list = next(was[key] ?? read(key));
        try {
          sessionStorage.setItem(key, JSON.stringify(list));
        } catch {
          // Then for as long as the page is open.
        }
        return { ...was, [key]: list };
      }),
    [key],
  );
  return {
    cards,
    /** One of each: asked for again, it comes down to where you are. */
    add: useCallback(
      (want: CardWant, said = "") =>
        change((list) =>
          [
            ...list.filter((one) => one.want.kind !== want.kind),
            {
              id: crypto.randomUUID(),
              at: new Date().toISOString(),
              said,
              want,
            },
          ].slice(-MOST),
        ),
      [change],
    ),
    turn: useCallback(
      (id: string, want: CardWant) =>
        change((list) =>
          list.map((one) => (one.id === id ? { ...one, want } : one)),
        ),
      [change],
    ),
    remove: useCallback(
      (id: string) => change((list) => list.filter((one) => one.id !== id)),
      [change],
    ),
  };
}
