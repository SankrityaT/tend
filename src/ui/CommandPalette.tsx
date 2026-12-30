import { useMemo } from "react";
import { SearchPalette, useSearchKeys } from "@/components/search/search";
import type { Kind, Shelf, Thing } from "@/components/search/types";
import type { IconName } from "./Icon";

/**
 * One box that finds anything here, or asks.
 *
 * Everything in Tend that has a name is in it: sheets, dashboards, routines,
 * earlier workbooks, closed months, agents, and the things that can be done.
 * What it cannot find it hands to an agent, word for word, so there is no
 * wrong thing to type.
 */
export type Findable = {
  id: string;
  kind:
    "place" | "sheet" | "board" | "routine" | "book" | "month" | "agent" | "do";
  name: string;
  note?: string;
  /** What else somebody might call it. */
  words?: string;
  icon: IconName;
  keys?: string;
  go: () => void;
};

const KINDS: Kind[] = [
  { id: "place", name: "Places", one: "place", icon: "next" },
  { id: "sheet", name: "Sheets", one: "sheet", icon: "sheet" },
  { id: "board", name: "Dashboards", one: "dashboard", icon: "chart" },
  { id: "routine", name: "Routines", one: "routine", icon: "again" },
  { id: "book", name: "Earlier workbooks", one: "workbook", icon: "archive" },
  { id: "month", name: "Months", one: "month", icon: "calendar" },
  { id: "agent", name: "Agents", one: "agent", icon: "agent" },
  { id: "do", name: "Things to do", one: "thing to do", icon: "run" },
];

export function CommandPalette({
  open,
  onOpenChange,
  all,
  first,
  agent,
  onAsk,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  all: Findable[];
  /** Shown before anything is typed, by id. */
  first: { id: string; name: string; ids: string[] }[];
  /** Who answers what nothing here does. */
  agent: string;
  onAsk?: (question: string) => void;
}) {
  useSearchKeys("mod+K", () => onOpenChange(!open));
  // The library reads this once, so it stays the same array while nothing
  // in it has changed.
  const mark = all.map((one) => `${one.id}|${one.name}|${one.note}`).join("\n");
  const things: Thing[] = useMemo(
    () =>
      all.map((one) => ({
        id: one.id,
        kind: one.kind,
        name: one.name,
        note: one.note,
        words: one.words,
        icon: one.icon,
        keys: one.keys,
      })),
    [mark],
  );
  const shelves: Shelf[] = first
    .map((shelf) => ({
      id: shelf.id,
      name: shelf.name,
      things: shelf.ids
        .filter((id) => all.some((one) => one.id === id))
        .map((id) => ({ id })),
    }))
    .filter((shelf) => shelf.things.length > 0);
  return (
    <SearchPalette
      open={open}
      onOpenChange={onOpenChange}
      things={things}
      kinds={KINDS}
      shelves={shelves}
      icons="line"
      hint={onAsk ? `Find something, or ask ${agent}` : "Find something"}
      label="Find or ask"
      agent={{ name: agent }}
      onOpen={(thing) => {
        onOpenChange(false);
        all.find((one) => one.id === thing.id)?.go();
      }}
      onAsk={
        onAsk &&
        ((question) => {
          onOpenChange(false);
          onAsk(question);
        })
      }
    />
  );
}
