import { useEffect, useState } from "react";
import { api } from "../api";
import type { CardWant } from "./wants";

/**
 * The one thing worth doing about the books, on the screen people
 * actually open.
 *
 * Somebody opening the app does not have a place in mind to go to, they
 * have a question, and it is always whether there is anything they need to
 * do. Most days the honest answer is no, and on
 * those days this says nothing at all rather than manufacturing a
 * prompt: a notice that is always there is furniture, and furniture is
 * not read.
 *
 * Above a conversation it can be put off. It is back the next day, or as
 * soon as it has something else to say.
 */
const LATER = "tend:books-later";
const today = () => new Date().toDateString();
const putOff = (text: string) => {
  try {
    return localStorage.getItem(LATER) === `${today()} ${text}`;
  } catch {
    return false;
  }
};

export function BooksNote({
  revision,
  waits = false,
  onOpen,
}: {
  revision: number;
  /** Brings what it is about into the conversation. */
  onOpen: (want: CardWant) => void;
  /** Beside other things to do: with a way to say not now. */
  waits?: boolean;
}) {
  const [next, setNext] = useState<{ next: string; nextAt: string } | null>(
    null,
  );
  const [later, setLater] = useState("");
  useEffect(() => {
    let live = true;
    void api<{ next: string | null; nextAt: string | null }>("/books")
      .then((out) => {
        if (live && out.next && out.nextAt)
          setNext({ next: out.next, nextAt: out.nextAt });
        else if (live) setNext(null);
      })
      .catch(() => {
        // A first screen must not carry an error about a question
        // nobody asked.
      });
    return () => {
      live = false;
    };
  }, [revision]);

  if (!next || (waits && (later === next.next || putOff(next.next))))
    return null;
  const period = /[?&]period=(\d{4}-\d{2})/.exec(next.nextAt)?.[1];
  const about: CardWant = next.nextAt.startsWith("month")
    ? { kind: "month", ...(period ? { period } : {}) }
    : next.nextAt === "money"
      ? { kind: "money" }
      : { kind: "accounts" };
  return (
    <div className="chat-books-note" role="note" aria-label="About the books">
      <span>{next.next}</span>
      {waits && (
        <button
          type="button"
          className="t-button t-button-ghost t-button-small"
          title="Until tomorrow"
          onClick={() => {
            try {
              localStorage.setItem(LATER, `${today()} ${next.next}`);
            } catch {
              // Then only for as long as this page is open.
            }
            setLater(next.next);
          }}
        >
          Not now
        </button>
      )}
      <button
        type="button"
        className="t-button t-button-small"
        onClick={() => onOpen(about)}
      >
        {about.kind === "money" ? "Go ahead, ask" : "Look at it"}
      </button>
    </div>
  );
}
