"use client"

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useGlass } from "@/components/buttons/glass"
import { LookContext } from "@/components/buttons/look"
import { ALL, InsideContext, SEEN, setOf, SHADE, STILL, surface, vars, VEIL, type Inside } from "./look"
import { lift, type Flight } from "./lift"
import { by, calm as less, copyOf, listen, pictures, pressed, rectOf, skinOf, still, type Rect } from "./morph"
import { hold, RoomContext, type Behind } from "./room"
import taste from "./dialog.taste.json"
import type { DialogProps, Look } from "./types"

/** Below this it is a sheet from the bottom, whatever it was asked to be. */
const NARROW = 560
/** A second press this soon was meant for the button that opened it. */
const TOO_SOON = 350
const FIELD = "input:not([type=hidden], [type=radio], [type=checkbox], [type=range]), textarea, select", REACH = "button, a[href], input, textarea, select, [tabindex]"

/** The first field, if there is nothing in it yet. One that is filled in is only looked at, so it doesn't look picked. */
const empty = (el: Element) => { const f = el.querySelector<HTMLInputElement>(FIELD); return f && !f.value ? f : null }

/** The dialog that another one was opened from. It steps back, and the page behind it stays as it is. */
const UpContext = createContext<Behind | null>(null)
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && el.checkVisibility() }

