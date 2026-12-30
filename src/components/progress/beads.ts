// What lies where on the wire, worked out from what there is to do. It knows nothing of a screen, so a server draws the same picture.
import type { Size, Thing, Work } from "./types"

/** In px. high: how tall a bead is. gap: the bare wire it crosses. rib: between two of them. pitch: how much of the wire one likes to have, and least: how little it can do with. seam: between two steps. wide: what a server takes for granted. */
export type Measure = { high: number; gap: number; rib: number; pitch: number; least: number; seam: number; wide: number }
export const MEASURE: Record<Size, Measure> = {
  small: { high: 10, gap: 18, rib: 2, pitch: 5, least: 5, seam: 3, wide: 90 },
  medium: { high: 18, gap: 44, rib: 2, pitch: 8, least: 5, seam: 5, wide: 400 },
  large: { high: 30, gap: 72, rib: 3, pitch: 12, least: 7, seam: 8, wide: 600 },
}
/** Where nobody knows how many there will be, those that are over lie up to here, and new ones come in from the end. */
export const LINE = 0.62

/** What the wire shows, counted in beads. */
export type Row = {
  /** All of them, those that fell too. */
  all: number
  /** So many lie on the left. */
  over: number
  /** Each one on its way, the furthest first: 0 has only just left, 1 is there. */
  ways: number[]
  /** For each that fell, the place it had in the row. Those of one thing share a place. */
  fell: number[]
  /** For steps: which beads begin a new one, and how many seams there are in all. */
  cuts: number[]; seams: number
  /** No end: they run through, and `over` counts all that ever did. */
  open?: boolean
}
export type Room = { /** As many as suit the width. */ wish: number; /** As many as can still be told apart. */ fine: number; /** From so many things on, each has one bead and no more. */ one: number; wide: number }

const fit = (n: number) => Math.max(0, Math.min(1, n))
/** Few beads on a long wire are blocks, many on a short one are dust. So a longer wire has more of them, and they are as wide on every one. */
export function roomOf(m: Measure, wide = m.wide): Room {
  const w = Math.max(24, wide - m.gap)
  return { wish: Math.max(5, Math.floor(w / m.pitch)), fine: Math.floor(w / m.least), one: Math.ceil(w / (m.pitch * 1.9)), wide }
}
/** How many beads one thing has where all are as large. One, wherever that doesn't make blocks of them: then they can be counted. */
const apiece = (n: number, { wish, one }: Room) => (n >= one ? 1 : Math.max(1, Math.floor((wish * 1.15) / n)))

/** Shares `n` out by size. Nobody gets nothing. */
export function share(sizes: number[], n: number, least = 1): number[] {
  const sum = sizes.reduce((a, b) => a + b, 0) || 1, raw = sizes.map((s) => (s / sum) * n), out = raw.map((r) => Math.max(least, Math.floor(r))), by = raw.map((_, i) => i).sort((a, b) => (raw[b] % 1) - (raw[a] % 1))
  let left = n - out.reduce((a, b) => a + b, 0)
  for (let i = 0; left > 0 && by.length; i = (i + 1) % by.length, left--) out[by[i]]++
  for (; left < 0; left++) { const most = out.indexOf(Math.max(...out)); if (out[most] <= least) break; out[most]-- }
  return out
}
const known = (t: Thing) => t.at !== undefined && Number.isFinite(t.at)
/** How much there is to it, or nothing where nobody knows. */
const large = (t: Thing) => (t.size && t.size > 0 && Number.isFinite(t.size) ? t.size : 0)
/** How much of a thing's own beads have gone over. Its last one stays on its way until the thing itself is done. */
const gone = (t: Thing, k: number) => { if (!known(t)) return { over: 0, way: 0.5 }; const x = fit(t.at!) * k, over = Math.min(k - 1, Math.floor(x)); return { over, way: x - over } }

