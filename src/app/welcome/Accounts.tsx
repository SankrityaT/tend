"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { AgentAvatar } from "../../ui/AgentAvatar";
import { ConnectorMark } from "../../ui/ConnectorMark";
import { Icon } from "../../ui/Icon";

/* The four accounts Tend can read, and what each puts in the sheet: the same
   columns the real ones land in, with the ones a small screen has no room for
   left out. Fees are the two companies' ordinary US rates, worked out by hand:
   Square 2.6% + 15¢, Stripe 2.9% + 30¢. */

type Account = {
  id: string;
  name: string;
  brings: string;
  sheet: string;
  head: string[];
  /** Which columns are figures. */
  num: number[];
  rows: string[][];
  asks: string;
  says: [figure: string, rest: string];
};
const ACCOUNTS: Account[] = [
  {
    id: "square",
    name: "Square",
    brings: "Every sale and refund, what Square kept, and each deposit",
    sheet: "Square sales",
    head: ["Date", "Time", "Status", "Gross", "Fee", "Net"],
    num: [3, 4, 5],
    rows: [
      ["Oct 13", "8:04", "Paid", "12.40", "0.47", "11.93"],
      ["Oct 13", "8:31", "Paid", "85.00", "2.36", "82.64"],
      ["Oct 13", "9:12", "Paid", "36.00", "1.09", "34.91"],
    ],
    asks: "What did Square keep from these?",
    says: ["$3.92", " on 3 sales. You sold $133.40 and got $129.48."],
  },
  {
    id: "stripe",
    name: "Stripe",
    brings: "Every online payment, refund, fee and payout",
    sheet: "Stripe",
    head: ["Date", "Description", "Gross", "Fee", "Net"],
    num: [2, 3, 4],
    rows: [
      ["Oct 12", "Order 1042", "48.00", "1.69", "46.31"],
      ["Oct 12", "Order 1043", "30.00", "1.17", "28.83"],
      ["Oct 14", "Paid out to your bank", "", "", "-75.14"],
    ],
    asks: "What is this $75.14 in my bank?",
    says: [
      "Orders 1042 and 1043.",
      " They came to $78.00, and Stripe kept $2.86.",
    ],
  },
  {
    id: "plaid",
    name: "Your bank",
    brings: "Everything in and out, as the bank shows it",
    sheet: "Your bank",
    head: ["Date", "Description", "Status", "Net"],
    num: [3],
    rows: [
      ["Oct 12", "Square Inc", "Posted", "1,198.61"],
      ["Oct 12", "Hillside Dairy", "Posted", "-86.40"],
      ["Oct 13", "Santos Beans", "Pending", "-312.00"],
    ],
    asks: "Did Square’s money arrive?",
    says: ["Yes, $1,198.61 on Oct 12.", " It’s what Square said it sent."],
  },
  {
    id: "quickbooks",
    name: "QuickBooks",
    brings: "Invoices and bills, who they’re for, and what’s still owed",
    sheet: "QuickBooks",
    head: ["Date", "What", "Who", "Total", "Still owed", "Due"],
    num: [3, 4],
    rows: [
      ["Oct 9", "Invoice", "Whitmore Hotel", "480.00", "180.00", "Nov 8"],
      ["Oct 13", "Bill", "Santos Beans", "312.00", "", ""],
      ["Oct 14", "Customer paid", "Whitmore Hotel", "300.00", "", ""],
    ],
    asks: "Who still owes me?",
    says: [
      "Whitmore Hotel, $180.00.",
      " They’ve paid $300.00 of $480.00. The rest is due Nov 8.",
    ],
  },
];

const STEPS: Record<string, number | undefined> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

export function Accounts() {
  const [at, setAt] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const one = ACCOUNTS[at];
  const move = (e: KeyboardEvent) => {
    const step = STEPS[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (at + step + ACCOUNTS.length) % ACCOUNTS.length;
    setAt(next);
    const all = tabs.current?.querySelectorAll<HTMLElement>("[role=tab]");
    all?.[next]?.focus();
  };
  return (
    <section className="lp-sec" id="connect" aria-labelledby="lp-connect">
      <header className="lp-sec-head is-split">
        <h2 id="lp-connect" className="lp-h2">
          Sign in once.
          <span>Stop typing it in.</span>
        </h2>
        <p className="lp-sec-sub">
          Tend looks for anything new every hour and puts it in your sheet. It
          only reads, and it never counts the same money twice.
        </p>
      </header>

      <div className="lp-accounts">
        <div className="lp-from-where">
          <div
            className="lp-tabs-list"
            role="tablist"
            aria-label="Accounts Tend can read"
            aria-orientation="vertical"
            ref={tabs}
            onKeyDown={move}
          >
            {ACCOUNTS.map((a, i) => (
              <button
                key={a.id}
                type="button"
                role="tab"
                id={`lp-tab-${a.id}`}
                aria-selected={i === at}
                aria-controls="lp-lands"
                tabIndex={i === at ? 0 : -1}
                onClick={() => setAt(i)}
              >
                <span className="lp-mark">
                  <ConnectorMark feed={a.id} size={20} />
                </span>
                <span>
                  <b>{a.name}</b>
                  <small>{a.brings}</small>
                </span>
              </button>
            ))}
          </div>
          <p className="lp-now">{one.brings}</p>
          <p className="lp-other">
            <span className="lp-mark">
              <Icon name="file" size={18} />
            </span>
            <span>
              <b>Something else?</b>
              <small>
                Bring a file: Excel, CSV, or the one your bank lets you download
              </small>
            </span>
          </p>
        </div>

        <div
          className="lp-tray is-flush"
          role="tabpanel"
          id="lp-lands"
          aria-labelledby={`lp-tab-${one.id}`}
          tabIndex={0}
        >
          <div className="lp-win lp-lands" key={one.id}>
            <div className="lp-lands-scroll">
              <table className="lp-grid lp-landed">
                <caption className="lp-hidden">
                  A sample of what {one.name} puts in your sheet
                </caption>
                <thead>
                  <tr>
                    {one.head.map((h, c) => (
                      <th
                        key={h}
                        scope="col"
                        className={one.num.includes(c) ? "num" : undefined}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {one.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((text, c) => (
                        <td
                          key={c}
                          className={one.num.includes(c) ? "num" : undefined}
                        >
                          {text}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {[0, 1].map((n) => (
                    <tr key={`blank-${n}`} aria-hidden="true">
                      {one.head.map((h) => (
                        <td key={h} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="lp-tabs" aria-hidden="true">
              <span>
                <Icon name="sheet" size={14} /> Money in and out
              </span>
              <span className="is-on">
                <Icon name="sheet" size={14} /> {one.sheet}
              </span>
            </p>
          </div>
          <div className="lp-then" key={`${one.id}-said`}>
            <p className="lp-asked">{one.asks}</p>
            <p className="lp-said">
              <AgentAvatar agent="fin" size={20} state="done" />
              <span>
                <b>{one.says[0]}</b>
                {one.says[1]}
              </span>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
