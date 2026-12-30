/** One clock for everything here that moves. It stops when nothing does. */
type Step = (dt: number) => boolean
const live = new Set<Step>(), after = new Set<Step>()
let id = 0, last = 0
const tick = (now: number) => {
  // The first frame may have begun before it was asked for. It is a frame all the same: whoever only needs one mustn't get none.
  const dt = Math.max(0.001, Math.min(0.034, (now - last) / 1000))
  last = now
  // Something that breaks stops alone. Nothing else on the page may stand still because of it.
  for (const all of [live, after]) for (const s of [...all]) { let on = false; try { on = s(dt) } catch (e) { reportError(e) } if (!on) all.delete(s) }
  id = live.size || after.size ? requestAnimationFrame(tick) : 0
}
/** Calls `step` every frame for as long as it gives back true. Asked twice, it still runs once. What goes along with something else is asked `later`, when that has moved: otherwise it is always a frame behind it. */
export const run = (step: Step, later = false) => { (later ? after : live).add(step); if (!id) { last = performance.now(); id = requestAnimationFrame(tick) } }
export const halt = (step: Step) => { live.delete(step); after.delete(step) }

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches

/** Something with weight on a spring. Told to go somewhere else on its way, it goes on from where it is, as fast as it was. */
export class Spring {
  v = 0
  to: number
  constructor(public x: number, public k: number, public c: number) { this.to = x }
  /** True while it moves. */
  step(dt: number, near = 0.002) {
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n
    for (let i = 0; i < n; i++) { this.v += (this.k * (this.to - this.x) - this.c * this.v) * h; this.x += this.v * h }
    if (Math.abs(this.v) < near * 20 && Math.abs(this.x - this.to) < near) { this.x = this.to; this.v = 0; return false }
    return true
  }
  put(x: number) { this.x = this.to = x; this.v = 0 }
}

/** Where the hand last pressed, so a line can start there. */
let hand = { x: 0, y: 0, t: -1e4 }
if (typeof window !== "undefined") addEventListener("pointerdown", (e) => { hand = { x: e.clientX, y: e.clientY, t: performance.now() } }, true)
/** Null with the keyboard, or when it was somewhere else. */
export const pressed = (el: Element, room = 24) => {
  const r = el.getBoundingClientRect()
  return performance.now() - hand.t < 500 && hand.x > r.left - room && hand.x < r.right + room && hand.y > r.top - room && hand.y < r.bottom + room ? { x: hand.x - r.left, y: hand.y - r.top } : null
}
