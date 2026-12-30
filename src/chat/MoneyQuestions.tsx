import { useCallback, useEffect, useState } from "react";
import type { Brief } from "../../server/knowledge/service";
import { api } from "../api";

/**
 * Money that arrived and nobody has said what it was.
 *
 * It is asked about the way a person would ask: one payer at a time, in
 * words anybody has, and the answer is written beside each payment in the
 * sheet and remembered. What it knows already it offers to fill in; what it
 * has a good idea of is one press. What is asked, and when it stops, is
 * decided by the engine in server/knowledge, not here.
 */
const USUALLY = [
  "Sales",
  "A customer paid me",
  "My own money put in",
  "A loan",
  "A refund",
];

type Payment = Brief["questions"][number]["lines"][number];
const day = (at: string) =>
  new Date(`${at}T12:00:00Z`).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
function amount(line: Payment) {
  if (line.amount === null) return "Some money";
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  try {
    return line.amount.toLocaleString("en", {
      ...digits,
      ...(line.currency ? { style: "currency", currency: line.currency } : {}),
    });
  } catch {
    return `${line.amount.toLocaleString("en", digits)} ${line.currency}`;
  }
}
/** A bank shouts. "SQUARE INC DEPOSIT" is Square Inc Deposit. */
const quietly = (what: string) =>
  what === what.toUpperCase()
    ? what.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    : what;

export function MoneyQuestions({
  revision,
  onChanged,
  onOpen,
  onBring,
}: {
  revision: number;
  /** The workbook moved on, so whoever holds its version has to know. */
  onChanged: () => Promise<unknown>;
  onOpen: (sheet: string, row: number) => void;
  onBring: () => void;
}) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [words, setWords] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setBrief(await api<Brief>("/knowledge"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, revision]);

  const wrong = error && (
    <p className="tend-wrong" role="alert">
      {error}
    </p>
  );
  if (!brief)
    return (
      wrong || (
        <p className="tend-quiet" role="status">
          Looking through the bank lines…
        </p>
      )
    );
  const send = async (path: string, body: object, writes = true) => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/knowledge/${path}`, { revision: brief.revision, ...body });
      setWords("");
      if (writes) await onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    setSaving(false);
  };

  const known = brief.known.reduce((sum, one) => sum + one.lines.length, 0);
  const now = brief.questions[0];
  const first = now?.lines[0];
  const many = now?.lines.length ?? 0;
  return (
    <div className="money" aria-busy={saving}>
      {known > 0 && (
        <div className="money-known">
          <p>
            I know what {known === 1 ? "this one is" : `these ${known} are`}:{" "}
            {brief.known
              .slice(0, 3)
              .map((one) => `${quietly(one.name)} is ${one.belief.value}`)
              .join(", ")}
            {brief.known.length > 3 ? ", and so on" : ""}.
          </p>
          <button
            type="button"
            className="t-button t-button-primary t-button-small"
            disabled={saving}
            onClick={() => void send("fill", {})}
          >
            {known === 1 ? "Fill it in" : "Fill them in"}
          </button>
        </div>
      )}
      {now && first ? (
        <>
          <p className="money-ask">
            {many > 1 ? (
              <>
                <b>{many} payments</b> came in from <b>{quietly(now.name)}</b>
                .{" "}
              </>
            ) : (
              <>
                <b>{amount(first)}</b> came in on {day(first.date)} from{" "}
                <b>{quietly(now.name)}</b>.{" "}
              </>
            )}
            {now.guess
              ? `${now.guess.value}, I think: ${now.guess.why}. Right?`
              : many > 1
                ? "What are they?"
                : "What was it?"}
          </p>
          {many > 1 && (
            <ul className="money-lines">
              {now.lines.slice(0, 6).map((line) => (
                <li key={`${line.sheet}${line.row}`}>
                  <button
                    type="button"
                    className="tend-ref"
                    title="See it in the sheet"
                    onClick={() => onOpen(line.sheet, line.row)}
                  >
                    {day(line.date)} · {amount(line)}
                  </button>
                </li>
              ))}
              {many > 6 && <li>and {many - 6} more</li>}
            </ul>
          )}
          <div className="money-usually">
            {now.guess && (
              <button
                type="button"
                className="t-button t-button-primary t-button-small"
                disabled={saving}
                onClick={() =>
                  void send("answer", {
                    subject: now.subject,
                    value: now.guess!.value,
                  })
                }
              >
                Yes, {now.guess.value}
              </button>
            )}
            {USUALLY.filter((one) => one !== now.guess?.value).map((one) => (
              <button
                key={one}
                type="button"
                className="t-button t-button-small"
                disabled={saving}
                onClick={() =>
                  void send("answer", { subject: now.subject, value: one })
                }
              >
                {one}
              </button>
            ))}
          </div>
          <form
            className="money-say"
            onSubmit={(event) => {
              event.preventDefault();
              if (words.trim())
                void send("answer", {
                  subject: now.subject,
                  value: words.trim(),
                });
            }}
          >
            <input
              className="tend-text"
              aria-label="What it was"
              placeholder="Or say it in your own words"
              maxLength={120}
              value={words}
              disabled={saving}
              onChange={(event) => setWords(event.target.value)}
            />
            {words.trim() && (
              <button
                type="submit"
                className="t-button t-button-primary"
                disabled={saving}
              >
                Save
              </button>
            )}
          </form>
          <footer>
            <span role="status">
              {saving
                ? "Writing it in the sheet…"
                : brief.questions.length > 1
                  ? `${brief.questions.length - 1} more after this. I’ll remember your answer.`
                  : "Last one. I’ll remember your answer."}
            </span>
            <button
              type="button"
              className="t-button t-button-ghost t-button-small"
              disabled={saving}
              onClick={() => void send("skip", { subject: now.subject }, false)}
            >
              Skip
            </button>
          </footer>
        </>
      ) : (
        !known && (
          <div className="money-done">
            <p>
              {brief.bank
                ? "Nothing to ask. I know what every payment is, or you told me to leave it."
                : "Bring in a bank statement, and I’ll ask about anything I can’t place."}
            </p>
            {!brief.bank && (
              <button type="button" className="t-button" onClick={onBring}>
                Bring in a statement
              </button>
            )}
          </div>
        )
      )}
      {wrong}
    </div>
  );
}
