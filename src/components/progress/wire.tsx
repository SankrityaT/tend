"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react"
import { useLook } from "@/components/buttons/look"
import { calm, halt, run } from "@/components/fields/clock"
import { each, follow, hold, inOrder, lie, LINE, MEASURE, openPx, pitchOf, placeOf, pxOf, roomOf, rowFor, through, whose, type Held, type Measure, type Row } from "./beads"
import { Beads, Run, Tumble, type Aim } from "./knock"
import { goingOf, sumOf, wordsOf, workOf } from "./sum"
import type { Look, Motion, RingProps, Size, Thing, WireProps, Work } from "./types"

const ALL: Motion = { knock: true, fall: true, join: true, rise: true, turn: true }
/** Its own settings first, then those of what it stands in. */
export function useSeen(own: Look) {
  const v = useLook({ finish: own.finish, icons: own.icons, size: own.size })
  return { finish: v.finish, size: v.size, set: v.icons.icons, looks: { finish: v.finish, icons: v.icons } as const, motion: { ...ALL, ...own.motion } as Motion }
}
export type Seen = ReturnType<typeof useSeen>

/** A bead: a pill, a slip or a hollow one that fills up. */
export const ROUND = { compact: 2, soft: 99, outline: 3 } as const
const IS = {
  // Hot until it lies still, and then it cools. Until its turn comes it looks as it did.
  over: "bg-ink duration-600 data-hot:bg-hot data-hot:duration-0 data-late:bg-bar data-late:duration-0",
  way: "bg-hot duration-100 in-data-cold:bg-soft in-data-cold:duration-1000 data-late:bg-bar",
  wait: "bg-bar duration-300",
  down: "bg-(--ground,var(--color-page)) inset-ring-(length:--ring) inset-ring-ink duration-200",
} as const
/** On the move below: whoever is still to be hit looks as if it lay there, and the one that runs has the colour of what it brings back. */
const RUNS = "data-[runs=asleep]:bg-(--ground,var(--color-page)) data-[runs=asleep]:inset-ring-(length:--ring) data-[runs=asleep]:inset-ring-ink data-[runs=asleep]:duration-0 data-[runs=way]:bg-hot data-[runs=way]:inset-ring-hot data-[runs=way]:duration-75 data-[runs=wait]:bg-bar data-[runs=wait]:inset-ring-bar data-[runs=wait]:duration-75 data-[runs=over]:bg-ink data-[runs=over]:duration-75"
/** In outline those that wait are hollow, and those that still wait for their turn too. */
const LATE = "data-late:bg-(--ground,var(--color-page)) data-late:inset-ring data-late:inset-ring-bar", HOLLOW = { ...IS, over: `${IS.over.replace("data-late:bg-bar ", "")} ${LATE}`, way: `${IS.way.replace(" data-late:bg-bar", "")} ${LATE}`, wait: "bg-(--ground,var(--color-page)) inset-ring inset-ring-bar duration-300" }
/** One that lies there shows its hollow side, however thin it was when it stood. */
const flat = (pitch: number, m: Measure) => Math.max(pitch - m.rib, Math.round(m.high / 3))
/** The place one had in the row, as a share of the whole wire. There it lies, whatever moves above it. */
const shareOf = (spot: number, row: Row) => (spot + 0.5) / Math.max(1, row.all)
/** How thin the finished line is. */
const THIN: Record<Size, number> = { small: 3, medium: 6, large: 10 }

/** How long it is, in px, whatever it is scaled by. */
const long = (el: HTMLElement) => parseFloat(getComputedStyle(el).width) || el.offsetWidth
type Is = keyof typeof IS
/** On a wire the row moves on to the left, and new ones come in from beyond its right end. */
const THROUGH = { at: openPx, from: (_: number, __: Row, long: number, n: number) => long + n * 2 }
export type Pose = { x: number; y: number; turn: number }
/** How many times the finished line has come apart again, and how much was missing from it the last time. */
type Life = { life: number; hole: number | null }
type Sim = { beads: Beads; /** Falling, or on the move below. */ air: Map<number, Tumble | Run>; /** What each brings back that only takes the place of another. */ as: Map<number, Is>; /** Where each belongs, in px. */ home: Map<number, number>; /** And how those lie that fell. */ lies: Map<number, Pose>; down: Held["down"]; is: Map<number, Is>; els: Map<number, HTMLElement>; key: string; wide?: number; long: number; rib: number }

/**
 * The beads of one wire: which there are, where each belongs, and how it gets there.
 * `put` draws one that isn't where it belongs, and `rest` one that is. A wire and a ring only differ in that.
 */
