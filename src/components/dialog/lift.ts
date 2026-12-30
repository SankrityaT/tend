import type { Rect } from "./morph"

/**
 * A dialog is a card that is picked up. The side nearest to its new place goes first, the far side lets go of its seat last,
 * and what is between them bends. One number says how far it is: `u`, 0 in its seat and 1 where it is going.
 * Everything is drawn from that number, so it can turn round at any moment without a jump.
 */
export type Point = [number, number]
/** The last part of the way that the far side is behind the near side. */
const LAG = 0.3
/** How fast each settles, and how much it gives. */
const OPEN = { w: 14, z: 0.84 }, SHUT = { w: 19.5, z: 1 }, SIZE = { w: 19, z: 0.86 }, CALM = { w: 40, z: 1 }

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n)), mix = (a: number, b: number, t: number) => a + (b - a) * t
/** Starts softly and ends softly. */
export const soft = (t: number, from = 0, to = 1) => { const x = clamp((t - from) / (to - from)); return x * x * (3 - 2 * x) }
/** How far a point of the card is, if it leads by `l`: from -1, the last, to 1, the first. */
const at = (u: number, l: number) => soft(u, (LAG * (1 - l)) / 2, 1 - (LAG * (1 + l)) / 2)
/** Most bent half way, flat at both ends. Past the end it gives a little the other way. */
const bent = (u: number) => (u > 1 ? (1 - u) * 3 : 4 * u * (1 - u))
const EACH: Point[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]

