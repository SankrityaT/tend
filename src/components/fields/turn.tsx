"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { calm, halt, run, Spring } from "./clock"

/** How far round a digit is, seen from the front of its wheel. */
const face = (el: HTMLElement, off: number) => { const a = off * 1.05; el.style.transform = `translateY(${(Math.sin(a) * 0.86).toFixed(3)}em) scaleY(${Math.max(0, Math.cos(a)).toFixed(3)})`; el.style.opacity = Math.max(0, 1 - Math.abs(off) * 1.12).toFixed(2) }

/**
 * Digits on wheels, one for each place. The last one goes first, and as it comes past nine it takes the next one along.
 * It lies over a number while it changes, and is gone when it stands still: what you type and copy is the real thing.
 */
export function useWheels(over: RefObject<HTMLElement | null>, moves: boolean) {
  const [on, setOn] = useState(false), all = useRef<Spring[]>([]), text = useRef("")
  const paint = useCallback(() => {
    const cells = over.current?.querySelectorAll<HTMLElement>("[data-place]")
    cells?.forEach((cell) => {
      const n = +cell.dataset.place!, s = all.current[n]
      if (!s) return
      const low = Math.floor(s.x), part = s.x - low, say = (k: number) => (k < 0 || (k === 0 && n > 0) ? "" : `${k % 10}`), [a, b] = cell.children as unknown as HTMLElement[]
      const put = (el: HTMLElement, t: string) => { if (el.textContent !== t) el.textContent = t }
      put(a, say(low)); put(b, say(low + 1))
      // A place that comes or goes takes its room with it, so 10 becomes 9 and never a lone 0.
      if (n > 0) { const w = `${Math.max(0, Math.min(1, s.x)).toFixed(2)}ch`; if (cell.style.width !== w) { cell.style.width = w; const before = cell.nextElementSibling as HTMLElement | null; if (before && !before.dataset.place) before.style.opacity = `${Math.min(1, s.x)}` } }
      face(a, -part); face(b, 1 - part)
    })
  }, [over])
  const step = useCallback((dt: number) => {
    let more = false
    for (const s of all.current) if (s.step(dt, 0.004)) more = true
    paint()
    if (!more) setOn(false)
    return more
  }, [paint])
  useEffect(() => () => halt(step), [step])
  /** From one whole number to another, whatever stands between its digits. */
  const turn = useCallback((from: number, to: number, was: string, shown: string, kick = 0) => {
    if (!moves || calm()) return
    text.current = was.length > shown.length ? was : shown
    const a = Math.abs(from), b = Math.abs(to), places = Math.max(`${a}`.length, `${b}`.length)
    for (let n = 0; n < places; n++) {
      const goal = Math.floor(b / 10 ** n), s = (all.current[n] ??= new Spring(Math.floor(a / 10 ** n), 420 - Math.min(n, 3) * 70, 34 - Math.min(n, 3) * 4))
      if (Math.abs(s.x - Math.floor(a / 10 ** n)) > 12 || !on) s.put(Math.floor(a / 10 ** n))
      s.to = goal
      // A long way is not turned through digit by digit.
      if (Math.abs(goal - s.x) > 9) s.x = goal - Math.sign(goal - s.x) * (Math.abs(goal - s.x) % 10 || 10)
      if (n === 0 && kick) s.v += kick
    }
    all.current.length = places
    setOn(true); run(step)
  }, [moves, on, step])
  useLayoutEffect(() => { if (on) paint() })
  const drawn = () => { const shown = text.current; let place = [...shown].filter((c) => /\d/.test(c)).length; return [...shown].map((c, i) => (/\d/.test(c) ? <span key={i} data-place={--place} className="relative inline-block h-[1lh] w-[1ch]"><span className="absolute inset-0 text-center" /><span className="absolute inset-0 text-center" /><span className="invisible">0</span></span> : <span key={i} className="whitespace-pre">{c}</span>)) }
  return { on, turn, drawn }
}
