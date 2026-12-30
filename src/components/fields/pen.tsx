"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { calm, halt, run } from "./clock"

/** What the pen writes: points on the way, and how hard it is pressed there. In a box of 20. */
type Stroke = { x: number; y: number; w: number }[]
const cubic = (p: number[], w: [number, number, number], n: number) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t, at = (k: number) => u ** 3 * p[k] + 3 * u * u * t * p[k + 2] + 3 * u * t * t * p[k + 4] + t ** 3 * p[k + 6]; return { x: at(0), y: at(1), w: u * u * w[0] + 2 * u * t * w[1] + t * t * w[2] } })
const SHAPES = {
  // Down with weight, then up and out of the box with a flick, as on a paper form.
  tick: [...cubic([4.3, 10.2, 6, 11.3, 7.6, 13.4, 8.7, 15.9], [1.5, 2.3, 3.1], 10), ...cubic([8.7, 15.9, 10.6, 10.7, 14.2, 5, 19.8, 0.9], [3.1, 2.7, 1], 16).slice(1)],
  dash: cubic([4.6, 10.7, 8, 9.3, 12, 11, 15.5, 9.5], [1.8, 3.2, 1.5], 14),
  /** For a quiet line of text: the same, inside its box. */
  small: [...cubic([4, 10.6, 5.6, 11.6, 7, 13.2, 8, 15.4], [1.7, 2.3, 2.9], 8), ...cubic([8, 15.4, 9.8, 11, 12.6, 7.2, 16.6, 4], [2.9, 2.4, 1.1], 12).slice(1)],
} satisfies Record<string, Stroke>
export type Written = keyof typeof SHAPES

/** The stroke as far as the pen has come. */
export function ink(shape: Written, p: number) {
  const s = SHAPES[shape], end = p * (s.length - 1)
  if (p <= 0) return ""
  const seen = s.slice(0, Math.floor(end) + 1), rest = end - Math.floor(end)
  if (rest > 0.01) { const a = s[Math.floor(end)], b = s[Math.floor(end) + 1]; seen.push({ x: a.x + (b.x - a.x) * rest, y: a.y + (b.y - a.y) * rest, w: a.w + (b.w - a.w) * rest }) }
  const dot = ({ x, y, w }: Stroke[number]) => { const r = w / 2; return `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${w.toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-w).toFixed(2)} 0Z` }
  let d = dot(seen[0])
  for (let i = 1; i < seen.length; i++) {
    const a = seen[i - 1], b = seen[i], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (b.y - a.y) / l, ny = -(b.x - a.x) / l, q = (p: Stroke[number], k: number) => `${(p.x + nx * k * p.w / 2).toFixed(2)} ${(p.y + ny * k * p.w / 2).toFixed(2)}`
    d += `M${q(a, 1)}L${q(a, -1)}L${q(b, -1)}L${q(b, 1)}Z${dot(b)}`
  }
  return d
}
const WRITE = 0.26, BACK = 0.17
const ease = (t: number) => t * t * (3 - 2 * t)

/** Writes a mark, and takes it back along the same way. Changed half way, it turns round where the pen is. `touch`: the pen is on the paper, but hasn't written. */
export function Pen({ shape, moves, touch, wait = 0, size = 20, className = "" }: { shape: Written | null; moves: boolean; /** One after another, in ms: when many are written at once. */ wait?: number; touch?: Written | false; size?: number; className?: string }) {
  const el = useRef<SVGPathElement>(null), [start] = useState(() => (shape ? ink(shape, 1) : "")), now = useRef({ shape: shape ?? "tick" as Written, t: shape ? 1 : 0, to: shape, touch: touch ?? false, moves, wait: 0 })
  const step = useRef((dt: number) => {
    const n = now.current
    if (n.wait > 0 && n.moves) { n.wait -= dt * 1000; return true }
    const want = n.to ?? (n.touch || null), full = n.to ? 1 : 0.2, right = want === n.shape || !want ? n.shape : null
    if (!right && n.t <= 0) { n.shape = want! ; return true }
    const goal = right && want ? full : 0, jump = !n.moves
    n.t = jump ? goal : n.t < goal ? Math.min(goal, n.t + dt / WRITE) : Math.max(goal, n.t - dt / BACK)
    el.current?.setAttribute("d", ink(n.shape, ease(n.t)))
    return n.t !== goal || !right
  })
  useLayoutEffect(() => {
    const n = now.current
    if (n.to === shape && n.touch === (touch ?? false)) return
    n.to = shape; n.touch = touch ?? false; n.moves = moves && !calm(); n.wait = wait
    if (n.moves) return run(step.current)
    // Held still, it is there at once.
    if (shape) n.shape = shape
    n.t = shape ? 1 : 0
    el.current?.setAttribute("d", ink(n.shape, n.t))
  }, [shape, touch, moves])
  useEffect(() => { const s = step.current; return () => halt(s) }, [])
  return <svg aria-hidden width={size} height={size} viewBox="0 0 20 20" className={`block shrink-0 overflow-visible fill-current ${className}`}><path ref={el} d={start} /></svg>
}
