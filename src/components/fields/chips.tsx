"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { rem } from "@/components/buttons/look"
import { useAbreast } from "./abreast"
import { useAnswer } from "./answer"
import { calm, halt, run, Spring } from "./clock"
import { RING, wrap } from "./line"
import { Frame, useFieldLook, useOwnId, type Seen } from "./look"
import type { CardsProps, ChipsProps, Choice } from "./types"

const HIT = "peer absolute inset-0 z-1 m-0 size-full cursor-pointer appearance-none opacity-0 aria-disabled:cursor-default pointer-coarse:top-1/2 pointer-coarse:h-[max(100%,44px)] pointer-coarse:-translate-y-1/2"
const FACE = "relative peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink"

/** What chips and cards share: one or several, how many at most, and a line drawn round what is taken. */
function usePicks(props: ChipsProps) {
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), [note, setNote] = useState<string | null>(null), many = !!props.many
  // One or several, inside it is always a list. What goes in and out is what was asked for.
  const out = (x: string[]) => (many ? x : x[0] ?? null) as never, into = (x: unknown): string[] | undefined => (x === undefined ? undefined : x === null ? [] : Array.isArray(x) ? x : [x as string])
  const a = useAnswer<string[]>({ id, label: props.label, name: props.name, required: props.required, missing: props.missing ?? (props.many ? "Pick at least one" : "Pick one"), error: props.error, off: props.off, value: into(props.value), defaultValue: into(props.defaultValue), onChange: (x) => (props.onChange as ((v: never) => void) | undefined)?.(out(x)), check: props.check && ((x) => (props.check as (v: never) => string | null)(out(x))), start: [], empty: (x) => !x.length, root }), value = Array.isArray(a.value) ? a.value : into(a.value)!
  const put = (o: Choice, on: boolean) => {
    if (props.off || o.off) return false
    if (!many) { a.put([o.id]); return true }
    if (on && props.most && value.length >= props.most) { setNote(`${props.most} at most. Take one away first`); return false }
    setNote(null); a.put(props.options.filter((x) => (x.id === o.id ? on : value.includes(x.id))).map((x) => x.id))
    return true
  }
  const frame = { v, id, root, many: true, label: props.label, optional: props.optional, help: props.help, says: a.says, note, off: props.off, fine: a.fine, className: props.className, "data-part": props["data-part"], end: props.end ?? (many && props.most ? (value.length ? `${value.length} of ${props.most}` : `Up to ${props.most}`) : undefined) }
  const group = { role: many ? "group" : "radiogroup", "aria-labelledby": `${id}label`, "aria-describedby": `${id}says`, "aria-required": !many && props.required ? true : undefined, onBlur: (e: React.FocusEvent) => { if (!e.currentTarget.contains(e.relatedTarget)) { a.leave(); setNote(null) } } }
  const input = (o: Choice, i: number) => ({ id: `${id}o${i}`, type: many ? "checkbox" : "radio", name: props.name ?? id, form: props.name || props.required ? undefined : "", value: o.id, checked: value.includes(o.id), "aria-disabled": props.off || o.off ? true : undefined, ref: i ? undefined : a.native })
  return { v, value, many, put, frame, group, input, says: a.says }
}

