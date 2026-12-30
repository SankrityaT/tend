import { calm, halt, run, Spring } from "@/components/fields/clock"
import { scrollerOf } from "@/lib/sight"

/** One line of what is in there: from the middle of one gap to the middle of the next, where its words stand, and how much of the width they take. */
export type Slat = { top: number; bottom: number; mid: number; wide: number }

/** One thing each, not lines of words. */
const WHOLE = "img, svg, video, canvas, iframe, input, select, textarea, button, hr, [role=slider], [role=img], [data-whole]", UNSEEN = ".sr-only, [hidden], script, style, template"
/** Taller than this it isn't a line. It is cut into slats, like a picture behind a blind. */
const TALL = 52, SLAT = 28
/** Too much to be there several times at once, or it would lose what it is doing. It comes into sight without turning. */
const HEAVY = "iframe, canvas, video, audio, object, [data-heavy]"
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n)), px = (n: number) => `${+n.toFixed(2)}px`
/** The page scrolls by whole pixels of the screen, and in some browsers only by whole pixels. What grows above a held name grows by the same steps, or the name would tremble. */
let whole = false
const grain = () => (whole ? 1 : 1 / (devicePixelRatio || 1)), even = (n: number) => { const g = grain(); return Math.round(n / g) * g }

/** Cuts what is in there into its lines, as they stand right now. */
export function cut(el: HTMLElement, tall: number): Slat[] {
  const o = el.getBoundingClientRect(), rtl = getComputedStyle(el).direction === "rtl", range = document.createRange(), all: [number, number, number][] = []
  const add = (r: DOMRect) => { if (r.width > 1 && r.height > 1 && r.top - o.top < tall - 1) all.push([r.top - o.top, Math.min(tall, r.bottom - o.top), rtl ? o.right - r.left : r.right - o.left]) }
  const visit = (n: Node) => {
    if (n.nodeType === 3) { if ((n as Text).data.trim()) { range.selectNodeContents(n); for (const r of range.getClientRects()) add(r) } return }
    if (n.nodeType !== 1 || (n as Element).matches(UNSEEN)) return
    if ((n as Element).matches(WHOLE)) add((n as Element).getBoundingClientRect()); else n.childNodes.forEach(visit)
  }
  el.childNodes.forEach(visit)
  all.sort((a, b) => a[0] - b[0])
  // Whatever stands beside each other is one line.
  const rows: [number, number, number][] = []
  for (const [a, b, end] of all) { const l = rows.at(-1); if (l && ((a + b) / 2 < l[1] || a < (l[0] + l[1]) / 2)) { l[1] = Math.max(l[1], b); l[2] = Math.max(l[2], end) } else rows.push([a, b, end]) }
  if (!rows.length && tall > 1) rows.push([0, tall, 0])
  return rows.flatMap(([a, b, end], i) => {
    const top = i ? (rows[i - 1][1] + a) / 2 : 0, bottom = i < rows.length - 1 ? (b + rows[i + 1][0]) / 2 : tall, wide = clamp(end / (o.width || 1)), n = b - a > TALL ? Math.round((b - a) / SLAT) : 1, each = (b - a) / n
    return Array.from({ length: n }, (_, k) => ({ top: k ? a + k * each : top, bottom: k < n - 1 ? a + (k + 1) * each : bottom, mid: a + (k + 0.5) * each, wide }))
  })
}
/** One hairline for three lines of what is in there, and five at most: more than that you don't count, you only see that it is a lot. */
export const stackOf = (lines: number) => Math.max(1, Math.min(5, Math.ceil(lines / 3)))

export type Parts = { section: HTMLElement; /** Its name. */ head?: HTMLElement; /** Takes the room. */ box: HTMLElement; /** Hidden while it is closed. */ body: HTMLElement; /** As tall as what is in it. */ pad: HTMLElement; /** Where the lines are that turn. */ turning: HTMLElement; stack: HTMLElement }
/** What of the window can be seen, from top to bottom. up: something under it is held where it is, so it grows and shrinks upwards. There is so much room above it, and the page can go back so far. */
export type View = { top: number; bottom: number; up?: { room: number; back: number } }
type Strip = { el: HTMLElement; inner: HTMLElement; hair: HTMLElement; at: number }

