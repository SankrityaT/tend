"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUp,
  Baseline,
  Bold,
  ChevronDown,
  Columns3,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  DollarSign,
  Filter,
  Grid2x2,
  Italic,
  PaintBucket,
  Paintbrush,
  Percent,
  Plus,
  Redo2,
  Search,
  Sigma,
  Strikethrough,
  Underline,
  Undo2,
  WrapText,
  X,
} from "lucide-react";
import { BrandMark } from "../../ui/Brand";
import { ConnectorMark } from "../../ui/ConnectorMark";
import { Icon } from "../../ui/Icon";
import { AgentAvatar, Avatar } from "../../ui/AgentAvatar";
import { AVATAR_COLORS, TAG_COLORS } from "../../../server/agent-defs";

/* The stage: Tend as it really looks, with one sample café's books open and
   Tend's agents in the sheet at once, each with a cursor of its own, the way
   people share a document. What each one does is what it may do in Tend:
   Fin writes new lines, but only as suggestions; Rey checks the bank and
   marks what matches; Benji only reads, and draws. The owner's cursor is the
   one that says yes.

   The scene is a pure function of time, so it loops cleanly, and anyone who
   asks for less motion gets its last frame, still. */

const LOOP = 13000;

type Spot =
  | "ask"
  | "answer"
  | "C2"
  | "C5"
  | "B3"
  | "D3"
  | "B4"
  | "D4"
  | "B7"
  | "chart"
  | "add"
  | "rest";
type Who = "fin" | "rey" | "benji" | "you";
type Typed = "B3" | "D3" | "B4" | "D4";

const TYPED: Array<{ cell: Typed; text: string; from: number; to: number }> = [
  { cell: "B3", text: "Card fees (Square)", from: 2000, to: 3200 },
  { cell: "D3", text: "36.89", from: 3700, to: 4150 },
  { cell: "B4", text: "Refund, oat latte", from: 4700, to: 5800 },
  { cell: "D4", text: "4.50", from: 6250, to: 6600 },
];

// Where each cursor is headed, from a given moment on.
const PATH: Record<Who, Array<[number, Spot]>> = {
  fin: [
    [0, "ask"],
    [1300, "B3"],
    [3350, "D3"],
    [4350, "B4"],
    [5950, "D4"],
    [6900, "answer"],
  ],
  rey: [
    [0, "C2"],
    [700, "C5"],
  ],
  benji: [
    [0, "B7"],
    [7200, "chart"],
  ],
  you: [
    [0, "rest"],
    [8300, "add"],
  ],
};

function frame(t: number) {
  const at = (who: Who) => {
    let spot: Spot = PATH[who][0][1];
    for (const [when, s] of PATH[who]) if (t >= when) spot = s;
    return spot;
  };
  const cells: Partial<Record<Typed, string>> = {};
  let typing: Typed | null = null;
  for (const k of TYPED) {
    if (t < k.from) continue;
    const share = Math.min(1, (t - k.from) / (k.to - k.from));
    cells[k.cell] = k.text.slice(0, Math.round(share * k.text.length));
    if (share < 1) typing = k.cell;
  }
  return {
    spots: {
      fin: at("fin"),
      rey: at("rey"),
      benji: at("benji"),
      you: at("you"),
    },
    cells,
    typing,
    landed: t >= 200,
    matched: t >= 1700,
    answered: t >= 6900,
    chart: t >= 7700,
    pressed: t >= 9300 && t < 9550,
    added: t >= 9550,
  };
}

// The tag colours Tend gives these agents in the sheet itself.
const LOOKS: Record<Who, { name: string; color: string }> = {
  fin: { name: "Fin", color: TAG_COLORS.orange },
  rey: { name: "Rey", color: TAG_COLORS.blue },
  benji: { name: "Benji", color: TAG_COLORS.green },
  you: { name: "You", color: "light-dark(#1b1b1a, #6b6762)" },
};

const ROWS: Array<{
  date: string;
  what?: string;
  inn?: string;
  out?: string;
  key?: "3" | "4";
  bank?: boolean;
}> = [
  { date: "Oct 10", what: "Square sales, 31 payments", inn: "1,240.00" },
  { date: "Oct 10", key: "3" },
  { date: "Oct 10", key: "4" },
  { date: "Oct 12", what: "Paid into the bank", inn: "1,198.61", bank: true },
  { date: "Oct 12", what: "Milk, Hillside Dairy", out: "86.40" },
  { date: "Oct 13", what: "Square sales, 27 payments", inn: "1,032.50" },
  { date: "Oct 13", what: "Coffee beans", out: "312.00" },
];
const EMPTY_ROWS = [9, 10, 11, 12, 13, 14];