export function useBeads({ row, m, motion, wide, box, length, pitchFor, put, spots, open = THROUGH }: {
  row: Row; m: Measure; motion: Motion; wide: number | undefined
  box: RefObject<HTMLElement | null>
  /** In px, from the first bead to the end of the last. */
  length: () => number
  /** From one bead to the next, in px. */
  pitchFor: (row: Row) => number
  put: (el: HTMLElement, at: Pose | null, home: number, is: Is) => void
  /** Where those that fell lie. */
  spots: (held: Held, pitch: number, long: number) => Map<number, Pose>
  /** Where nobody knows how many there will be: where each lies, `a` being how far it has come, and where the n-th in sight comes from. */
  open?: { at: (id: number, row: Row, long: number, pitch: number, a: number) => number; from: (id: number, row: Row, long: number, n: number) => number }
}) {
  const key = JSON.stringify(row), over = through(row), [held, setHeld] = useState<Held & Life & { key: string }>(() => ({ ...hold(row), key, life: 0, hole: null }))
  // Which life the line is closed in, and of which one its coming apart has been drawn. React may tell an old one again after the next has begun. By its number that changes nothing.
  const [shut, setShut] = useState(() => (over ? 0 : -1)), [drawn, setDrawn] = useState(0), [first, setFirst] = useState(true)
  // One is tried again: the line comes apart into its beads once more. It had a hole, and begins with that.
  const parts = !over && shut === held.life && through(held.row), now = held.key === key ? held : { ...follow(held, row, ...(wide ? [pitchFor(row) / (wide + m.rib), m.high / (wide + m.rib)] : [])), key, life: held.life + (parts ? 1 : 0), hole: !parts ? held.hole : held.row.over ? held.row.fell.length / held.row.all : null }
  if (now !== held) setHeld(now)
  const closed = over && shut === now.life, opens = !over && drawn < now.life ? now.hole : null
  const sim = useRef<Sim | null>(null), latest = useRef({ put, spots, length, pitchFor, motion, now, over, closed, open })
  useLayoutEffect(() => { latest.current = { put, spots, length, pitchFor, motion, now, over, closed, open } })

  const paint = useCallback(() => {
    const s = sim.current
    if (!s) return
    const { put } = latest.current
    for (const b of s.beads.line) {
      const el = s.els.get(b.id)
      if (!el) continue
      put(el, b.x === b.to ? null : { x: b.x, y: 0, turn: 0 }, b.to, "over")
      const hot = !!b.way && b.wait <= 0
      if (hot !== el.hasAttribute("data-hot")) el.toggleAttribute("data-hot", hot)
      if (b.wait > 0 !== el.hasAttribute("data-late")) el.toggleAttribute("data-late", b.wait > 0)
    }
    for (const [id, a] of s.air) {
      const el = s.els.get(id)
      if (!el) continue
      put(el, a, s.home.get(id)!, a instanceof Run && a.up ? "over" : "down")
      // Whoever runs has the colour, and hands it on with the hit.
      const as = s.as.get(id), lies = a instanceof Run && a.asleep ? "asleep" : a instanceof Run && !a.up && a.runs && as && as !== "down" ? as : null
      if (lies !== (el.dataset.runs ?? null)) { if (lies) el.dataset.runs = lies; else delete el.dataset.runs }
    }
  }, [])
  const step = useCallback((dt: number) => {
    const s = sim.current
    if (!s) return false
    let on = s.beads.step(dt)
    const { now } = latest.current, landed = new Map<number, number>()
    for (const [id, a] of [...s.air]) {
      const up = a instanceof Run && a.up, before = up ? s.beads.at(now.wire.slice(0, now.wire.indexOf(id)).findLast((x) => !s.air.has(x)) ?? -1) : undefined
      if (a instanceof Run ? a.step(dt, before && before.x + s.beads.pitch - s.rib, s.air.values()) : a.step(dt)) { on = true; continue }
      const el = s.els.get(id); s.air.delete(id)
      if (el) delete el.dataset.runs
      if (up) landed.set(id, a.x); else if (el) latest.current.put(el, null, s.home.get(id)!, "down")
    }
    // Back on the wire it is one of the others again, and lies between its neighbours.
    if (landed.size) { s.beads.aim(now.wire.filter((id) => !s.air.has(id)).map((id): Aim => ({ id, to: s.home.get(id)!, flick: s.beads.at(id)?.flick, wait: s.beads.at(id)?.wait, from: landed.get(id) })), s.beads.pitch, s.beads.give); on = s.beads.step(0.001) || s.air.size > 0 }
    paint()
    if (latest.current.over && !latest.current.closed && !s.air.size && s.beads.off < 1) setShut(latest.current.now.life)
    return on
  }, [paint])
  useEffect(() => () => { halt(step); sim.current = null }, [step])

  useLayoutEffect(() => {
    const el = box.current, { length, pitchFor, spots, motion, open } = latest.current
    if (!el) return
    const full = length(), row = now.row, pitch = pitchFor(row), before = sim.current, moves = !calm(), els = new Map([...el.querySelectorAll<HTMLElement>("[data-bead]")].map((b) => [+b.dataset.bead!, b]))
    const home = new Map<number, number>(), is = new Map<number, Is>(), lying = spots(now, pitch, full)
    now.wire.forEach((id, i) => { home.set(id, row.open ? open.at(id, row, full, pitch, id < row.over ? 1 : row.ways[0]) : pxOf(placeOf(i, row), full, pitch, m.seam)); is.set(id, row.open ? (id < row.over ? "over" : "way") : i < row.over ? "over" : i < row.over + row.ways.length ? "way" : "wait") })
    for (const d of now.down) { home.set(d.id, lying.get(d.id)!.x); is.set(d.id, "down") }
    const s: Sim = (sim.current = before ?? { beads: new Beads(), air: new Map(), as: new Map(), home, lies: lying, down: now.down, is, els, key: "", long: full, rib: m.rib })
    s.els = els; s.beads.ends = row.open ? [-Infinity, Infinity] : [-m.rib / 2, Infinity]
    const were = { home: s.home, lies: s.lies, spots: s.down, is: s.is, same: s.key === now.key, resized: s.wide !== wide || Math.abs(s.long - full) > 1 }
    s.home = home; s.lies = lying; s.down = now.down; s.is = is; s.key = now.key; s.wide = wide; s.long = full
    if (!before || were.resized || !motion.knock || !moves) {
      // Drawn for the first time, on another width, or held still: everything lies where it belongs.
      s.air.clear(); s.beads.aim(now.wire.map((id) => ({ id, to: home.get(id)! })), pitch, m.rib * 0.8); s.beads.rest()
      for (const b of els.values()) { b.removeAttribute("data-hot"); b.removeAttribute("data-late"); b.removeAttribute("data-runs") }
      for (const [id, b] of els) put(b, null, home.get(id) ?? 0, is.get(id) ?? "over")
      halt(step); if (before && !were.resized) setFirst(false); if (before && latest.current.over) setShut(now.life)
      return
    }
    if (were.same) return
    setFirst(false)
    const falls = motion.fall, fresh = now.wire.filter((id) => is.get(id) === "over" && were.is.get(id) !== "over" && (row.open || were.is.has(id))), beat = Math.min(0.03, 0.5 / Math.max(1, fresh.length)), turn = new Map(fresh.map((id, n) => [id, n * beat]))
    const thin = pitch - m.rib, thick = flat(pitch, m), lane = m.high / 2 + 3 + thick / 2
    // Off the wire. Lying there one is thicker than it was, so its middle is what counts.
    if (falls) now.down.filter((d) => were.is.get(d.id) !== "down").forEach((d, n) => { const b = s.beads.at(d.id), up = s.air.get(d.id); s.air.set(d.id, new Tumble({ x: up || b ? (up ?? b)!.x - (thick - thin) / 2 : home.get(d.id)!, y: up?.y ?? 0, turn: up?.turn ?? 0 }, lying.get(d.id)!, Math.min(n, 12) * 0.03)) })
    for (const d of now.down) { const a = s.air.get(d.id); if (a instanceof Tumble) a.to = lying.get(d.id)! }
    // Or back on it, the first one first. Whoever lies in the way of one takes over from it: it only starts when it is hit, and the other stays in its place.
    const back = falls ? now.wire.filter((id) => were.is.get(id) === "down") : [], shifts = falls ? now.down.filter((d) => were.is.get(d.id) === "down" && Math.abs(were.lies.get(d.id)!.x - lying.get(d.id)!.x) > 0.5) : []
    if (back.length || shifts.length) {
      const pose = (id: number): Pose => { const a = s.air.get(id), l = were.lies.get(id); return a ? { x: a.x, y: a.y, turn: a.turn } : { x: (l?.x ?? were.home.get(id)!) + (flat(s.beads.pitch, m) - thin) / 2, y: l?.y ?? lane, turn: 90 } }
      const all = [...back.map((id) => { const from = pose(id); return { id, up: true, at: from.x, from, to: { x: home.get(id)!, y: 0, turn: 0 } } }), ...shifts.map(({ id }) => { const from = pose(id); return { id, up: false, at: from.x, from: { ...from, x: from.x - (thick - thin) / 2 }, to: lying.get(id)! } })]
      const far = all.reduce((n, a) => Math.max(n, Math.abs(a.to.x - a.from.x)), 0), way = all.reduce((n, a) => n + a.to.x - a.from.x, 0) >= 0 ? 1 : -1, was = new Map(were.spots.map((d) => [d.id, d.spot])), goes = new Map(now.down.map((d) => [d.id, d.spot]))
      // Whoever has the furthest to go is the first, so none runs into another.
      all.sort((a, b) => (Math.abs(b.at - a.at) > 0.5 ? b.at - a.at : b.to.x - a.to.x) * way)
      const asked = all.filter((a) => !row.fell.includes(was.get(a.id)!)).map((a) => a.id), brings = new Map<number, number>(), runs = new Map(all.map((a) => [a.id, new Run(a.from, a.to, { wide: a.up ? thin : thick, high: m.high, lane, speed: Math.max(700, far / 0.32), up: a.up, wait: Math.max(0, asked.indexOf(a.id)) * Math.min(0.1, 1 / asked.length) })]))
      // As many come to a place as leave it: each hits one of those. Whoever would have to go towards the other leaves by itself, before that one is there.
      for (const spot of new Set(row.fell)) { const leave = all.filter((a) => was.get(a.id) === spot && goes.get(a.id) !== spot); all.filter((a) => goes.get(a.id) === spot && was.get(a.id) !== spot).forEach((a, i) => { if (!leave[i]) return; const { id } = leave[i], next = runs.get(id)!; brings.set(a.id, id); if (next.way * way >= 0) { runs.get(a.id)!.next = next; next.asleep = true } }) }
      for (const [id, a] of runs) { s.air.set(id, a); let end = id; while (brings.has(end)) end = brings.get(end)!; s.as.set(id, is.get(end)!) }
    }
    // Nobody sleeps whom nobody comes to wake.
    const move = [...s.air.values()].filter((a) => a instanceof Run)
    for (const a of move) { if (a.next && !move.includes(a.next)) a.next = null; if (a.asleep && !move.some((b) => b.next === a)) a.asleep = false }
    for (const [id, a] of [...s.air]) { if (!home.has(id)) s.air.delete(id); else if (a instanceof Run) a.to = a.up ? { x: home.get(id)!, y: 0, turn: 0 } : lying.get(id) ?? a.to }
    s.beads.aim(now.wire.filter((id) => !s.air.has(id)).map((id): Aim => ({ id, to: home.get(id)!, flick: turn.has(id), wait: turn.get(id) ?? (is.get(id) === "way" && fresh.length > 1 ? fresh.length * beat : 0), from: were.is.has(id) ? (falls || were.is.get(id) !== "down" ? were.home : home).get(id) : row.open ? open.from(id, row, full, id - (now.wire[0] ?? 0)) : home.get(id) })), pitch, m.rib * 0.8)
    paint(); run(step)
  }, [now, wide, m, box, put, paint, step])
  // Whoever stops all movement stops it here too.
  useEffect(() => { if (!motion.knock && sim.current) { halt(step); sim.current.beads.rest(); sim.current.air.clear(); for (const [id, b] of sim.current.els) put(b, null, sim.current.home.get(id) ?? 0, sim.current.is.get(id) ?? "over") } }, [motion.knock, put, step])
  return { held: now, closed, opens, opened: useCallback(() => setDrawn(latest.current.now.life), []), first, sim }
}

