"use client"

import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react"

/** For how long a press still counts as the one before it. */
const TWICE = 450
type Press = { x: number; y: number; t: number; on: Element | null }
/** Whatever takes a press by itself. */
const PRESSED = "button, a, [role=button]"

/**
 * A button that is pressed is often gone a moment later: "Send" with the press, "Stop" with the end, a row with its second try.
 * So the keyboard goes on to what stands nearest, which `next` finds, and never back to the top of the page.
 * And a second press at the same spot, or a key that is still held, doesn't hit what has come in its place.
 */
export function useKeep(next: (gone: HTMLElement) => HTMLElement | null | undefined) {
  const at = useRef<HTMLElement | null>(null), last = useRef<Press>({ x: 0, y: 0, t: -1e9, on: null }), stray = useRef(false), given = useRef<{ to: Element; t: number } | null>(null)
  useLayoutEffect(() => {
    const el = at.current
    if (!el || (el.isConnected && !el.closest("[inert]"))) return
    at.current = null
    const now = document.activeElement
    const to = !now || now === document.body || now === el ? next(el) : null
    if (!to) return
    to.focus({ preventScroll: true })
    given.current = { to, t: performance.now() }
  })
  return {
    onFocus: (e: FocusEvent<HTMLElement>) => { at.current = e.target; given.current = null },
    // Another window doesn't take the keyboard away from here.
    onBlur: (e: FocusEvent<HTMLElement>) => { if (e.relatedTarget || document.activeElement !== e.target) at.current = null },
    onPointerDownCapture: (e: PointerEvent) => {
      const on = (e.target as Element).closest(PRESSED), l = last.current
      stray.current = !!l.on && on !== l.on && e.timeStamp - l.t < TWICE && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 24
      last.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, on: stray.current ? l.on : on }
    },
    onClickCapture: (e: MouseEvent) => { if (stray.current && e.detail) { e.preventDefault(); e.stopPropagation() } stray.current = false },
    onKeyDownCapture: (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || !(e.target as Element).closest(PRESSED)) return
      const g = given.current
      if (e.repeat || (g?.to === e.target && performance.now() - g.t < TWICE)) e.preventDefault()
    },
  }
}