/** Short words to pick from. The line is drawn round the word from your finger, both ways, until it meets. */
export function Chips(props: ChipsProps) {
  const p = usePicks(props), { v } = p
  return (
    <Frame {...p.frame}>
      {/* Set like words, so the rows come out about as long as each other and nobody is left alone in the last one. */}
      <div {...p.group} className="-m-[3px] text-balance pointer-coarse:-m-1">
        {props.options.map((o, i) => <Chip key={o.id} v={v} o={o} off={!!(props.off || o.off)} wrong={!!p.says} input={p.input(o, i)} put={(on) => p.put(o, on)} />)}
      </div>
    </Frame>
  )
}
type One = { v: Seen; o: Choice; off: boolean; wrong: boolean; input: ReturnType<ReturnType<typeof usePicks>["input"]>; put: (on: boolean) => boolean }
/** Follows `on` and draws, and shakes its line when it can't be taken. */
function useTied(v: Seen, on: boolean, draws = true) {
  const face = useRef<HTMLSpanElement>(null), was = useRef(on)
  useLayoutEffect(() => { if (was.current === on) return; was.current = on; if (draws) wrap(face.current!, on, { moves: v.motion.write }) }, [on, draws, v.motion.write])
  /** It starts to go round, and slips off again. */
  const slip = () => { const el = face.current!; if (!v.motion.write || calm()) return; wrap(el, true, { moves: true, color: "var(--color-soft)" }); setTimeout(() => wrap(el, false, { moves: true }), 90) }
  return { face, slip }
}
function Chip({ v, o, off, wrong, input, put }: One) {
  const on = input.checked, { face, slip } = useTied(v, on), Icon = o.icon && v.set[o.icon], pad = v.size === "small" ? 10 : v.size === "large" ? 16 : 13
  return (
    <span className="relative m-[3px] inline-flex max-w-[calc(100%-6px)] align-top pointer-coarse:m-1 pointer-coarse:max-w-[calc(100%-8px)]" title={o.off || undefined}>
      <input {...input} aria-labelledby={`${input.id}name${o.end !== undefined ? ` ${input.id}end` : ""}`} aria-describedby={o.off ? `${input.id}why` : undefined} className={HIT} onChange={(e) => { if (!put(e.target.checked) && !off) slip() }} />
      <span ref={face} data-slot="chip" data-on={on || undefined} style={{ height: rem(v.height), paddingInline: pad, ...v.corners() }}
        className={`${FACE} flex min-w-0 items-center gap-2 font-medium whitespace-nowrap select-none ${v.text} ${off ? "text-soft opacity-55" : "peer-active:bg-[color-mix(in_oklab,var(--color-ink)_13%,transparent)]!"} ${on ? (v.finish === "outline" ? "bg-[color-mix(in_oklab,var(--color-ink)_6%,transparent)]" : "bg-[color-mix(in_oklab,var(--color-ink)_5%,var(--color-well))]") : `${v.finish === "outline" ? "" : "bg-well"} ${off ? "" : "peer-hover:bg-wash"}`}`}>
        <span aria-hidden className={`pointer-events-none absolute inset-0 rounded-[inherit] [corner-shape:inherit] inset-ring ${wrong ? "inset-ring-ink/60" : "inset-ring-line"} ${on ? "hidden" : ""} forced-colors:border`} />
        <span aria-hidden data-slot="ring" className={`${RING} ${on ? "" : "hidden"}`} />
        {o.mark ? <span className="-ms-1 shrink-0">{o.mark}</span> : Icon && <span className={`shrink-0 ${on ? "" : "text-soft"}`}><Icon size={v.icon} /></span>}
        <span id={`${input.id}name`} className="truncate">{o.name}</span>
        {o.end !== undefined && <span id={`${input.id}end`} className="shrink-0 font-normal text-soft tabular-nums">{o.end}</span>}
      </span>
      {o.off && <span id={`${input.id}why`} className="sr-only">{o.off}</span>}
    </span>
  )
}

