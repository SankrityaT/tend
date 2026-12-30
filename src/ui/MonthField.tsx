import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";

/**
 * A month, chosen the way a month is thought about.
 *
 * The last thing on this screen the browser was still drawing itself.
 * `<input type="month">` opens the operating system's own calendar, in
 * its typeface and its blue, beside a page in Instrument Sans on warm
 * paper, and on Firefox it draws no picker at all, so the same field was
 * a calendar on one machine and a bare text box on another.
 *
 * A period is not a date. Nobody picking which month they are reporting
 * wants a grid of thirty-one days to pick the first of them, so this is
 * a year and twelve months, which is the shape of the decision. The
 * value stays YYYY-MM, exactly what the native field gave, so nothing
 * around it has to know this changed.
 *
 * What the native field gave away is kept: arrows move through the
 * months and wrap into the next year the way a calendar does, Page
 * Up and Page Down change the year, Home and End go to January and
 * December, Enter takes what is under the cursor, Escape leaves it as
 * it was, and focus returns to where it came from.
 */

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A month as it is written down, or nothing if it is not one. */
function read(value: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value.trim());
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

const write = (year: number, month: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;

export function said(value: string) {
  const at = read(value);
  return at ? `${MONTHS[at.month - 1]} ${at.year}` : "";
}

export function MonthField({
  label,
  value,
  onChange,
  disabled = false,
  required = false,
  invalid = false,
  earliest = 1900,
  latest = 9999,
  id: given,
  className = "",
}: {
  /** What this field is, for whoever is listening rather than looking. */
  label: string;
  /** YYYY-MM, or "" for nothing chosen yet. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  earliest?: number;
  latest?: number;
  id?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = read(value);
  // The year on show, which is not the year chosen: somebody looking for
  // last December should not have to choose it to see it.
  const [year, setYear] = useState(
    () => chosen?.year ?? new Date().getFullYear(),
  );
  const [at, setAt] = useState(() => (chosen?.month ?? 1) - 1);
  const [place, setPlace] = useState({ top: 0, left: 0, width: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState<HTMLElement | null>(null);
  const made = useId();
  const id = given ?? made;

  const shut = useCallback((back = true) => {
    setOpen(false);
    if (back) button.current?.focus();
  }, []);

  // Opening starts on the month already chosen, which is where somebody
  // arrowing off it expects to be.
  useEffect(() => {
    if (!open) return;
    const now = read(value);
    setYear(now?.year ?? new Date().getFullYear());
    setAt((now?.month ?? 1) - 1);
  }, [open, value]);

  useLayoutEffect(() => {
    if (!open) return;
    const box = button.current!.getBoundingClientRect();
    // Twelve months in three columns want one width, not the field's: a
    // period field runs the width of the form it sits in, and a grid
    // stretched to match it puts an inch between Jan and Mar.
    const wide = 260;
    const tall = 236;
    const below = window.innerHeight - box.bottom;
    setPlace({
      top:
        below < tall + 12 && box.top > tall + 12
          ? box.top - tall - 6
          : box.bottom + 6,
      left: Math.max(8, Math.min(box.left, window.innerWidth - wide - 8)),
      width: wide,
    });
  }, [open]);

  useEffect(() => {
    if (!open || !under) return;
    // Brought into view by the browser it would scroll what it is on, and
    // that shuts it.
    panel.current?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      if (
        !panel.current?.contains(e.target as Node) &&
        !button.current?.contains(e.target as Node)
      )
        shut(false);
    };
    // Pinned to the window, so it goes when the field moves under it. What
    // scrolls somewhere else, such as an answer coming in behind the dialog,
    // moves nothing here.
    const moved = (e: Event) => {
      if (e.type === "scroll" && !(e.target as Node).contains(button.current))
        return;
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
  }, [open, under, shut]);

  const within = (y: number) => y >= earliest && y <= latest;
  const take = (month: number, y = year) => {
    if (!within(y)) return;
    onChange(write(y, month));
    shut();
  };
  /** Moving off the edge of a year lands in the next one, the way it
   *  does on a wall calendar. */
  const step = (by: number) => {
    const to = at + by;
    if (to < 0) {
      if (!within(year - 1)) return;
      setYear(year - 1);
      setAt(to + 12);
    } else if (to > 11) {
      if (!within(year + 1)) return;
      setYear(year + 1);
      setAt(to - 12);
    } else setAt(to);
  };

  const keys = (e: React.KeyboardEvent) => {
    // Tab is how somebody leaves: the panel closes and hands focus back to
    // the field, and the browser's own Tab carries on from there.
    if (e.key === "Tab") {
      shut();
      return;
    }
    // A month button is never tabbed to (they are all tabIndex -1), but a
    // pointer can leave one focused, and Enter there means that month
    // rather than wherever the cursor happens to sit.
    if (
      (e.key === "Enter" || e.key === " ") &&
      (e.target as HTMLElement).closest("button")
    )
      return;
    const go: Record<string, () => void> = {
      ArrowRight: () => step(1),
      ArrowLeft: () => step(-1),
      ArrowDown: () => step(3),
      ArrowUp: () => step(-3),
      Home: () => setAt(0),
      End: () => setAt(11),
      PageDown: () => within(year + 1) && setYear(year + 1),
      PageUp: () => within(year - 1) && setYear(year - 1),
      Enter: () => take(at + 1),
      " ": () => take(at + 1),
      Escape: () => shut(),
    };
    const run = go[e.key];
    if (!run) return;
    e.preventDefault();
    // Escape here means this panel. Without this it reached the dialog
    // the panel was opened inside and shut the whole thing.
    e.stopPropagation();
    run();
  };

  return (
    <>
      <button
        type="button"
        ref={button}
        id={id}
        className={`t-select t-month ${className}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={value ? `${label}: ${said(value)}` : label}
        aria-invalid={invalid || (required && !chosen) || undefined}
        onClick={() => {
          setUnder(button.current?.closest("dialog") ?? document.body);
          setOpen((was) => !was);
        }}
      >
        <span className={chosen ? "" : "t-month-empty"}>
          {chosen ? said(value) : "Choose a month"}
        </span>
        <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open &&
        under &&
        createPortal(
          <div
            ref={panel}
            className="t-select-list t-month-panel"
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={keys}
            onBlur={(e) => {
              const to = e.relatedTarget as Node | null;
              if (
                to &&
                !panel.current?.contains(to) &&
                !button.current?.contains(to)
              )
                shut(false);
            }}
            style={{ top: place.top, left: place.left, width: place.width }}
          >
            <div className="t-month-year">
              <button
                type="button"
                className="chat-icon-button"
                tabIndex={-1}
                aria-label="The year before"
                disabled={!within(year - 1)}
                onClick={() => setYear(year - 1)}
              >
                <ChevronLeft size={15} strokeWidth={1.75} />
              </button>
              <strong aria-live="polite">{year}</strong>
              <button
                type="button"
                className="chat-icon-button"
                tabIndex={-1}
                aria-label="The year after"
                disabled={!within(year + 1)}
                onClick={() => setYear(year + 1)}
              >
                <ChevronRight size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="t-month-grid">
              {MONTHS.map((name, i) => {
                const is = chosen?.year === year && chosen.month === i + 1;
                return (
                  <button
                    key={name}
                    type="button"
                    tabIndex={-1}
                    className="t-month-one"
                    data-at={at === i}
                    data-chosen={is}
                    aria-current={is || undefined}
                    onClick={() => take(i + 1)}
                    onPointerEnter={() => setAt(i)}
                  >
                    {name.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </div>,
          under,
        )}
    </>
  );
}
