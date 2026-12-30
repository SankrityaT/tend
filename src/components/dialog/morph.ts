import type { Fly } from "./lift"

/** Everything about getting from the thing that was pressed to a dialog, and back. */
export type Rect = { left: number; top: number; right: number; bottom: number }

/** Someone asked for less movement. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches
export const still = (el: Element) => calm() || !!el.closest("[data-still]")
export const rectOf = (el: Element): Rect => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom } }
export const by = (r: Rect, x: number, y: number): Rect => ({ left: r.left + x, right: r.right + x, top: r.top + y, bottom: r.bottom + y })
let last: { el: HTMLElement; at: number } | null = null, listening = false
/** Remembers what was pressed last, so a dialog knows where it comes from without being told. */
export function listen() {
  if (listening) return
  listening = true
  document.addEventListener("click", (e) => { const el = (e.target as Element).closest?.<HTMLElement>("button, a, summary, [role=button]"); if (el) last = { el, at: performance.now() } }, true)
}
export const pressed = () => {
  if (last && performance.now() - last.at < 2000 && last.el.isConnected) return last.el
  // Picked from a menu that is gone by now: then it is the button that opened the menu, which has the keyboard again.
  const a = document.activeElement
  return a instanceof HTMLElement && a.matches("button, a, summary, [role=button]") ? a : null
}

/** The surface of what was pressed: its colour and its corner. In a button that is a drawing inside it. */
export function skinOf(el: Element) {
  const r = el.getBoundingClientRect()
  let round = ""
  for (const x of [el, ...[...el.querySelectorAll("*")].slice(0, 6)]) {
    const b = x.getBoundingClientRect(), s = getComputedStyle(x)
    if (Math.abs(b.width - r.width) > 3 || Math.abs(b.height - r.height) > 3) continue
    if (parseFloat(s.borderTopLeftRadius)) round = s.borderTopLeftRadius
    if (!/^(transparent|rgba\(0, 0, 0, 0\)|.* \/ 0\))$/.test(s.backgroundColor)) return { fill: s.backgroundColor, round: Math.min(parseFloat(s.borderTopLeftRadius) || 0, b.height / 2) }
  }
  return { fill: "transparent", round: Math.min(parseFloat(round) || 0, r.height / 2) }
}

/** A picture of what was pressed, to fade out on the way. It can't be pressed, found or read out. */
export function copyOf(el: Element, bare: boolean) {
  const c = el.cloneNode(true) as HTMLElement, was = el.getBoundingClientRect()
  for (const x of [c, ...c.querySelectorAll<HTMLElement>("*")]) { for (const a of [...x.attributes]) if (a.name === "id" || a.name === "name" || a.name.startsWith("aria-") || a.name === "role" || (a.name.startsWith("data-") && !["data-carry", "data-now"].includes(a.name))) x.removeAttribute(a.name) }
  c.inert = true
  c.ariaHidden = "true"
  // Where the seat itself is that picture, the picture flies and nothing else is left to show.
  const all = bare && c.dataset.carry !== undefined
  if (bare) c.querySelectorAll<HTMLElement>("[data-carry]").forEach((x) => (x.style.visibility = "hidden"))
  c.style.cssText += `;position:absolute;margin:0;left:0;top:0;width:${was.width}px;height:${was.height}px;pointer-events:none;background:none;box-shadow:none;transition:none;visibility:${all ? "hidden" : "visible"}`
  const face = c.firstElementChild as HTMLElement | null
  if (face?.dataset && c.children.length === 1) face.style.cssText += ";background:none;box-shadow:none"
  return c
}

/** What both have, such as a cover, goes from its place in one to its place in the other, and turns from one into the other. */
export function pictures(inside: HTMLElement, there: Element, home: Rect): Fly[] {
  const out: Fly[] = [], view = inside.getBoundingClientRect(), layer = inside.closest("[data-dialog]"), own = [...inside.querySelectorAll<HTMLElement>("[data-carry]")].filter((x) => x.closest("[data-dialog]") === layer)
  for (const mine of own) {
    const theirs = there.matches(`[data-carry="${mine.dataset.carry}"]`) ? there as HTMLElement : there.querySelector<HTMLElement>(`[data-carry="${mine.dataset.carry}"]`), r = rectOf(mine)
    // Scrolled out of sight, there is nothing to carry.
    if (!theirs || r.right === r.left || r.bottom < view.top + (r.bottom - r.top) / 2 || r.top > Math.max(view.bottom, home.bottom) - (r.bottom - r.top) / 2) continue
    // Both are laid out as tall as the taller one, so the same picture lies on itself while one turns into the other.
    const from = rectOf(theirs), tall = Math.max((from.bottom - from.top) / (from.right - from.left || 1), (r.bottom - r.top) / (r.right - r.left)), twin = (el: HTMLElement, at: Rect) => { const c = el.cloneNode(true) as HTMLElement; c.removeAttribute("data-carry"); c.style.cssText += `;position:absolute;left:0;top:0;margin:0;max-width:none;max-height:none;aspect-ratio:auto;visibility:visible;border-radius:0;transform-origin:0 0;width:${at.right - at.left}px;height:${(at.right - at.left) * tall}px`; return c }, round = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
    out.push({ own: mine, theirs: twin(theirs, from), mine: twin(mine, r), from, to: r, tall, rounds: [round(theirs), round(mine)] })
    mine.style.visibility = "hidden"
  }
  return out
}
