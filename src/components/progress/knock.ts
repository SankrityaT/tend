// Beads on a wire. Each has a home it is drawn to, none passes another, and what hits is handed on. No screen in here, so it can be tried out in a script.

export type Aim = { id: number; /** Where it belongs, in px. */ to: number; /** Thrown over, not carried. */ flick?: boolean; /** Seconds until it leaves. */ wait?: number; /** For one that wasn't there: where it comes from. */ from?: number }
type Bead = { id: number; x: number; v: number; to: number; flick: boolean; wait: number; held?: boolean; /** Thrown and not there yet, and which way it goes. */ way: number }

/** How fast a flicked one goes, in px a second. */
export const SPEED = 620
/** The same for a long way: nobody waits longer than this for one to be over. */
const LONGEST = 0.42
export class Beads {
  /** From the left. */
  line: Bead[] = []
  private by = new Map<number, Bead>()
  /** From one to the next at rest. */
  pitch = 8
  /** How much of the rib between them can close. */
  give = 1.5
  speed = SPEED
  /** The posts at both ends. Nothing slides off. */
  ends: [number, number] = [-Infinity, Infinity]

  at = (id: number) => this.by.get(id)
  /** Who is there, from the left, and where each belongs. Whoever is on the way goes on from where it is, as fast as it was. */
  aim(all: Aim[], pitch: number, give: number) {
    this.pitch = pitch; this.give = give
    const were = this.by; this.by = new Map()
    this.line = all.map(({ id, to, flick = false, wait = 0, from }) => {
      const b = were.get(id) ?? { id, x: from ?? to, v: 0, to, flick, wait, held: false, way: 0 }
      // One that is still waiting for its turn doesn't start its wait again.
      if (b.to !== to || !were.has(id)) { b.wait = b.wait > 0 && were.has(id) ? Math.min(b.wait, wait || b.wait) : wait; b.flick = flick; b.to = to; b.way = flick && Math.abs(b.x - to) > 1 ? Math.sign(to - b.x) : 0 }
      // Told to wait where it already is, it waits as well, or it runs into those whose turn comes before its own.
      else if (wait > b.wait && !b.way) b.wait = wait
      this.by.set(id, b)
      return b
    })
    this.speed = Math.max(SPEED, this.line.reduce((far, b) => (b.way ? Math.max(far, Math.abs(b.to - b.x)) : far), 0) / LONGEST)
  }
  /** At home at once. */
  rest() { for (const b of this.line) { b.x = b.to; b.v = 0; b.wait = b.way = 0 } }
  /** In a hand: it is where the finger is, and pushes the others along. */
  grab(id: number | null) { for (const b of this.line) b.held = b.id === id }
  pull(id: number, x: number, dt: number) { const b = this.by.get(id); if (!b) return; if (dt > 0) b.v = b.v * 0.6 + ((x - b.x) / dt) * 0.4; b.x = x }