/** Comes out of the thing that was pressed, and goes back into it, or into what it has made. */
export function Dialog(props: DialogProps) {
  const { open, onClose, onClosed, from, lands, place = "middle", size = "medium", dirty, asks, label, material = "solid", clear = 0.25, finish = "compact", children } = props
  const room = useContext(RoomContext), up = useContext(UpContext), own = !!room?.own, home = own ? room.over : null
  const [there, setThere] = useState(false), [narrow, setNarrow] = useState(false), [calm, setCalm] = useState(false), [taller, setTaller] = useState<boolean | null>(null)
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [did, setDid] = useState(false), [going, setGoing] = useState(0), [trouble, setTrouble] = useState<string | null>(null)
  const layer = useRef<HTMLDialogElement>(null), box = useRef<HTMLDivElement>(null), face = useRef<HTMLDivElement>(null), inside = useRef<HTMLDivElement>(null), words = useRef<HTMLDivElement>(null), air = useRef<HTMLDivElement>(null), skin = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null), shade = useRef<HTMLDivElement>(null)
  const is = useRef<"shut" | "in" | "out">("shut"), went = useRef<Element | null>(null), spot = useRef<Rect | null>(null), coat = useRef({ fill: "transparent", round: 0 }), since = useRef(0), release = useRef<() => void>(undefined)
  const edge = useRef<HTMLDivElement>(null), light = useRef<HTMLDivElement>(null), line = useRef<SVGPathElement>(null), shadow = useRef<HTMLDivElement>(null), lifted = useRef<ReturnType<typeof lift>>(undefined), flight = useRef<Flight>(undefined), kept = useRef<Rect | null>(null), frame = useRef(""), rest = useRef<"half" | "full">("half"), two = useRef(false), drag = useRef<{ y: number; tall: number; at: number; v: number; off: number; last: number } | null>(null), outside = useRef(false), flung = useRef(0)
  const moves = { ...ALL, ...props.motion }, icons = setOf(props.icons), sheet = narrow || place === "bottom", glass = material === "glass", id = useId(), radius = taste.finishes[finish].radius
  const now = useRef({ props, moves, sheet, busy, asking, up, room, own }); useLayoutEffect(() => { now.current = { props, moves, sheet, busy, asking, up, room, own } })

  useEffect(listen, [])
  const width = useCallback(() => (own ? home?.clientWidth || home?.parentElement?.clientWidth || 999 : document.documentElement.clientWidth), [own, home])
  useLayoutEffect(() => { if (open && !there) { setNarrow(width() < NARROW); setThere(true) } }, [open, there, width])

  /** What it was opened from: the page, or another dialog. */
  const under = (): Behind | null => now.current.up ?? now.current.room
  const flat = <T,>(f: () => T): T => { const b = under(); return b ? b.flat(f) : f() }
  const move = () => (lifted.current ??= lift({ box: box.current!, surface: face.current!, edge: edge.current!, inside: inside.current!, words: words.current!, air: air.current!, skin: skin.current!, light: light.current!, line: line.current!, shadow: shadow.current!, veil: veil.current }))
  /** Where it lies in the layer, whatever is moving. */
  const lies = (): Rect => { const b = box.current!; return { left: b.offsetLeft, top: b.offsetTop, right: b.offsetLeft + b.offsetWidth, bottom: b.offsetTop + b.offsetHeight } }

  /** The room there is for it. */
  const tallest = (el: Element) => { const s = getComputedStyle(el); return el.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) }
  /** How tall all of it would be, and the two heights a long sheet rests at. */
  const fit = useCallback(() => {
    const b = box.current, el = layer.current
    if (!b || !el || drag.current) return
    const { sheet, props: p } = now.current, scroll = b.querySelector<HTMLElement>("[data-slot=scroll]:not([data-gone])"), long = scroll?.firstElementChild as HTMLElement | null
    if (!sheet || !scroll || !long) { b.style.height = ""; two.current = false; return setTaller(null) }
    const all = tallest(el), whole = b.offsetHeight - scroll.clientHeight + long.offsetHeight, half = Math.round(all * 0.56)
    two.current = !p.asks && (p.place === "bottom" || p.place === "side" || p.size === "large") && whole > half + 72
    b.style.height = two.current && rest.current === "half" ? `${half}px` : ""
    setTaller(two.current ? rest.current === "full" : null)
  }, [])

  const settle = () => { setCalm(true); kept.current = lies() }
  /** How it moves on this screen, and for this person. */
  const how = () => {
    const { moves } = now.current, calm = less() || !moves.grow, b = under(), steps = moves.back && !calm
    return { calm, back: (k: number) => { if (steps) b?.step(k) }, place: (r: Rect, k: number) => (steps && b ? b.place(r, k) : r) }
  }
  /** The way between it and the thing it comes from or goes to. */
  const way = (to: Rect, el: Element | null, at: Rect | null, gone = false): Flight => {
    const { sheet } = now.current, rtl = getComputedStyle(layer.current!).direction === "rtl" ? -1 : 1, common = { home: to, ...how() }
    air.current!.replaceChildren()
    if (el && at) {
      const coat = flat(() => skinOf(el)), copy = flat(() => copyOf(el, !!inside.current!.querySelector("[data-carry]"))), fly = common.calm ? [] : flat(() => move().flat(() => pictures(inside.current!, el, to)))
      skin.current!.style.background = coat.fill
      air.current!.append(...fly.flatMap((f) => [f.theirs, f.mine]), copy)
      return { ...common, seat: at, round: [coat.round, radius], copy, fly }
    }
    // Laid back anywhere, it would seem to go into what lies there now.
    if (gone) { skin.current!.style.background = "transparent"; return { ...common, seat: to, round: [radius, radius], fly: [], gone: true } }
    // With nothing to come out of, it comes from its own edge, or a little nearer.
    const s = spot.current, x = s ? (s.left + s.right) / 2 : 0, y = s ? (s.top + s.bottom) / 2 : 0
    skin.current!.style.background = "transparent"
    const seat = s ? { left: x - 24, right: x + 24, top: y - 16, bottom: y + 16 } : sheet ? by(to, 0, to.bottom - to.top + 40) : place === "side" ? by(to, rtl * (to.right - to.left + 40), 0) : { left: to.left + 24, right: to.right - 24, top: to.top + 40, bottom: to.bottom + 10 }
    return { ...common, seat, round: [s ? 14 : radius, radius], fly: [], loose: !!s || (!sheet && place === "middle") }
  }

  const enter = () => {
    const el = layer.current!, again = is.current === "out", { up, room, own, props } = now.current
    is.current = "in"; since.current = performance.now(); rest.current = "half"
    setCalm(false); setAsking(false); setBusy(false); setDid(false); setGoing(0); setTrouble(null)
    if (!again) { went.current = props.from?.current ?? pressed(); if (went.current && el.contains(went.current)) went.current = null }
    if (own) el.setAttribute("open", "")
    else { if (el.matches(":popover-open")) el.hidePopover(); el.removeAttribute("popover"); release.current ??= hold(); if (!el.open) el.showModal() }
    el.style.pointerEvents = ""
    if (own && veil.current) veil.current.style.borderRadius = getComputedStyle(home!).borderRadius
    fit()
    const cause = went.current, to = rectOf(box.current!), m = move()
    // It may still be springing back from the press. Measured half way, its place would be a little small.
    if (cause && !again) { const s = (cause as HTMLElement).style, t = s.transition; s.transition = "none"; spot.current = flat(() => (seen(cause) ? rectOf(cause) : null)); s.transition = t }
    // Turned round on its way out, it goes back up the way it came down.
    const f = again && flight.current ? { ...flight.current, home: to } : way(to, cause, spot.current)
    flight.current = f
    ;(up ?? room)?.hold(true)
    if (!own || room!.touched()) {
      const first = el.querySelector<HTMLElement>("[data-first]:is(button, input, textarea), [data-first] button") ?? (!props.asks && matchMedia("(pointer: fine)").matches ? empty(words.current!) : null) ?? box.current!
      first.focus({ preventScroll: true })
    }
    if (cause && spot.current) cause.setAttribute("data-away", "")
    if (el.closest("[data-still]")) { m.end(1); if (veil.current) veil.current.style.opacity = "1"; f.back(1); return settle() }
    m.to(1, f, settle)
  }

  const leave = () => {
    const el = layer.current!, b = box.current!, { up, room, own, props } = now.current, had = el.contains(document.activeElement), m = move(), shown = rectOf(b)
    is.current = "out"
    setCalm(false)
    b.style.translate = ""
    const to = rectOf(b), was = went.current, wants = props.lands?.() ?? was, land = wants?.isConnected ? wants : null
    was?.removeAttribute("data-away"); land?.removeAttribute("data-away")
    // What was pressed may look different after what was done, so it is read as it is now.
    const at = land && flat(() => (seen(land) ? rectOf(land) : null)), turn = m.moving && land === was && flight.current?.copy
    if (land && !at) spot.current = null
    // A finger had pulled it down: it goes on from there.
    if (shown.top !== to.top) m.shift(shown, to, flung.current)
    const f = turn ? { ...flight.current!, home: to } : way(to, at ? land : null, at, !!was && !was.isConnected && !at)
    flight.current = f; flung.current = 0
    ;(up ?? room)?.hold(false)
    // The page is yours again at once. What is still on its way back can't be pressed.
    el.style.pointerEvents = "none"
    if (!own) { el.close(); el.setAttribute("popover", "manual"); el.showPopover() }
    if (had || !own || room!.touched()) (land && (land.matches(REACH) ? land as HTMLElement : land.querySelector<HTMLElement>(REACH)))?.focus({ preventScroll: true })
    const end = () => {
      m.end(0)
      f.back(0); (up ?? room)?.step(0)
      land?.removeAttribute("data-away")
      if (own) el.removeAttribute("open"); else { if (el.matches(":popover-open")) el.hidePopover(); el.removeAttribute("popover") }
      release.current?.(); release.current = undefined
      is.current = "shut"; went.current = null; spot.current = null; kept.current = null; flight.current = undefined; lifted.current = undefined; b.style.height = ""
      setThere(false)
      now.current.props.onClosed?.()
    }
    if (el.closest("[data-still]")) return end()
    if (at) land!.setAttribute("data-away", "")
    m.to(0, f, end)
  }

  useLayoutEffect(() => {
    if (!there || !layer.current) return
    if (open && is.current !== "in") enter()
    else if (!open && is.current === "in") leave()
    // It only comes and goes when it is told to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [there, open, home])
  useEffect(() => () => {
    // Taken off the page half way: nothing it held may stay held.
    if (is.current === "shut") return
    lifted.current?.end(0); is.current = "shut"; went.current?.removeAttribute("data-away"); release.current?.(); release.current = undefined
    const b = now.current.up ?? now.current.room
    b?.step(0); b?.hold(false)
  }, [])

  /** What is on it changed its size: the surface follows, and its foot goes with its lower edge. */
  useLayoutEffect(() => {
    const b = box.current, el = layer.current
    if (!there || !b || !el) return
    const o = new ResizeObserver(() => {
      const next = lies(), before = kept.current, room = `${el.clientWidth} ${el.clientHeight}`, same = room === frame.current
      frame.current = room
      if (!same) { setNarrow(width() < NARROW); fit() }
      kept.current = lies()
      if (!before || drag.current || is.current !== "in" || el.closest("[data-still]")) return
      const m = move()
      if (!same || !now.current.moves.size || less()) { if (m.moving) m.settle(rectOf(b), { ...how(), round: [radius, radius], fly: [] }, settle); return }
      if (Math.abs(before.bottom - before.top - next.bottom + next.top) < 1 && Math.abs(before.right - before.left - next.right + next.left) < 1) return
      grow(before, next)
    })
    o.observe(b); o.observe(el)
    return () => o.disconnect()
  }, [there, home, fit, width])
  const grow = (before: Rect, next: Rect, v = 0, top = false) => { const m = move(); m.shift(before, next, v, top); if (glass) setCalm(false); m.settle(rectOf(box.current!), { ...how(), round: [radius, radius], fly: [] }, settle) }

  // A phone's keyboard covers the lower half: the layer is what is left, and the field you are in stays in sight.
  useEffect(() => {
    const v = window.visualViewport
    if (!there || own || !v) return
    const on = () => {
      const el = layer.current
      if (!el) return
      const less = innerHeight - v.height * v.scale > 80
      el.style.top = less ? `${v.offsetTop}px` : ""; el.style.height = less ? `${v.height}px` : ""
      if (less) requestAnimationFrame(() => { const f = document.activeElement; if (f && el.contains(f) && f.matches(FIELD)) f.scrollIntoView({ block: "nearest" }) })
    }
    on()
    v.addEventListener("resize", on); v.addEventListener("scroll", on)
    return () => { v.removeEventListener("resize", on); v.removeEventListener("scroll", on) }
  }, [there, own])

  const nod = () => { const b = box.current; if (b && !still(b)) b.animate([{ scale: "1" }, { scale: "1.014" }, { scale: "1" }], { duration: 260, easing: "ease-in-out" }) }
  /** Someone wants to leave. While it is at work it stays, with changes it asks, and asking twice takes the asking back. */
  const away = useCallback((pressed?: boolean) => {
    const { busy, asking, props } = now.current
    if (is.current !== "in" || (pressed && performance.now() - since.current < TOO_SOON)) return
    if (busy) return nod()
    if (asking) return setAsking(false)
    if (props.dirty) return setAsking(true)
    props.onClose()
  }, [])

  // ——— The sheet under your finger ———
  const back = (tall: number, off: number) => { const { room, up } = now.current, k = Math.max(0, 1 - off / Math.max(200, tall)); if (veil.current) veil.current.style.opacity = `${k}`; if (now.current.moves.back) (up ?? room)?.step(k) }
  const take = (y: number) => { move().end(1); const b = box.current!; drag.current = { y, tall: b.offsetHeight, at: performance.now(), v: 0, off: 0, last: y } }
  const pull = (y: number) => {
    const d = drag.current, b = box.current!, el = layer.current!
    if (!d) return
    const t = performance.now(), all = tallest(el), scroll = b.querySelector<HTMLElement>("[data-slot=scroll]:not([data-gone])"), whole = scroll ? b.offsetHeight - scroll.clientHeight + (scroll.firstElementChild as HTMLElement).offsetHeight : b.offsetHeight
    const most = Math.min(all, whole), least = two.current ? Math.min(most, Math.round(all * 0.56)) : Math.min(d.tall, most), want = d.tall - (y - d.y)
    d.v = 0.7 * ((y - d.last) / Math.max(1, t - d.at)) + 0.3 * d.v
    d.at = t; d.last = y
    b.style.height = `${Math.max(least, Math.min(most, want))}px`
    // Past its top it gives a little. Below its lowest it comes along, and the page comes forward.
    d.off = want > most ? -Math.sqrt(want - most) * 1.6 : want < least ? least - want : 0
    b.style.translate = `0 ${d.off}px`
    back(least, Math.max(0, d.off))
  }
  const letGo = () => {
    const d = drag.current, b = box.current!
    if (!d) return
    drag.current = null
    const quick = performance.now() - d.at < 80 ? d.v : 0, l = lies(), was = { ...l, top: l.top + d.off, bottom: l.bottom + d.off }, tall = b.offsetHeight
    const shut = d.off > 0 && (d.off + quick * 180 > tall * 0.4 || quick > 0.55)
    if (two.current && !shut) {
      const all = tallest(layer.current!), half = all * 0.56, goal = tall - quick * 180
      rest.current = goal > (half + Math.min(all, b.scrollHeight)) / 2 || (quick < -0.4) ? "full" : "half"
    }
    const end = () => {
      if (is.current !== "in") return
      b.style.translate = ""; fit(); if (!two.current) b.style.height = ""
      kept.current = lies(); back(1, 0)
      // It carries on as fast as the finger was.
      if (now.current.moves.size && !still(b)) grow(was, kept.current, quick * 1000, d.off <= 0)
    }
    if (!shut) return end()
    flung.current = Math.max(0, quick * 1000)
    away()
    // It was asked something first, so it comes back up.
    setTimeout(() => { if (is.current === "in") end() })
  }
  const flip = useCallback(() => { if (!two.current) return; rest.current = rest.current === "half" ? "full" : "half"; fit() }, [fit])
  const hands = useRef({ take, pull, letGo }); useLayoutEffect(() => { hands.current = { take, pull, letGo } })
  useEffect(() => {
    const b = box.current
    if (!there || !sheet || !b) return
    let from: { x: number; y: number; mine: boolean | null; scroll: HTMLElement | null; head: boolean } | null = null
    const on = (e: TouchEvent) => { const t = e.target as Element; if (e.touches.length > 1 || t.closest("[data-dialog]") !== layer.current || t.closest("input[type=range], [data-keeps-touch]")) { from = null; return } from = { x: e.touches[0].clientX, y: e.touches[0].clientY, mine: null, scroll: t.closest("[data-slot=scroll]"), head: !!t.closest("[data-slot=head]") } }
    const go = (e: TouchEvent) => {
      if (!from || is.current !== "in") return
      const { clientX: x, clientY: y } = e.touches[0], dy = y - from.y
      if (from.mine === null) {
        if (Math.hypot(x - from.x, dy) < 6) return
        // Sideways is not for it. Up makes a low sheet taller. Down is for the list, until the list is at its start.
        from.mine = Math.abs(dy) > Math.abs(x - from.x) && (from.head || (dy > 0 ? (from.scroll?.scrollTop ?? 0) <= 0 : two.current && rest.current === "half"))
        if (from.mine) hands.current.take(y)
      }
      if (from.mine) { e.preventDefault(); hands.current.pull(y) }
    }
    const off = () => { if (from?.mine) hands.current.letGo(); from = null }
    b.addEventListener("touchstart", on, { passive: true }); b.addEventListener("touchmove", go, { passive: false }); b.addEventListener("touchend", off); b.addEventListener("touchcancel", off)
    // Someone is about to write, so there should be room.
    const write = (e: FocusEvent) => { if (two.current && rest.current === "half" && (e.target as Element).matches(FIELD) && matchMedia("(pointer: coarse)").matches) { rest.current = "full"; fit() } }
    b.addEventListener("focusin", write)
    return () => { b.removeEventListener("touchstart", on); b.removeEventListener("touchmove", go); b.removeEventListener("touchend", off); b.removeEventListener("touchcancel", off); b.removeEventListener("focusin", write) }
  }, [there, sheet, home, fit])
  const mouse = (e: PointerEvent) => {
    if (!sheet || e.pointerType === "touch" || e.button || !(e.target as Element).closest("[data-slot=head]") || (e.target as Element).closest("[data-dialog]") !== layer.current || (e.target as Element).closest("button:not([data-slot=grip]), input")) return
    const y0 = e.clientY; let on = false
    const go = (m: globalThis.PointerEvent) => { if (!on) { if (Math.abs(m.clientY - y0) < 4) return; on = true; hands.current.take(y0) } hands.current.pull(m.clientY) }
    const off = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", off); removeEventListener("pointercancel", off); if (on) { hands.current.letGo(); const eat = (c: Event) => { c.stopPropagation(); c.preventDefault() }; addEventListener("click", eat, { capture: true, once: true }); setTimeout(() => removeEventListener("click", eat, true)) } }
    addEventListener("pointermove", go); addEventListener("pointerup", off); addEventListener("pointercancel", off)
  }

  const bend = useGlass(face, glass && calm && there, { rim: 26, by: 26, blur: 11, split: 0.14 }, `${finish}${size}${narrow}`)
  const blur: CSSProperties = material === "solid" ? {} : bend.bends ? bend.style : { backdropFilter: `blur(${glass ? 11 : 22}px) saturate(1.5)`, WebkitBackdropFilter: `blur(${glass ? 11 : 22}px) saturate(1.5)` }
  const made = surface(material, finish, clear, false), press = moves.press ? undefined : STILL
  const stay = useCallback(() => setAsking(false), []), drop = useCallback(() => { setAsking(false); now.current.props.onClose() }, [])
  const ctx: Inside = { finish, icons, motion: moves, material, narrow, title: `${id}t`, says: `${id}s`, leave: () => away(), finished: drop, busy, setBusy, did, setDid, going, setGoing, trouble, setTrouble, asking, stay, drop, changed: typeof dirty === "string" ? dirty : undefined, sheet, taller, flip, flat: false, fit }
  const upper = useMemo<Behind>(() => ({
    hold(on) { if (now.current.own && layer.current) layer.current.inert = on },
    step(k) {
      const b = box.current
      if (!b) return
      b.style.transform = k ? `translateY(${(-14 * k).toFixed(2)}px) scale(${1 - 0.05 * k})` : ""
      if (shade.current) shade.current.style.opacity = `${k}`
    },
    place(r, k) {
      const b = box.current
      if (!b || !k) return r
      const t = b.style.transform
      b.style.transform = ""
      const o = rectOf(b), x = (o.left + o.right) / 2, s = 1 - 0.05 * k, y = (v: number) => o.top + (v - o.top) * s - 14 * k
      b.style.transform = t
      return { left: x + (r.left - x) * s, right: x + (r.right - x) * s, top: y(r.top), bottom: y(r.bottom) }
    },
    flat(f) {
      const b = box.current, t = b?.style.transform
      if (!b || !t) return f()
      b.style.transform = ""
      const out = f()
      b.style.transform = t
      return out
    },
  }), [])

  if (!there || (own && !home)) return null
  const wide = narrow ? "w-full" : place === "side" ? { small: "w-[340px]", medium: "w-[400px]", large: "w-[560px]" }[size] : place === "bottom" ? "w-[min(560px,100%)]" : { small: "w-[400px]", medium: "w-[480px]", large: "w-[720px]" }[size]
  // In a room of its own the page around it is not held, so a list at its end lets the page go on.
  const drawn = (
    <dialog ref={layer} data-dialog={sheet ? "sheet" : place} data-material={material} role={asks ? "alertdialog" : undefined} aria-modal={own || undefined} aria-label={label} aria-labelledby={label ? undefined : ctx.title} aria-describedby={ctx.says}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); away() } }}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); away() }} onClose={(e) => { if (e.target === e.currentTarget && is.current === "in") onClose() }}
      onPointerDown={(e) => { outside.current = e.target === layer.current || e.target === veil.current }} onClick={(e) => { if (outside.current && (e.target === layer.current || e.target === veil.current)) away(true); outside.current = false }}
      style={{ ...vars(finish), ...(material === "solid" ? {} : SEEN) }}
      className={`${own ? "absolute [&_.hold-scroll]:overscroll-auto" : "fixed"} inset-0 m-0 h-full max-h-none w-full max-w-none grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-clip border-0 bg-transparent text-start text-sm text-ink outline-none backdrop:bg-transparent open:grid [&:popover-open]:grid ${sheet ? "items-end justify-items-center p-2 pb-[max(8px,env(safe-area-inset-bottom))]" : place === "side" ? "justify-items-end p-3" : "place-items-center p-6"}`}>
      {!up && <div ref={veil} data-slot="veil" className={`absolute inset-0 ${VEIL}`} />}
      <div ref={box} data-slot="box" tabIndex={-1} onPointerDown={mouse} style={{ transformOrigin: "50% 0" }} className={`relative flex max-h-full max-w-full flex-col outline-none ${wide} ${!sheet && place === "side" ? "h-full" : ""}`}>
        <div ref={shadow} aria-hidden className="pointer-events-none absolute inset-0"><svg className="absolute inset-0 size-full overflow-visible fill-[light-dark(rgb(20_14_8/.27),rgb(0_0_0/.7))] blur-[17px]" style={{ opacity: 0 }}><path /></svg></div>
        <div ref={face} data-slot="surface" style={{ ...made.style, ...blur, borderRadius: radius }} className={`absolute inset-0 ${made.className}`}><div ref={skin} className="absolute inset-0 rounded-[inherit] opacity-0" /></div>
        <div ref={edge} aria-hidden style={{ ...made.edge.style, borderRadius: radius }} className={`pointer-events-none absolute inset-0 ${made.edge.className}`} />
        {bend.filter}
        <div ref={inside} data-slot="inside" style={{ borderRadius: radius }} className="relative flex min-h-0 flex-auto flex-col overflow-clip">
          <div ref={words} className="flex min-h-0 flex-auto flex-col"><InsideContext value={ctx}><LookContext value={{ finish, icons, motion: press, size: narrow ? "large" : undefined }}><UpContext value={upper}>{children}</UpContext></LookContext></InsideContext></div>
        </div>
        <div ref={air} data-slot="air" aria-hidden className="pointer-events-none absolute inset-0" />
        <div ref={light} aria-hidden className="pointer-events-none absolute inset-0 [--bend-dark:light-dark(rgb(60_44_26/.3),rgb(0_0_0/.6))] [--bend-lit:light-dark(rgb(255_255_255/.5),rgb(255_250_240/.13))]"><div className="absolute top-0 left-0 size-[100px] origin-top-left opacity-0" /></div>
        <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible fill-none stroke-[light-dark(rgb(30_24_16/.16),rgb(255_250_240/.16))]" style={{ opacity: 0 }}><path ref={line} data-slot="line" strokeWidth="1" /></svg>
        <div ref={shade} aria-hidden data-slot="shade" style={{ borderRadius: radius, opacity: 0 }} className={`pointer-events-none absolute inset-0 ${SHADE}`} />
      </div>
    </dialog>
  )
  return own ? createPortal(drawn, home!) : drawn
}

