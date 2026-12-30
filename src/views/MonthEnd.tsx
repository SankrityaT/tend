import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/buttons/button";
import { Accordion } from "@/components/accordion/accordion";
import { toast } from "@/components/toasts/toasts";
import type { Line, Outstanding } from "../../server/closing";
import { api, month } from "../api";
import { Icon } from "../ui/Icon";

/**
 * Month end, in the conversation where it is asked for.
 *
 * Closing a month is saying it is finished and the numbers in it can be
 * relied on, and all of the value is in what is in the way of saying it. So
 * this is one month, how far along it is, and the things still open, in
 * the words of somebody who would have to go and deal with them. Each can be
 * dealt with where it stands: what is said about a line is written onto that
 * line in the workbook, and is never asked again.
 *
 * Nothing is prevented. A month can be signed with things open, because
 * sometimes that is the right call and the person making it knows why. It
 * has to be held rather than pressed, and what was open is written down.
 */

type MonthState = {
  period: string;
  closed: { at: string; by: string } | null;
  ready: boolean;
  outstanding: Outstanding[];
  drift: string | null;
  empty: boolean;
};
type Answer = {
  revision: number;
  ready: boolean;
  why?: string;
  outstanding?: Outstanding[];
  deposits: number;
  tied: number;
  bank?: string[];
  closed: {
    at: string;
    by: string;
    sheet: string;
    closedOver: string[];
    touches?: { at: string; by: string; what: string; says: string }[];
  } | null;
  drift: string | null;
  held: {
    id: string;
    kind: "new" | "restated" | "annotation" | "withdrawal";
    says: string;
    seen: number;
  }[];
  came: {
    currency: string;
    takings: { count: number; gross: number; kept: number; net: number } | null;
    bank: { in: { total: number }; out: { total: number }; net: number } | null;
    says: string[];
    caveat: string;
  } | null;
  tax: {
    usualRate: number | null;
    notes: { kind: string; says: string; at?: string }[];
    caveat: string;
  } | null;
};

const REFUSED: Record<Answer["held"][number]["kind"], string> = {
  new: "Arrived late",
  restated: "Changed by the provider",
  annotation: "Learned late",
  withdrawal: "Withdrawn by the provider",
};
/** What money that nothing explains usually turns out to be. */
const USUALLY = [
  "A customer paid by transfer",
  "My own money put in",
  "A loan or a grant",
  "A refund from a supplier",
];

const thisMonth = () => new Date().toISOString().slice(0, 7);
const shift = (period: string, by: number) => {
  const at = new Date(period + "-01T12:00:00Z");
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
};
const short = (period: string) =>
  new Date(period + "-01T12:00:00Z").toLocaleDateString("en", {
    month: "short",
    timeZone: "UTC",
  });
const nameOnly = (period: string) => month(period).split(" ")[0];
const day = (at: string) =>
  new Date(at).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const shortDay = (at: string) =>
  new Date(at + "T12:00:00Z").toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
/** The work record writes dates the way a file does. People don't. */
const spoken = (text: string) =>
  text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (at) => shortDay(at));