  /** How far the one that is furthest off still is from where it belongs, in px. */
  get off() { return this.line.reduce((far, b) => Math.max(far, Math.abs(b.x - b.to) + Math.abs(b.v) / 60), 0) }
  /** Goes on by so many seconds. True while anything moves. */
  step(dt: number): boolean {
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n, line = this.line, least = this.pitch - this.give
    for (let s = 0; s < n; s++) {
      for (const b of line) {
        if (b.held) continue
        if (b.wait > 0) { b.wait -= h; continue }
        if (b.x === b.to && !b.v) continue
        // Thrown, it doesn't slow down before it is there: what lies there stops it. Carried, it only glides.
        if (b.way) { b.v += (b.way * this.speed - b.v) * Math.min(1, h * 60); b.x += b.v * h; if ((b.to - b.x) * b.way <= 0) b.way = 0; continue }
        const [k, c] = b.flick ? [900, 30] : [190, 26]
        b.v += (k * (b.to - b.x) - c * b.v) * h
        b.x += b.v * h
      }
      // What touches hands its speed on, and keeps a little back. So a hit runs through the row and dies away.
      for (let i = line.length - 1; i > 0; i--) this.touch(line[i - 1], line[i], least)
      for (let i = 1; i < line.length; i++) this.touch(line[i - 1], line[i], least)
      // In a long row a hit is still being handed on. Until it has arrived nobody lies in anybody else, nor beyond a post.
      const [a, z] = [line[0], line[line.length - 1]]
      if (a && a.x < this.ends[0]) { a.x = this.ends[0]; if (a.v < 0) a.v *= -0.3 }
      for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i]; if (!b.held && !(b.wait > 0) && b.x < a.x + least) b.x = a.x + least }
      if (z && z.x > this.ends[1]) { z.x = this.ends[1]; if (z.v > 0) z.v *= -0.3 }
      for (let i = line.length - 1; i > 0; i--) { const a = line[i - 1], b = line[i]; if (!a.held && !(a.wait > 0) && a.x > b.x - least) a.x = b.x - least }
    }
    let moves = false
    for (const b of line) {
      if (b.held || b.wait > 0) { moves = true; continue }
      if (Math.abs(b.v) < 3 && Math.abs(b.x - b.to) < 0.06) { b.x = b.to; b.v = 0 } else moves = true
    }
    return moves
  }
  private touch(a: Bead, b: Bead, least: number) {
    const over = least - (b.x - a.x)
    if (over <= 0) return
    // One in the hand, or one that waits for its turn, gives nothing.
    const fast = (x: Bead) => !!x.held || x.wait > 0, sa = fast(a) ? 0 : fast(b) ? 1 : 0.5, sb = fast(b) ? 0 : fast(a) ? 1 : 0.5
    a.x -= over * sa; b.x += over * sb
    if (b.v < a.v) {
      const e = 0.7, va = a.v, vb = b.v
      // Whoever still waits for its turn is thrown all the same when it comes.
      if (a.wait <= 0) a.way = 0
      if (b.wait <= 0) b.way = 0
      if (!fast(a)) a.v = fast(b) ? vb : ((1 - e) * va + (1 + e) * vb) / 2
      if (!fast(b)) b.v = fast(a) ? va : ((1 + e) * va + (1 - e) * vb) / 2
    }
  }
}

/** y grows downwards and `turn` is in degrees. x is where its left side is while it stands upright. */
type Pose = { x: number; y: number; turn: number }
/** One that falls off: it drops, turns over, bounces once and lies where it belongs. */
export class Tumble {
  x: number; y: number; turn: number
  to: Pose
  private wait: number
  private vx = 0; private vy = -70; private vr = 260
  constructor(from: Pose, to: Pose, wait = 0) { this.x = from.x; this.y = from.y; this.turn = from.turn; this.to = to; this.wait = wait }
  step(dt: number): boolean {
    if (this.wait > 0) { this.wait -= dt; return true }
    const { to } = this, n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n
    for (let i = 0; i < n; i++) {
      this.vy += 1500 * h; this.y += this.vy * h
      if (this.y > to.y) { this.y = to.y; this.vy = this.vy > 60 ? this.vy * -0.42 : 0; this.vr *= 0.5 }
      this.vx += (150 * (to.x - this.x) - 22 * this.vx) * h; this.x += this.vx * h
      this.vr += (420 * (to.turn - this.turn) - 24 * this.vr) * h; this.turn += this.vr * h
    }
    if (this.y >= to.y - 0.05 && !this.vy && Math.abs(this.vr) < 6 && Math.abs(this.turn - to.turn) < 0.4 && Math.abs(this.x - to.x) < 0.1 && Math.abs(this.vx) < 3) { this.x = to.x; this.y = to.y; this.turn = to.turn; return false }
    return true
  }
}

/** How far one reaches from its middle to the side, and up, when it is turned so far. */
const reach = (wide: number, high: number, turn: number): [side: number, up: number] => { const a = (Math.abs(turn) * Math.PI) / 180, s = Math.sin(a), c = Math.abs(Math.cos(a)); return [(high * s + wide * c) / 2, (high * c + wide * s) / 2] }
const fit = (n: number) => Math.max(0, Math.min(1, n)), soft = (k: number) => k * k * (3 - 2 * k)
/**
 * One that lay under the wire and is on the move there. Tried again, it runs along to where the wire is bare and swings up, close against its neighbour on the right, so it never lies over another one.
 * And it passes nobody who still lies there: whoever is hit runs on in its place, and it stays in the place of that one.
 */