/**
 * What is closed isn't gone: its lines lie edge-on under its name. Opened, they come down like a blind.
 * The stack goes ahead and leaves a line at every place, and there it turns to face you. Closing, the stack comes back up and takes them along.
 */
export class Blind {
  lines: Slat[] = []; tall = 0; live = false
  /** How far down it goes: 0 is closed, Infinity is all of it. */ stop: number
  /** How much of it has already gone out of the window at the top. Its box begins there, until it has come to rest. */ private gone = 0; private drawn = 0; private slides: { gone: number; y: number } | null = null; /** How far down the lines are when all of them lie together. */ private low = 0
  private y = new Spring(0, 230, 30); private turns: Spring[] = []; private pool: Strip[] = []; private copy: HTMLElement | null = null; private hand = false; private plain = false; private shuts = false
  /** least: what always stays in sight, for one long text. */
  constructor(readonly el: Parts, open: boolean, public least = 0) { this.stop = open ? Infinity : least }

  get open() { return this.stop === Infinity }
  /** How far down it is now. */ get at() { return this.live ? this.y.x : this.open ? this.tall : this.stop }
  /** Where it is going. */ get goal() { return this.live ? this.y.to : this.at }
  /** How many lines are still to come. */ get left() { return this.open ? 0 : this.lines.filter((l) => l.bottom > this.stop + 1).length }

  /** How much is in there, and where each line of it stands. */
  measure() {
    const { body, pad } = this.el, away = body.hasAttribute("hidden")
    if (away) body.removeAttribute("hidden")
    this.tall = pad.getBoundingClientRect().height; this.lines = cut(pad, this.tall); this.el.section.dataset.lines = `${this.lines.length}`
    if (away) body.setAttribute("hidden", "until-found")
    if (!this.live) this.stacked()
  }

  /** On its way it goes on from where it is. */
  go(stop: number, moves: boolean, view: View) {
    const was = this.open; this.stop = stop
    if (!moves || calm()) return this.rest()
    if (!this.live) this.wake(was ? null : this.el.box.offsetHeight)
    this.hand = false
    if (!this.lines.length) return this.rest()
    const y = this.y, up = view.up, all = Math.max(this.tall, y.x), top = this.el.box.getBoundingClientRect().top - this.drawn, lo = clamp(view.top - top, 0, all), hi = clamp(view.bottom - top, 0, all), end = Math.min(stop, this.tall)
    this.shuts = end <= y.x; this.slides = null
    if (!this.shuts) {
      // Nobody waits for what they can't see: above the window it is there at once, and below it too.
      if (!up) {
        if (this.gone) this.slides = { gone: this.gone, y: y.x }
        else if (lo > y.x) y.put(Math.min(lo, end))
        y.to = Math.max(y.x, Math.min(end, hi + 48))
      } else {
        // Its name goes up and out of the window. Under it comes only what will be seen there: the end of it.
        if (y.x <= 1) y.put(this.gone = this.low = Math.max(0, up.room < 1 ? end : Math.floor(end - up.room)))
        y.to = end
      }
      y.k = 230; y.c = 30
    } else {
      if (!up) {
        if (y.x > hi + 24) { y.x = Math.max(end, hi + 24); y.v = 0 }
        y.to = Math.min(y.x, Math.max(end, lo))
      } else if (this.least) {
        // One long text, closed at its foot. What lies between here and its beginning would only fly by.
        if (lo > end) { y.x += end - lo; y.v = 0 }
        y.to = end
      } else { this.gone = Math.min(Math.max(this.gone, Math.floor(Math.min(lo, this.gone + up.back))), y.x); y.to = Math.max(end, this.gone) }
      this.low = y.to; y.k = 300; y.c = 34.5
    }
    this.lines.forEach((l, i) => { const t = this.turns[i]; if (l.bottom <= Math.max(lo, this.gone)) t.put(0) })
    if (y.to === y.x) return this.rest()
  }
  /** Down as far as the hand is. */
  hold(y: number) {
    if (!this.live) this.wake(this.open ? null : this.stop)
    this.hand = true; this.gone = 0; this.low = this.least; this.slides = null
    const top = this.tall
    // Past its end it gives a little, like anything that is pulled.
    this.y.put(y > top ? top + 22 * (1 - Math.exp((top - y) / 60)) : y < this.least ? this.least : y)
  }

