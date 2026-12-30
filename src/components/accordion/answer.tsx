"use client"

import { useState, type ReactNode } from "react"
import { Accordion } from "./accordion"
import type { AskedParts } from "./tool"
import type { AccordionProps, Look } from "./types"

type Props = Look & {
  asked: AskedParts
  /** Draws what is in a part. Give it what draws the words of your chat. Left out, it is plain text. */
  children?: (text: string, writing: boolean) => ReactNode
  look?: AccordionProps["look"]
  /** For a chat in another language: Open all, Close all, Fine, Look at this. */
  words?: AccordionProps["words"]
  className?: string
  "data-part"?: string
}
/** As it was sent: lines that stand under each other stay there. */
const plain = (text: string) => text.split(/\n{2,}/).map((p, i) => <p key={i} dir="auto" className="whitespace-pre-wrap">{p}</p>)
/** A long answer in parts, from the agent. Every point can be read while all of it is closed, and one that is still being written grows under its name. */
export function AnswerParts({ asked, children, look = "card", words, className = "", ...own }: Props) {
  const { about, parts, open: first, writing } = asked, [mine, setMine] = useState<string[] | null>(null)
  return (
    <div data-answer-parts data-part={own["data-part"]} className={`w-full min-w-0 text-start ${className}`}>
      <Accordion finish={own.finish} icons={own.icons} size={own.size} motion={own.motion} words={{ done: "Fine", wrong: "Look at this", ...words }} look={look} title={about} all={parts.length > 3 && !writing} level={4} open={mine ?? (first ? [first] : [])} onChange={setMine}
        sections={parts.map((p) => ({ id: p.id, name: p.name, says: p.says, ...(p.is && { state: p.is === "fine" ? "done" as const : "wrong" as const }), ...(writing === p.id && p.text && { busy: p.says || "Being written" }), body: !p.text ? "" : children ? <div>{children(p.text, writing === p.id)}</div> : plain(p.text) }))} />
    </div>
  )
}
