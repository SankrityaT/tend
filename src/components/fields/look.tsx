"use client"

import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { ICON, rem, TEXT, useLook } from "@/components/buttons/look"
import { useSkin } from "@/components/menus/roll"
import type { Shape } from "@/components/buttons/types"
import type { IconName } from "@/components/icons"
import { RING, useSlack, wrap } from "./line"
import { Pen } from "./pen"
import type { Look, Motion } from "./types"

const ALL: Motion = { line: true, write: true, weight: true, turn: true }
/** What a form hands to the fields in it, so it is said once. */
export const FieldsContext = createContext<Look>({})

const ROUND: Record<Shape, (high: number) => [number, number]> = { pill: (h) => [h / 2, h / 2], squircle: (h) => [h * 0.44, h * 0.44], block: () => [7, 7], leaf: (h) => [h / 2, 7] }
/** Heights, corners, words and icons are those of the buttons, so both can stand in one row. */
export function useFieldLook(own: Look) {
  const up = useContext(FieldsContext), v = useLook({ finish: own.finish ?? up.finish, icons: own.icons ?? up.icons, size: own.size ?? up.size }), shape = own.shape ?? up.shape
  const corners = (high = v.height, less = 0): CSSProperties => { const [a, b] = shape ? ROUND[shape](high) : [v.corner, v.corner], r = (n: number) => `${Math.max(3, n - less)}px`; return { borderRadius: a === b ? r(a) : [a, b, a, b].map(r).join(" "), ...(shape === "squircle" && { cornerShape: "squircle" }) } as CSSProperties }
  return {
    finish: v.finish, size: v.size, icons: v.icons, set: v.icons.icons, height: v.height, corner: v.corner, corners, shape, room: own.room ?? up.room ?? 1, material: own.material ?? up.material ?? "solid", clear: own.clear ?? up.clear ?? 0.25,
    motion: { ...ALL, ...up.motion, ...own.motion } as Motion, text: TEXT[v.size], icon: ICON[v.size],
    /** For the buttons and menus that stand with it. */
    looks: { finish: v.finish, icons: v.icons, size: v.size } as const,
  }
}
export type Seen = ReturnType<typeof useFieldLook>
/** Tall enough for a finger, and no larger to the eye. */
export const TOUCH = "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:top-1/2 pointer-coarse:after:h-11 pointer-coarse:after:-translate-y-1/2"
/** A phone zooms in on anything you type in that is smaller than 16px. */
export const TYPED = "bg-transparent p-0 text-start outline-none placeholder:text-dim placeholder:opacity-100 pointer-coarse:text-[16px] autofill:[-webkit-text-fill-color:currentColor] autofill:[transition:background-color_99999s_step-end]"

const CUT = "[[data-loose]>&]:[clip-path:polygon(0_0,100%_0,100%_100%,calc(100%-var(--r))_100%,calc(100%-var(--r))_calc(100%-var(--cut)),var(--l)_calc(100%-var(--cut)),var(--l)_100%,0_100%)]"