  /** Null: from all the way down. */
  private wake(at: number | null) {
    const { section, body } = this.el
    body.removeAttribute("hidden"); section.dataset.moving = ""; this.shut(true)
    // Emptied in the same moment, it still closes from where it was.
    const had = this.tall; this.live = true; this.measure(); const from = at ?? Math.max(had, this.tall); this.y.put(from); this.gone = this.drawn = 0; this.low = this.least
    this.turns = this.lines.map((l) => new Spring(l.bottom <= from + 1 ? 0 : 1, 300, 19))
    this.plain = !!body.querySelector(HEAVY) || body.querySelectorAll("*").length > 500
  }
  /** What always shows some of itself can be scrolled by the browser's own search, and then opens. */
  private shut(is: boolean) { this.el.box.style[this.least ? "overflow" : "overflowY"] = is ? (this.least ? "hidden" : "clip") : "" }
  /** It has become longer or shorter on its way. */
  grown() { if (!this.live) return; const all = this.y.to >= this.tall - 1, was = this.turns; this.measure(); this.turns = this.lines.map((l, i) => was[i] ?? new Spring(1, 300, 19)); if (all && !this.hand) this.y.to = this.tall; this.copy = null; this.empty() }

  /** True while anything moves. */
  step(dt: number) {
    if (!this.live) return false
    let on = this.y.step(dt, 0.1) || this.hand
    const y = this.y.x, down = !this.hand && !this.shuts
    if (this.slides) this.gone = this.slides.gone * clamp((this.y.to - y) / Math.max(1, this.y.to - this.slides.y))
    this.lines.forEach((l, i) => {
      const t = this.turns[i], d = y - l.mid
      // What has been left behind turns to face you, with a little swing. What the stack comes near lies down again. Under a hand it goes with the hand.
      if (down) { t.to = d > 1 ? 0 : 1; t.k = 300; t.c = 19 } else { t.to = l.bottom <= this.y.to + 1 && !this.hand ? 0 : 1 - clamp(this.hand ? d / (l.bottom - l.mid) : (d - 2) / 26); t.k = 1400; t.c = 70 }
      const was = t.x; let goes = t.step(dt, 0.004)
      // It can't open further than there is room between it and the stack. Where the stack has stopped just past it, that is how it stays.
      const least = d <= 0 ? 1 : Math.acos(Math.min(1, d / Math.min(12, l.bottom - l.mid))) / (Math.PI / 2)
      if (t.x < least) { t.x = least; if (t.v < 0) t.v = 0; goes = Math.abs(least - was) > 1e-4 }
      if (goes) on = true
    })
    this.draw(); if (!on) this.rest()
    return on
  }
  private draw() {
    const { box, pad, turning } = this.el, y = Math.max(0, this.y.x)
    box.style.height = px(even(Math.max(0, y - this.gone))); pad.style.top = turning.style.top = this.gone ? px(-this.gone) : ""; this.drawn = this.gone; this.stacked()
    if (this.plain) return
    // As far as the first line that still turns it is the real thing.
    let flat = 0; while (flat < this.lines.length && Math.abs(this.turns[flat].x) < 0.01 && Math.abs(this.turns[flat].v) < 0.25) flat++
    pad.style.clipPath = flat === this.lines.length ? "" : `inset(0 -40px ${px(this.tall - (flat ? this.lines[flat - 1].bottom : 0))} -40px)`
    const now: number[] = []; for (let i = flat; i < this.lines.length && now.length < 14; i++) if (y > this.lines[i].mid) now.push(i)
    while (this.pool.length < now.length) this.pool.push(this.strip())
    const far = Math.max(900, box.clientWidth * 2)
    this.pool.forEach((s, k) => {
      const i = now[k], l = this.lines[i]
      s.el.style.display = s.hair.style.display = l ? "" : "none"
      if (!l) { s.at = -1; return }
      if (s.at !== i) { s.at = i; Object.assign(s.el.style, { top: px(l.top), height: px(l.bottom - l.top), transformOrigin: `50% ${px(l.mid - l.top)}` }); s.inner.style.top = px(-l.top); s.hair.style.top = `${Math.round(l.mid)}px` }
      const t = this.turns[i].x
      s.el.style.transform = `perspective(${Math.round(far)}px) rotateX(${(t * 90).toFixed(2)}deg)`; s.el.style.opacity = clamp(1.35 - Math.max(0, t) * 1.1).toFixed(3)
      // Its edge is gone before the words can be read, or it would run through them.
      s.hair.style.opacity = clamp((t - 0.74) / 0.2).toFixed(3)
    })
  }
  /** The stack gets thinner by what it has left behind. */
  private stacked() {
    const n = stackOf(this.lines.filter((l) => l.bottom > this.least + 1).length), low = this.live ? Math.max(this.least, this.low) : this.least, room = this.tall - low, y = this.live ? this.y.x : this.open ? this.tall : this.stop
    this.el.stack.style.setProperty("--n", (1 + (n - 1) * (1 - (room > 0 ? clamp((y - low) / room) : 0))).toFixed(3))
  }
  private strip(): Strip {
    const el = document.createElement("div"), inner = document.createElement("div"), hair = document.createElement("div")
    if (!this.copy) {
      // Only its looks: no ids, no names, or two of a choice would push each other out.
      this.copy = this.el.pad.cloneNode(true) as HTMLElement; this.copy.style.clipPath = ""
      for (const x of [this.copy, ...this.copy.querySelectorAll("*")]) for (const a of ["id", "name", "for", "data-part", "autofocus", "tabindex"]) x.removeAttribute(a)
    }
    inner.append(this.copy.cloneNode(true)); el.append(inner)
    el.className = "absolute inset-x-0 overflow-hidden will-change-transform"; inner.className = "absolute inset-x-0"; hair.className = "absolute inset-x-(--in) h-px bg-[color-mix(in_srgb,var(--color-ink)_21%,transparent)] forced-colors:bg-[CanvasText]"
    this.el.turning.append(el, hair)
    return { el, inner, hair, at: -1 }
  }
  private empty() { this.pool = []; this.el.turning.replaceChildren() }
  /** Lies as it would if nothing had moved. */
  rest() {
    const { section, box, body, pad, turning } = this.el, all = this.open
    this.live = this.hand = false; this.copy = null; this.empty(); this.gone = this.drawn = 0; this.slides = null; pad.style.clipPath = pad.style.top = turning.style.top = ""; delete section.dataset.moving
    box.style.height = all ? "" : px(this.stop); this.shut(!all); section.toggleAttribute("data-open", all)
    if (this.stop > 0) body.removeAttribute("hidden"); else body.setAttribute("hidden", "until-found")
    this.stacked()
  }
}

