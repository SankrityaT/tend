"use client";

import { useState, type CSSProperties } from "react";
import { ChevronDown, Plus, Users } from "lucide-react";
import { AgentAvatar, Avatar } from "../../ui/AgentAvatar";
import { Icon } from "../../ui/Icon";
import { AVATAR_COLORS, TAG_COLORS } from "../../../server/agent-defs";
import { ROLES } from "../../role";

/* One sheet with three people in it, each with an agent of their own. Press
   somebody to see what they ask and what theirs may do about it. The roles
   are Tend's, in Tend's words. The sample adds up: 312.00 + 240.00 have no
   receipt, which is 552.00, and what went out comes to 696.60. */

type Who = "you" | "ana" | "ben";
const PEOPLE: Record<
  Who,
  {
    name: string;
    is: string;
    initial: string;
    color: string;
    role: string;
    cell: string;
    does: string;
    agent: string;
    asks: string;
    says: [figure: string, rest: string];
    offer?: string;
  }
> = {
  you: {
    name: "You",
    is: "It’s your sheet",
    initial: "Y",
    color: "light-dark(#1b1b1a, #6b6762)",
    role: ROLES.owner.name,
    cell: "D7",
    does: "You decide who comes in, and what each of them may do.",
    agent: "Fin",
    asks: "@Fin how much went out this week?",
    says: [
      "$696.60",
      " from Oct 12 to 15. Coffee beans were the most, at $312.00.",
    ],
  },
  ana: {
    name: "Ana",
    is: "Does your books",
    initial: "A",
    color: TAG_COLORS.pink,
    role: ROLES.editor.name,
    cell: "E5",
    does: "Ana works in the sheet with you, and can say yes to an agent.",
    agent: "Penny",
    asks: "@Penny which ones have no receipt?",
    says: [
      "Two, $552.00 in all:",
      " the coffee beans and the oven repair. Shall I mark them?",
    ],
    offer: "Mark them",
  },
  ben: {
    name: "Ben",
    is: "Runs the weekends",
    initial: "B",
    color: TAG_COLORS.teal,
    role: ROLES.commenter.name,
    cell: "B5",
    does: "Ben can look and ask, but not change a cell. So neither can Dot.",
    agent: "Dot",
    asks: "@Dot what did the oven cost us?",
    says: ["$240.00", ", on Oct 14. It’s the only repair this month."],
  },
};
const ORDER: Who[] = ["you", "ana", "ben"];

const ROWS: Array<
  [date: string, what: string, inn: string, out: string, receipt: string]
> = [
  ["Oct 12", "Milk, Hillside Dairy", "", "86.40", "Yes"],
  ["Oct 13", "Square, 27 sales", "1,032.50", "", ""],
  ["Oct 13", "Coffee beans", "", "312.00", ""],
  ["Oct 14", "Oven repair", "", "240.00", ""],
  ["Oct 14", "Square, 22 sales", "868.00", "", ""],
  ["Oct 15", "Paper cups", "", "58.20", "Yes"],
];

