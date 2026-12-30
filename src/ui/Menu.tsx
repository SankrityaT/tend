import { useRef, type ReactNode } from "react";
import { Level } from "@/components/menus/menu";
import { useMenuLook } from "@/components/menus/rows";
import { useOpen, usePress } from "@/components/menus/trigger";
import type { Group, Item } from "@/components/menus/types";
import type { IconName } from "@/components/icons";

export type MenuItem = {
  label: string;
  icon?: IconName;
  /** A second, quieter line under the name. */
  description?: string;
  /** The keys that do the same, shown at the end: "mod+S". */
  keys?: string;
  onSelect?: () => void;
  /** More to choose from, one level further. */
  items?: MenuItem[];
  disabled?: boolean;
  /** Marks the one that is chosen now. */
  on?: boolean;
  /** Starts a new part of the menu, with a line above it. */
  parts?: boolean;
};

/** Tend's flat list, in the parts and levels the library draws. */
function grouped(items: MenuItem[], under = ""): Group[] {
  const groups: Group[] = [];
  items.forEach((item, index) => {
    const id = `${under}${index}`;
    if (!groups.length || item.parts)
      groups.push({ group: `part-${groups.length}`, items: [] });
    const line: Item = {
      id,
      name: item.label,
      icon: item.icon,
      note: item.description,
      keys: item.keys,
      off: item.disabled ? "Not now" : undefined,
      on: item.on,
      go: item.onSelect,
      items: item.items && grouped(item.items, `${id}-`),
    };
    const group = groups.at(-1)!;
    group.items.push(line);
    if (item.on !== undefined) group.one = true;
  });
  return groups;
}

/**
 * bussin ui's menu, coming out of whatever button is put in it.
 *
 * Its own trigger draws the button too. Tend's triggers are rows, faces and
 * icons of every size, so what is taken from it is everything after the
 * press: the sheet that rolls out, the light that goes with the pointer, the
 * keys and the way back.
 */
export function Menu({
  label,
  trigger,
  items,
  align = "end",
  className = "t-menu-trigger",
  wide = false,
}: {
  label: string;
  trigger: ReactNode;
  items: MenuItem[];
  align?: "start" | "end";
  className?: string;
  /** As wide as the place it is in, for a trigger that is a whole row. */
  wide?: boolean;
}) {
  const look = useMenuLook({ icons: "line", finish: "compact" });
  const root = useRef<HTMLSpanElement>(null);
  const pick = useRef<((el: Element) => void) | null>(null);
  const menu = useOpen(root);
  const press = usePress(menu.open, menu.show, menu.hide, (el) =>
    pick.current?.(el),
  );
  const groups = grouped(items);
  return (
    <span
      ref={root}
      data-menu
      className={
        wide ? "flex w-full min-w-0" : "inline-flex min-w-0 max-w-full"
      }
    >
      <button
        type="button"
        data-trigger
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        {...press}
      >
        {trigger}
      </button>
      {menu.up && (
        <Level
          label={label}
          items={groups}
          look={look}
          how="under"
          right={align === "end"}
          from={() => root.current?.querySelector("[data-trigger]")}
          out={menu.out}
          onGone={menu.gone}
          onDone={menu.hide}
          takes={menu.takes}
          first={menu.keys}
          pick={pick}
        />
      )}
    </span>
  );
}