/** How many beads each thing has. Null where there are more things than beads, and each one stands for several. */
export function each(things: Thing[], room: Room, steps = false): number[] | null {
  const n = things.length, { wish, fine } = room
  if (!n || n > Math.max(fine, 1)) return n ? null : []
  if (steps || things.some(large)) { const known = things.map(large).filter(Boolean), usual = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1, all = Math.max(n, wish); return share(things.map((t) => large(t) || usual), all, steps ? Math.max(1, Math.floor(all / n / 1.9)) : 1) }
  return things.map(() => apiece(n, room))
}

/** The things themselves, on the wire. */
export function rowOf(things: Thing[], room: Room, steps = false): Row {
  const n = things.length, k = each(things, room, steps), failed = things.filter((t) => t.state === "failed").length, doing = things.filter((t) => t.state === "doing")
  if (!k) {
    // One bead for several. At least one lies there if anything failed at all.
    const all = room.wish, down = failed ? Math.min(all, Math.max(1, Math.round((failed / n) * all))) : 0, on = all - down, x = ((things.filter((t) => t.state === "done").length + doing.reduce((a, t) => a + (known(t) ? fit(t.at!) : 0), 0)) / Math.max(1, n - failed)) * on
    const over = Math.min(on, Math.floor(x + 1e-9)), spots = things.flatMap((t, i) => (t.state === "failed" ? [Math.floor((i / n) * all)] : [])), fell = Array.from({ length: down }, (_, j) => spots[Math.floor((j / down) * spots.length)])
    return { all, over, ways: doing.length && over < on ? [x - over] : [], fell, cuts: [], seams: 0 }
  }
  let over = 0, first = 0, on = 0
  const ways: number[] = [], fell: number[] = [], cuts: number[] = []
  things.forEach((t, i) => {
    if (t.state === "failed") for (let j = 0; j < k[i]; j++) fell.push(first + (k[i] - 1) / 2)
    else { if (steps && on) cuts.push(on); on += k[i] }
    if (t.state === "done") over += k[i]
    if (t.state === "doing") { const g = gone(t, k[i]); over += g.over; ways.push(g.way) }
    first += k[i]
  })
  return { all: first, over, ways: ways.sort((a, b) => b - a), fell, cuts, seams: steps ? Math.max(0, n - 1) : 0 }
}
/** So much out of so much. Small whole numbers have a bead for each. */
export function rowTo(done: number, total: number, room: Room, going: boolean): Row {
  const whole = Number.isInteger(total) && total > 0 && total <= room.fine && total > 1, k = whole ? apiece(total, room) : 1, all = whole ? total * k : room.wish, x = fit(total > 0 ? done / total : 0) * all, over = Math.min(all, Math.floor(x + 1e-9)), part = x - over
  return { all, over, ways: going && over < all ? [whole && Number.isInteger(done) ? 0.5 : part] : [], fell: [], cuts: [], seams: 0 }
}
/** Nobody knows how many there will be. */
export const rowThrough = (over: number, going: boolean): Row => ({ all: over, over, ways: going ? [0.5] : [], fell: [], cuts: [], seams: 0, open: true })

/** The row for whatever is given. */
export function rowFor(work: Work, room: Room, going: boolean, steps = false): Row {
  if (work.things) return rowOf(work.things, room, steps)
  if (work.beat !== undefined) return rowThrough(Math.max(0, Math.floor(work.beat)), going)
  return work.total === undefined ? rowThrough(Math.max(0, Math.floor(work.done)), going) : rowTo(work.done, work.total, room, going)
}
/** Nothing is left on the right, and nothing is on its way. */
export const through = (r: Row) => !r.open && r.all > 0 && r.over >= r.all - r.fell.length

