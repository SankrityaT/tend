"use client"

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { Button } from "@/components/buttons/buttons"
import { useWheels } from "@/components/fields/turn"
import { dotted, each, MEASURE, roomOf, share as shared } from "./beads"
import { useKeep } from "./keep"
import { rounded, TimeLeft } from "./left"
import { beside, lineOf, px } from "./line"
import { goingOf, sumOf, wholeOf, wordsOf, workOf } from "./sum"
import type { ProgressProps, StepsProps, Thing, Words } from "./types"
import { ROUND, Strung, useSeen, useWide, type Seen, type Under } from "./wire"
import { amount, saysOf, span, WORDS } from "./words"

export { Wire, Ring } from "./wire"
export { Meter } from "./meter"
export { Tally } from "./tally"
export { amount, saysOf, span, WORDS, METER_WORDS } from "./words"
export type * from "./types"

/** Words with a number in them. When it changes, its digits turn over. */
export function Roll({ says, moves, className = "" }: { says: string; moves: boolean; className?: string }) {
  const over = useRef<HTMLSpanElement>(null), wheels = useWheels(over, moves), cut = (s: string) => /^[\d.,\u00a0\u202f’' ]*\d/.exec(s)?.[0] ?? "", head = cut(says), was = useRef(says), { turn } = wheels
  useLayoutEffect(() => {
    // Only where the same thing is counted on: from "980 KB" to "1.0 MB" nothing turns back, and from "5 kg free" to "3 kg too much" neither.
    const a = cut(was.current), b = cut(says), n = (s: string) => +s.replace(/\D/g, ""), after = (s: string, h: string) => s.slice(h.length, h.length + 3) + s.slice(s.lastIndexOf(" "))
    if (was.current !== says && a && b && after(was.current, a) === after(says, b)) turn(n(a), n(b), a, b)
    was.current = says
  }, [says, turn])
  return (
    <span dir="auto" className={`inline-flex whitespace-pre tabular-nums ${className}`}>
      {head && <span className="relative inline-grid">{/* Not seen while they turn, but read out all the same. */}<span className={`col-start-1 row-start-1 ${wheels.on ? "opacity-0" : ""}`}>{head}</span>{wheels.on && <span ref={over} aria-hidden data-slot="wheels" className="pointer-events-none col-start-1 row-start-1 flex justify-end overflow-clip [overflow-clip-margin:1px] [mask:linear-gradient(transparent,#000_30%_70%,transparent)]">{wheels.drawn()}</span>}</span>}
      <span>{says.slice(head.length)}</span>
    </span>
  )
}

/** The time: how long it still takes, that nothing moves, how long it took. It looks at the clock twice a second and is drawn only when it has something else to say. */
function useTime({ share, count = 0, going, over, since, until, words }: { share?: number; /** Where nobody knows how much there will be: so much has happened. Then only stillness can be told. */ count?: number; going: boolean; over: boolean; since?: number; until?: number; words: Words }) {
  type Said = { left?: string; brief?: string; still?: string; took?: string }
  const all = useRef<{ left: TimeLeft; from?: number; held?: number; off: number; /** It has been seen going on. */ seen?: boolean } | null>(null), [says, setSays] = useState<Said>({}), latest = useRef({ words, since }), known = share !== undefined
  useLayoutEffect(() => { latest.current = { words, since } })
  useLayoutEffect(() => {
    // Not begun yet, or begun again from nothing: what was before doesn't count, and isn't said either.
    if (!going && !over && !share && !count) { all.current = null; setSays((was) => (Object.keys(was).length ? {} : was)); return }
    const a = (all.current ??= { left: new TimeLeft(), off: 0 }), now = Date.now() / 1000
    if (going || over) { if (a.from === undefined) { a.from = since ? since / 1000 : now; if (since && share) a.left.tell(0, a.from) } a.left.tell(share ?? count, now) }
  }, [share, count, going, over, since])
  useLayoutEffect(() => {
    const a = all.current, now = () => Date.now() / 1000, { words } = latest.current
    if (!a) return setSays({})
    // Over or held, the clock stands. Tried again or let go, it goes on from there.
    if (!going && a.from !== undefined) a.held ??= now()
    // Whoever opens it later wasn't there when it ended. Then only somebody who was can say how long it took.
    if (over) { const s = since && until ? (until - since) / 1000 : a.from === undefined || !a.seen ? 0 : a.held! - a.from - a.off; return setSays(s >= 3 ? { took: words.took(span(s, words)) } : {}) }
    if (!going) return
    a.seen = true
    if (a.held !== undefined) { const s = now() - a.held; a.left.skip(s); a.off += s; a.held = undefined }
    let was = ""
    const look = () => {
      const t = now(), still = a.left.still(t), l = still || !known ? null : a.left.says(t), next = still ? { still: words.still(span(rounded(still), words)) } : l ? { left: words.left(l.how, l.n, l.longer, false), brief: words.left(l.how, l.n, l.longer, true) } : {}, key = JSON.stringify(next)
      if (key !== was) { was = key; setSays(next) }
    }
    look(); const id = setInterval(look, 500)
    return () => clearInterval(id)
  }, [going, over, known, since, until])
  return says
}

/** How one of them stands, in a word. */
const isOf = (t: Thing, words: Words, held: boolean) => (held && t.state === "doing" ? words.is.held : undefined) ?? words.is[t.state]

/** The names of the steps, each over the stretch of wire that is its own. */
function Names({ steps, v, wide, grain, words, held }: { steps: Thing[]; v: Seen; wide?: number; grain: number; words: Words; /** Nothing goes on just now. */ held: boolean }) {
  const m = MEASURE[v.size], k = each(steps, roomOf(m, wide), true) ?? shared(steps.map(() => 1), steps.length), all = k.reduce((a, b) => a + b, 0), seams = steps.length - 1, pitch = dotted(((wide ?? m.wide) + m.rib - m.gap - m.seam * seams) / all, grain), { done: Done, trouble: Wrong } = v.set
  /** How long a name is with its sign, and how much room it has: its own stretch, and the bare wire beside it. */
  const long = (s: Thing) => px(s.name) + (s.state === "failed" ? 17 : 0), own = (i: number) => k[i] * pitch - m.rib, free = (i: number) => steps[i].state !== "waiting" && (i === seams || steps[i + 1].state === "waiting"), has = (i: number) => own(i) + (free(i) ? m.gap : 0)
  // A name is whole, or cut where enough of it is left to know it by, or not there at all, as on an axis. Whoever points at its beads reads it below.
  const fits = (i: number) => steps[i].state === "doing" || has(i) >= Math.min(76, long(steps[i]))
  // How it ends is what people look for. If its stretch is too short for that, it stands against the end and takes the room beside it. If that isn't enough for both, the one before it leaves, as long as it is still to come.
  const spare = seams && !fits(seams) ? has(seams - 1) + own(seams) - long(steps[seams]) : -1, both = !!seams && (!fits(seams - 1) || spare >= long(steps[seams - 1]) + 12), ends = spare >= 0 && (both || steps[seams - 1].state === "waiting")
  // Ticks for all of them or for none, or the one that has no room for it looks as if it wasn't done.
  const ticks = steps.every((s, i) => { const room = own(i) + (i === seams ? m.gap : 0), name = px(s.name); return room < Math.min(76, name) || room >= Math.min(92, name + 15) })
  return (
    <span className="relative block h-5"><span className="absolute inset-y-0 start-0" style={{ insetInlineEnd: -m.rib, "--p": grain ? `${+pitch.toFixed(4)}px` : `calc((100% - ${m.gap + m.seam * seams}px) / ${all})` } as CSSProperties}>
      {steps.map((s, i) => {
        // The last one before the bare wire has all of that beside it, and so has the very last.
        const first = k.slice(0, i).reduce((a, b) => a + b, 0), waits = s.state === "waiting", end = ends && i === seams, there = end || (fits(i) && (both || !ends || i !== seams - 1))
        return (
          <span key={s.id} data-step={s.state} aria-current={s.state === "doing" ? "step" : undefined} style={{ insetInlineStart: waits ? `calc(100% - var(--p) * ${all - first} - ${m.seam * (seams - i)}px)` : `calc(var(--p) * ${first} + ${m.seam * i}px)`, width: free(i) ? `calc(100% - var(--p) * ${all - k[i]} - ${m.seam * seams + m.rib}px)` : `calc(var(--p) * ${k[i]} - ${m.rib}px)` }}
            className={`absolute inset-y-0 flex items-center gap-1 leading-5 transition-[inset-inline-start,color] duration-300 ease-out motion-reduce:transition-none ${s.state === "doing" ? "font-medium text-ink" : s.state === "failed" ? "text-ink" : "text-soft"}`}>
            {there ? <span className="flex max-w-full min-w-0 items-center gap-1 transition-[translate] duration-300 ease-out motion-reduce:transition-none rtl:[--way:-1]" style={{ translate: `calc((${end ? `${own(i).toFixed(2)}px - 100%` : "0px"}) * var(--way, 1)) 0`, ...(end && { maxWidth: "none", flexShrink: 0 }) }}>{s.state === "failed" && <span className="shrink-0"><Wrong size={13} /></span>}<span className="truncate">{s.name}</span>{ticks && s.state === "done" && <span className="shrink-0"><Done size={11} /></span>}</span> : <span className="sr-only">{s.name}</span>}<span className="sr-only">, {isOf(s, words, held)}</span>
          </span>
        )
      })}
    </span></span>
  )
}

function Body({ steps, ...p }: ProgressProps & { steps?: Thing[] }) {
  const v = useSeen(p), words: Words = { ...WORDS, ...p.words }, work = workOf(p), sum = sumOf(work), whole = wholeOf(work, p.end), over = whole || !!p.stopped, going = !over && goingOf(work, p.paused), box = useRef<HTMLDivElement>(null), { wide, grain } = useWide(box), room = wide ?? MEASURE.medium.wide
  const time = useTime({ share: sum.share, count: work.beat ?? work.done, going, over: whole, since: p.since, until: p.until, words }), [under, setUnder] = useState<Under>(null), [open, setOpen] = useState(false), n = sum.failed.length, id = `${useId().replace(/\W/g, "")}fell`
  if (open && !n) setOpen(false)
  // What fell can be tried again, unless that is no use. After a stop, what is still to come goes on, and what fell waits until it is asked for by itself.
  const none = sum.total === 0, fresh = !!p.begin && !over && !p.paused && (work.things ? work.things.every((t) => t.state === "waiting") : !work.done && !work.beat), tries = sum.failed.filter((t) => !t.final).map((t) => t.id), rest = work.things?.filter((t) => t.state !== "done" && t.state !== "failed").map((t) => t.id) ?? [], held = !!p.paused || !!p.stopped
  // The words for the end stand where the number was. Where the name of the job would have to be cut for them, they stand below.
  const ends = whole && !n ? p.end : undefined, low = !!ends && !beside(p.label, ends, room), all = (n: number) => amount(n, p.unit, p.locale).filter(Boolean).join(" ")
  const says = ends && !low ? ends : low && sum.total === undefined ? (sum.done ? all(sum.done) : "") : fresh ? (sum.total === undefined || !(p.unit ?? steps) ? "" : all(sum.total)) : p.stopped ? (sum.done || sum.total !== undefined ? wordsOf(work, p) : words.stopped) : wordsOf(work, p), { set, looks } = v, small = { ...looks, size: "small" as const, kind: "plain" as const }
  // Where the number is so long that hardly anything of the name would be left, it has a line of its own, from the first to the last.
  const most = sum.total ? (p.unit || !work.things ? saysOf(sum.total, sum.total, p.unit, words, p.locale) : words.of(all(sum.total), all(sum.total), "")) : says, split = !beside(p.label, most, room, 120)
  // One line below: on the left what it is at, or what didn't go. On the right the time. It is there from the first bead to the last and as tall as a button where there can be one, so nothing under it moves. Only once all of it is done and nothing is left to say it folds away.
  const [when, brief] = p.stopped ? [words.stopped] : whole ? [p.left === false ? undefined : time.took] : p.paused ? [words.paused] : fresh ? [p.left || undefined] : time.still ? [time.still] : p.left === false ? [] : p.left ? [p.left] : [time.left, time.brief], bare = (whole || none) && !fresh && !n && !when && !low
  // Looked up again each time, because what is pointed at goes on meanwhile.
  const named = bare ? [] : under ? under.things : p.point ? [p.point] : [], pointed = work.things?.find((t) => t.id === named[0]), which = pointed && `${pointed.name}${named.length > 1 ? ` +${named.length - 1}` : ""}`, how = pointed && (pointed.state === "failed" && pointed.why ? pointed.why.charAt(0).toLowerCase() + pointed.why.slice(1) : isOf(pointed, words, held))
  const acts = !!(p.begin || p.onPause || p.onStop || p.onAgain), more = over && !!p.onAgain && (whole ? tries.length > 0 : !!p.stopped)
  const on = lineOf({
    told: pointed && `${which}, ${how}`, end: low ? ends : undefined, fell: n ? words.fell(n) : "", name: steps || over ? "" : sum.doing[0]?.name ?? p.now, time: when, brief, over,
    keys: fresh ? [p.begin!.name] : more ? [whole ? words.again : words.on] : over || none ? [] : [p.onPause, p.onStop].filter(Boolean).map(() => ""),
  }, room)
  const keep = useKeep((gone) => {
    const el = box.current!, row = gone.closest("li"), rows = row ? [...row.parentElement!.children] : [], at = row ? rows.indexOf(row) : 0
    // From one that is tried again to the next in the list, or to the one before it. Otherwise to whatever can be pressed now, and at the end to the wire, which says how it went.
    return [...rows.slice(at), ...rows.slice(0, at).reverse()].filter((r) => !r.closest("[inert]")).map((r) => r.querySelector<HTMLElement>("button")).find(Boolean) ?? el.querySelector<HTMLElement>("[data-slot=acts] button") ?? el.querySelector<HTMLElement>("[data-part=fell]") ?? el.querySelector<HTMLElement>("[data-wire]")
  })
  return (
    <div ref={box} {...keep} data-progress data-part={p["data-part"]} data-finish={v.finish} className={`w-full min-w-0 text-[14px] leading-5 text-ink ${p.className ?? ""}`}>
      <div className={`mb-2.5 flex justify-between ${split ? "flex-col" : "items-baseline gap-4"}`}><span data-part="label" className="min-w-0 truncate font-medium">{p.label}</span><span data-part="count" className={`text-soft ${split ? "min-w-0 truncate" : "shrink-0"}`}><Roll says={says} moves={v.motion.turn} /></span></div>
      <Strung {...p} className="" data-part="wire" {...{ steps: !!steps, cold: !!time.still || over && !whole, ended: whole && !work.things && sum.total === undefined, onUnder: setUnder }} />
      {steps && <div className="mt-2.5 text-[13px]"><Names {...{ steps, v, wide, grain, words, held }} /></div>}
      <div className={`grid grid-cols-[minmax(0,1fr)] text-[13px] transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${bare ? "grid-rows-[0fr] delay-500" : "grid-rows-[1fr]"}`}><div className="min-h-0">
        <div className={`flex items-center gap-3 ${acts ? `min-h-[30px] pointer-coarse:min-h-11 ${steps ? "mt-0.5" : "mt-3"}` : `min-h-5 ${steps ? "mt-1.5" : "mt-4"}`}`}>
          <div className={`flex min-w-0 items-center text-soft ${on.first ? "hidden" : on.short ? "flex-none" : "flex-1"}`}>
            {pointed ? <p dir="auto" data-slot="under" className="truncate"><span className="text-ink">{which}</span><span>, {how}</span></p>
              : n ? <button type="button" data-part="fell" aria-label={words.fell(n)} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={`-ms-2 flex h-[30px] min-w-0 items-center gap-2 rounded-[8px] px-2 text-ink transition-colors duration-150 hover:bg-wash pointer-coarse:h-11 ${acts ? "" : "-my-[5px] pointer-coarse:-my-3"}`}><i aria-hidden style={{ borderRadius: ROUND[v.finish] }} className="h-1.5 w-[15px] shrink-0 inset-ring-[1.5px] inset-ring-ink" />
                {/* It lies under the wire like that too, so where there is no room for words the number is enough. */}
                <span dir="auto" className="truncate tabular-nums">{on.short ? n : words.fell(n)}</span><span aria-hidden className={`shrink-0 text-soft transition-[rotate] duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}><set.fold size={13} /></span></button>
                : <p dir="auto" data-part="now" className="truncate">{on.name}</p>}
          </div>
          {on.time && <span dir="auto" data-part="time" className={`min-w-0 truncate text-soft tabular-nums ${on.first ? "flex-1" : "ms-auto"}`}>{on.time}</span>}
          <div data-slot="acts" className={`flex shrink-0 justify-end empty:hidden ${on.time ? "" : "ms-auto"}`}>
            {fresh && <Button {...small} data-part="begin" kind="main" icon={p.begin!.icon} onPress={p.begin!.act}>{p.begin!.name}</Button>}
            {!over && !fresh && !none && (p.onPause || p.onStop) && <span className="-me-2 flex gap-1">
              {p.onPause && <Button {...small} data-part="pause" bare icon={p.paused ? "run" : "pause"} onPress={() => p.onPause!(!p.paused)} aria-label={`${p.paused ? words.on : words.pause}: ${p.label}`}>{p.paused ? words.on : words.pause}</Button>}
              {p.onStop && <Button {...small} data-part="stop" bare icon="close" onPress={p.onStop} aria-label={`${words.stop}: ${p.label}`}>{words.stop}</Button>}
            </span>}
            {more && (whole ? <Button {...small} data-part="again" kind="quiet" icon="again" onPress={() => p.onAgain!(tries)}>{words.again}</Button> : <Button {...small} data-part="again" kind="quiet" icon="run" onPress={() => p.onAgain!(rest)}>{words.on}</Button>)}
          </div>
        </div>
      </div></div>
      <Fell id={id} open={open} things={sum.failed} v={v} words={words} onAgain={whole && tries.length < 2 ? undefined : p.onAgain} />
      {/* Told once each: how it ended, that somebody stopped or held it, and that something didn’t go. Never how far it is, or it would talk all the time. */}
      <p role="status" className="sr-only">{whole ? `${p.label}: ${ends ?? says}${n ? `. ${words.fell(n)}` : ""}` : p.stopped ? `${p.label}: ${words.stopped}${sum.total === undefined ? "" : `. ${says}`}` : p.paused ? `${p.label}: ${words.paused}` : n ? `${p.label}: ${words.fell(n)}` : ""}</p>
    </div>
  )
}
/** What fell, each with its reason. Whatever is tried again folds away. */
function Fell({ id, open, things, v, words, onAgain }: { id: string; open: boolean; things: Thing[]; v: Seen; words: Words; /** Left out where the button above does the same. */ onAgain?: (ids: string[]) => void }) {
  const [rows, setRows] = useState(things), here = new Map(things.map((t) => [t.id, t])), next = !things.length ? rows : open ? [...rows.map((r) => here.get(r.id) ?? r), ...things.filter((t) => !rows.some((r) => r.id === t.id))] : things
  if (next.length !== rows.length || next.some((t, i) => t !== rows[i])) setRows(next)
  return (
    <div id={id} inert={!open} className={`grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
      <ul className="min-h-0 overflow-hidden">
        {next.map((t) => (
          <li key={t.id} inert={!here.has(t.id)} className={`grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-300 ease-out first:mt-1.5 motion-reduce:transition-none ${here.has(t.id) || !open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0"}`}>
            <div className="min-h-0 overflow-hidden"><div className="flex min-h-9 items-center gap-3 border-t border-edge py-1 pointer-coarse:min-h-11">
              <span className="min-w-0 flex-1 text-[13px] leading-[18px]"><span dir="auto" className="block truncate text-ink">{t.name}</span>{t.why && <span dir="auto" className="block text-soft">{t.why}</span>}</span>
              {onAgain && !t.final && <Button {...v.looks} size="small" kind="plain" icon="again" onPress={() => onAgain([t.id])} aria-label={`${words.again}: ${t.name}`}>{words.again}</Button>}
            </div></div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** How far something is, on beads: one for each thing there is to do. Give it the things, or so many out of so many, or only a sign of life. */
export function Progress(p: ProgressProps) { return <Body {...p} /> }
/** A job in a few steps, each with its name under its own stretch of the wire. */
export function Steps({ steps, ...p }: StepsProps) { return <Body unit={STEPS} {...p} things={steps} steps={steps} /> }
const STEPS: [string, string] = ["step", "steps"]
