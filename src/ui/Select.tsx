import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

/**
 * Choosing one of a few, in this workbook's own hand.
 *
 * A browser's own dropdown is drawn by the operating system: its
 * typeface, its blue, its tick, its corners. Everything around it here
 * is Instrument Sans on warm paper with a terracotta accent, and the
 * list that opens out of it belongs to a different application
 * entirely. It is the one part of the surface nobody here has ever been
 * able to touch.
 *
 * What a native select gives away in exchange is real, so none of it is
 * given away: the keyboard works the way people's hands already know
 * (arrows, Home and End, typing the first letters of what you want,
 * Enter to take it, Escape to leave), a screen reader is told this is a
 * list of choices and which one is current, and focus goes back where
 * it came from when the list closes.
 */

export type Choice<T extends string> = {
  value: T;
  label: string;
  /** A second line, where the choice needs one. */
  hint?: string;
};

/** How long a run of typed letters counts as one word. */
const TYPING = 700;

export function Select<T extends string>({
  label,
  value,
  choices,
  onChange,
  disabled = false,
  className = "",
  invalid = false,
  id: given,
  /** Matches the trigger's width to the widest choice, for a filter row
   *  where a changing width would move everything beside it. */
  steady = false,
}: {
  label: string;
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  steady?: boolean;
  /** Marked wrong by whatever is checking the form around it. */
  invalid?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      choices.findIndex((one) => one.value === value),
    ),
  );
  const [place, setPlace] = useState({ top: 0, left: 0, width: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  // A modal dialog puts itself in the browser's top layer and everything
  // else behind it, so a list sent to the body would open out of sight.
  // It goes into the dialog it belongs to where there is one.
  const [under, setUnder] = useState<HTMLElement | null>(null);
  const made = useId();
  const id = given ?? made;
  const chosen = choices.find((one) => one.value === value);

  const shut = useCallback((back = true) => {
    setOpen(false);
    if (back) button.current?.focus();
  }, []);

  // Where the list goes: under the trigger, or above it when the bottom
  // of the window is nearer than the list is tall.
  useLayoutEffect(() => {
    if (!open) return;
    setUnder(button.current?.closest("dialog") ?? document.body);
    const box = button.current!.getBoundingClientRect();
    const tall = Math.min(choices.length * 38 + 10, 320);
    const below = window.innerHeight - box.bottom;
    setPlace({
      top:
        below < tall + 12 && box.top > tall + 12
          ? box.top - tall - 6
          : box.bottom + 6,
      left: Math.max(8, Math.min(box.left, window.innerWidth - box.width - 8)),
      width: Math.max(box.width, 180),
    });
  }, [open, choices.length]);

  // Opening puts the cursor on what is already chosen, which is where
  // somebody arrowing off it expects to start.
  useEffect(() => {
    if (!open) return;
    setAt(
      Math.max(
        0,
        choices.findIndex((one) => one.value === value),
      ),
    );
  }, [open, value, choices]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (
        !list.current?.contains(e.target as Node) &&
        !button.current?.contains(e.target as Node)
      )
        shut(false);
    };
    // A list pinned to the window has to go when the page moves under
    // it. Its own scrolling is not the page moving: bringing a choice
    // into view would otherwise close the list on the way past.
    const moved = (e?: Event) => {
      if (e && list.current?.contains(e.target as Node)) return;
      shut(false);
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", moved, true);
    };
  }, [open, shut]);

  useEffect(() => {
    if (!open) return;
    list.current
      ?.querySelector<HTMLElement>('[data-at="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [open, at]);

  /** Typing the first letters of a choice, the way a native list does. */
  const toTyped = (key: string) => {
    const now = Date.now();
    typed.current.text =
      now - typed.current.at > TYPING ? key : typed.current.text + key;
    typed.current.at = now;
    const want = typed.current.text.toLowerCase();
    const found = choices.findIndex((one) =>
      one.label.toLowerCase().startsWith(want),
    );
    if (found >= 0) setAt(found);
  };

  const keys = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      shut();
      return;
    }
    if (e.key === "Tab") {
      shut(false);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const one = choices[at];
      if (one) onChange(one.value);
      shut();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt(
        (was) =>
          (was + (e.key === "ArrowDown" ? 1 : -1) + choices.length) %
          choices.length,
      );
      return;
    }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setAt(e.key === "Home" ? 0 : choices.length - 1);
      return;
    }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey)
      toTyped(e.key);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        className={`t-select ${steady ? "t-select-steady" : ""} ${className}`}
        id={given}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={keys}
      >
        <span>{chosen?.label ?? ""}</span>
        {/* Measured but never seen: it holds the widest choice open so a
            filter row does not shuffle sideways as the choice changes. */}
        {steady && (
          <span className="t-select-widest" aria-hidden="true">
            {choices.reduce(
              (widest, one) =>
                one.label.length > widest.length ? one.label : widest,
              "",
            )}
          </span>
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={label}
            aria-activedescendant={`${id}-${at}`}
            tabIndex={-1}
            className="t-select-list"
            style={{ top: place.top, left: place.left, width: place.width }}
            onKeyDown={keys}
          >
            {choices.map((one, i) => (
              <div
                key={one.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={one.value === value}
                data-at={i === at ? "true" : undefined}
                className="t-select-choice"
                onPointerDown={(e) => {
                  // Before the click, so the list does not close under
                  // the pointer and lose the choice with it.
                  e.preventDefault();
                  onChange(one.value);
                  shut();
                }}
                onPointerEnter={() => setAt(i)}
              >
                <Check
                  size={14}
                  aria-hidden="true"
                  className={one.value === value ? "" : "t-select-unpicked"}
                />
                <span>
                  {one.label}
                  {one.hint ? <small>{one.hint}</small> : null}
                </span>
              </div>
            ))}
          </div>,
          under ?? document.body,
        )}
    </>
  );
}