/** Which way it goes, as a direction of length 1. */
export function heading(a: Rect, b: Rect): Point {
  const x = (b.left + b.right - a.left - a.right) / 2, y = (b.top + b.bottom - a.top - a.bottom) / 2, l = Math.hypot(x, y)
  // Where it is already in the middle of it, it is picked up by its upper side.
  return l < 24 ? [0, -1] : [x / l, y / l]
}
/** Where its four corners are, its middle, and how bent it is, in px. */
export function pose(a: Rect, b: Rect, n: Point, u: number) {
  const reach = Math.abs(n[0]) + Math.abs(n[1])
  const corners = EACH.map(([x, y]): Point => { const t = at(u, (x * n[0] + y * n[1]) / reach); return [mix(x < 0 ? a.left : a.right, x < 0 ? b.left : b.right, t), mix(y < 0 ? a.top : a.bottom, y < 0 ? b.top : b.bottom, t)] })
  const way = Math.hypot(b.left + b.right - a.left - a.right, b.top + b.bottom - a.top - a.bottom) / 2, wide = Math.min(b.right - b.left, b.bottom - b.top)
  return { corners, bow: bent(u) * Math.min(64, 18 + way * 0.08, wide * 0.16) }
}
/** The outline of a card with these corners. Each side bends by `bows`, away from its middle, and each corner stays round. */
export function outline(c: Point[], rounds: number[], bows: Point[]) {
  const side = c.map((p, i) => { const q = c[(i + 1) % 4]; return { p, q, m: [(p[0] + q[0]) / 2 + bows[i][0] * 2, (p[1] + q[1]) / 2 + bows[i][1] * 2] as Point, long: Math.hypot(q[0] - p[0], q[1] - p[1]) || 1 } })
  const cut = c.map((_, i) => Math.min(rounds[i], side[i].long / 2, side[(i + 3) % 4].long / 2))
  const on = (s: (typeof side)[0], a: number, b: number): Point => [0, 1].map((k) => (1 - a) * (1 - b) * s.p[k] + (a + b - 2 * a * b) * s.m[k] + a * b * s.q[k]) as Point
  const f = (p: Point) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`, near = (p: Point, corner: Point): Point => [mix(p[0], corner[0], 0.5523), mix(p[1], corner[1], 0.5523)]
  let d = ""
  side.forEach((s, i) => {
    const a = cut[i] / s.long, b = 1 - cut[(i + 1) % 4] / s.long, start = on(s, a, a), end = on(s, b, b), next = side[(i + 1) % 4], a2 = cut[(i + 1) % 4] / next.long, then = on(next, a2, a2)
    d += `${i ? "" : `M${f(start)}`}Q${f(on(s, a, b))} ${f(end)}C${f(near(end, s.q))} ${f(near(then, s.q))} ${f(then)}`
  })
  return `${d}Z`
}

/** Lays a flat sheet `wide` px across on a card with these corners, as if it were printed on it: what is on it is hardly squeezed, only nearer or further. Says too how much longer than `high` the card is just now. */
export function ride(c: Point[], wide: number, high: number) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c, long = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]), real = ((long(c[0], c[3]) + long(c[1], c[2])) / Math.max(1, long(c[0], c[1]) + long(c[3], c[2]))) * wide, tall = real > high ? Math.max(high, real / 1.25) : real
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, den = ax * by - bx * ay || 1, g = (sx * by - bx * sy) / den, h = (ax * sy - sx * ay) / den
  const m = [(x1 - x0 + g * x1) / wide, (y1 - y0 + g * y1) / wide, 0, g / wide, (x3 - x0 + h * x3) / tall, (y3 - y0 + h * y3) / tall, 0, h / tall, 0, 0, 1, 0, x0, y0, 0, 1]
  return { by: `matrix3d(${m.map((v) => +v.toFixed(8)).join()})`, more: Math.max(0, tall - high) }
}

export type Parts = { box: HTMLElement; surface: HTMLElement; edge: HTMLElement; inside: HTMLElement; words: HTMLElement; air: HTMLElement; skin: HTMLElement; light: HTMLElement; line: SVGPathElement; shadow: HTMLElement; veil: HTMLElement | null }
/** A picture that both have. Each side brings its own, and one turns into the other on the way. */
export type Fly = { /** The real one, on the dialog. */ own: HTMLElement; theirs: HTMLElement; mine: HTMLElement; from: Rect; to: Rect; /** Height for a width of 1, of the taller one. */ tall: number; rounds: [number, number] }
export type Flight = {
  home: Rect; seat: Rect; round: [number, number]; copy?: HTMLElement; fly: Fly[]
  /** It has no seat to come from or go back to, so it is only seen on the way. */
  loose?: boolean
  /** What it came from is no more. It lies loose, tips over and falls away, as what was deleted did. */
  gone?: boolean
  /** Only fades, for someone who asked for less movement. */
  calm?: boolean
  /** Moves what is behind, from 0 to 1. */
  back: (k: number) => void
  /** Where something that lay at `r` is now that what is behind has stepped back by `k`. */
  place: (r: Rect, k: number) => Rect
}
type Four = [number, number, number, number]

/** What moves a dialog: one spring for how far it is, and four for its sides, when its size changes or a finger let it go. */
export function lift(p: Parts) {
  let u = 0, vu = 0, goal = 0, off: Four = [0, 0, 0, 0], speed: Four = [0, 0, 0, 0], id = 0, last = 0, f: Flight | null = null, then: (() => void) | null = null, n: Point = [0, -1], wide = ""
  const pieces = () => [...p.words.children].filter((x): x is HTMLElement => x instanceof HTMLElement && !x.matches("dialog")), spring = (x: number, v: number, to: number, o: { w: number; z: number }, dt: number): [number, number] => { const w = v + (o.w * o.w * (to - x) - 2 * o.z * o.w * v) * dt; return [x + w * dt, w] }

  function paint() {
    if (!f) return
    const k = clamp(u), { home: o } = f, b: Rect = { left: off[0], top: off[1], right: o.right - o.left + off[2], bottom: o.bottom - o.top + off[3] }, seat = f.place(f.seat, k), a: Rect = { left: seat.left - o.left, top: seat.top - o.top, right: seat.right - o.left, bottom: seat.bottom - o.top }
    const still = !!f.calm, s = pose(f.gone ? b : a, b, n, still ? 1 : u), side = (still ? [0, 0, 0, 0] : speed).map((v, i) => clamp(v * -0.011, i < 2 ? -10 : -5, i < 2 ? 5 : 10)), reach = Math.abs(n[0]) + Math.abs(n[1])
    const swell = (ahead: number) => s.bow * (ahead > 0 ? ahead : ahead * 0.4) - s.bow * 0.3 * (1 - Math.abs(ahead))
    // Like a sail: the side in front swells, the one behind follows into it, and the other two draw in.
    const bows = ([[0, -1], [1, 0], [0, 1], [-1, 0]] as Point[]).map((m, i): Point => { const ahead = m[0] * n[0] + m[1] * n[1], by = swell(ahead), v = side[[1, 2, 3, 0][i]]; return [m[0] * by + (m[0] && v), m[1] * by + (m[1] && v)] })
    const rounds = EACH.map(([x, y]) => mix(f!.round[0], f!.round[1], at(still ? 1 : u, (x * n[0] + y * n[1]) / reach))), d = outline(s.corners, rounds, bows)
    const xs = s.corners.map((c) => c[0]), ys = s.corners.map((c) => c[1]), box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }, M = 76
    // The surface has to be as large as all of its way. That is set once, not in every frame.
    const all = [Math.max(0, -Math.min(a.left, b.left)) + M, Math.max(0, -Math.min(a.top, b.top)) + M, Math.max(0, a.right, b.right) - (o.right - o.left) + M, Math.max(0, a.bottom, b.bottom) - (o.bottom - o.top) + M].map((x) => Math.ceil(x / 160) * 160), key = all.join()
    if (key !== wide) { wide = key; Object.assign(p.surface.style, { inset: `${-all[1]}px ${-all[2]}px ${-all[3]}px ${-all[0]}px`, borderRadius: "0" }) }
    const moved = outline(s.corners.map(([x, y]): Point => [x + all[0], y + all[1]]), rounds, bows), clip = `path("${d}")`
    p.surface.style.clipPath = `path("${moved}")`; p.inside.style.clipPath = p.air.style.clipPath = p.light.style.clipPath = clip
    p.inside.style.overflow = "visible"
    const seen = still ? k : f.gone ? soft(u, 0.03, 0.42) : f.loose ? soft(u, 0, 0.3) : 1
    for (const x of [p.surface, p.inside, p.air]) x.style.opacity = seen < 1 ? `${seen}` : ""
    if (f.gone && !still) { const x = 1 - k; p.box.style.rotate = `${(-13 * x).toFixed(2)}deg`; p.box.style.scale = `${1 - 0.26 * x}`; p.box.style.translate = `0 ${(x * x * 190).toFixed(1)}px` }
    // Its shadow falls away from it while it is up, and closes in under it when it lies.
    const up = still ? 0 : clamp(bent(u)), rests = still ? k : u < 0.5 ? 0 : clamp(1.15 - (Math.abs(s.bow) + Math.max(...off.map(Math.abs))) / 4)
    p.edge.style.opacity = `${rests}`
    p.line.setAttribute("d", d); p.line.parentElement!.style.opacity = `${(1 - rests) * seen}`
    p.shadow.style.clipPath = `path(evenodd, "M-4000 -4000H8000V8000H-4000Z${d}")`
    const dark = p.shadow.firstElementChild as SVGElement
    dark.firstElementChild!.setAttribute("d", d)
    dark.style.transform = `translate(${(-n[0] * up * 10).toFixed(1)}px, ${(8 + up * 26).toFixed(1)}px)`; dark.style.opacity = `${(1 - rests) * seen * soft(u, 0, 0.16)}`
    // The light on the bend. It goes along with the card.
    const lit = p.light.firstElementChild as HTMLElement
    lit.style.opacity = `${up}`; lit.style.transform = `translate(${box.left - 40}px, ${box.top - 40}px) scale(${(box.right - box.left + 80) / 100}, ${(box.bottom - box.top + 80) / 100})`
    p.skin.style.opacity = `${still ? 0 : 1 - soft(u, 0.05, 0.38)}`
    // What is on it rides on it, clear of where its sides draw in, and lies still once it does.
    const dip = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([x, y]) => (still || f!.gone || s.bow <= 0 ? 0 : Math.max(0, -swell(x * n[0] + y * n[1])) * 0.9)), wideNow = b.right - b.left - off[2] + off[0], flatNow: Rect = { left: 0, top: 0, right: o.right - o.left, bottom: o.bottom - o.top }
    const lies = still || f.gone ? null : pose(a, flatNow, n, u).corners.map(([x, y], i): Point => [x + (i % 3 ? -dip[1] : dip[3]), y + (i < 2 ? dip[0] : -dip[2])]), rides = lies && u < 0.9995 ? ride(lies, wideNow, b.bottom - b.top + off[3] - off[1]) : null, on = rides?.by ?? ""
    p.words.style.transformOrigin = "0 0"; p.words.style.transform = on
    const all4 = pieces(), low = off[3] - off[1] + (rides?.more ?? 0)
    all4.forEach((x, i) => {
      // Each part shows a little after the one before it, while what was pressed still goes: it is never blank.
      const w = still || f!.gone ? 1 : soft(u, 0.2 + i * 0.04, 0.48 + i * 0.04), foot = x.dataset.slot === "foot", dy = off[1] + (foot ? low : 0)
      x.style.transition = "none"
      x.style.transform = Math.abs(dy) > 0.02 ? `translate(0, ${dy.toFixed(2)}px)` : ""; x.style.opacity = w < 1 ? `${w}` : ""
      // What is above the foot ends where the foot begins, on the way too.
      x.style.clipPath = !foot && all4[i + 1]?.dataset.slot === "foot" && low < -0.1 ? `inset(0 0 ${(-low).toFixed(1)}px 0)` : ""
    })
    if (f.copy) {
      const cx = s.corners.reduce((t, c) => t + c[0], 0) / 4, cy = s.corners.reduce((t, c) => t + c[1], 0) / 4
      f.copy.style.transform = `translate(${(cx - (a.right - a.left) / 2).toFixed(2)}px, ${(cy - (a.bottom - a.top) / 2).toFixed(2)}px)`; f.copy.style.opacity = `${still ? 0 : 1 - soft(u, 0.1, 0.46)}`
    }
    for (const y of f.fly) {
      // It leaves its place there for its place on the card, and from half way it rides on it like the rest.
      const t = soft(u, 0, 0.56), g = f.place(y.from, k), z0 = Math.max(0.01, (a.right - a.left) / wideNow), was0 = [(g.left - o.left - a.left) / z0, (g.top - o.top - a.top) / z0, (g.right - g.left) / z0, (g.bottom - g.top) / z0], now0 = [y.to.left - o.left, y.to.top - o.top + off[1], y.to.right - y.to.left, y.to.bottom - y.to.top], r = was0.map((v, i) => mix(v, now0[i], t)), round = mix(y.rounds[0] / z0, y.rounds[1], t)
      for (const [el, was] of [[y.theirs, y.from], [y.mine, y.to]] as const) {
        const w = was.right - was.left, h = w * y.tall, z = Math.max(r[2] / w, r[3] / h), x0 = (w - r[2] / z) / 2, y0 = (h - r[3] / z) / 2
        el.style.transform = `${on} translate(${(r[0] - x0 * z).toFixed(2)}px, ${(r[1] - y0 * z).toFixed(2)}px) scale(${z.toFixed(5)})`; el.style.clipPath = `inset(${y0.toFixed(2)}px ${x0.toFixed(2)}px round ${(round / z).toFixed(2)}px)`
      }
      // From there on the real one lies right under it, so whatever lies on that can show on the way.
      y.own.style.visibility = t >= 1 ? "" : "hidden"; y.theirs.style.opacity = t < 0.8 ? "1" : "0"; y.mine.style.opacity = `${soft(t, 0.15, 0.8) * (1 - soft(u, 0.64, 0.84))}`
    }
    if (p.veil) p.veil.style.opacity = `${k}`
    f.back(k)
  }
  /** Nothing of the way is left on it. */
  function clear() {
    for (const x of [p.surface, p.inside, p.air, p.light]) { x.style.clipPath = ""; x.style.opacity = "" }
    p.words.style.transform = p.words.style.transformOrigin = p.box.style.rotate = p.box.style.scale = p.box.style.translate = ""; p.inside.style.overflow = ""; p.surface.style.inset = ""; p.surface.style.borderRadius = p.inside.style.borderRadius; wide = ""
    p.edge.style.opacity = ""; p.line.parentElement!.style.opacity = "0"; (p.shadow.firstElementChild as HTMLElement).style.opacity = "0"; (p.light.firstElementChild as HTMLElement).style.opacity = "0"; p.skin.style.opacity = "0"
    for (const x of pieces()) { x.style.transition = ""; x.style.transform = ""; x.style.opacity = ""; x.style.clipPath = "" }
    p.air.replaceChildren()
    for (const el of p.inside.querySelectorAll<HTMLElement>("[data-carry]")) el.style.visibility = ""
  }
  function tick(now: number) {
    const all = Math.min(64, Math.max(0, now - last)), o = f?.calm ? CALM : goal ? OPEN : SHUT
    last = now
    for (let t = all; t > 0; t -= 2) {
      const dt = Math.min(2, t) / 1000
      ;[u, vu] = spring(u, vu, goal, o, dt)
      for (let i = 0; i < 4; i++) [off[i], speed[i]] = spring(off[i], speed[i], 0, SIZE, dt)
    }
    const quiet = off.every((x, i) => Math.abs(x) < 0.35 && Math.abs(speed[i]) < 12)
    if (goal ? Math.abs(1 - u) < 0.003 && Math.abs(vu) < 0.06 && quiet : u < 0.022) { u = goal; vu = 0; off = [0, 0, 0, 0]; speed = [0, 0, 0, 0]; id = 0; if (p.veil) p.veil.style.opacity = `${goal}`; f?.back(goal); if (goal) { clear(); f = null } const done = then; then = null; return done?.() }
    paint()
    id = requestAnimationFrame(tick)
  }
  const go = () => { cancelAnimationFrame(id); last = performance.now(); paint(); id = requestAnimationFrame(tick) }
  return {
    /** Takes it from where it is now, to 1 or back to 0. */
    to(next: 0 | 1, flight: Flight, done: () => void) {
      const fresh = !f && (next ? u === 0 : u === 1)
      f = flight; goal = next; then = done; n = heading(flight.seat, flight.home)
      // Dark where it bends away from you, light where it comes towards you.
      ;(p.light.firstElementChild as HTMLElement).style.backgroundImage = `linear-gradient(${((Math.atan2(n[0], -n[1]) * 180) / Math.PI).toFixed(1)}deg, var(--bend-dark), transparent 34%, var(--bend-lit) 62%, transparent 82%, var(--bend-dark) 104%)`
      if (fresh && !flight.calm) vu = next ? 2.4 : -1.6
      go()
    },
    /** Its sides were at `was` and moving this fast, in px a second. They belong at `now`, and go there. */
    shift(was: Rect, now: Rect, v = 0, /** Only its upper side was moving. */ top = false) {
      off = off.map((x, i) => x + [was.left - now.left, was.top - now.top, was.right - now.right, was.bottom - now.bottom][i]) as Four
      if (v) speed = [0, v, 0, top ? 0 : v]
    },
    /** Its place has changed. If it is on its way it goes on from where it is, and if it lies, only its sides move. */
    settle(home: Rect, flight: Omit<Flight, "home" | "seat">, done: () => void) {
      if (f) { f = { ...f, home }; return }
      f = { ...flight, home, seat: home }; n = [0, -1]; goal = 1; u = 1; vu = 0; then = done
      go()
    },
    /** Puts it away without a way there. */
    end(at: 0 | 1) { cancelAnimationFrame(id); id = 0; u = at; vu = 0; off = [0, 0, 0, 0]; speed = [0, 0, 0, 0]; clear(); f = null; then = null },
    /** Measures what is on it as if it lay flat. */
    flat<T>(read: () => T): T { const all = [p.words, ...pieces()], was = all.map((x) => x.style.transform); all.forEach((x) => (x.style.transform = "")); const out = read(); all.forEach((x, i) => (x.style.transform = was[i])); return out },
    /** Where its sides are now, beside where they belong. */
    get off() { return off }, get moving() { return !!id }
  }
}
