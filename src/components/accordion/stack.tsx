"use client"

import type { CSSProperties } from "react"
import { ICON, useLook } from "@/components/buttons/look"
import taste from "./accordion.taste.json"
import type { Look, Motion, Size } from "./types"

const ALL: Motion = { blind: true, loosen: true, writes: true }
export const TEXT: Record<Size, string> = { small: "text-sm leading-[1.35rem]", medium: "text-[.9375rem] leading-6", large: "text-[1.0625rem] leading-[1.7rem]" }
export const TALLER: Record<Size, number> = { small: -6, medium: 0, large: 8 }
/** Out of sight on the screen. Printed, or where no script can open it, all of it is there. */
export const SHOWN = "print:h-auto! print:overflow-visible! [@media(scripting:none)]:h-auto! [@media(scripting:none)]:overflow-visible!", READ = "print:block! print:[content-visibility:visible]! [@media(scripting:none)]:block! [@media(scripting:none)]:[content-visibility:visible]!"
/** What there is nothing to press for, on paper and without scripts. */
export const DEAD = "print:hidden [@media(scripting:none)]:hidden"

export function useBlindLook(own: Look) {
  const v = useLook({ finish: own.finish, icons: own.icons, size: own.size })
  return { ...v, f: taste.finishes[v.finish], motion: { ...ALL, ...own.motion }, px: ICON[v.size] }
}
export type Seen = ReturnType<typeof useBlindLook>

const LINE = "bg-[color-mix(in_srgb,var(--color-ink)_21%,transparent)] forced-colors:bg-[CanvasText]"
type StackProps = { v: Seen; set: (el: HTMLDivElement | null) => void; /** It stands for what is closed. */ part?: boolean; /** The card's own edge is the last of them. */ onEdge?: boolean; busy?: boolean; /** Nothing else shows that somebody is at it, so its line is there even if it isn't to move. */ still?: boolean; className?: string }
/** The line that is being written now, as far as it has come. */
const Now = ({ goes, className }: { goes: boolean; className: string }) => <b data-slot="now" className={`absolute h-px bg-hot forced-colors:bg-[Highlight] ${goes ? "origin-left [scale:var(--w,0)_1] transition-[scale] duration-150 ease-linear motion-reduce:transition-none rtl:origin-right" : ""} ${className}`} />

/** The lines of what is closed, edge-on. How many there are is kept in --n, so they thin out as the blind comes down. */
export function Stack({ v, set, part, onEdge, busy, still, className = "" }: StackProps) {
  return (
    <div ref={set} aria-hidden data-part={part ? "stack" : undefined} data-slot="stack" className={`pointer-events-none relative mx-(--in) [--n:1] print:[--n:1]! [--pitch:3px] ${className} ${v.motion.loosen ? "[&>i]:transition-[translate,background-color] [&>i]:duration-240 [&>i]:ease-out motion-reduce:[&>i]:transition-none [[data-moving]_&>i]:transition-none" : ""}`}>
      {[0, 1, 2, 3, 4].map((i) => <i key={i} data-slot="line" style={{ "--i": i } as CSSProperties} className={`absolute inset-x-0 h-px ${LINE} ${onEdge ? `bottom-(--edge) translate-y-[calc(var(--i)*var(--pitch)*-1)] ${i ? "opacity-[calc(var(--n)-var(--i))]" : "opacity-0"}` : "top-[calc(var(--zone)/2-1px)] translate-y-[calc(round(down,(var(--n)-1)*var(--pitch)/2,1px)-var(--i)*var(--pitch))] opacity-[calc(var(--n)-var(--i))] [[data-moving]_&]:translate-y-[calc((var(--n)-1)*var(--pitch)/2-var(--i)*var(--pitch))]"}`} />)}
      {busy && (v.motion.writes || still) && <Now goes={v.motion.writes} className={`inset-x-0 ${onEdge ? "bottom-0" : "top-[calc(var(--zone)/2-1px)] translate-y-[round(down,calc((var(--n)-1)*var(--pitch)/2),1px)]"}`} />}
    </div>
  )
}

/** The same for a card by itself: the more is in it the thicker it is, like a pad of paper. How many sheets there are is kept on the whole part, which leaves room for them below. */
export function Pad({ v, set, part, busy, still, className = "" }: StackProps) {
  const line = v.finish === "outline" ? "var(--color-line)" : "light-dark(color-mix(in srgb, var(--color-ink) 15%, var(--floor)), color-mix(in srgb, var(--color-ink) 21%, var(--floor)))"
  return (
    <div ref={set} aria-hidden data-part={part ? "stack" : undefined} data-slot="stack" style={{ "--rim": line } as CSSProperties} className={`pointer-events-none absolute inset-0 -z-1 [--pitch:3px] ${className} ${v.motion.loosen ? "[&>i]:transition-[translate] [&>i]:duration-240 [&>i]:ease-out motion-reduce:[&>i]:transition-none [[data-moving]_&>i]:transition-none" : ""}`}>
      {[4, 3, 2, 1, 0].map((i) => <i key={i} data-slot="line" style={{ "--i": i } as CSSProperties} className={`absolute inset-0 rounded-(--radius) translate-y-[calc(max(0,min(var(--i),var(--n)-1))*var(--pitch))] ${i === 4 ? (v.finish === "outline" ? "bg-(--sheet) shadow-[0_0_0_1px_var(--rim)]" : `bg-(--sheet) ${v.finish === "soft" ? "shadow-soft" : "shadow-compact"}`) : i ? "bg-(--sheet) shadow-[0_0_0_1px_var(--rim)] opacity-[calc((var(--n)-var(--i))*4)]" : "bg-(--sheet) shadow-[0_0_0_1px_var(--rim)]"}`} />)}
      {busy && (v.motion.writes || still) && <Now goes={v.motion.writes} className="inset-x-(--radius) -bottom-px" />}
    </div>
  )
}