/** Where a bead begins: so much of the whole length, so many beads in, so many seams. CSS adds it up, so it is right at any width before anything is measured. */
export type Place = { whole: number; beads: number; seams: number }
/** `i` counts from the left what is on the wire. Over, it lies against the left end, and waiting against the right one, so nobody moves but those on their way. */
export function placeOf(i: number, r: Row): Place {
  const n = r.all - r.fell.length, k = i - r.over, a = k < 0 ? 1 : k < r.ways.length ? r.ways[k] : 0, before = r.cuts.filter((c) => c <= i).length
  return { whole: 1 - a, beads: a * i + (1 - a) * (i - n), seams: a * before - (1 - a) * (r.cuts.length - before) }
}
/** Down to whole pixels. Off them, the browser draws one bead a pixel wider than the next. `grain` is how large one is, once that is known. */
export const dotted = (x: number, grain: number) => (grain && x > grain * 2 ? Math.floor(x / grain + 1e-6) * grain : x)
/** What one bead takes of a wire this long. What is left over is bare wire. */
export const pitchOf = (wide: number, r: Row, m: Measure, grain = 0) => (r.open ? m.pitch : dotted((wide - m.gap - m.seam * r.seams) / Math.max(1, r.all), grain))
/** The same place in px. */
export const pxOf = (p: Place, wide: number, pitch: number, seam: number) => p.whole * wide + p.beads * pitch + p.seams * seam
/** On a wire without an end: where bead `id` lies, or how far in the next one is. */
export function openPx(id: number, r: Row, wide: number, pitch: number, a = 1) { const n = r.over + (id >= r.over ? 1 : 0), home = Math.min(0, wide * LINE - n * pitch) + id * pitch; return home + (1 - a) * (wide - home) }

/** The beads themselves. Each keeps its place among the others for good, so none ever has to pass another. */
export type Held = { row: Row; /** From the left. */ wire: number[]; down: { id: number; spot: number }[]; next: number; /** Whoever has this number or a higher one has only just come. */ born: number }
export function hold(row: Row): Held {
  // Of those that ran through only the last are still in sight.
  if (row.open) { const from = Math.max(0, row.over - 120); return { row, wire: Array.from({ length: row.over + row.ways.length - from }, (_, i) => from + i), down: [], next: 0, born: Infinity } }
  const n = row.all - row.fell.length
  return { row, wire: Array.from({ length: n }, (_, i) => i), down: row.fell.map((spot, j) => ({ id: n + j, spot })), next: row.all, born: Infinity }
}
/** What happened to them between one row and the next: who went over, who fell, who hopped back on. `bead` and `flat` say how much of the wire one takes that stands on it, and one that lies below. */
export function follow(h: Held, row: Row, bead = 0.9 / Math.max(1, row.all), flat = 0.04): Held {
  if (row.open || h.row.open) return hold(row)
  const old = h.row, same = old.all === row.all, wire = [...h.wire], missing: number[] = []
  const rest = [...h.down], down: Held["down"] = []
  let next = h.next
  for (const spot of row.fell) { const j = same ? rest.findIndex((d) => d.spot === spot) : rest.length ? 0 : -1; if (j < 0) missing.push(spot); else down.push({ id: rest.splice(j, 1)[0].id, spot }) }
  if (missing.length) {
    // Those that were over and no longer are, then the one that was on its way and is no more, then the next in line.
    const still = [...row.ways], lost = Array.from({ length: Math.max(0, old.over - row.over) }, (_, i) => row.over + i), ways = old.ways.map((a, k) => ({ a, i: old.over + k })).filter((w) => w.i >= row.over)
    const free = ways.filter((w) => { const j = still.findIndex((a) => Math.abs(a - w.a) < 0.2); if (j >= 0) still.splice(j, 1); return j < 0 }), line = [...lost, ...free.map((w) => w.i), ...ways.map((w) => w.i), ...wire.map((_, i) => i).slice(Math.min(row.over, wire.length))]
    const ids = [...new Set(line)].slice(0, missing.length).map((i) => wire[i])
    for (const id of ids) wire.splice(wire.indexOf(id), 1)
    while (ids.length < missing.length) ids.push(rest.pop()?.id ?? next++)
    ids.forEach((id, j) => down.push({ id, spot: missing[j] }))
  }
  // Tried again at once it is on its way, otherwise the next in line.
  if (rest.length) wire.splice(Math.min(wire.length, row.over + row.ways.length - Math.max(0, Math.min(rest.length, row.ways.length - old.ways.length))), 0, ...rest.map((d) => d.id))
  const n = row.all - row.fell.length
  while (wire.length < n) wire.push(next++)
  wire.length = n
  // None of them passes one that still lies there. From left to right, the first of those that lay there goes to the first place, on the wire or below it. So whoever is in the way goes up, and the other one stays where that one was.
  if (same && rest.length) {
    const lay = [...h.down].sort((a, b) => a.spot - b.spot), were = new Set(lay.map((d) => d.id)), up = wire.flatMap((id, i) => (were.has(id) ? [i] : [])), mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / Math.max(1, all.length)
    const mid = (i: number) => { const p = placeOf(i, row); return p.whole + (p.beads + 0.5) * bead }, below = (spot: number) => (spot + 0.5) / row.all, right = mean(up.map(mid)) >= mean(rest.map((d) => below(d.spot)))
    // Before it goes up it lies there for a moment, to the left of its place. Whoever lies that near is in the way as well.
    const to = [...down.filter((d) => were.has(d.id)).map((d) => ({ x: below(d.spot), put: (id: number) => { d.id = id } })), ...up.map((i) => ({ x: mid(i) + bead / 2 + flat * (right ? 0.5 : -1.5), put: (id: number) => { wire[i] = id } }))].sort((a, b) => a.x - b.x)
    if (to.length === lay.length) to.forEach((t, i) => t.put(lay[i].id))
  }
  return { row, wire, down, next, born: h.next }
}

