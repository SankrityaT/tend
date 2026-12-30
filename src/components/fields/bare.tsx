"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { calm, halt, run, Spring } from "./clock"
import { FOCUS, HIT } from "./hit"

const W = 38, H = 20, A = 10, B = 28, NARROW = 4.4, BEAD = 6.3
/** A loop of line, pinched in the middle. It opens only as far as the bead needs. */
const loop = (x: number) => { const m = (A + B) / 2, d = Math.abs(x - m), p = Math.max(NARROW, d < BEAD + 1.4 ? Math.sqrt((BEAD + 1.4) ** 2 - d * d) : 0), up = (H / 2 - p).toFixed(2), low = (H / 2 + p).toFixed(2); return `M${A} 1C14.6 1 14.6 ${up} ${m} ${up}S23.4 1 ${B} 1A9 9 0 0 1 ${B} 19C23.4 19 23.4 ${low} ${m} ${low}S14.6 19 ${A} 19A9 9 0 0 1 ${A} 1Z` }
/** The ink comes in behind the bead, and there is none of it while it is off. */
const fill = (x: number) => x * (W + 1)
const cutAt = (x: number) => `inset(-1px ${(W - x).toFixed(2)}px -1px -1px round 0 11px 11px 0)`

type BareProps = {
  on: boolean; onChange: (on: boolean) => void
  /** Its name, for a screen reader. Leave it out when a label with htmlFor names it. */
  label?: string
  id?: string; name?: string; required?: boolean; off?: string | false; size?: "small" | "medium" | "large"; /** It has weight. */ weight?: boolean; /** No ground of its own, for a page that has none. */ outline?: boolean
  wrong?: boolean; says?: string; tell?: (el: HTMLInputElement | null) => void; onLeave?: () => void; "data-part"?: string
}
/** The switch alone. A bead in a pinched loop: it has to be pushed through, and it falls to the side it is nearer to. */
export function Bare({ on, onChange, label, id, name, required, off, size = "medium", weight = true, outline = false, wrong, says, tell, onLeave, ...rest }: BareProps) {
  const svg = useRef<SVGSVGElement>(null), far = on ? 1 : 0, scale = size === "small" ? 0.9 : size === "large" ? 1.15 : 1
  const s = useRef({ x: far, v: 0, to: far, held: false, press: new Spring(0, 900, 40) }), hand = useRef<{ x: number; from: number; on: boolean; way: number; last: number; t: number; v: number } | null>(null), swallow = useRef(false), now = useRef(on)
  useLayoutEffect(() => { now.current = on })
  const draw = useCallback(() => {
    const el = svg.current
    if (!el) return
    const { x, v: speed, press } = s.current, at = A + (B - A) * x, d = loop(at), long = Math.min(0.16, Math.abs(speed) * 0.012), [ground, full, edge, bead] = el.children, tight = Math.max(0, 1 - Math.abs(x - 0.5) / 0.2) * 0.07
    for (const p of [ground, full, edge]) p.setAttribute("d", d);
    (full as SVGElement).style.clipPath = cutAt(fill(x))
    // Quick, it is long and thin. In the narrow part it is squeezed. Pressed, it is a little wider.
    bead.setAttribute("cx", at.toFixed(2)); bead.setAttribute("rx", (BEAD * (1 + long + press.x * 0.1)).toFixed(2)); bead.setAttribute("ry", (BEAD * (1 - long * 0.7 - tight - press.x * 0.03)).toFixed(2))
  }, [])
  const step = useCallback((dt: number) => {
    const m = s.current, p = m.press.step(dt, 0.01)
    if (m.held) { draw(); return p }
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n
    // The pinch holds it back before the middle and pushes it on after.
    for (let i = 0; i < n; i++) { const u = m.x - 0.5; m.v += (440 * (m.to - m.x) - 30 * m.v + 1060 * u * Math.exp(-((u / 0.16) ** 2))) * h; m.x += m.v * h; if (m.x < -0.04 || m.x > 1.04) { m.x = Math.max(-0.04, Math.min(1.04, m.x)); m.v *= -0.3 } }
    const rest = Math.abs(m.v) < 0.05 && Math.abs(m.x - m.to) < 0.004
    if (rest) { m.x = m.to; m.v = 0 }
    draw()
    return !rest || p
  }, [draw])
  const moves = () => weight && !calm()
  useLayoutEffect(() => { const m = s.current; if (m.to === far) return; m.to = far; if (moves()) run(step); else { m.x = far; m.v = 0; draw() } }, [far, step, draw])
  useEffect(() => () => halt(step), [step])
  const press = (down: boolean) => { s.current.press.to = down ? 1 : 0; if (moves()) run(step) }
  const end = () => {
    const p = hand.current, m = s.current
    hand.current = null; press(false)
    if (!p?.on) return
    m.held = false; swallow.current = true; setTimeout(() => { swallow.current = false }, 60)
    const want = m.x + p.v * 0.08 > 0.5
    m.v = Math.max(-14, Math.min(14, p.v)); m.to = want ? 1 : 0
    if (moves()) run(step); else { m.x = m.to; m.v = 0; draw() }
    // Not taken by the one who owns it, it goes back.
    if (want !== on) { onChange(want); setTimeout(() => { if (now.current !== want && !hand.current) { m.to = now.current ? 1 : 0; if (moves()) run(step); else { m.x = m.to; draw() } } }, 80) }
  }
  return (
    <span data-part={rest["data-part"]} className="group/row relative block shrink-0" style={{ width: W * scale, height: H * scale }}>
      <input ref={tell} id={id} type="checkbox" role="switch" name={name} value="on" aria-checked={on} aria-label={label} checked={on} required={required} aria-disabled={off ? true : undefined} aria-invalid={wrong || undefined} aria-describedby={says} className={`${HIT} touch-pan-y`}
        onChange={(e) => { if (!off && !swallow.current) onChange(e.target.checked) }} onClick={(e) => { if (swallow.current) e.preventDefault() }} onBlur={onLeave}
        onPointerDown={(e) => { if (off || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); hand.current = { x: e.clientX, from: s.current.x, on: false, way: getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1, last: s.current.x, t: e.timeStamp, v: 0 }; press(true) }}
        onPointerMove={(e) => {
          const p = hand.current, m = s.current
          if (!p) return
          const d = ((e.clientX - p.x) * p.way) / ((B - A) * scale)
          if (!p.on && Math.abs(e.clientX - p.x) < 3) return
          p.on = true; m.held = true
          // It sticks a little on both sides of the pinch, so you feel where it is in the hand.
          const raw = Math.max(0, Math.min(1, p.from + d)), u = raw - 0.5, x = Math.max(0, Math.min(1, raw + 0.55 * u * Math.exp(-((u / 0.17) ** 2)))), dt = Math.max(1, e.timeStamp - p.t) / 1000
          p.v = p.v * 0.6 + ((x - p.last) / dt) * 0.4; p.last = x; p.t = e.timeStamp; m.x = x; m.v = 0; draw()
        }}
        onPointerUp={end} onPointerCancel={end} />
      <span aria-hidden data-slot="switch" className={`block size-full rounded-full ${FOCUS} ${off ? "opacity-45" : ""} rtl:-scale-x-100`}>
        <Loop svg={svg} on={on} outline={outline} />
      </span>
    </span>
  )
}
/** Drawn once with where it stood at first. After that the clock draws it, so a render never puts it back. */
function Loop({ svg, on, outline }: { svg: React.RefObject<SVGSVGElement | null>; on: boolean; outline: boolean }) {
  const [x] = useState(on ? B : A), d = loop(x)
  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="block size-full overflow-visible">
      <path d={d} className={outline ? "fill-none" : "fill-well"} /><path d={d} className="fill-ink" style={{ clipPath: cutAt(fill(on ? 1 : 0)) }} />
      <path d={d} strokeWidth="1.2" className={`fill-none transition-[stroke] duration-150 ${on ? "stroke-ink" : "stroke-[color-mix(in_oklab,var(--color-ink)_46%,transparent)] group-hover/row:stroke-[color-mix(in_oklab,var(--color-ink)_70%,transparent)]"}`} />
      <ellipse cx={x} cy={H / 2} rx={BEAD} ry={BEAD} strokeWidth="1.2" className={`fill-page transition-[stroke] duration-150 ${on ? "stroke-transparent" : "stroke-ink"}`} />
    </svg>
  )
}
