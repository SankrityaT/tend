"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { calm, halt, run } from "@/components/fields/clock"
import type { Size } from "@/components/buttons/types"
import { dotted } from "./beads"
import { Beads } from "./knock"
import { Roll } from "./progress"
import type { TallyProps } from "./types"
import { ROUND, useSeen, useWide } from "./wire"
import { saysOf, WORDS } from "./words"

/** Large enough for a finger. A bead never gets wider than this, and then there is bare wire between those that are over and those that wait. */
const BEAD: Record<Size, { high: number; most: number; rib: number; gap: number; wide: number }> = { small: { high: 24, most: 17, rib: 2, gap: 34, wide: 240 }, medium: { high: 34, most: 24, rib: 3, gap: 48, wide: 340 }, large: { high: 46, most: 33, rib: 3, gap: 64, wide: 480 } }

type At = Pick<globalThis.PointerEvent, "clientX" | "type">
/** Counted by hand, as on an abacus: push beads over with a finger, press one, or use the keys. */
export function Tally({ label, total, unit, value, defaultValue = 0, onChange, off, name, locale, words: own, className = "", ...p }: TallyProps) {
  const v = useSeen(p), m = BEAD[v.size], root = useRef<HTMLDivElement>(null), box = useRef<HTMLSpanElement>(null), { wide, grain } = useWide(root), id = useId(), [mine, setMine] = useState(defaultValue), n = Math.max(0, Math.min(total, Math.round(value ?? mine)))
  const full = (wide ?? m.wide) + m.rib, pitch = Math.min(m.most, dotted((full - m.gap) / Math.max(1, total), grain)), high = m.high, sim = useRef<{ beads: Beads; key: string } | null>(null), hand = useRef<{ id: number; at: number; from: number; x: number; moved: boolean; value: number } | null>(null), gone = useRef<AbortController>(null), acts = useRef<Record<"move" | "up", (e: At) => void>>({ move: () => {}, up: () => {} }), [held, setHeld] = useState<number | null>(null), latest = useRef({ n, pitch, full }), all = n === total && total > 0, [there, setThere] = useState(false), [rtl, setRtl] = useState(false)
  useLayoutEffect(() => { setRtl(getComputedStyle(root.current!).direction === "rtl") }, [wide])
  // The hop along the row begins when the last one lies still, and not while it still flies.
  if (there && !all) setThere(false)
  const home = useCallback((i: number, n: number) => (i < n ? i * pitch : full - (total - i) * pitch), [pitch, full, total])
  const paint = useCallback(() => {
    const s = sim.current?.beads
    for (const el of box.current?.children ?? []) { const e = el as HTMLElement, b = s?.at(+e.dataset.bead!), d = b ? (b.x - b.to) * (e.dataset.rtl ? -1 : 1) : 0; e.style.transform = Math.abs(d) < 0.01 ? "" : `translateX(${d.toFixed(2)}px)`; e.toggleAttribute("data-hot", !!b && (b.held || !!b.way && b.wait <= 0)) }
  }, [])
  const step = useCallback((dt: number) => {
    const s = sim.current?.beads, h = hand.current
    if (!s) return false
    if (h?.moved) s.pull(h.id, h.x, dt)
    const on = s.step(dt)
    paint()
    if (latest.current.n === total && !h && s.off < 1) setThere(true)
    return on
  }, [paint, total])
  useEffect(() => () => halt(step), [step])
  useLayoutEffect(() => {
    latest.current = { n, pitch, full }
    const s = (sim.current ??= { beads: new Beads(), key: "" }), key = `${total} ${pitch.toFixed(2)} ${full.toFixed(1)}`, same = s.key === key, all = Array.from({ length: total }, (_, i) => i), were = new Map(s.beads.line.map((b) => [b.id, b.to])), go = all.filter((i) => were.has(i) && Math.abs(were.get(i)! - home(i, n)) > 0.5), left = go.length > 0 && home(go[0], n) < were.get(go[0])!, line = left ? go : [...go].reverse(), beat = Math.min(0.045, 0.4 / Math.max(1, go.length)), free = !hand.current?.moved, turn = new Map(line.map((i, k) => [i, free ? k * beat : 0]))
    s.key = key; s.beads.ends = [0, full - pitch]
    s.beads.aim(all.map((i) => ({ id: i, to: home(i, n), flick: turn.has(i) || !!s.beads.at(i)?.flick, wait: turn.get(i) })), pitch, m.rib * 0.8)
    if (!same || (!v.motion.knock || calm()) && free) { s.beads.rest(); paint(); return }
    paint(); run(step)
  }, [n, total, pitch, full, home, m, v.motion.knock, paint, step])

  const put = (to: number) => { const x = Math.max(0, Math.min(total, to)); if (off || x === latest.current.n) return; latest.current.n = x; setMine(x); onChange?.(x) }
  const where = (e: At) => { const b = box.current!.getBoundingClientRect(), k = b.width / box.current!.offsetWidth || 1; return (getComputedStyle(box.current!).direction === "rtl" ? b.right - e.clientX : e.clientX - b.left) / k }
  const find = (x: number) => { const s = sim.current!.beads.line; let best = -1, far = pitch * 0.9; for (const b of s) { const d = Math.abs(b.x + pitch / 2 - x); if (d < far) { far = d; best = b.id } } return best }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (off || e.button) return
    const x = where(e), i = find(x)
    if (i < 0) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* It has just been lifted. */ }
    const b = sim.current!.beads.at(i)!
    hand.current = { id: i, at: x - b.x, from: x, x: b.x, moved: false, value: latest.current.n }; setHeld(i)
    // From here on whatever this hand does is heard, wherever it is, until it lets go.
    const mine = e.pointerId, ends = (gone.current = new AbortController()), hear = (type: string, act: (e: globalThis.PointerEvent) => void) => addEventListener(type, (e) => { if ((e as globalThis.PointerEvent).pointerId === mine) act(e as globalThis.PointerEvent) }, { signal: ends.signal })
    hear("pointermove", (e) => acts.current.move(e)); for (const type of ["pointerup", "pointercancel"]) hear(type, (e) => { ends.abort(); acts.current.up(e) })
  }
  const move = (e: At) => {
    const h = hand.current
    if (!h) return
    const x = where(e)
    if (!h.moved) {
      if (Math.abs(x - h.from) < 4) return
      // It sets off from where it lies and not with a leap, but a fast hand isn't ahead of it by more than those 4px.
      const b = sim.current!.beads.at(h.id)!; h.moved = true; h.at = Math.abs(b.x - h.x) < 1 ? h.at + Math.sign(x - h.from) * 4 : x - b.x; sim.current!.beads.grab(h.id); run(step)
    }
    h.x = Math.max(h.id * (pitch - m.rib * 0.8), Math.min(full - (total - h.id) * pitch + (total - h.id - 1) * m.rib * 0.8, x - h.at))
    // Past the middle it counts. Its neighbours are pushed along, or left behind.
    const a = h.id * pitch, z = full - (total - h.id) * pitch, over = h.x < (a + z) / 2, now = latest.current.n
    put(over ? Math.max(now, h.id + 1) : Math.min(now, h.id))
  }
  const up = (e: At) => {
    const h = hand.current
    if (!h) return
    hand.current = null; setHeld(null)
    const s = sim.current!.beads, b = s.at(h.id)!
    s.grab(null)
    if (e.type === "pointercancel") { put(h.value); run(step); return }
    // Pressed, it goes to the other side with those between. Thrown, it goes where it was thrown.
    if (!h.moved) return put(h.id < h.value ? h.id : h.id + 1)
    const now = latest.current.n
    if (Math.abs(b.v) > 260) put(b.v < 0 ? Math.max(now, h.id + 1) : Math.min(now, h.id))
    b.flick = true; run(step)
  }
  useLayoutEffect(() => { acts.current = { move, up } })
  useEffect(() => () => gone.current?.abort(), [])
  const keys = (e: KeyboardEvent) => {
    const by = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 } as Record<string, number>)[e.key], to = by ? latest.current.n + (e.key === "ArrowRight" || e.key === "ArrowLeft" ? by * (getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1) : by) : e.key === "Home" ? 0 : e.key === "End" ? total : /^\d$/.test(e.key) && total < 20 ? +e.key : null
    if (to === null || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault(); put(to)
  }
  const says = saysOf(n, total, unit, { ...WORDS, ...own }, locale)
  return (
    <div data-tally data-part={p["data-part"]} className={`w-full min-w-0 text-[14px] leading-5 text-ink ${className}`}>
      <div className="mb-3 flex items-baseline justify-between gap-4"><span id={id} className="min-w-0 truncate font-medium">{label}</span><span className="shrink-0 text-soft"><Roll says={says} moves={v.motion.turn} /></span></div>
      <div ref={root} role="slider" tabIndex={off ? -1 : 0} aria-labelledby={id} aria-valuemin={0} aria-valuemax={total} aria-valuenow={n} aria-valuetext={says} aria-disabled={off ? true : undefined} data-wire data-held={held ?? undefined} data-all={all || undefined}
        onPointerDown={down} onKeyDown={keys}
        style={{ height: high, "--round": `${Math.min(ROUND[v.finish] === 99 ? 99 : ROUND[v.finish] * 2, high / 2)}px` } as CSSProperties} className={`relative w-full touch-pan-y rounded-[10px] outline-offset-6 select-none ${off ? "opacity-60" : "cursor-pointer data-held:cursor-grabbing"} pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-1.5`}>
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-line" />
        <span ref={box} aria-hidden className="absolute inset-y-0 start-0" style={{ insetInlineEnd: -m.rib }}>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} data-bead={i} data-rtl={rtl || undefined} data-is={i < n ? "over" : "wait"} style={{ insetInlineStart: `calc(${i < n ? 0 : 100}% + ${((i < n ? i : i - total) * pitch).toFixed(3)}px)`, width: pitch - m.rib, "--i": i } as CSSProperties} className="group/bead absolute inset-y-0">
              <i className={`block size-full rounded-(--round) transition-[background-color] group-data-hot/bead:bg-hot group-data-hot/bead:duration-0 ${i < n ? "bg-ink duration-600" : v.finish === "outline" ? "bg-(--ground,var(--color-page)) inset-ring-[1.5px] inset-ring-bar duration-300" : "bg-bar duration-300"} ${there && v.motion.rise ? "animate-[bead-hop_.42s_calc(var(--i)*30ms+40ms)_var(--ease-out)] motion-reduce:animate-none" : ""}`} />
            </span>
          ))}
        </span>
      </div>
      {off && <p className="mt-2 text-[13px] text-soft">{off}</p>}
      {name && <input type="hidden" name={name} value={n} />}
    </div>
  )
}
