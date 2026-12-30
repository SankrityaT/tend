"use client";

import { useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { AgentAvatar, Avatar } from "../../ui/AgentAvatar";
import { AVATAR_COLORS } from "../../../server/agent-defs";
import { REPO } from "./repo";

/* The end of the page: how to have it. Asking an AI comes first, because
   whoever this page is for has likelier used one than a terminal. */
const WAYS = [
  {
    id: "ask",
    name: "Ask your AI",
    lines: [`Set up Tend on my computer. It’s at ${REPO}`],
    note: "Paste it into Claude Code, Cursor or Codex on your computer.",
  },
  {
    id: "type",
    name: "Type it yourself",
    lines: [`git clone ${REPO}.git`, "cd tend", "npm install", "npm start"],
    note: "You need Git and Node.js first. The first start takes a few minutes.",
  },
];

export function Get() {
  const [on, setOn] = useState(0);
  const [copied, setCopied] = useState("");
  const words = useRef<HTMLPreElement>(null);
  const way = WAYS[on];

  async function copy() {
    try {
      await navigator.clipboard.writeText(way.lines.join("\n"));
      setCopied(way.id);
    } catch {
      // Not allowed to. It is chosen instead, ready for Ctrl+C.
      if (words.current) getSelection()?.selectAllChildren(words.current);
    }
  }

  const done = copied === way.id,
    state = done ? "done" : "idle";
  return (
    <section className="lp-end" id="get" aria-labelledby="lp-get">
      <div className="lp-end-paper">
        <h2 id="lp-get" className="lp-h2">
          Put Tend on your computer.
        </h2>
        <p className="lp-sec-sub">It’s free, and your books stay with you.</p>
        <div className="lp-get">
          <span className="lp-peek" aria-hidden="true">
            <AgentAvatar agent="reconcile" size={54} state={state} />
            <AgentAvatar agent="fin" size={64} state={state} />
            <Avatar
              shape="note"
              color={AVATAR_COLORS.green}
              size={58}
              seed="benji"
              state={state}
            />
          </span>
          <div className="lp-get-card">
            <div
              className="lp-get-ways"
              role="group"
              aria-label="How to set it up"
            >
              {WAYS.map((one, i) => (
                <button
                  key={one.id}
                  type="button"
                  aria-pressed={i === on}
                  onClick={() => setOn(i)}
                >
                  {one.name}
                </button>
              ))}
            </div>
            <div className="lp-get-words">
              <pre
                ref={words}
                className={way.id === "ask" ? "is-said" : undefined}
              >
                {way.lines.join("\n")}
              </pre>
              <button
                className="lp-get-copy"
                type="button"
                onClick={() => void copy()}
              >
                {done ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                <span aria-live="polite">{done ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <p className="lp-get-note">{way.note}</p>
          </div>
        </div>
        <a className="lp-btn" href={REPO}>
          See it on GitHub
        </a>
      </div>
    </section>
  );
}
