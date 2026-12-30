import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./context-menu.css";

/**
 * A right-click menu that behaves like the system's: it opens at the
 * pointer (or beside the row, from the keyboard), stays inside the window,
 * moves with the arrow keys, runs an item with Enter, and closes on Escape,
 * a click elsewhere, scrolling or leaving the window, returning focus to
 * where it came from.
 */
export type ContextItem =
  | {
      label: string;
      icon?: ReactNode;
      /** A keyboard shortcut or a quiet note on the right. */
      hint?: string;
      disabled?: boolean;
      danger?: boolean;
      onSelect: () => void;
    }
  | "separator";

export type ContextMenuState = {
  x: number;
  y: number;
  label: string;
  items: ContextItem[];
  /** Where focus goes back to when the menu closes. */
  returnFocus?: HTMLElement | null;
} | null;

/** Where to open for a pointer event, or beside an element for the keyboard. */
export function menuPosition(
  event: { clientX: number; clientY: number; currentTarget: Element } | null,
  element?: Element | null,
) {
  if (event && (event.clientX || event.clientY))
    return { x: event.clientX, y: event.clientY };
  const rect = (element ?? event?.currentTarget)?.getBoundingClientRect();
  return rect ? { x: rect.left + 12, y: rect.bottom - 2 } : { x: 0, y: 0 };
}

export function ContextMenu({
  menu,
  onClose,
}: {
  menu: ContextMenuState;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(
    null,
  );
  const close = useRef(onClose);
  close.current = onClose;
  // Dismissing returns focus to the row; choosing an item leaves focus to
  // what the item opens (a rename field, a confirmation).
  const restore = useRef(true);

  // Keep the whole menu on screen: flip left or up when it would overflow.
  useLayoutEffect(() => {
    if (!menu || !root.current) return setPlace(null);
    const { width, height } = root.current.getBoundingClientRect();
    const margin = 8;
    const left =
      menu.x + width + margin > innerWidth
        ? Math.max(margin, menu.x - width)
        : menu.x;
    const top =
      menu.y + height + margin > innerHeight
        ? Math.max(margin, menu.y - height)
        : menu.y;
    setPlace({ top, left });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    restore.current = true;
    const first = root.current?.querySelector<HTMLElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    first?.focus({ preventScroll: true });
    const away = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) close.current();
    };
    const leave = () => close.current();
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", leave, true);
    window.addEventListener("blur", leave);
    window.addEventListener("resize", leave);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", leave, true);
      window.removeEventListener("blur", leave);
      window.removeEventListener("resize", leave);
      if (restore.current && menu.returnFocus?.isConnected)
        menu.returnFocus.focus({ preventScroll: true });
    };
  }, [menu]);

  if (!menu) return null;
  const move = (to: "next" | "previous" | "first" | "last") => {
    const items = Array.from(
      root.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const index =
      to === "first"
        ? 0
        : to === "last"
          ? items.length - 1
          : (at + (to === "next" ? 1 : -1) + items.length) % items.length;
    items[index].focus();
  };
  return createPortal(
    <div
      ref={root}
      className="t-context-menu"
      role="menu"
      aria-label={menu.label}
      // Placed before paint, so it never shows in the wrong spot, and stays
      // focusable the whole time.
      style={{
        top: place?.top ?? menu.y,
        left: place?.left ?? menu.x,
      }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") move("next");
        else if (event.key === "ArrowUp") move("previous");
        else if (event.key === "Home") move("first");
        else if (event.key === "End") move("last");
        else if (event.key === "Escape" || event.key === "Tab") onClose();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {menu.items.map((item, index) =>
        item === "separator" ? (
          <div key={`sep-${index}`} role="separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={item.danger ? "is-danger" : undefined}
            disabled={item.disabled}
            onClick={() => {
              restore.current = false;
              onClose();
              item.onSelect();
            }}
          >
            <span className="t-context-icon" aria-hidden="true">
              {item.icon}
            </span>
            <span className="t-context-label">{item.label}</span>
            {item.hint && <small>{item.hint}</small>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