/** How wide it is, and what counts as a whole pixel, once somebody has measured it. Between two of them, as at 150%, the dots of the screen do. */
export function useWide(box: RefObject<HTMLElement | null>) {
  const [got, setGot] = useState<{ wide?: number; grain: number }>({ grain: 0 })
  useLayoutEffect(() => {
    const el = box.current!, look = () => { const wide = long(el), dots = window.devicePixelRatio || 1, grain = Number.isInteger(dots) ? 1 : 1 / dots; if (wide) setGot((was) => (was.wide !== undefined && Math.abs(was.wide - wide) < 4 && was.grain === grain ? was : { wide, grain })) }, ro = new ResizeObserver(look)
    look(); ro.observe(el)
    return () => ro.disconnect()
  }, [box])
  return got
}
/** Who was done when, for as long as it is on the page. */
function useOrder(things?: Thing[]) {
  const [order, setOrder] = useState<string[]>(() => inOrder([], things ?? [])), next = things ? inOrder(order, things) : order
  if (next !== order) setOrder(next)
  return next
}

/** For whoever can't see it. */
export const heard = (w: Work, says: string, label: string) => { const s = sumOf(w), known = s.total !== undefined; return { role: "progressbar", "aria-label": label, ...(known && { "aria-valuemin": 0, "aria-valuemax": s.total, "aria-valuenow": Math.min(s.done, s.total!) }), "aria-valuetext": says } as const }

