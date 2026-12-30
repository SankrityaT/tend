"use client"

import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as Press } from "react"
import { Blind, Blinds } from "./blind"
import { READ, SHOWN, Stack, TEXT, useBlindLook } from "./stack"
import type { MoreProps } from "./types"

/**
 * A long text, and how much of it you want. Its first lines can be read, the others lie edge-on at its foot.
 * Press the foot and all of it comes down. Or pull it down by hand, as far as you like: it stops between two lines.
 */
export function More(props: MoreProps) {
  const { children, lines = 4, words: [opens, closes, lefts = (n: number) => `${n} more ${n === 1 ? "line" : "lines"}`] = ["Read on", "Show less"], open: told, start = false, onChange, className = "" } = props, v = useBlindLook(props), id = useId()
  const [mine, setMine] = useState(start), is = told ?? mine, [first] = useState(is), [left, setLeft] = useState<number | null>(null), /** All of it is there without asking. */ [few, setFew] = useState(false), root = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), pad = useRef<HTMLDivElement>(null), turning = useRef<HTMLDivElement>(null), stack = useRef<HTMLDivElement>(null), foot = useRef<HTMLButtonElement>(null)
  const [blinds] = useState(() => new Blinds(() => root.current)), blind = useRef<Blind | null>(null), drew = useRef(is), now = useRef({ is, lines }), Fold = v.icons.icons.fold
  const set = (next: boolean) => { if (told === undefined) setMine(next); if (next !== is) onChange?.(next) }, tell = useRef(set)
  useLayoutEffect(() => { now.current = { is, lines }; tell.current = set })
  /** Where the last line ends that is read without asking. */
  const least = (b: Blind) => { const n = b.lines.length, l = b.lines[(n <= now.current.lines + 1 ? n : now.current.lines) - 1]; return l ? l.bottom : 0 }

  useLayoutEffect(() => {
    const b = new Blind({ section: root.current!, box: box.current!, body: body.current!, pad: pad.current!, turning: turning.current!, stack: stack.current! }, now.current.is, 1)
    blind.current = b; blinds.all.set("text", b)
    /** Still as many lines as before, wherever they stand now. */
    const lay = () => { const read = b.open ? 0 : b.lines.filter((l) => l.bottom <= b.stop + 1).length; b.measure(); const few = b.least <= 1 || read <= now.current.lines; b.least = least(b); if (!b.open) b.stop = few ? b.least : b.lines[Math.min(read, b.lines.length) - 1]?.bottom ?? b.least; if (!b.live) b.rest(); setLeft(b.left); setFew(b.lines.length <= now.current.lines + 1) }
    lay()
    const late = document.fonts?.status === "loading" ? document.fonts.ready.then(lay) : null, ro = new ResizeObserver(() => { if (b.live) { if (Math.abs(pad.current!.getBoundingClientRect().height - b.tall) > 1) b.grown() } else lay() })
    ro.observe(pad.current!); void late
    // Something in the part you don't see was found, or has the keyboard. The browser scrolls the box to it: all of it opens instead.
    const el = box.current!, found = () => { if (!el.scrollTop) return; el.scrollTop = 0; if (!b.open) { b.go(Infinity, false, { top: 0, bottom: 0 }); drew.current = true; setLeft(0); tell.current(true) } }
    el.addEventListener("scroll", found)
    return () => { ro.disconnect(); el.removeEventListener("scroll", found); blinds.stop(); blinds.all.delete("text") }
  }, [blinds])
  const goes = (stop: number) => { const b = blind.current!; if (stop < b.at) blinds.press(foot.current!); blinds.go("text", stop, v.motion.blind); setLeft(b.left) }
  useLayoutEffect(() => { if (drew.current === is) return; drew.current = is; goes(is ? Infinity : blind.current!.least) }) // eslint-disable-line react-hooks/exhaustive-deps

  /** To the gap between two lines that is nearest. */
  const stops = (y: number) => { const b = blind.current!, i = b.lines.findIndex((l) => l.mid > y), last = i < 0 ? b.lines.length : i; return last >= b.lines.length ? Infinity : Math.max(b.least, b.lines[last - 1]?.bottom ?? 0) }
  const settle = (stop: number) => { const all = stop === Infinity; drew.current = all; goes(stop); set(all) }
  const hand = useRef<{ y: number; at: number; on: boolean; track: [number, number][] } | null>(null), skip = useRef(false)
  const down = (e: Press) => { skip.current = false; if (e.button || !e.isPrimary || (e.pointerType !== "mouse" && !(e.target as Element).closest("[data-slot=hold]"))) return; /* From now on whatever this hand does comes here: a quick one is past the foot before it has moved on it once. */ foot.current!.setPointerCapture(e.pointerId); hand.current = { y: e.clientY, at: blind.current!.at, on: false, track: [] } }
  const move = (e: Press) => {
    const h = hand.current, by = h ? e.clientY - h.y : 0
    if (!h) return
    if (!h.on) { if (Math.abs(by) < 5 || (by < 0 && h.at <= blind.current!.least + 1)) return; h.on = true; foot.current!.dataset.held = "" }
    h.track = [...h.track.filter(([, t]) => e.timeStamp - t < 90), [e.clientY, e.timeStamp]]
    const b = blind.current!, y = h.at + by; b.hold(y); blinds.wake(); setLeft(b.lines.filter((l) => l.mid > Math.max(y, b.least)).length)
  }
  const up = (e: Press) => {
    const h = hand.current; hand.current = null; delete foot.current?.dataset.held
    if (!h) return
    // Pressed, and let go somewhere else: that is nothing.
    const r = foot.current!.getBoundingClientRect(), on = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    if (h.on || !on) { skip.current = true; setTimeout(() => (skip.current = false)) }
    if (!h.on) return
    const [a] = h.track, z = h.track.at(-1), fast = a && z && z[1] > a[1] ? (z[0] - a[0]) / (z[1] - a[1]) : 0
    settle(stops(blind.current!.at + fast * 130))
  }
  const key = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], b = blind.current!
    if (!by || e.altKey || e.ctrlKey || e.metaKey) return
    const read = b.lines.filter((l) => l.bottom <= b.at + 1).length, to = read + by * 3
    if (to < now.current.lines && b.at <= b.least + 1) return
    e.preventDefault(); settle(to >= b.lines.length ? Infinity : Math.max(b.least, b.lines[Math.max(1, to) - 1].bottom))
  }
  return (
    <section ref={root} data-more data-open={first || undefined} className={`relative min-w-0 ${TEXT[v.size]} ${className}`} style={{ "--floor": "var(--ground, var(--color-page))", "--in": "0px", "--zone": "14px", "--px": `${v.px}px` } as CSSProperties}>
      <div ref={box} data-slot="box" style={first ? undefined : { height: `${lines}lh`, overflow: "hidden" }} className={`relative ${SHOWN}`}>
        <div ref={body} id={id} className={READ}><div ref={pad} data-part="text" data-slot="text" className="relative wrap-break-word text-soft [&>*+*]:mt-2.5 [&>:is(p,ul,ol)]:max-w-[580px] [&>p]:text-pretty">{children}</div></div>
        <div ref={turning} aria-hidden inert data-still data-slot="turning" className="pointer-events-none absolute inset-0" />
      </div>
      <button ref={foot} type="button" data-part="more" hidden={few} aria-expanded={is} aria-controls={id} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onClick={() => { if (!skip.current) set(!is) }}
        className="group/foot relative mt-2 block w-full cursor-pointer touch-pan-y pb-1.5 text-start outline-none select-none [-webkit-touch-callout:none] data-held:cursor-grabbing print:hidden [@media(scripting:none)]:hidden">
        <span aria-hidden className="pointer-events-none absolute -inset-x-2 top-5 bottom-0 rounded-[8px] outline-2 -outline-offset-2 outline-transparent [:focus-visible>&]:outline-ink" />
        {/* What you take hold of. It hangs on the lowest line. */}
        <span aria-hidden data-slot="grip" className={`absolute start-1/2 top-[9px] z-1 -ms-[15px] h-[5px] w-[30px] rounded-full bg-bar shadow-[0_0_0_3px_var(--floor)] transition-[width,margin,background-color] duration-200 ease-out group-hover/foot:bg-soft group-data-held/foot:-ms-[21px] group-data-held/foot:w-[42px] group-data-held/foot:bg-ink motion-reduce:transition-none ${is ? "hidden" : ""}`} />
        {/* Round the grip a finger pulls. Beside it the page scrolls, as it does anywhere else. */}
        <span aria-hidden data-slot="hold" className={`absolute inset-y-0 start-1/2 z-1 -ms-20 w-40 touch-none supports-[touch-action:pan-down]:touch-pan-down ${is ? "hidden" : ""}`} />
        <Stack v={v} set={(el) => { stack.current = el }} className={`h-(--zone) ${v.motion.loosen ? "[@media(hover:hover)]:group-hover/foot:[--pitch:4px] [@media(hover:hover)]:group-hover/foot:[&>i]:bg-bar" : ""}`} />
        <span className="flex min-h-9 items-center gap-2.5 pointer-coarse:min-h-11">
          <span data-part="name" className="font-medium">{is ? closes : opens}</span>
          {!is && left !== null && left > 0 && <span data-part="says" className="text-[.934em] text-soft tabular-nums">{lefts(left)}</span>}
          <span className={`ms-auto text-soft ${v.motion.blind ? "transition-[scale] duration-320 ease-out motion-reduce:transition-none" : ""} ${is ? "-scale-y-100" : ""}`}><Fold size={v.px} /></span>
        </span>
      </button>
    </section>
  )
}