type BoxProps = { v: Seen; wrong?: boolean; off?: boolean; /** Its line is drawn round it while something in it has the keyboard. */ ring?: boolean; style?: CSSProperties; className?: string; children: ReactNode; box?: RefObject<HTMLDivElement | null>; pluck?: RefObject<((px?: number) => void) | null>; high?: number; "data-part"?: string }
/** A well to write in. Its lower edge is a line that goes slack when something is wrong. */
export function Box({ v, wrong = false, off, ring = true, style, className = "", children, box: own, pluck, high, ...rest }: BoxProps) {
  const mine = useRef<HTMLDivElement>(null), box = own ?? mine, line = useRef<SVGSVGElement>(null), skin = useRef<HTMLSpanElement>(null), [lit, setLit] = useState(false), see = v.material !== "solid"
  const give = useSlack(box, line, wrong, v.motion.line), s = useSkin(skin, v.material, v.clear, true, box)
  useLayoutEffect(() => { if (pluck) pluck.current = give })
  const light = (on: boolean) => { if (!ring || lit === on) return; setLit(on); if (box.current) wrap(box.current, on, { moves: v.motion.write }) }
  return (
    <div ref={box} data-slot="box" data-part={rest["data-part"]} onFocus={(e) => { if ((e.target as Element).matches("input, textarea")) light(true) }} onBlur={(e) => { if (!(e.relatedTarget as Element | null)?.matches?.("input, textarea") || !e.currentTarget.contains(e.relatedTarget)) light(false) }}
      onPointerDown={(e) => { const t = e.target as Element; if (t.closest("input, textarea, button, label, a, [data-panel], [data-tag]")) return; const f = e.currentTarget.querySelector<HTMLElement>("input:not([type=hidden]), textarea"); if (f) { e.preventDefault(); f.focus({ preventScroll: true }) } }}
      style={{ minHeight: rem(high ?? v.height), ...v.corners(high), ...style, ...(see && { "--color-dim": "color-mix(in oklab, var(--color-ink) 76%, transparent)", "--color-soft": "color-mix(in oklab, var(--color-ink) 84%, transparent)" }) } as CSSProperties}
      className={`group/box isolate flex w-full min-w-0 cursor-text items-center ${TOUCH} pointer-coarse:after:-z-10 ${v.text} leading-5 ${off ? "text-dim" : "text-ink"} ${className}`}>
      <span ref={skin} aria-hidden data-slot="skin" style={see ? s.style : undefined}
        className={`pointer-events-none absolute inset-0 -z-10 rounded-[inherit] [corner-shape:inherit] ${see ? "contrast-more:bg-shell! [@media(prefers-reduced-transparency:reduce)]:bg-shell!" : off ? "bg-wash" : v.finish === "outline" ? "" : "bg-well shadow-[inset_0_1px_2px_rgb(30_20_10/.05)]"}`} />
      <svg ref={line} aria-hidden data-slot="slack" style={{ "--rest": lit ? "var(--color-ink)" : "var(--color-line)" } as CSSProperties} className="pointer-events-none absolute inset-0 -z-1 hidden size-full overflow-visible [[data-loose]>&]:block"><path className={see || v.finish === "outline" ? "fill-none" : "fill-well"} /><path className={`fill-none stroke-ink ${v.motion.line ? "[[data-loose=slack]>svg>&]:[animation:line-cool_1.1s_ease-out] motion-reduce:animate-none!" : ""}`} strokeWidth="1.5" strokeLinecap="round" /></svg>
      <span aria-hidden data-slot="edge" className={`pointer-events-none absolute inset-0 -z-1 rounded-[inherit] [corner-shape:inherit] inset-ring forced-colors:border ${off ? "inset-ring-edge" : "inset-ring-line transition-[box-shadow] duration-150 group-hover/box:inset-ring-ink/30"} ${CUT}`} />
      <span aria-hidden data-slot="ring" className={`${RING} ${CUT} ${lit ? "" : "hidden"}`} />
      {s.filter}
      {children}
    </div>
  )
}