/** Larger things to pick from, each with a picture or a few words. Of one kind, a single line goes from card to card. */
export function Cards(props: CardsProps) {
  const p = usePicks(props), { v } = p, grid = useRef<HTMLDivElement>(null), rope = useRef<HTMLSpanElement>(null), one = p.many ? undefined : p.value[0], was = useRef(one), high = 56
  const least = props.least ?? 132, row = useAbreast(grid, props.options.length, least)
  const s = useRef([0, 0, 0, 0].map(() => new Spring(0, 500, 40))), corner = Math.max(v.shape ? 0 : v.corner, v.shape === "block" ? 7 : v.shape ? 16 : 0)
  const step = useCallback((dt: number) => {
    const live = s.current.map((x) => x.step(dt, 0.1)).some(Boolean), [l, t, r, b] = s.current.map((x) => x.x), el = rope.current
    if (el) { el.style.transform = `translate(${l}px,${t}px)`; el.style.width = `${r - l}px`; el.style.height = `${b - t}px` }
    if (!live) delete grid.current?.dataset.roped
    return live
  }, [])
  useLayoutEffect(() => {
    const from = was.current, g = grid.current!
    if (from === one || p.many) return
    was.current = one
    const at = (x?: string) => { const el = x === undefined ? null : g.querySelector(`[data-card="${CSS.escape(x)}"]`); if (!el) return null; const q = g.getBoundingClientRect(), c = el.getBoundingClientRect(); return [c.left - q.left, c.top - q.top, c.right - q.left, c.bottom - q.top] }
    const a = at(from), b = at(one)
    if (!a || !b || !v.motion.write || calm()) return
    if (g.dataset.roped === undefined) s.current.forEach((x, i) => x.put(a[i]))
    // The side that faces the way it goes is ahead of the one behind it, so the line is stretched over both for a moment.
    s.current.forEach((x, i) => { const ahead = i < 2 ? b[i] < x.x : b[i] > x.x; x.k = ahead ? 780 : 330; x.c = ahead ? 46 : 33; x.to = b[i] })
    g.dataset.roped = ""; step(0); run(step)
  }, [one, p.many, v.motion.write, step])
  useEffect(() => () => halt(step), [step])
  return (
    <Frame {...p.frame}>
      <div ref={grid} {...p.group} className="relative grid gap-2" style={{ gridTemplateColumns: row ? `repeat(${row}, minmax(0, 1fr))` : `repeat(auto-fit, minmax(min(100%, ${least}px), 1fr))` }}>
        {props.options.map((o, i) => <Card key={o.id} v={v} o={o} off={!!(props.off || o.off)} wrong={!!p.says} high={high} corner={corner} single={!p.many && !!was.current} input={p.input(o, i)} put={(on) => p.put(o, on)} />)}
        <span ref={rope} aria-hidden data-slot="rope" className="pointer-events-none absolute top-0 left-0 hidden inset-ring-[1.5px] inset-ring-ink [[data-roped]>&]:block" style={round(v, corner)} />
      </div>
    </Frame>
  )
}
const round = (v: Seen, r: number) => (v.shape === "leaf" ? { borderRadius: `${r}px 7px ${r}px 7px` } : { borderRadius: r, ...(v.shape === "squircle" && { cornerShape: "squircle" }) }) as React.CSSProperties
function Card({ v, o, off, wrong, input, put, high, corner, single }: One & { high: number; corner: number; /** The line comes from another card, so it isn't drawn here. */ single: boolean }) {
  const on = input.checked, { face, slip } = useTied(v, on, !single), Icon = o.icon && v.set[o.icon]
  return (
    <span className="relative flex">
      <input {...input} aria-describedby={o.note || o.off ? `${input.id}why` : undefined} aria-label={typeof o.end === "string" ? `${o.name}, ${o.end}` : o.name} className={HIT} onChange={(e) => { if (!put(e.target.checked) && !off) slip() }} />
      <span ref={face} data-slot="card" data-card={o.id} data-on={on || undefined} style={{ minHeight: rem(high), ...round(v, corner) }}
        className={`${FACE} flex w-full min-w-0 flex-col gap-2 p-3 select-none ${off ? "opacity-55" : "peer-active:bg-[color-mix(in_oklab,var(--color-ink)_13%,transparent)]!"} ${on ? (v.finish === "outline" ? "bg-[color-mix(in_oklab,var(--color-ink)_6%,transparent)]" : "bg-[color-mix(in_oklab,var(--color-ink)_5%,var(--color-well))]") : `${v.finish === "outline" ? "" : "bg-well"} ${off ? "" : "peer-hover:bg-wash"}`}`}>
        <span aria-hidden className={`pointer-events-none absolute inset-0 rounded-[inherit] [corner-shape:inherit] inset-ring ${wrong ? "inset-ring-ink/60" : "inset-ring-line"} ${on ? "[[data-roped]_&]:block hidden" : ""} forced-colors:border`} />
        <span aria-hidden data-slot="ring" className={`${RING} [[data-roped]_&]:opacity-0 ${on ? "" : "hidden"}`} />
        {o.mark ?? (Icon && <span className={on ? "" : "text-soft"}><Icon size={v.icon + 4} /></span>)}
        <span className="flex w-full min-w-0 items-baseline gap-2"><span className={`min-w-0 flex-1 truncate font-medium ${v.text}`}>{o.name}</span>{o.end !== undefined && <span className="shrink-0 text-[13px] text-soft tabular-nums">{o.end}</span>}</span>
        {(o.off || o.note) && <span id={`${input.id}why`} className="-mt-1.5 text-[13px] leading-[17px] text-pretty text-soft">{o.off || o.note}</span>}
      </span>
    </span>
  )
}