/** What is under the pointer: one of the things, or several that share a bead. */
export type Under = { /** Their ids. How they stand is looked up when it is said, because they go on meanwhile. */ things: string[] } | null
export type StrungProps = WireProps & { steps?: boolean; /** Nothing has moved for a while. */ cold?: boolean; /** Finished though nobody knew how many: the line closes. */ ended?: boolean; onUnder?: (u: Under) => void }

/** The bar alone. Beads lie on the right as long as they wait and are pushed to the left when they are done. */
export function Wire(p: WireProps) { return <Strung {...p} /> }

/** The same, for what stands around it: it also takes steps, and tells who is under the pointer. */
export function Strung(p: StrungProps) {
  const v = useSeen(p), work = workOf(p), { size, finish, motion } = v, m = MEASURE[size], root = useRef<HTMLDivElement>(null), box = useRef<HTMLSpanElement>(null), { wide, grain } = useWide(root), room = roomOf(m, wide), going = goingOf(work, p.paused), order = useOrder(work.things)
  const row = p.ended ? { ...rowFor({ done: 1, total: 1 }, room, false), over: room.wish } : rowFor(work, room, going || !!p.paused, p.steps)
  const spots = useCallback((held: Held, pitch: number, full: number) => {
    const thick = flat(pitch, m), half = thick / 2, mid = held.down.map((d) => shareOf(d.spot, held.row) * full - m.rib / 2), n = new Set(held.down.map((d) => d.spot)).size, at = lie(mid, Math.max(thick, Math.min(m.high, (full * 0.7) / Math.max(1, n) - 3)), full - m.rib)
    return new Map(held.down.map((d, i) => [d.id, { x: at[i] - half, y: m.high / 2 + 3 + half, turn: 90 }]))
  }, [m])
  const length = useCallback(() => long(box.current!), []), full = (wide ?? m.wide) + m.rib, pitchFor = useCallback((row: Row) => pitchOf(full, row, m, grain), [full, m, grain])
  const put = useCallback((el: HTMLElement, at: Pose | null, home: number, is: Is) => {
    const way = el.dataset.rtl ? -1 : 1
    if (!at) { el.style.transform = is === "down" ? el.dataset.lies! : ""; return }
    // Lying down, it is drawn from the place it has in the row.
    const from = is === "down" ? +el.dataset.from! : home
    el.style.transform = `translate(${((at.x - from) * way).toFixed(2)}px, ${at.y.toFixed(2)}px)${at.turn ? ` rotate(${(at.turn * way).toFixed(1)}deg)` : ""}`
  }, [])
  const { held, closed, opens, opened, first, sim } = useBeads({ row, m, motion, wide, box, length, pitchFor, put, spots }), k = work.things ? each(work.things, room, p.steps) : null
  // On a server nobody knows how wide it is. What fell lies about where it will.
  const pitch = pitchFor(held.row), lying = spots(held, pitch, full), n = held.row.over + held.row.ways.length, [rtl, setRtl] = useState(false)
  useLayoutEffect(() => { setRtl(getComputedStyle(root.current!).direction === "rtl") }, [wide])

  const who = work.things && !p.ended ? whose(work.things, k, order, held.row) : [], fallen = new Map<number, number>()
  if (work.things) { let at = 0; const row = held.row; work.things.forEach((t, i) => { if (t.state !== "failed") return; const spot = row.fell[Math.min(at, row.fell.length - 1)]; if (!fallen.has(spot)) fallen.set(spot, i); at += k ? k[i] : 1 }) }
  const under = useRef<string | null>(null), soon = useRef<ReturnType<typeof setTimeout>>(undefined), latest = useRef({ who, fallen, p, held, k })
  useLayoutEffect(() => { latest.current = { who, fallen, p, held, k } })
  /** Stands one thing's beads up, and says whose they are. */
  const point = useCallback((at: number, tell = true) => {
    const { who, held, p } = latest.current, el = box.current!, things = p.things, i = at < 0 ? -1 : who[at], same = at < 0 ? new Set<number>() : new Set(latest.current.k ? held.wire.filter((_, j) => who[j] === i) : [held.wire[at]])
    for (const b of el.querySelectorAll<HTMLElement>("[data-bead]")) { const id = +b.dataset.bead!, up = same.has(id); if (up !== b.hasAttribute("data-up")) b.toggleAttribute("data-up", up) }
    if (!tell || !things) return
    const name = i === undefined || i < 0 ? null : things[i].id
    if (name === under.current) return
    under.current = name; p.onPoint?.(name)
    const from = who[at - 1], to = who[at + 1] ?? things.length, many = latest.current.k || i < 0 ? 1 : Math.max(1, Math.min(to, things.length) - i)
    p.onUnder?.(name === null ? null : { things: things.slice(i, i + (from === i ? 1 : many)).map((t) => t.id) })
  }, [])
  const at = useRef<{ x: number; y: number } | null>(null), look = () => {
    const s = sim.current
    if (!at.current || !s || !p.things || p.ended) return
    const b = box.current!.getBoundingClientRect(), k = b.width / box.current!.offsetWidth || 1, x = (rtl ? b.right - at.current.x : at.current.x - b.left) / k, y = (at.current.y - b.top) / k
    if (y > m.high + 1 && held.down.length) {
      const near = [...lying].map(([id, l]) => ({ id, far: Math.abs(l.x + flat(pitch, m) / 2 - x) })).sort((a, b) => a.far - b.far)[0], d = held.down.find((d) => d.id === near.id)!
      if (near.far < 16) { point(-1, false); const i = fallen.get(d.spot)!, t = p.things[i]; if (under.current !== t.id) { under.current = t.id; p.onPoint?.(t.id); p.onUnder?.({ things: [t.id] }) } return }
    }
    // The one on its way is small in much bare wire, so it is found from a little further off.
    point(held.wire.findIndex((id, i) => { const h = s.home.get(id)!, on = i >= held.row.over && i < n; return x >= h - (on ? 5 : 0) && x < h + pitch + (on ? 5 : 0) }))
  }
  // A finger is wide, so a browser guesses what it meant, among all that takes a press. Below, onClick says that this does.
  const read = (e: PointerEvent) => { clearTimeout(soon.current); at.current = { x: e.clientX, y: e.clientY }; look() }
  // The pointer lies still, and what is under it goes on. Then it points at another one.
  useEffect(look, [p.things, held]) // eslint-disable-line react-hooks/exhaustive-deps
  // A finger lies on what it points at, so once it is lifted that still stands there for a moment.
  const leave = (e: PointerEvent) => { at.current = null; clearTimeout(soon.current); if (e.pointerType === "mouse" || e.type === "pointercancel") point(-1); else soon.current = setTimeout(() => point(-1), 2600) }
  useEffect(() => () => clearTimeout(soon.current), [])
  // Pointed at somewhere else on the page.
  useEffect(() => { if (p.point === undefined || !p.things) return; const i = p.things.findIndex((t) => t.id === p.point); point(i < 0 ? -1 : who.indexOf(i), false) }) // eslint-disable-line react-hooks/exhaustive-deps

  const r = Math.min(ROUND[finish], m.high / 2), hole = `${((opens ?? held.row.fell.length / Math.max(1, held.row.all)) * 100).toFixed(3)}%`, unit = (x: number) => +x.toFixed(4)
  const css = (id: number, i: number): string => {
    if (held.row.open) { const home = `min(0px, ${LINE * 100}% - var(--p) * ${held.row.over + (id >= held.row.over ? 1 : 0)}) + var(--p) * ${id}`; return id < held.row.over ? `calc(${home})` : `calc(${unit((1 - held.row.ways[0]) * 100)}% + ${unit(held.row.ways[0])} * (${home}))` }
    const l = placeOf(i, held.row)
    return `calc(${unit(l.whole * 100)}% + var(--p) * ${unit(l.beads)} + ${unit(l.seams * m.seam)}px)`
  }
  const bead = `absolute top-0 h-(--h) w-[calc(var(--p)-var(--rib))] rounded-(--round) transition-[background-color,scale,opacity] forced-colors:bg-[CanvasText] ${motion.rise ? "data-up:[scale:1_1.3]" : ""} data-up:z-1`
  // One of each kind bears its name, so a page can point at it.
  const named = (i: number) => (i === held.row.over && i < n ? "way" : !i ? held.row.over && "over" : i === held.wire.length - 1 && i >= n && "wait") || undefined
  const is = (id: number, i: number): Is => (held.row.open ? (id < held.row.over ? "over" : "way") : i < held.row.over ? "over" : i < n ? "way" : "wait")
  return (
    <div ref={root} {...heard(work, wordsOf(work, p) || p.label, p.label)} tabIndex={-1} data-wire data-part={p["data-part"]} data-finish={finish} data-cold={p.cold || p.paused || !going || undefined} data-closed={closed || undefined} data-end={held.row.open ? (held.row.over * m.pitch > full * LINE ? "both" : "right") : undefined}
      onPointerMove={read} onPointerDown={read} onPointerLeave={leave} onPointerCancel={leave} onClick={p.things && (() => {})}
      style={{ "--h": `${m.high}px`, "--rib": `${m.rib}px`, "--p": held.row.open || grain ? `${+pitch.toFixed(4)}px` : `calc((100% - ${m.gap + m.seam * held.row.seams}px) / ${Math.max(1, held.row.all)})`, "--round": `${r}px`, "--ring": size === "small" ? "1px" : "1.5px", height: m.high } as CSSProperties}
      className={`relative w-full touch-pan-y outline-none select-none data-end:[mask-image:linear-gradient(to_right,rgb(0_0_0/var(--a)),#000_28px,#000_calc(100%-28px),transparent)] data-end:[--a:1] data-[end=both]:[--a:0] rtl:data-end:[mask-image:linear-gradient(to_left,rgb(0_0_0/var(--a)),#000_28px,#000_calc(100%-28px),transparent)] ${p.className ?? ""}`}>
      {/* The wire itself. It shows where nothing lies on it. */}
      <span aria-hidden data-slot="string" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" />
      <span ref={box} aria-hidden data-slot="beads" className={`absolute inset-y-0 start-0 ${!motion.join ? "" : closed && !first ? "animate-[beads-gone_.34s] motion-reduce:animate-none" : opens !== null ? "animate-[beads-back_.14s] motion-reduce:animate-none" : ""}`} style={{ insetInlineEnd: -m.rib, visibility: closed ? "hidden" : undefined }}>
        {held.wire.map((id, i) => <i key={id} data-bead={id} data-is={is(id, i)} data-part={named(i)} data-rtl={rtl || undefined} style={{ insetInlineStart: css(id, i) }} className={`${bead} ${RUNS} ${id >= held.born && !held.row.open ? "starting:opacity-0" : ""} ${opens !== null && i >= held.row.over ? "visible" : ""} ${finish === "outline" ? HOLLOW[is(id, i)] : IS[is(id, i)]}`} />)}
        {held.down.map(({ id, spot }, j) => { const l = lying.get(id)!, back = flat(pitch, m) / 2 + m.rib / 2, from = shareOf(spot, held.row) * full - back, lies = `translate(${((l.x - from) * (rtl ? -1 : 1)).toFixed(2)}px, ${l.y.toFixed(2)}px) rotate(90deg)`; return <i key={id} data-bead={id} data-is="down" data-part={j ? undefined : "down"} data-rtl={rtl || undefined} data-lies={lies} data-from={from.toFixed(2)} style={{ insetInlineStart: `calc(${unit(shareOf(spot, held.row) * 100)}% - ${back}px)`, width: `max(var(--p) - var(--rib), ${flat(0, m)}px)`, transform: lies }} className={`${bead} visible ${IS.down} ${RUNS}`} /> })}
      </span>
      {/* Done, they are one line, and what is missing is missing from it. Tried again, it is drawn back from them. */}
      {(closed || (opens !== null && motion.join)) && <span key={closed ? "whole" : "opens"} aria-hidden data-slot={closed ? "whole" : "opens"} onAnimationEnd={closed ? undefined : opened} style={{ "--hole": hole, "--slim": `${(m.high - THIN[size]) / 2}px` } as CSSProperties}
        className={`absolute inset-0 bg-ink rtl:-scale-x-100 forced-colors:bg-[CanvasText] ${closed ? `[clip-path:inset(var(--slim)_var(--hole)_var(--slim)_0_round_99px)] ${motion.join && !first ? "animate-[close-up_.72s_var(--ease-out)_both] motion-reduce:animate-none" : ""}` : "invisible animate-[open-up_.42s_ease-in-out] motion-reduce:animate-none"}`} />}
    </div>
  )
}