export function Together() {
  const [on, setOn] = useState<Who>("ana");
  const one = PEOPLE[on];
  return (
    <section className="lp-sec" id="together" aria-labelledby="lp-together">
      <header className="lp-sec-head is-split">
        <h2 id="lp-together" className="lp-h2">
          Everyone in one sheet.
          <span>Their agents too.</span>
        </h2>
        <p className="lp-sec-sub">
          Let in whoever helps with the money. You all work in the same sheet at
          the same time, and each of you can bring an agent of your own.
        </p>
      </header>

      <div className="lp-tray is-blue">
        <div className="lp-win" aria-hidden="true">
          <div className="lp-bar">
            <p className="lp-name">
              Corner Café books <span>Saved</span>
            </p>
            <div className="lp-bar-end">
              <span className="lp-here">
                {ORDER.map((who) => (
                  <span
                    key={who}
                    style={{ "--c": PEOPLE[who].color } as CSSProperties}
                  >
                    <Initial who={who} size={22} />
                  </span>
                ))}
              </span>
              <span className="lp-share">
                <Users size={14} /> Share
              </span>
            </div>
          </div>
          <div className="lp-win-body">
            <table className="lp-grid lp-shared">
              <thead>
                <tr>
                  <th className="lp-corner" />
                  <th>A</th>
                  <th>B</th>
                  <th>C</th>
                  <th>D</th>
                  <th>E</th>
                </tr>
              </thead>
              <tbody>
                <tr className="is-head">
                  <th>1</th>
                  <td>Date</td>
                  <td>What</td>
                  <td className="num">In</td>
                  <td className="num">Out</td>
                  <td>Receipt</td>
                </tr>
                {ROWS.map((row, i) => (
                  <tr key={i}>
                    <th>{i + 2}</th>
                    {row.map((text, c) => {
                      const cell = `${"ABCDE"[c]}${i + 2}`,
                        by = ORDER.find((who) => PEOPLE[who].cell === cell);
                      return (
                        <td
                          key={c}
                          className={
                            [
                              c === 2 || c === 3 ? "num" : "",
                              by ? "is-theirs" : "",
                              by === on ? "is-now" : "",
                            ]
                              .join(" ")
                              .trim() || undefined
                          }
                          style={
                            by && ({ "--c": PEOPLE[by].color } as CSSProperties)
                          }
                        >
                          {by && <i>{PEOPLE[by].name}</i>}
                          {text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {[8, 9, 10].map((n) => (
                  <tr key={n}>
                    <th>{n}</th>
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="lp-talk">
              <div className="lp-talk-in" key={on}>
                <p className="lp-from">
                  <Initial who={on} size={18} /> {one.name}
                </p>
                <p className="lp-asked">{one.asks}</p>
                <p className="lp-said">
                  <Theirs who={on} size={20} />
                  <span>
                    <b>{one.says[0]}</b>
                    {one.says[1]}
                  </span>
                </p>
                {one.offer && (
                  <p className="lp-ask-actions">
                    <span className="lp-btn">{one.offer}</span>
                    <span className="lp-btn is-light">Not now</span>
                  </p>
                )}
              </div>
              <div className="lp-compose is-small">
                <p>Ask {one.agent} about Corner Café books…</p>
                <div>
                  <Theirs who={on} size={16} />
                  <b>{one.agent}</b> <ChevronDown size={12} />
                  <span className="lp-compose-end">
                    <Icon name="unseen" size={14} /> Only me
                    <Plus size={16} />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="lp-people" role="group" aria-label="Who is in the sheet">
        {ORDER.map((who) => {
          const p = PEOPLE[who];
          return (
            <button
              key={who}
              type="button"
              aria-pressed={who === on}
              onClick={() => setOn(who)}
              style={{ "--c": p.color } as CSSProperties}
            >
              <span className="lp-person">
                <Initial who={who} size={40} />
                <span>
                  <b>{p.name}</b>
                  <small>{p.is}</small>
                </span>
                <em>{p.role}</em>
              </span>
              <span className="lp-does">{p.does}</span>
              <span className="lp-brings">
                <Theirs who={who} size={22} />
                {who === "you" ? (
                  <>
                    <b>Fin</b> comes with Tend
                  </>
                ) : (
                  <>
                    Brings <b>{p.agent}</b>
                  </>
                )}
              </span>
            </button>
          );
        })}
        <p className="lp-now">
          <Theirs who={on} size={22} /> {one.does}
        </p>
      </div>

      <ul className="lp-promises" aria-label="How sharing works">
        <li>
          <Icon name="link" size={16} />
          <span>
            <b>Let somebody in with a link.</b> It works once, for one person,
            and runs out in a week.
          </span>
        </li>
        <li>
          <Icon name="guard" size={16} />
          <span>
            <b>An agent never outranks its person.</b> What they may not do
            here, it may not do either.
          </span>
        </li>
        <li>
          <Icon name="unseen" size={16} />
          <span>
            <b>Ask just for yourself.</b> Press “Only me” and nobody else sees
            the question or the answer.
          </span>
        </li>
      </ul>
    </section>
  );
}

function Initial({ who, size }: { who: Who; size: number }) {
  return (
    <span
      className="lp-initial"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: PEOPLE[who].color,
      }}
    >
      {PEOPLE[who].initial}
    </span>
  );
}

function Theirs({ who, size }: { who: Who; size: number }) {
  if (who === "you") return <AgentAvatar agent="fin" size={size} />;
  return (
    <Avatar
      shape={who === "ana" ? "hex" : "pebble"}
      color={who === "ana" ? AVATAR_COLORS.violet : AVATAR_COLORS.teal}
      size={size}
      seed={who}
    />
  );
}
