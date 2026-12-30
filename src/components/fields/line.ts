"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react"
import { calm, halt, pressed, run, Spring } from "./clock"

const NS = "http://www.w3.org/2000/svg"
type Point = [number, number]
const radii = (el: Element) => { const s = getComputedStyle(el), half = Math.min((el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight) / 2; return { r: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map((v) => Math.min(half, parseFloat(v) || 0)), soft: s.getPropertyValue("corner-shape").includes("squircle") } }

/** The outline of a box, corner by corner, `off` px inside its edge. */
function outline(w: number, h: number, r: number[], soft: boolean, off: number): Point[] {
  const out: Point[] = [], p = soft ? 0.5 : 1
  // From the top left, clockwise. Each corner turns round its own middle.
  const turn: [number, number, number, number][] = [[-1, 0, 0, -1], [0, -1, 1, 0], [1, 0, 0, 1], [0, 1, -1, 0]]
  turn.forEach(([ax, ay, bx, by], n) => {
    const c = Math.max(0, r[n] - off), x = n === 0 || n === 3 ? off + c : w - off - c, y = n < 2 ? off + c : h - off - c, steps = c > 1 ? 10 : 1
    for (let i = 0; i <= steps; i++) { const t = (i / steps) * Math.PI / 2, a = Math.cos(t) ** p, b = Math.sin(t) ** p; out.push([x + c * (ax * a + bx * b), y + c * (ay * a + by * b)]) }
  })
  return out
}
const path = (all: Point[]) => `M${all.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}`

const going = new WeakMap<Element, { all: Animation[]; on: boolean }>()
/**
 * Draws a line round something, from where you pressed it, both ways, until the two ends meet. Taken back, it goes the same
 * way home. The element shows its own ring at rest: while this draws, it carries data-wrapping and hides that ring.
 */
export function wrap(el: HTMLElement, on: boolean, { moves, width = 1.5, color = "var(--color-ink)" }: { moves: boolean; width?: number; color?: string }) {
  const was = going.get(el)
  if (was) { if (was.on !== on) { was.on = on; for (const a of was.all) a.reverse() } return }
  if (!moves || calm() || !el.offsetWidth) return
  const w = el.offsetWidth, h = el.offsetHeight, { r, soft } = radii(el), all = outline(w, h, r, soft, width / 2), rtl = getComputedStyle(el).direction === "rtl", from = pressed(el) ?? { x: rtl ? w : 0, y: h / 2 }
  // A long side has no points between its ends, so the start is put in where it belongs.
  let best = { d: Infinity, i: 0, p: all[0] }
  all.forEach((a, i) => { const b = all[(i + 1) % all.length], l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = l ? Math.max(0, Math.min(1, ((from.x - a[0]) * (b[0] - a[0]) + (from.y - a[1]) * (b[1] - a[1])) / l)) : 0, p: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d = Math.hypot(from.x - p[0], from.y - p[1]); if (d < best.d) best = { d, i, p } })
  const round = [best.p, ...all.slice(best.i + 1), ...all.slice(0, best.i + 1), best.p], far = round.slice(1).map((b, i) => Math.hypot(b[0] - round[i][0], b[1] - round[i][1])), whole = far.reduce((a, b) => a + b, 0)
  const half = (list: Point[]) => { const out = [list[0]]; let left = whole / 2; for (let i = 1; i < list.length; i++) { const [a, b] = [list[i - 1], list[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l >= left) { out.push([a[0] + ((b[0] - a[0]) * left) / l, a[1] + ((b[1] - a[1]) * left) / l]); break } out.push(b); left -= l } return out }
  const svg = document.createElementNS(NS, "svg")
  svg.setAttribute("aria-hidden", "true"); svg.dataset.slot = "wrap"
  svg.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;overflow:visible;pointer-events:none;fill:none;stroke:${color};stroke-width:${width};stroke-linecap:round;stroke-linejoin:round;z-index:2`
  const paths = [round, [...round].reverse()].map((l) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", path(half(l))); p.setAttribute("pathLength", "1"); p.style.strokeDasharray = "1 1.2"; svg.append(p); return p })
  // Drawn in the box as it is without its border, which is where its corners are.
  el.append(svg)
  el.dataset.wrapping = ""
  const ms = Math.min(340, 150 + whole * 0.28) * (on ? 1 : 0.7), all2 = paths.map((p) => p.animate([{ strokeDashoffset: on ? 1 : 0 }, { strokeDashoffset: on ? 0 : 1 }], { duration: ms, easing: "cubic-bezier(.35,.1,.25,1)", fill: "both" }))
  going.set(el, { all: all2, on })
  const end = () => { svg.remove(); delete el.dataset.wrapping; going.delete(el) }
  all2[0].onfinish = end; all2[0].oncancel = end
}
/** Follows `on` and draws. Not the first time: what is picked from the start has its line already. */
export function useWrap(ref: RefObject<HTMLElement | null>, on: boolean, moves: boolean) {
  const was = useRef(on)
  useLayoutEffect(() => { if (was.current === on) return; was.current = on; if (ref.current) wrap(ref.current, on, { moves }) }, [ref, on, moves])
}
export const RING = "pointer-events-none absolute inset-0 rounded-[inherit] [corner-shape:inherit] inset-ring-[1.5px] inset-ring-ink [[data-wrapping]>&]:opacity-0 forced-colors:border-2"

/** How far a round corner has risen where the line starts. */
const rise = (r: number, k: number) => r - Math.sqrt(r ** 2 - (r - r * k) ** 2)
/**
 * The lower edge of a box is a line held tight between its two corners. When something is wrong it goes slack and hangs.
 * When it is right again it is pulled tight, and hums for a moment. The rest of the time nothing is drawn: the edge is an edge.
 */
export function useSlack(box: RefObject<HTMLElement | null>, line: RefObject<SVGSVGElement | null>, slack: boolean, moves: boolean) {
  const s = useRef({ sag: new Spring(0, 1300, 24), hum: new Spring(0, 5200, 26), ink: 0 }), first = useRef(true), at = useRef({ l: 0, r: 0 })
  const draw = useCallback(() => {
    const el = box.current, svg = line.current
    if (!el || !svg) return
    const { sag, hum } = s.current, w = el.offsetWidth, h = el.offsetHeight
    if (!w || (!sag.x && !hum.x && s.current.ink < 0.02)) { delete el.dataset.loose; return }
    // Something round has no straight edge to let go of, so its line starts part of the way up the corners.
    if (el.dataset.loose === undefined) { const { r } = radii(el), tight = w - r[2] - r[3] < w * 0.4, k = tight ? 0.4 : 1; at.current = { l: r[3], r: r[2] }; el.style.setProperty("--r", `${r[2] * k}px`); el.style.setProperty("--l", `${r[3] * k}px`); el.style.setProperty("--cut", `${tight ? rise(Math.max(r[2], r[3]), k) + 2.1 : 2.1}px`) }
    const kind = sag.to ? "slack" : "hum"
    if (el.dataset.loose !== kind) el.dataset.loose = kind
    const cs = el.style, a = parseFloat(cs.getPropertyValue("--l")) || 0, b = w - (parseFloat(cs.getPropertyValue("--r")) || 0), deep = sag.x * Math.min(5.5, 2.2 + (b - a) / 70), all: Point[] = []
    // Hung a little past its middle, as a loose line does.
    const c = at.current, base = (x: number) => h - 0.5 - (x < c.l ? c.l - Math.sqrt(Math.max(0, c.l ** 2 - (c.l - x) ** 2)) : x > w - c.r ? c.r - Math.sqrt(Math.max(0, c.r ** 2 - (x - w + c.r) ** 2)) : 0)
    for (let i = 0; i <= 28; i++) { const u = i / 28, q = u ** 0.86, x = a + (b - a) * u; all.push([x, base(x) + deep * 4 * q * (1 - q) + hum.x * Math.sin(Math.PI * u) + hum.x * (b - a < 60 ? 0.1 : 0.35) * Math.sin(3 * Math.PI * u)]) }
    const d = path(all), [under, edge] = svg.children
    edge.setAttribute("style", s.current.ink > 0.99 ? "" : `stroke:color-mix(in oklab,var(--color-ink) ${(s.current.ink * 100).toFixed(0)}%,var(--rest,var(--color-line)))`); under.setAttribute("d", `${d}L${all.map(([x]) => `${x.toFixed(2)} ${(base(x) - 1).toFixed(2)}`).reverse().join("L")}Z`); edge.setAttribute("d", d)
  }, [box, line])
  const step = useCallback((dt: number) => { const m = s.current, a = m.sag.step(dt), b = m.hum.step(dt, 0.02); m.ink = m.sag.to ? 1 : m.ink * Math.exp(-dt / 0.09); draw(); return a || b || m.ink > 0.02 }, [draw])
  useLayoutEffect(() => {
    const { sag } = s.current, was = first.current
    first.current = false
    if (sag.to === (slack ? 1 : 0)) return
    sag.to = slack ? 1 : 0
    if (was || !moves || calm()) { sag.put(sag.to); s.current.ink = sag.to; draw() } else run(step)
  }, [slack, moves, draw, step])
  useEffect(() => { if (!slack || !box.current) return; const o = new ResizeObserver(() => { if (box.current) delete box.current.dataset.loose; draw() }); o.observe(box.current); return () => o.disconnect() }, [slack, box, draw])
  useEffect(() => () => halt(step), [step])
  /** Something landed on it: it gives by about this many px, and comes back. It keeps the colour of the edge, since a line in ink is one that hangs loose. */
  const pluck = useCallback((px = 2.5) => { if (!moves || calm()) return; s.current.hum.v += px * 105; s.current.ink = Math.max(s.current.ink, 0.25); run(step) }, [moves, step])
  return pluck
}
