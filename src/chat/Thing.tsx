import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";
import type { Card, CardWant } from "./wants";

export const THINGS: Record<
  CardWant["kind"],
  { name: string; icon: IconName }
> = {
  money: { name: "Payments I can’t place", icon: "question" },
  month: { name: "Sign off a month", icon: "guard" },
  versions: { name: "Every version", icon: "history" },
  accounts: { name: "Accounts & files", icon: "link" },
  agents: { name: "Your agents", icon: "agent" },
  memory: { name: "What they remember", icon: "note" },
  settings: { name: "Settings", icon: "tune" },
  people: { name: "Share", icon: "people" },
};

/**
 * Something asked for, in the conversation, ready to be used there.
 *
 * It is the thing itself and not a message about it: what is done in it is
 * done, and it goes on saying how things stand. So it is not signed by an
 * agent, because no agent said it.
 */
export function Thing({
  card,
  fresh,
  onClose,
  children,
}: {
  card: Card;
  /** Just asked for: brought into view, and kept there while it fills. */
  fresh: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const at = useRef<HTMLLIElement>(null);
  const { name, icon } = THINGS[card.want.kind];
  useEffect(() => {
    const el = at.current;
    if (!fresh || !el) return;
    const show = () => el.scrollIntoView({ block: "start" });
    // It fetches what it shows, and grows as that comes. Its top stays where
    // it was put until somebody scrolls, or it has had time to settle.
    const grows = new ResizeObserver(show);
    const stop = () => {
      clearTimeout(timer);
      grows.disconnect();
      for (const by of HANDS) removeEventListener(by, stop, true);
    };
    const timer = setTimeout(stop, 2500);
    grows.observe(el);
    for (const by of HANDS) addEventListener(by, stop, true);
    return stop;
  }, [fresh]);
  return (
    <li ref={at} className="chat-turn is-thing">
      {card.said && (
        <div className="chat-ask">
          <p>{card.said}</p>
        </div>
      )}
      <article className="chat-thing" aria-label={name}>
        <header className="chat-thing-head">
          <Icon name={icon} size={16} />
          <h2>{name}</h2>
          <button
            type="button"
            className="chat-icon-button"
            aria-label={`Put ${name} away`}
            title="Put it away"
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="chat-thing-body">{children}</div>
      </article>
    </li>
  );
}
const HANDS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