export class Run {
  x: number; y: number; turn: number
  to: Pose
  /** How fast it goes, in px a second. */
  v = 0
  /** Lies still until another one hits it. */
  asleep = false
  /** Lies in its way, and sleeps until it is hit. */
  next: Run | null = null
  /** Whether it goes up onto the wire at the end, or only to another place under it. */
  readonly up: boolean
  private wide: number; private high: number; private speed: number; private wait: number
  private lane: number; private goal: number; private at: number; private rise = 0; private low: Pose | null = null; private tight = false
  /** wide and high as it is drawn, standing up. lane: the middle of one that lies under the wire. */
  constructor(from: Pose, to: Pose, { wide, high, lane, speed, up, wait = 0 }: { wide: number; high: number; lane: number; speed: number; up: boolean; wait?: number }) {
    this.x = this.at = from.x; this.y = from.y; this.turn = from.turn; this.to = to; this.goal = to.x; this.wide = wide; this.high = high; this.lane = lane; this.speed = speed; this.up = up; this.wait = wait
  }
  /** How far it has to go under the wire, in px. */
  get way() { return this.to.x - (this.up ? (this.high - this.wide) / 2 : 0) - this.at }
  /** The middle of it, along the wire. */
  private get mid() { return this.at + this.wide / 2 }
  /** Has it been hit, or begun by itself, and not yet handed it on? */
  get runs() { return !this.asleep && !this.done }
  private done = false
  /** Hits that one as soon as it has reached it. What it had of speed goes over. */
  private hit() {
    const { next } = this
    if (!next || (next.asleep && Math.abs(next.mid - this.mid) > this.high + 1.01)) return false
    this.next = null
    if (!next.asleep) return false
    next.asleep = false; next.v = this.v; this.v *= 0.2; this.done = true
    return true
  }
  /** How far it can go on just now: up to whoever is still in front of it. Two that come to lie in one place are not in each other's way. */
  private free(others: Iterable<Tumble | Run>): number {
    const dir = Math.sign(this.way) || 1
    let near = Infinity
    for (const o of others) if (o instanceof Run && (o.asleep ? o === this.next : o !== this && o.rise < (o.tight ? 0.5 : 0.35) && (o.up || this.up || o.to.x !== this.to.x))) { const d = (o.mid - this.mid) * dir; if (d > 0.5) near = Math.min(near, d) }
    return Math.max(0, near - this.high - 1)
  }
  /** `left` is where the one before it on the wire ends, and `others` are all that are on the move. */
  step(dt: number, left = -Infinity, others: Iterable<Tumble | Run> = []): boolean {
    if (this.asleep) return true
    if (this.wait > 0) { this.wait -= dt; return true }
    const { wide, high } = this, lean = (turn: number) => reach(wide, high, turn)[0] - wide / 2, flat = this.up ? lean(90) : 0
    // Its place may move on while it is on the way there.
    this.goal += (this.to.x - this.goal) * Math.min(1, dt * 18)
    const foot = this.goal - flat, n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n, dir = Math.sign(this.way) || 1
    let most = this.free(others)
    for (let i = 0; i < n; i++) {
      const far = foot - this.at, want = Math.sign(far) * Math.min(this.speed, Math.abs(far) * 15)
      this.v += (want - this.v) * Math.min(1, h * (Math.abs(want) > Math.abs(this.v) ? 24 : 60))
      const on = this.v * h * dir
      if (on <= most) { this.at += on * dir; most -= on } else { this.at += most * dir; most = 0; if (!this.hit()) this.v = 0 }
    }
    const far = foot - this.at, there = Math.abs(far) < 0.3 && Math.abs(this.v) < 12
    if (!this.low) {
      // One that was still falling lies down on the way.
      const down = Math.min(1, dt * 24); this.x = this.at; this.y += (this.lane - this.y) * down; this.turn += (90 - this.turn) * down
      if (!this.up) { if (!there) return true; this.x = this.to.x; this.y = this.lane; this.turn = 90; return false }
      const free = this.at - flat > left + 1, near = far < 0 ? far > -1 : far < high * 1.2
      if (Math.abs(this.y - this.lane) < 2 && ((near && free) || there)) { this.low = { x: this.at, y: this.y, turn: this.turn }; this.tight = !free }
      return true
    }
    const k = (this.rise = Math.min(1, this.rise + dt / (this.tight ? 0.3 : 0.24)))
    if (this.tight) {
      // Hardly wider than itself: it stands up below, and is pushed in from there.
      this.turn = this.low.turn * (1 - soft(fit(k / 0.55)))
      this.y = Math.max(this.low.y, high / 2 + 1 + reach(wide, high, this.turn)[1]) * (1 - soft(fit((k - 0.45) / 0.55)))
    } else {
      const e = 1 + 2.1 * (k - 1) ** 3 + 1.1 * (k - 1) ** 2
      this.turn = this.low.turn * (1 - e); this.y = this.low.y * (1 - e)
    }
    this.x = this.at + flat - lean(this.turn)
    if (k < 1 || !there) return true
    this.x = this.goal; this.y = this.turn = 0
    return false
  }
}