/** The same wire bent into a bracelet, for a place that has no width: a tile, a tab, a row. It starts at the top. */
export function Ring({ across = 72, children, className = "", ...p }: RingProps) {
  const v = useSeen(p), work = workOf(p), { finish, motion } = v, root = useRef<HTMLDivElement>(null)
  // On the inside they come closest to each other, so that is where their distance is taken.
  const m = useMemo((): Measure => { const high = Math.max(5, Math.min(18, across * 0.15)), thick = Math.max(2.1, Math.min(5, across * 0.05)), pitch = (thick + Math.max(1.4, thick * 0.5)) * ((across - high) / (across - 2 * high)); return { high, pitch, rib: pitch - thick, gap: across * 0.32, least: pitch * 0.86, seam: 0, wide: Math.PI * (across - high) - pitch } }, [across])
  // Measured along the middle of the beads. Between the last and the first there is a little more room, so one sees where it begins.
  const round = Math.PI * (across - m.high), clasp = m.pitch, full = round - clasp + m.rib, going = goingOf(work, p.paused), row = rowFor(work, roomOf(m, full), going || !!p.paused)
  // Where nobody knows how many, a ring has no beginning: each that is over lies where it came to lie, the next one goes on from there round and round, and the last ones of the tail fade. So it turns, but only as far as something has happened.
  // However small it is, the next one has a free place on either side, also while the last of the tail still fades.
  const many = Math.max(6, Math.floor(round / m.pitch)), each = round / many, bare = Math.max(4, Math.round(many * (1 - LINE))), tail = many - bare, open = useMemo(() => { const at = (id: number, _: Row, __: number, ___: number, a: number) => (id + (1 - a) * bare) * each; return { at, from: (id: number, row: Row) => at(id, row, 0, 0, 0.5) + (id < row.over ? 0 : Math.min(9, (bare / 2 - 2) * each)) } }, [bare, each])
  const turn = useCallback((x: number) => +(((x + clasp / 2 + (m.pitch - m.rib) / 2) / round) * 360).toFixed(3), [clasp, m, round])
  // What fell lies on the inside, under the place it had. There a bead is as thick as it is on the ring, and lies along it.
  const thick = m.pitch - m.rib, down = Math.max(2.4, thick), inner = across / 2 - m.high - Math.max(1.2, across * 0.024) - down / 2, middle = (across - m.high) / 2, stood = useCallback((x: number) => `rotate(${turn(x)}deg)`, [turn]), lies = useCallback((x: number) => `rotate(${turn(x)}deg) translateY(${(-inner).toFixed(2)}px) rotate(90deg) translateY(${middle.toFixed(2)}px)`, [turn, inner, middle])
  const put = useCallback((el: HTMLElement, at: Pose | null, home: number, is: Is) => { el.style.transform = is === "down" ? lies(home) : stood(at ? at.x : home) }, [lies, stood]), length = useCallback(() => full, [full]), pitchFor = useCallback((row: Row) => (row.open ? each : pitchOf(full, row, m)), [full, m, each])
  const spots = useCallback((held: Held) => { const at = lie(held.down.map((d) => shareOf(d.spot, held.row) * full), (m.high * middle) / inner, full); return new Map(held.down.map((d, i) => [d.id, { x: at[i] - thick / 2, y: 0, turn: 0 }])) }, [m, full, middle, inner, thick])
  const { held, closed, opens, opened, first } = useBeads({ row, m, motion: { ...motion, fall: false }, wide: across, box: root, length, pitchFor, put, spots, open }), pitch = pitchFor(held.row), n = held.row.over + held.row.ways.length, lying = spots(held), thin = Math.max(2.5, m.high * 0.42), left = 1 - (opens ?? held.row.fell.length / Math.max(1, held.row.all))
  const { over, ways } = held.row, is = (id: number, i: number): Is => (held.row.open ? (id < over ? "over" : "way") : i < over ? "over" : i < n ? "way" : "wait")
  const on = held.row.open ? held.wire.filter((id) => id >= over - tail - 4).map((id) => ({ id, s: is(id, 0), x: open.at(id, held.row, 0, 0, id < over ? 1 : ways[0]) })) : held.wire.map((id, i) => ({ id, s: is(id, i), x: pxOf(placeOf(i, held.row), full, pitch, 0) }))
  return (
    <div ref={root} {...heard(work, wordsOf(work, p) || p.label, p.label)} data-ring-of-beads data-part={p["data-part"]} data-cold={p.paused || !going || undefined} data-closed={closed || undefined} style={{ width: across, height: across, "--ring": across < 100 ? "1px" : "1.5px" } as CSSProperties} className={`relative shrink-0 ${className}`}>
      <svg aria-hidden viewBox={`0 0 ${across} ${across}`} className="absolute inset-0 size-full -rotate-90 rtl:-scale-y-100"><circle cx={across / 2} cy={across / 2} r={middle} fill="none" strokeWidth="1" className="stroke-line" />
        {(closed || (opens !== null && motion.join)) && <circle key={closed ? "whole" : "opens"} data-slot={closed ? "whole" : "opens"} onAnimationEnd={closed ? undefined : opened} cx={across / 2} cy={across / 2} r={middle} fill="none" pathLength={1} strokeLinecap="round" strokeWidth={thin} strokeDasharray={`${left} 1`} style={{ "--thick": `${m.high}px`, "--left": left } as CSSProperties} className={`stroke-ink ${!closed ? "invisible animate-[ring-open_.42s_ease-in-out] motion-reduce:animate-none" : motion.join && !first ? "animate-[ring-up_.72s_var(--ease-out)_both] motion-reduce:animate-none" : ""}`} />}</svg>
      <span aria-hidden className={`absolute inset-0 rtl:-scale-x-100 ${!motion.join ? "" : closed && !first ? "animate-[beads-gone_.34s] motion-reduce:animate-none" : opens !== null ? "animate-[beads-back_.14s] motion-reduce:animate-none" : ""}`} style={{ visibility: closed ? "hidden" : undefined }}>
        {[...on, ...held.down.map((d) => ({ id: d.id, s: "down" as const, x: lying.get(d.id)!.x }))].map(({ id, s, x }) => (
          <i key={id} data-bead={id} data-is={s} style={{ width: +(s === "down" ? down : thick).toFixed(2), height: m.high, marginInlineStart: +(-(s === "down" ? down : thick) / 2).toFixed(2), transformOrigin: `50% ${across / 2}px`, transform: s === "down" ? lies(x) : stood(x), borderRadius: Math.min(ROUND[finish], m.pitch / 2) }}
            className={`absolute top-0 left-1/2 transition-[background-color,opacity,scale] forced-colors:bg-[CanvasText] ${held.row.open ? `${id < over - tail ? "opacity-0" : ""} ${first ? "" : "starting:opacity-0"}` : ""} ${s === "down" ? `visible ${IS.down} ${first || !motion.fall ? "" : "duration-300 ease-out starting:[scale:1.35]"}` : finish === "outline" && s === "wait" ? "inset-ring inset-ring-bar" : IS[s]}`} />
        ))}
      </span>
      {children !== undefined && <span className="absolute inset-0 grid place-items-center">{children}</span>}
    </div>
  )
}