export function Stage() {
  const [t, setT] = useState(11000);
  const [still, setStill] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const [where, setWhere] = useState<Partial<Record<Spot, [number, number]>>>(
    {},
  );

  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (calm.matches) return;
    const start = performance.now();
    let seen = true;
    const io = new IntersectionObserver(([e]) => (seen = e.isIntersecting));
    if (box.current) io.observe(box.current);
    const id = window.setInterval(() => {
      setStill(false);
      if (seen && !document.hidden) setT((performance.now() - start) % LOOP);
    }, 50);
    return () => {
      window.clearInterval(id);
      io.disconnect();
    };
  }, []);

  // Where each named spot sits inside the stage, measured, so the cursors
  // land on the real cells at any width.
  useLayoutEffect(() => {
    const measure = () => {
      const root = box.current;
      if (!root) return;
      const base = root.getBoundingClientRect();
      const next: Partial<Record<Spot, [number, number]>> = {};
      root.querySelectorAll<HTMLElement>("[data-spot]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width) return;
        next[el.dataset.spot as Spot] = [
          r.left - base.left + Math.min(24, r.width * 0.3),
          r.top - base.top + r.height * 0.55,
        ];
      });
      setWhere(next);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const f = frame(t);
  // Which agent stands on a cell, so the cell wears its colour, as in Tend.
  const here = (spot: Spot): Who | undefined =>
    still
      ? undefined
      : (["fin", "rey", "benji"] as Who[]).find((w) => f.spots[w] === spot);
  const mark = (spot: Spot, base = "") => {
    const w = spot ? here(spot) : undefined;
    return {
      className: `${base}${w ? ` is-held` : ""}`.trim() || undefined,
      style: w
        ? ({ ["--c" as string]: LOOKS[w].color } as React.CSSProperties)
        : undefined,
    };
  };
  const cell = (k: Typed) => (
    <>
      {f.cells[k]}
      {f.typing === k && !still && <i className="lp-caret" />}
    </>
  );
  const picked: Typed | "A1" = f.typing ?? "A1";
  const pickedText = f.typing ? (f.cells[f.typing] ?? "") : "Date";

  return (
    <section
      className="lp-stage"
      aria-label="Tend's agents and you, working in one sample café's sheet"
      ref={box}
    >
      <div
        className={`lp-float is-left${f.landed ? " is-in" : ""}`}
        aria-hidden="true"
      >
        <ConnectorMark feed="square" size={18} />
        <span>
          <b>Paid into the bank</b> $1,198.61
        </span>
        <em>Mon 9:12</em>
      </div>

      <div
        className={`lp-float is-right is-chart${f.chart ? " is-in" : ""}`}
        aria-hidden="true"
        data-spot="chart"
      >
        <Face who="benji" size={20} />
        <span className="lp-chart">
          <small>Benji · Sold, Oct 10–13</small>
          <b>$2,272.50</b>
        </span>
        <span className="lp-bars">
          <i style={{ height: f.chart ? "100%" : "6%" }} />
          <i style={{ height: f.chart ? "83%" : "6%" }} />
        </span>
      </div>

      <div className="lp-app" aria-hidden="true">
        {/* The sidebar, as in Tend: Home and Sheet, then the workbook. */}
        <aside className="lp-side">
          <div className="lp-side-top">
            <span className="lp-brandline">
              <BrandMark size={20} /> Tend
            </span>
            <Icon name="panel" size={16} />
          </div>
          <div className="lp-find">
            <Search size={14} /> Find or ask <kbd>Ctrl+K</kbd>
          </div>
          <ul className="lp-nav-list">
            <li>
              <Icon name="chat" size={16} /> Home{" "}
              <span className="lp-count">2</span>
            </li>
            <li className="is-on">
              <Icon name="sheet" size={16} /> Sheet
            </li>
          </ul>
          <div className="lp-side-head">
            Workbooks
            <span>
              <Icon name="upload" size={14} />
              <Icon name="add" size={14} />
            </span>
          </div>
          <div className="lp-book">
            <Icon name="file" size={16} /> Corner Café books
            <ChevronDown size={14} />
          </div>
          <ul className="lp-tree">
            <li className="is-on">
              <Icon name="sheet" size={14} /> Money in and out
            </li>
            <li>
              <Icon name="sheet" size={14} /> Wages
            </li>
            <li>
              <Icon name="sheet" size={14} /> Suppliers
            </li>
            <li>
              <Icon name="chart" size={14} /> Week at Corner Café
            </li>
            <li>
              <Icon name="again" size={14} /> Tie the bank out
            </li>
          </ul>
          <div className="lp-me-row">
            <Face who="you" size={28} />
            <span>
              <b>You</b>
              <small>Owner · Corner Café</small>
            </span>
          </div>
        </aside>

        <div className="lp-main">
          {/* Title, menu bar, and who is here right now. */}
          <div className="lp-bar">
            <div>
              <p className="lp-name">
                Corner Café books <span>Saved</span>
              </p>
              <p className="lp-menus">
                <span>File</span>
                <span>Edit</span>
                <span>View</span>
                <span>Insert</span>
                <span>Format</span>
                <span>Data</span>
              </p>
            </div>
            <div className="lp-bar-end">
              <span className="lp-here">
                {(["you", "fin", "rey", "benji"] as Who[]).map((w) => (
                  <span key={w} style={{ ["--c" as string]: LOOKS[w].color }}>
                    <Face who={w} size={22} />
                  </span>
                ))}
              </span>
              <Icon name="more" size={16} />
              <span className="lp-askfin">
                <AgentAvatar agent="fin" size={18} /> Ask Fin
              </span>
            </div>
          </div>

          {/* The toolbar, in Tend's order. */}
          <div className="lp-toolbar">
            <Undo2 size={14} />
            <Redo2 size={14} />
            <Paintbrush size={14} />
            <i className="lp-sep" />
            <DollarSign size={14} />
            <Percent size={14} />
            <DecimalsArrowLeft size={14} />
            <DecimalsArrowRight size={14} />
            <i className="lp-sep" />
            <span className="lp-select">
              Automatic <ChevronDown size={12} />
            </span>
            <span className="lp-select is-small">
              12 <ChevronDown size={12} />
            </span>
            <i className="lp-sep" />
            <Bold size={14} />
            <Italic size={14} />
            <Underline size={14} />
            <Strikethrough size={14} />
            <Baseline size={14} />
            <PaintBucket size={14} />
            <Grid2x2 size={14} />
            <i className="lp-sep" />
            <AlignLeft size={14} />
            <AlignCenter size={14} />
            <AlignRight size={14} />
            <WrapText size={14} />
            <Sigma size={14} />
            <span className="lp-tool-end">
              <span>
                <Filter size={13} /> Filter
              </span>
              <span>
                <ArrowDownAZ size={13} /> Sort
              </span>
              <Columns3 size={14} />
            </span>
          </div>

          <div className="lp-body">
            <div className="lp-work">
              <div className="lp-fx">
                <span className="lp-fx-name">{picked}</span>
                <span className="lp-fx-f">ƒx</span>
                <span className="lp-fx-text">{pickedText}</span>
              </div>

              <div className="lp-gridwrap">
                <table className="lp-grid">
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
                      <td className={f.typing ? undefined : "is-picked"}>
                        Date
                      </td>
                      <td>What</td>
                      <td className="num">In</td>
                      <td className="num">Out</td>
                      <td />
                    </tr>
                    {ROWS.map((r, i) => {
                      const k = r.key;
                      const shown = k ? f.cells[`B${k}` as Typed] : r.what;
                      const proposed = Boolean(k && shown && !f.added);
                      const b = (k ? `B${k}` : i === 5 ? "B7" : "") as Spot;
                      const c = (i === 0 ? "C2" : r.bank ? "C5" : "") as Spot;
                      const d = (k ? `D${k}` : "") as Spot;
                      return (
                        <tr
                          key={i}
                          className={proposed ? "is-fresh" : undefined}
                        >
                          <th>{i + 2}</th>
                          <td>{shown || f.added ? r.date : ""}</td>
                          <td data-spot={b || undefined} {...mark(b)}>
                            {k ? cell(`B${k}` as Typed) : r.what}
                            {r.bank && (
                              <span
                                className={`lp-tick${f.matched ? " is-in" : ""}`}
                              >
                                matches bank
                              </span>
                            )}
                            {proposed && f.typing !== `B${k}` && (
                              <span className="lp-by">Fin suggests</span>
                            )}
                          </td>
                          <td data-spot={c || undefined} {...mark(c, "num")}>
                            {r.inn}
                          </td>
                          <td data-spot={d || undefined} {...mark(d, "num")}>
                            {k ? cell(`D${k}` as Typed) : r.out}
                          </td>
                          <td />
                        </tr>
                      );
                    })}
                    {EMPTY_ROWS.map((n) => (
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
              </div>

              <div className="lp-tabs">
                <span className="is-on">
                  <Icon name="sheet" size={13} /> Money in and out
                </span>
                <span>
                  <Icon name="sheet" size={13} /> Wages
                </span>
                <span>
                  <Icon name="sheet" size={13} /> Suppliers
                </span>
                <Plus size={14} />
                <em>{f.added ? "31" : "29"} populated cells</em>
              </div>
            </div>
            {/* Fin's panel, beside the sheet, as it opens from "Ask Fin". */}
            <div className="lp-ask">
              <div className="lp-ask-top">
                <AgentAvatar
                  agent="fin"
                  size={20}
                  state={f.answered ? "done" : "working"}
                />
                <b>Fin</b>
                <span>with Rey and Benji</span>
                <Icon name="more" size={15} />
                <X size={15} />
              </div>
              <div className="lp-ask-body">
                <p className="lp-bubble" data-spot="ask">
                  Square says I sold $1,240 on Saturday, but only $1,198.61 hit
                  the bank. Where’s the rest?
                </p>
                <p className={`lp-checked${f.matched ? " is-in" : ""}`}>
                  <Face who="rey" size={16} /> Rey checked Square and your bank
                </p>
                <div className={`lp-card${f.answered ? " is-in" : ""}`}>
                  <p className="lp-card-head">
                    <Icon name="done" size={14} /> Where the $41.39 went
                    <X size={14} data-spot="answer" />
                  </p>
                  <p className="lp-answer">
                    <b>Nothing is missing.</b> Square kept $36.89 in card fees
                    on 31 payments, and you refunded one oat latte.
                  </p>
                  <p className="lp-chips">
                    <code>Oct 10 · fees $36.89</code>
                    <code>Oct 10 · refund $4.50</code>
                    <code>Oct 12 · bank $1,198.61</code>
                  </p>
                  <div className="lp-ask-actions">
                    <span
                      className={`lp-btn is-small${f.pressed ? " is-pressed" : ""}${f.added ? " is-done" : ""}`}
                      data-spot="add"
                    >
                      {f.added ? "Added to your sheet" : "Add both to my sheet"}
                    </span>
                    <span className="lp-btn is-small is-light">
                      {f.added ? "Undo" : "Not now"}
                    </span>
                  </div>
                  <p className="lp-card-foot">
                    Fin suggests. Nothing changes until you say yes.
                  </p>
                </div>
              </div>
              <div className="lp-compose" data-spot="rest">
                <p>Ask Fin about Corner Café books…</p>
                <div>
                  <AgentAvatar agent="fin" size={16} />
                  <b>Fin</b> Workbook review <ChevronDown size={12} />
                  <span className="lp-compose-end">
                    <Plus size={16} />
                    <span className="lp-send">
                      <ArrowUp size={14} />
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {!still &&
        (["rey", "benji", "fin", "you"] as Who[]).map((w) => {
          const p = where[f.spots[w]];
          if (!p) return null;
          const busy = w === "fin" && f.typing;
          return (
            <span
              key={w}
              className={`lp-cursor is-${w}`}
              aria-hidden="true"
              style={{
                transform: `translate(${p[0]}px, ${p[1]}px)`,
                ["--c" as string]: LOOKS[w].color,
              }}
            >
              <svg width="16" height="18" viewBox="0 0 16 18">
                <path
                  d="M1.5 1.5 14 8.2l-5.6 1.5-2.9 5.6Z"
                  fill="var(--c)"
                  stroke="#fff"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
              <b>
                <Face who={w} size={16} onTag />
                {LOOKS[w].name}
                {busy && <span className="lp-keys">typing…</span>}
              </b>
            </span>
          );
        })}
    </section>
  );
}

/* Each one's own face: the agents' paper avatars, and an initial for you. */
function Face({
  who,
  size,
  onTag = false,
}: {
  who: Who;
  size: number;
  onTag?: boolean;
}) {
  if (who === "fin") return <AgentAvatar agent="fin" size={size} />;
  if (who === "rey") return <AgentAvatar agent="reconcile" size={size} />;
  if (who === "benji")
    return (
      <Avatar
        shape="note"
        color={AVATAR_COLORS.green}
        size={size}
        seed="benji"
      />
    );
  return (
    <span
      className={`lp-me${onTag ? " is-tag" : ""}`}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      Y
    </span>
  );
}