/** All the blinds of one accordion. They move by one clock, and whatever was pressed stays where it is while they do. */
export class Blinds {
  readonly all = new Map<string, Blind>()
  private held: { el: HTMLElement; top: number; /** Where the page was when we last looked. */ y: number; t: number; /** Something came of it. */ on: boolean; /** How far the page goes along, to show what opens below its end. */ by: number; blind?: Blind; from: number } | null = null; private page: HTMLElement | null = null
  constructor(private root: () => HTMLElement | null) {}

  /** Nothing of it can be seen, so there is nothing to hold. Whoever reads further on is not moved for it either: that the browser sees to by itself. */
  private unseen(el: HTMLElement) { const r = el.getBoundingClientRect(), view = this.view(); return r.bottom <= view.top || r.top >= view.bottom }
  /** This was pressed. It isn't to move, unless it was pressed out of sight: by an agent, or by a page that plays by itself. */
  press(el: HTMLElement) {
    if (this.unseen(el)) return
    const own = el.closest<HTMLElement>("[data-section]"), top = el.getBoundingClientRect().top, off = own ? top - own.getBoundingClientRect().top : 99, page = (this.page = scrollerOf(el) as HTMLElement)
    // A name that stays on top is held there. Any other is held by its own place: on its way it may be on top of the window for a moment, and that isn't where it was.
    this.held = { el: off > 5 ? el : own!, top: off > 5 ? top : top - off, y: page.scrollTop, t: performance.now(), on: false, by: 0, from: 0 }; this.anchor("none")
    // Any other that is still on its way goes on from here, upwards if it is above this one.
    for (const b of this.all.values()) if (b.live && !b.el.section.contains(el)) b.go(b.stop, true, this.sees(b))
    run(this.tick)
  }
  /** What is held stands somewhere under it. */
  private above(b: Blind) { return !!this.held && (b.el.box.compareDocumentPosition(this.held.el) & 20) === 4 }
  /** What of it can be seen: the window it scrolls in, less a name that stays on top. */
  view(under = 0): View {
    const root = this.root(), page = root && scrollerOf(root)
    if (!page || page === document.scrollingElement) return { top: under, bottom: innerHeight }
    const r = page.getBoundingClientRect()
    return { top: Math.max(0, r.top) + under, bottom: Math.min(innerHeight, r.bottom) }
  }
  private sees(b: Blind): View {
    const { head, box } = b.el, view = this.view(), top = box.getBoundingClientRect().top, name = head?.getBoundingClientRect()
    // A name that stays on top lies over what is under it.
    return { top: name && top < name.bottom - 1 ? name.bottom : view.top, bottom: view.bottom, ...(this.above(b) && { up: { room: Math.max(0, top - view.top), back: this.page?.scrollTop ?? 0 } }) }
  }
  go(id: string, stop: number, moves: boolean) {
    const b = this.all.get(id)
    if (!b) return
    const view = this.sees(b), { head, box } = b.el
    // Opened at the very end of the window you would see nothing of it. So the page goes on as far as its first lines need.
    if (head && this.held?.el.contains(head) && stop > b.at) {
      const top = box.getBoundingClientRect().top, room = view.bottom - top, need = Math.min(b.tall + 24, Math.max(132, (view.bottom - view.top) * 0.42))
      if (room < need) { this.held.by = clamp(need - room, 0, Math.max(0, head.getBoundingClientRect().top - view.top - 8)); this.held.blind = b; this.held.from = b.at; view.bottom += this.held.by }
    }
    b.go(stop, moves, view)
    if (this.held) this.held.on = true
    if (!b.live) this.keep()
    run(this.tick)
  }
  wake() { run(this.tick) }
  private keep() {
    const h = this.held
    if (!h || !this.page || !h.el.isConnected) return
    const page = this.page, now = page.scrollTop, p = !h.by ? 0 : h.blind?.live ? clamp((h.blind.at - h.from) / Math.max(1, Math.min(h.by * 1.4, (h.blind.goal - h.from) * 0.9))) : 1
    // Somebody scrolls meanwhile: it goes along with the page, as everything does. Only a page that got shorter moves by itself.
    if (Math.abs(now - h.y) > 0.6 && !(now < h.y && now > page.scrollHeight - page.clientHeight - 1.5)) { h.top -= now - h.y; if (this.unseen(h.el)) return this.free() }
    for (let i = 0; i < 3; i++) {
      const off = h.el.getBoundingClientRect().top - (h.top - h.by * p), at = page.scrollTop, half = Math.abs(((at + off) % 1) - 0.5) < 0.2
      if (Math.abs(off) <= 0.55 * grain()) break
      page.scrollTop = at + off
      if (half && Number.isInteger(page.scrollTop)) whole = true
      if (page.scrollTop === at) break
    }
    h.y = page.scrollTop
  }
  private tick = (dt: number) => {
    let on = false
    for (const b of this.all.values()) if (b.step(dt)) on = true
    this.keep()
    // Whoever decides what is open may take a moment to.
    if (!on && this.held && !this.held.on && performance.now() - this.held.t < 500) return true
    if (!on) this.free()
    return on
  }
  private free() { this.anchor(""); this.held = this.page = null }
  /** The browser would hold on to something else, further down. For the page itself it takes the word of the body, not only of the root. */
  private anchor(as: string) { for (const el of this.page === document.scrollingElement ? [this.page, document.body] : [this.page]) if (el) el.style.overflowAnchor = as }
  stop() { halt(this.tick); for (const b of this.all.values()) if (b.live) b.rest(); this.free() }
}