/** Which thing each bead on the wire stands for, from the left. What is done lies in the order it was done in. */
export function whose(things: Thing[], k: number[] | null, order: string[], row: Row): number[] {
  const of = (s: Thing["state"]) => things.flatMap((t, i) => (t.state === s ? [i] : [])), at = (i: number) => { const n = order.indexOf(things[i].id); return n < 0 ? 1e9 + i : n }, done = of("done").sort((a, b) => at(a) - at(b)), doing = of("doing").sort((a, b) => gone(things[b], k?.[b] ?? 1).way - gone(things[a], k?.[a] ?? 1).way), line = [...done, ...doing, ...of("waiting")], many = (i: number, n: number) => Array<number>(Math.max(0, n)).fill(i)
  if (!k) { const n = row.all - row.fell.length; return Array.from({ length: n }, (_, i) => line[Math.min(line.length - 1, Math.floor((i / n) * line.length))]) }
  return [...done.flatMap((i) => many(i, k[i])), ...doing.flatMap((i) => many(i, gone(things[i], k[i]).over)), ...doing, ...doing.flatMap((i) => many(i, k[i] - 1 - gone(things[i], k[i]).over)), ...of("waiting").flatMap((i) => many(i, k[i]))]
}
/** Who was done when. New ones come after those that were done before. */
export function inOrder(order: string[], things: Thing[]): string[] {
  const done = new Set(things.flatMap((t) => (t.state === "done" ? [t.id] : []))), kept = order.filter((id) => done.has(id)), were = new Set(kept), more = [...done].filter((id) => !were.has(id))
  return more.length || kept.length !== order.length ? [...kept, ...more] : order
}

/** Where those that fell lie, so none lies over another: pushed aside as far as they must. Gives back the middle of each, in px. */
export function lie(spots: number[], long: number, wide: number): number[] {
  const by = spots.map((_, i) => i).sort((a, b) => spots[a] - spots[b]), out = [...spots], half = long / 2, room = Math.min(long + 3, wide / Math.max(1, new Set(spots).size))
  let last = -Infinity, was = NaN
  for (const i of by) { if (spots[i] === was) { out[i] = last; continue } was = spots[i]; last = out[i] = Math.max(half, spots[i], last + room) }
  let edge = wide - half; was = NaN
  for (const i of [...by].reverse()) { if (spots[i] === was) { out[i] = edge + room; continue } was = spots[i]; out[i] = Math.min(out[i], edge); edge = out[i] - room }
  return out
}