/** The same surface without the layer: a question in an answer, or a form on a page. Nothing steps back for it. */
export function DialogCard({ finish = "compact", icons, motion, material = "solid", clear = 0.25, className = "", children, ...rest }: Look & { className?: string; children: ReactNode; "data-part"?: string }) {
  const id = useId(), moves = { ...ALL, ...motion }, set = setOf(icons), face = useRef<HTMLDivElement>(null), glass = material === "glass", bend = useGlass(face, glass, { rim: 26, by: 26, blur: 11, split: 0.14 }, finish)
  const [busy, setBusy] = useState(false), [going, setGoing] = useState(0), [trouble, setTrouble] = useState<string | null>(null), no = () => {}, radius = taste.finishes[finish].radius, made = surface(material, finish, clear, material === "solid")
  const blur = material === "solid" ? {} : bend.bends ? bend.style : { backdropFilter: `blur(${glass ? 11 : 22}px) saturate(1.5)` }
  const ctx: Inside = { finish, icons: set, motion: moves, material, narrow: false, title: `${id}t`, says: `${id}s`, leave: no, finished: no, busy, setBusy, did: false, setDid: no, going, setGoing, trouble, setTrouble, asking: false, stay: no, drop: no, sheet: false, taller: null, flip: no, flat: true, fit: no }
  return (
    <section data-dialog-card data-part={rest["data-part"]} role="group" aria-labelledby={ctx.title} style={{ ...vars(finish), ...(material === "solid" ? {} : SEEN), borderRadius: radius }} className={`relative isolate w-full text-start text-sm text-ink ${className}`}>
      <div ref={face} data-slot="surface" style={{ ...made.style, ...blur, borderRadius: radius }} className={`absolute inset-0 -z-10 ${made.className}`} /><div aria-hidden style={{ ...made.edge.style, borderRadius: radius }} className={`pointer-events-none absolute inset-0 -z-10 ${made.edge.className}`} />{bend.filter}
      <InsideContext value={ctx}><LookContext value={{ finish, icons: set, motion: moves.press ? undefined : STILL }}>{children}</LookContext></InsideContext>
    </section>
  )
}