const amountOf = (value: number | null, currency = "") => {
  if (value === null) return "Unknown";
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  try {
    return value.toLocaleString("en", {
      ...digits,
      ...(currency ? { style: "currency", currency } : {}),
    });
  } catch {
    // A code this browser has no name for still has an amount.
    return `${value.toLocaleString("en", digits)} ${currency}`;
  }
};
const things = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function MonthEnd({
  revision,
  period: asked,
  bank,
  onPeriod,
  onChanged,
  onOpenSheet,
  onOpenCell,
  onBringStatement,
  onOpenAccounts,
  onlyFor = null,
}: {
  /** Who alone can sign a month, where that is somebody else. */
  onlyFor?: string | null;
  revision: number;
  period?: string;
  /** There is a bank sheet to tie the month to. */
  bank: boolean;
  onPeriod: (period: string) => void;
  /** The workbook moved on, so whoever holds its version has to know. */
  onChanged: () => void;
  onOpenSheet: (sheet: string) => void;
  onOpenCell: (address: string) => void;
  onBringStatement: () => void;
  onOpenAccounts: () => void;
}) {
  const [months, setMonths] = useState<MonthState[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [reopening, setReopening] = useState(false);
  const [why, setWhy] = useState("");
  // A month is usually closed once it is over, so that is where this starts.
  const period = asked ?? shift(thisMonth(), -1);
  const name = month(period);

  const look = useCallback(async () => {
    setError("");
    try {
      const [all, one] = await Promise.all([
        api<MonthState[]>("/months"),
        api<Answer>(`/close?period=${period}`),
      ]);
      setMonths(all);
      setAnswer(one);
    } catch (e) {
      setAnswer(null);
      setError((e as Error).message);
    }
  }, [period]);
  useEffect(() => {
    void look();
  }, [look, revision]);
  useEffect(() => {
    setReopening(false);
    setWhy("");
  }, [period]);

  const open = answer?.outstanding ?? [];
  const closed = answer?.closed ?? null;
  const running = period >= thisMonth();
  const mine = months.find((one) => one.period === period);
  const nothing = !closed && !open.length && (mine?.empty ?? false);
  const of = (...kinds: Outstanding["kind"][]) =>
    open.filter((one) => kinds.includes(one.kind));

  const act = async (path: string, body: object) => {
    try {
      await api(path, { revision: answer?.revision, ...body });
      onChanged();
      await look();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const sign = async () => {
    // The button goes back to its first words when this was refused.
    if (!(await act("/close", { period, bank: answer?.bank ?? [], from: [] })))
      throw new Error("Not signed");
    toast({
      title: `${name} is signed off`,
      says: "Written onto a sheet of its own. Anything that changes it later says so.",
      about: { icon: "guard" },
    });
  };
  const reopen = async () => {
    if (!why.trim()) return;
    if (!(await act("/close/reopen", { period, why }))) return;
    setReopening(false);
    setWhy("");
  };
  /** Written onto that row of the workbook, where it can be changed later. */
  const decide = async (line: Line, says: string, title: string) => {
    if (
      !(await act("/reconcile/decide", {
        sheet: line.sheet,
        row: line.row,
        says,
      }))
    )
      return false;
    toast({
      title,
      says: `${line.what}, ${amountOf(line.amount, line.currency)}`,
      about: { icon: "note" },
    });
    return true;
  };

  const strip = [...months].reverse();
  const stateOf = (one: MonthState) =>
    one.drift
      ? "moved"
      : one.closed
        ? "signed"
        : one.period >= thisMonth()
          ? "now"
          : one.empty
            ? "empty"
            : one.ready
              ? "ready"
              : "open";
  const SAYS = {
    moved: "changed since it was signed",
    signed: "signed off",
    now: "still running",
    empty: "nothing in it",
    ready: "ready to sign",
    open: "not finished",
  };
  const steps: {
    name: string;
    state: "done" | "open" | "waits";
    says: string;
  }[] = [
    {
      name: "Everything in",
      state: closed || !of("missing").length ? "done" : "open",
      says: things(
        of("missing").length,
        "sheet stops early",
        "sheets stop early",
      ),
    },
    {
      name: "Nothing pending",
      state: closed || !of("pending").length ? "done" : "open",
      says: "Amounts can still change",
    },
    {
      name: "All matched",
      state: closed || !of("undecided", "unexplained").length ? "done" : "open",
      says: things(
        of("undecided", "unexplained").length,
        "without an answer",
        "without an answer",
      ),
    },
    {
      name: "Signed off",
      state: closed ? "done" : "waits",
      says: "",
    },
  ];

  return (
    <section className="month-end" aria-label="Month end">
      {!bank && !strip.some((one) => one.closed) ? (
        <div className="tend-card month-first">
          <span className="t-empty-symbol" aria-hidden="true">
            <Icon name="guard" size={20} />
          </span>
          <h2>Bring in a bank statement to start</h2>
          <p>
            A month is finished when what you took ties to what reached the
            bank. A statement (.ofx, .qfx or .csv) or a connected account is
            enough.
          </p>
          <div className="month-doings">
            <Button kind="main" icon="upload" onPress={onBringStatement}>
              Bring in a statement
            </Button>
            <Button icon="link" onPress={onOpenAccounts}>
              Connect an account
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="month-strip" role="group" aria-label="Months">
            {strip.map((one) => {
              const state = stateOf(one);
              return (
                <button
                  key={one.period}
                  type="button"
                  className={`month-chip is-${state}`}
                  aria-pressed={one.period === period}
                  aria-label={`${month(one.period)}, ${SAYS[state]}`}
                  title={`${month(one.period)}: ${SAYS[state]}`}
                  onClick={() => onPeriod(one.period)}
                >
                  <span className="month-mark" aria-hidden="true">
                    {state === "signed" ? (
                      <Icon name="done" size={12} />
                    ) : state === "moved" ? (
                      <Icon name="trouble" size={12} />
                    ) : null}
                  </span>
                  {short(one.period)}
                </button>
              );
            })}
          </div>

          {error && (
            <p className="tend-wrong" role="alert">
              <Icon name="trouble" size={16} /> {error}
            </p>
          )}

          {answer && (
            <section
              className="tend-card month-card"
              aria-label="Close the month"
            >
              <div className="month-card-head">
                <h2>{name}</h2>
                <p>
                  {closed
                    ? `Signed off by ${closed.by} on ${day(closed.at)}`
                    : nothing
                      ? "Nothing happened in it, so there is nothing to sign."
                      : running
                        ? "Still running. It can be signed once it is over."
                        : answer.ready
                          ? "Nothing is in the way of signing it off."
                          : `${things(open.length, "thing", "things")} to look at before it is finished.`}
                </p>
              </div>

              {!nothing && (
                <ol className="month-steps" aria-label={`Closing ${name}`}>
                  {steps.map((step) => (
                    <li key={step.name} className={`is-${step.state}`}>
                      <span className="month-step-mark" aria-hidden="true">
                        {step.state === "done" && (
                          <Icon name="done" size={12} />
                        )}
                      </span>
                      <span>
                        <b>{step.name}</b>
                        {step.state === "open" && <small>{step.says}</small>}
                      </span>
                    </li>
                  ))}
                </ol>
              )}

              {answer.drift && (
                <p className="tend-wrong" role="status">
                  <Icon name="trouble" size={16} /> {spoken(answer.drift)}
                </p>
              )}

              {!closed && (
                <>
                  <Notes
                    name="Not everything is in yet"
                    list={of("missing")}
                    onOpenSheet={onOpenSheet}
                  />
                  <Notes
                    name="More than one currency"
                    list={of("currency")}
                    onOpenSheet={onOpenSheet}
                  />
                  <Notes
                    name="Still moving at the bank"
                    list={of("pending")}
                    onOpenSheet={onOpenSheet}
                  />
                  <Lines
                    name={things(
                      of("undecided").length,
                      "deposit not matched",
                      "deposits not matched",
                    )}
                    says="Paid out to you, and not certain which bank entry it became."
                    list={of("undecided")}
                    onOpenCell={onOpenCell}
                    onDecide={decide}
                  />
                  <Lines
                    name={things(
                      of("unexplained").length,
                      "payment nothing explains",
                      "payments nothing explains",
                    )}
                    says={
                      <>
                        They reached the bank, and nothing here says what they
                        are. Say it once, or{" "}
                        <button
                          type="button"
                          className="t-link-button"
                          onClick={onOpenAccounts}
                        >
                          connect the till
                        </button>{" "}
                        that sends them.
                      </>
                    }
                    list={of("unexplained")}
                    onOpenCell={onOpenCell}
                    onDecide={decide}
                  />
                </>
              )}

              {closed ? (
                <div className="month-doings">
                  <Button
                    kind="main"
                    icon="sheet"
                    onPress={() => onOpenSheet(closed.sheet)}
                  >
                    Open the signed sheet
                  </Button>
                  {period < shift(thisMonth(), -1) && (
                    <Button
                      icon="next"
                      onPress={() => onPeriod(shift(period, 1))}
                    >
                      {`On to ${nameOnly(shift(period, 1))}`}
                    </Button>
                  )}
                  {!reopening && !onlyFor && (
                    <Button
                      kind="plain"
                      icon="undo"
                      onPress={() => setReopening(true)}
                    >
                      Open it again
                    </Button>
                  )}
                </div>
              ) : (
                !nothing && (
                  <div className="month-doings">
                    <Button
                      kind="main"
                      icon="guard"
                      hold={!answer.ready}
                      off={
                        onlyFor
                          ? `Only ${onlyFor} can sign a month off`
                          : running
                            ? "It can be signed once the month is over"
                            : false
                      }
                      says={{
                        busy: "Signing",
                        done: "Signed off",
                        failed: "Not signed. Try again",
                        hint: "Keep holding to sign",
                      }}
                      onPress={sign}
                    >
                      {answer.ready
                        ? `Sign ${nameOnly(period)} off`
                        : `Sign ${nameOnly(period)} as it stands`}
                    </Button>
                    {!answer.ready && !running && (
                      <span className="tend-quiet">
                        Hold to sign. What is still open is written down with
                        it.
                      </span>
                    )}
                  </div>
                )
              )}

              {reopening && (
                <form
                  className="month-reopen"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void reopen();
                  }}
                >
                  <label htmlFor="month-why">
                    Why is {nameOnly(period)} being opened again?
                  </label>
                  <div>
                    <input
                      id="month-why"
                      className="tend-text"
                      autoFocus
                      value={why}
                      maxLength={200}
                      placeholder="A supplier credit arrived late"
                      onChange={(event) => setWhy(event.target.value)}
                    />
                    <Button
                      off={why.trim() ? false : "Say why first"}
                      onPress={reopen}
                    >
                      Open it
                    </Button>
                    <Button
                      kind="plain"
                      onPress={() => {
                        setReopening(false);
                        setWhy("");
                      }}
                    >
                      Leave it signed
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}

          {answer?.came && (answer.came.takings || answer.came.bank) && (
            <section
              className="tend-card month-came"
              aria-label={`What ${name} came to`}
            >
              <h2>What it came to</h2>
              <dl>
                {answer.came.takings && (
                  <div>
                    <dt>Taken</dt>
                    <dd>
                      {amountOf(
                        answer.came.takings.gross,
                        answer.came.currency,
                      )}
                    </dd>
                    <small>
                      {things(answer.came.takings.count, "sale", "sales")}
                    </small>
                  </div>
                )}
                {answer.came.bank && (
                  <>
                    <div>
                      <dt>Reached the bank</dt>
                      <dd>
                        {amountOf(
                          answer.came.bank.in.total,
                          answer.came.currency,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Went out</dt>
                      <dd>
                        {amountOf(
                          Math.abs(answer.came.bank.out.total),
                          answer.came.currency,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Left over</dt>
                      <dd>
                        {amountOf(answer.came.bank.net, answer.came.currency)}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              <p className="tend-quiet">{answer.came.caveat}</p>
            </section>
          )}

          {answer && (
            <Accordion
              className="month-more"
              sections={[
                ...(answer.held.length
                  ? [
                      {
                        id: "held",
                        icon: "download" as const,
                        name: "Waiting to go into this month",
                        says: things(answer.held.length, "line", "lines"),
                        body: (
                          <ul className="month-lines">
                            {answer.held.slice(0, 12).map((one) => (
                              <li key={one.id}>
                                <b>{REFUSED[one.kind]}.</b> {spoken(one.says)}
                                {one.seen > 1
                                  ? ` Offered ${one.seen} times.`
                                  : ""}
                              </li>
                            ))}
                            <li>
                              Nothing was changed in the month. Opening it again
                              lets these in.
                            </li>
                          </ul>
                        ),
                      },
                    ]
                  : []),
                ...(closed?.closedOver.length
                  ? [
                      {
                        id: "over",
                        icon: "note" as const,
                        name: "Still open when it was signed",
                        says: things(
                          closed.closedOver.length,
                          "thing",
                          "things",
                        ),
                        body: (
                          <ul className="month-lines">
                            {closed.closedOver.map((one) => (
                              <li key={one}>{spoken(one)}</li>
                            ))}
                          </ul>
                        ),
                      },
                    ]
                  : []),
                ...(closed?.touches?.length
                  ? [
                      {
                        id: "touches",
                        icon: "history" as const,
                        name: "Changed after it was signed",
                        says: things(closed.touches.length, "time", "times"),
                        body: (
                          <ul className="month-lines">
                            {closed.touches.slice(0, 12).map((one) => (
                              <li key={one.at + one.by}>
                                <b>{one.by}</b> {one.what}, {day(one.at)}.{" "}
                                {spoken(one.says)}
                              </li>
                            ))}
                          </ul>
                        ),
                      },
                    ]
                  : []),
                ...(answer.came?.says.length
                  ? [
                      {
                        id: "came",
                        icon: "read" as const,
                        name: "The month in words",
                        body: (
                          <ul className="month-lines">
                            {answer.came.says.map((one) => (
                              <li key={one}>{spoken(one)}</li>
                            ))}
                          </ul>
                        ),
                      },
                    ]
                  : []),
                ...(answer.tax?.notes.length
                  ? [
                      {
                        id: "tax",
                        icon: "sheet" as const,
                        name: "About the tax in it",
                        body: (
                          <ul className="month-lines">
                            {answer.tax.notes.map((one) => (
                              <li key={one.kind + one.says}>
                                {spoken(one.says)}
                              </li>
                            ))}
                            <li>{answer.tax.caveat}</li>
                          </ul>
                        ),
                      },
                    ]
                  : []),
                ...(bank
                  ? [
                      {
                        id: "whole",
                        icon: "compare" as const,
                        name: "Every deposit against the bank",
                        says: answer.deposits
                          ? `${answer.tied} of ${answer.deposits} tie this month`
                          : "All months together",
                        body: (
                          <Whole
                            revision={revision}
                            bank={answer.bank ?? []}
                            onWritten={onChanged}
                          />
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </>
      )}
    </section>
  );
}

/** Things that are open and have nothing to answer: something to go and get. */
function Notes({
  name,
  list,
  onOpenSheet,
}: {
  name: string;
  list: Outstanding[];
  onOpenSheet: (sheet: string) => void;
}) {
  if (!list.length) return null;
  return (
    <section className="month-group" aria-label={name}>
      <h3>{name}</h3>
      <ul className="month-open">
        {list.map((one) => (
          <li key={one.says}>
            <p>{spoken(one.says)}</p>
            {one.at && (
              <button
                type="button"
                className="tend-ref"
                onClick={() => onOpenSheet(one.at!)}
              >
                {one.at}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Lines of money without an answer, each with somewhere to give one. */
function Lines({
  name,
  says,
  list,
  onOpenCell,
  onDecide,
}: {
  name: string;
  says: ReactNode;
  list: Outstanding[];
  onOpenCell: (address: string) => void;
  /** Resolves false when it was refused. */
  onDecide: (line: Line, says: string, title: string) => Promise<boolean>;
}) {
  const [saying, setSaying] = useState<string | null>(null);
  const [words, setWords] = useState("");
  if (!list.length) return null;
  return (
    <section className="month-group" aria-label={name}>
      <h3>{name}</h3>
      <p>{says}</p>
      <ul className="month-open">
        {list.map((one) => {
          const line = one.line;
          if (!line)
            return (
              <li key={one.says}>
                <p>{one.says.replace(/^and /, "And ")}</p>
              </li>
            );
          const id = one.at ?? `${line.sheet}${line.row}`;
          // What is said goes onto the bank's line: it is the bank that
          // shows money nobody here has accounted for.
          const onto = one.deposit ? one.perhaps : line;
          return (
            <li key={id} className={saying === id ? "is-saying" : undefined}>
              <time dateTime={line.date}>{shortDay(line.date)}</time>
              <span className="month-what">
                <b>{line.what}</b>
                {one.deposit && (
                  <small>
                    {one.perhaps
                      ? `Likely ${one.perhaps.what} on ${shortDay(one.perhaps.date)}, ${amountOf(one.perhaps.amount, one.perhaps.currency)}${one.outBy ? `, out by ${amountOf(Math.abs(one.outBy), line.currency)}` : ""}`
                      : spoken(one.why ?? "Nothing on the bank matches it.")}
                  </small>
                )}
              </span>
              <span className="month-amount">
                {amountOf(line.amount, line.currency)}
              </span>
              {one.at?.includes("!") && (
                <button
                  type="button"
                  className="tend-ref"
                  onClick={() => onOpenCell(one.at!)}
                >
                  {one.at}
                </button>
              )}
              <span className="month-answer">
                {one.deposit && one.perhaps && (
                  <Button
                    size="small"
                    icon="done"
                    onPress={async () => {
                      if (
                        !(await onDecide(one.perhaps!, one.deposit!, "Matched"))
                      )
                        throw new Error("Not saved");
                    }}
                  >
                    That is it
                  </Button>
                )}
                {onto && saying !== id && (
                  <Button
                    size="small"
                    kind={one.deposit ? "plain" : "quiet"}
                    onPress={() => {
                      setWords("");
                      setSaying(id);
                    }}
                  >
                    {one.deposit ? "Something else" : "Say what it is"}
                  </Button>
                )}
              </span>
              {onto && saying === id && (
                <form
                  className="month-saying"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!words.trim()) return;
                    void onDecide(onto, words.trim(), "Written down").then(
                      (done) => done && setSaying(null),
                    );
                  }}
                >
                  <input
                    className="tend-text"
                    aria-label={`What ${amountOf(onto.amount, onto.currency)} on ${shortDay(onto.date)} was`}
                    autoFocus
                    value={words}
                    maxLength={120}
                    placeholder="In your own words"
                    onChange={(event) => setWords(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setSaying(null);
                    }}
                  />
                  <button
                    type="submit"
                    className="t-button t-button-primary"
                    disabled={!words.trim()}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="t-button t-button-ghost"
                    onClick={() => setSaying(null)}
                  >
                    Cancel
                  </button>
                  <span className="month-usually">
                    {USUALLY.map((one) => (
                      <button
                        key={one}
                        type="button"
                        className="t-button t-button-small"
                        onClick={() => setWords(one)}
                      >
                        {one}
                      </button>
                    ))}
                  </span>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** All of it, for whoever keeps the reconciliation: in words, and as a sheet
 *  whose every amount points at the row it came from. */
function Whole({
  revision,
  bank,
  onWritten,
}: {
  revision: number;
  bank: string[];
  onWritten: () => void;
}) {
  const [answer, setAnswer] = useState<{
    revision: number;
    summary?: string[];
    why?: string;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void api<{ revision: number; summary?: string[]; why?: string }>(
      `/reconcile?bank=${encodeURIComponent(bank.join(","))}`,
    )
      .then((out) => live && setAnswer(out))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [revision, bank.join(",")]);
  if (error)
    return (
      <p className="tend-wrong" role="alert">
        {error}
      </p>
    );
  return (
    <div className="month-whole">
      <ul className="month-lines">
        {(answer?.summary ?? [answer?.why ?? "Reading it…"]).map((one) => (
          <li key={one}>{spoken(one)}</li>
        ))}
      </ul>
      {answer?.summary && (
        <Button
          icon="sheet"
          says={{ busy: "Writing", done: "On a sheet of its own" }}
          onPress={async () => {
            await api("/reconcile/file", {
              revision: answer.revision,
              title: `Tie out, ${new Date().toISOString().slice(0, 10)}`,
              bank,
              from: [],
              place: "Tie out",
            });
            onWritten();
          }}
        >
          Write it onto a sheet
        </Button>
      )}
    </div>
  );
}