/** A small button inside a box: as round as the box less the room between them. */
export function Mini({ v, icon, says, onPress, pressed, tabIndex, hold, off, "data-slot": slot }: { v: Seen; icon: IconName; says: string; /** Again and again while it is held. */ hold?: boolean; onPress: (e: { far: number }) => void; pressed?: boolean; tabIndex?: number; off?: boolean; "data-slot"?: string }) {
  const Icon = v.set[icon], side = v.height - 6, again = useRef<ReturnType<typeof setTimeout>>(undefined), took = useRef(false), last = useRef(onPress)
  useLayoutEffect(() => { last.current = onPress })
  const stop = () => clearTimeout(again.current)
  useLayoutEffect(() => stop, [])
  const start = () => { let n = 0; const on = () => { n++; last.current({ far: n > 24 ? 10 : 1 }); again.current = setTimeout(on, n === 1 ? 380 : Math.max(45, 130 - n * 6)) }; took.current = true; on() }
  return (
    <button type="button" data-slot={slot} tabIndex={tabIndex} aria-label={says} title={says} aria-pressed={pressed} aria-disabled={off || undefined}
      onPointerDown={(e) => { if (hold && e.button === 0) start() }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={hold ? (e) => e.preventDefault() : undefined}
      // The keyboard stays with the words.
      onMouseDown={(e) => e.preventDefault()} onClick={() => { if (took.current) { took.current = false; return } onPress({ far: 1 }) }}
      style={{ width: rem(side), height: rem(side), ...v.corners(v.height, 3) }} className={`${TOUCH} pointer-coarse:after:inset-x-[min(-3px,calc(var(--beside,3px)*-1))] group/mini grid shrink-0 place-items-center text-soft select-none [-webkit-touch-callout:none] touch-manipulation hover:bg-wash hover:text-ink active:bg-[color-mix(in_oklab,var(--color-ink)_12%,transparent)] aria-disabled:opacity-45`}>
      <span className={v.motion.write ? "transition-[scale] duration-150 group-active/mini:scale-88 motion-reduce:transition-none" : ""}><Icon size={v.icon - 1} /></span>
    </button>
  )
}

/** The one line below: help, a word for the moment, or what is wrong. It keeps its room, so nothing moves when it changes. */
export function Says({ v, id, says, note, words: own, lead, inline, tight }: { v: Seen; id: string; says?: string | null; note?: string | null; words?: string | false; lead?: ReactNode; inline?: boolean; /** No room kept: nothing can be wrong with it. */ tight?: boolean }) {
  const words = says || note || own || "", kind = says ? "wrong" : note ? "note" : "help", Trouble = v.set.trouble
  // What was said last stays drawn while it goes, so nothing vanishes at once.
  const [[now, before], setTurn] = useState([{ words, kind }, { words: "", kind }])
  if (now.words !== words || now.kind !== kind) setTurn([{ words, kind }, now])
  const line = (t: typeof now, gone: boolean) => t.words && (
    <span key={`${t.kind}${t.words}${gone}`} aria-hidden={gone || undefined} onAnimationEnd={gone ? () => setTurn(([n]) => [n, { words: "", kind: n.kind }]) : undefined} className={`col-start-1 row-start-1 flex min-w-0 items-start gap-1.5 ${t.kind === "wrong" ? "font-medium text-ink" : "text-soft"} ${gone ? `pointer-events-none ${v.motion.write ? "[animation:say-out_.13s_ease-in_both] motion-reduce:hidden" : "hidden"}` : now !== before && before.words !== undefined && v.motion.write ? "[animation:say-in_.22s_ease-out_.08s_backwards] motion-reduce:animate-none" : ""}`}>
      {t.kind === "wrong" && <span className={`mt-[2.5px] shrink-0 ${v.motion.line && !gone ? "[animation:line-cool-ink_1.1s_ease-out] motion-reduce:animate-none" : ""}`}><Trouble size={13} /></span>}
      <span className="min-w-0 text-pretty">{t.words}</span>
    </span>
  )
  return (
    <div id={`${id}says`} data-slot="says" className={inline ? `absolute inset-x-1 top-full z-10 text-[13px] leading-[17px] ${words ? "pt-1.5" : ""}` : tight && !words ? "" : "flex items-start gap-2 pt-1.5 text-[13px] leading-[17px]"} style={inline || (tight && !words) ? undefined : { minHeight: 6 + 17 * v.room }}>
      {!says && lead}
      <span role="status" className="grid min-w-0 flex-1 overflow-clip [overflow-clip-margin:3px]">{before.words && before.words !== now.words && line(before, true)}{line(now, false)}</span>
    </div>
  )
}

/** The edge of something small: a line all round that goes slack below when something is wrong, and is drawn over in ink while it is lit. */
export function Edge({ box, v, wrong = false, lit = false, pluck, ground = true, hover = "", line: tone = "inset-ring-line" }: { box: RefObject<HTMLElement | null>; v: Seen; wrong?: boolean; lit?: boolean; pluck?: RefObject<((px?: number) => void) | null>; ground?: boolean; hover?: string; /** How strong it is at rest. */ line?: string }) {
  const line = useRef<SVGSVGElement>(null), was = useRef(lit), give = useSlack(box, line, wrong, v.motion.line)
  useLayoutEffect(() => { if (pluck) pluck.current = give })
  useLayoutEffect(() => { if (was.current !== lit) { was.current = lit; wrap(box.current!, lit, { moves: v.motion.write }) } }, [lit, box, v.motion.write])
  return (
    <>
      <svg ref={line} aria-hidden data-slot="slack" style={{ "--rest": lit ? "var(--color-ink)" : "var(--color-line)" } as CSSProperties} className="pointer-events-none absolute inset-0 hidden size-full overflow-visible [[data-loose]>&]:block"><path className={ground && v.finish !== "outline" ? "fill-well" : "fill-none"} /><path className={`fill-none stroke-ink ${v.motion.line ? "[[data-loose=slack]>svg>&]:[animation:line-cool_1.1s_ease-out] motion-reduce:animate-none!" : ""}`} strokeWidth="1.5" strokeLinecap="round" /></svg>
      <span aria-hidden data-slot="edge" className={`pointer-events-none absolute inset-0 rounded-[inherit] [corner-shape:inherit] inset-ring ${tone} forced-colors:border ${hover} ${CUT}`} />
      <span aria-hidden data-slot="ring" className={`${RING} ${CUT} ${lit ? "" : "hidden"}`} />
    </>
  )
}

type FrameProps = {
  v: Seen; id: string; label: ReactNode; children: ReactNode
  optional?: boolean; end?: ReactNode; inline?: boolean
  help?: string; /** What is wrong. */ says?: string | null; /** Something that is only worth saying for a moment: "60 at most". */ note?: string | null; off?: string | false
  /** Stands before the quiet line. */ lead?: ReactNode
  fine?: boolean; className?: string; "data-part"?: string
  /** The label is for several things, not for one. */ many?: boolean; onLabel?: React.HTMLAttributes<HTMLElement>
  root?: RefObject<HTMLDivElement | null>
}
/** A name above, one line below. The line below is always there, so what is wrong can stand in it without moving anything. */
export function Frame({ v, id, label, children, optional, end, inline, help, says, note, off, lead, fine, className = "", many, onLabel, root, ...rest }: FrameProps) {
  const Name = many ? "span" : "label"
  return (
    <div ref={root} data-field data-wrong={says ? "" : undefined} data-fine={fine || undefined} data-part={rest["data-part"]} className={`relative min-w-0 text-start ${className}`}>
      {!inline && <div className="mb-1.5 flex h-5 items-center gap-1.5 text-[13px]">
        <Name id={`${id}label`} {...(many ? {} : { htmlFor: id })} {...onLabel} className={`truncate ${onLabel ? "pe-1" : ""} font-medium ${off ? "text-soft" : ""} ${onLabel?.className ?? ""}`}>{label}</Name>
        {optional && <span className="shrink-0 text-soft">optional</span>}
        {/* Right at once is said quietly, and only once you have moved on. */}
        <span data-slot="fine" className="w-3.5 shrink-0 text-soft"><Pen shape={fine ? "small" : null} moves={v.motion.write} size={14} /></span>
        {end !== undefined && <span className="ms-auto min-w-0 truncate ps-2 text-soft tabular-nums">{end}</span>}
      </div>}
      {children}
      <Says v={v} id={id} says={says} note={note} words={off || help} lead={lead} inline={inline} />
    </div>
  )
}
export const useOwnId = (id?: string) => { const own = useId(); return id ?? `f${own.replace(/\W/g, "")}` }
