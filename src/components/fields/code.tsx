"use client"

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useAnswer } from "./answer"
import { calm } from "./clock"
import { rem } from "@/components/buttons/look"
import { Edge, Frame, useFieldLook, useOwnId, type Seen } from "./look"
import type { CodeProps } from "./types"

/** One box. A digit drops into it, its floor gives under it, and it comes out the way it went in. */
function Cell({ v, sign, lit, wrong, wait, hum }: { v: Seen; sign: string; lit: boolean; wrong: boolean; /** When several come at once, each waits its turn. */ wait: number; /** Goes up when the whole is there. */ hum: number }) {
  const box = useRef<HTMLSpanElement>(null), mark = useRef<HTMLSpanElement>(null), was = useRef(sign), give = useRef<((px?: number) => void) | null>(null)
  useLayoutEffect(() => {
    const before = was.current, el = mark.current!
    was.current = sign
    if (before === sign || !v.motion.weight || calm()) return
    if (before && !sign) {
      const g = document.createElement("span")
      g.textContent = before; g.ariaHidden = "true"; g.className = "pointer-events-none absolute inset-0 grid place-items-center"
      box.current!.append(g)
      g.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(12%) scale(1.06,.9)", opacity: 1, offset: 0.25 }, { transform: "translateY(-70%) scale(.94,1.08)", opacity: 0 }], { duration: 170, easing: "ease-in" }).onfinish = () => g.remove()
      return
    }
    const t = setTimeout(() => give.current?.(2.6), wait + 120)
    el.animate([{ transform: "translateY(-85%) scale(.94,1.1)", opacity: 0, easing: "cubic-bezier(.5,0,.9,.6)" }, { transform: "translateY(5%) scale(1.1,.86)", opacity: 1, offset: 0.52, easing: "ease-out" }, { transform: "translateY(-3%) scale(.98,1.03)", offset: 0.76 }, { transform: "none" }], { duration: 250, delay: wait, fill: "backwards" })
    return () => clearTimeout(t)
  }, [sign, wait, v.motion.weight])
  useLayoutEffect(() => { if (hum) { const t = setTimeout(() => give.current?.(-2.2), hum); return () => clearTimeout(t) } }, [hum])
  return (
    <span ref={box} data-slot="cell" style={{ height: rem(v.height), ...v.corners() }} className={`relative isolate grid min-w-0 place-items-center font-medium tabular-nums ${v.finish === "outline" ? "" : "bg-well"}`}>
      <Edge box={box} v={v} wrong={wrong} lit={lit} pluck={give} />
      <span ref={mark} className="leading-none">{sign}</span>
      {lit && !sign && <span aria-hidden className="absolute h-4 w-[1.5px] bg-ink [animation:caret_1.1s_steps(1)_infinite] motion-reduce:animate-none" />}
    </span>
  )
}

/** A code from a message, one sign to a box. Really it is one field, so pasting, autofill and a screen reader find what they expect. */
export function CodeField(props: CodeProps) {
  const { label, help, required, optional, off, end, className, length = 6, letters, onDone } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), el = useRef<HTMLInputElement>(null), cells = useRef<HTMLSpanElement>(null), [at, setAt] = useState<number | null>(null), [hum, setHum] = useState(0), [batch, setBatch] = useState(0)
  const a = useAnswer<string>({ ...props, id, secret: true, start: "", empty: (s) => !s, root, own: (s) => (s.length < length ? `${length - s.length} more to go` : null) })
  const keep = (s: string) => (letters ? s.toUpperCase().replace(/[^A-Z0-9]/g, "") : s.replace(/\D/g, "")).slice(0, length), last = Math.min(a.value.length, length - 1)
  /** The box you are in is picked whole, so what you type takes its place. */
  const seat = useCallback((n: number) => { const i = el.current; if (!i) return; const s = Math.max(0, Math.min(n, i.value.length, length - 1)); i.setSelectionRange(s, Math.min(s + 1, i.value.length)); setAt(s) }, [length])
  const put = (raw: string, i: HTMLInputElement) => {
    const next = keep(raw), was = a.value, caret = keep(raw.slice(0, i.selectionStart ?? raw.length)).length
    let same = 0
    while (same < next.length && next[same] === was[same]) same++
    setBatch(same)
    a.put(next)
    requestAnimationFrame(() => { if (document.activeElement === i) seat(caret) })
    if (next.length === length && next !== was) { setHum(next.length - was.length > 1 ? (next.length - same) * 45 + 200 : 180); onDone?.(next) } else setHum(0)
  }
  return (
    <Frame v={v} id={id} root={root} label={label} optional={optional} help={help} says={a.says} off={off} fine={a.fine} end={end} className={className} data-part={props["data-part"]}>
      <span data-slot="code" className="relative block w-full" style={{ maxWidth: rem(length * v.height + (length - 1) * 6) }} dir="ltr">
        <span ref={cells} aria-hidden className={`grid gap-1.5 ${v.size === "large" ? "text-lg" : "text-base"}`} style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
          {Array.from({ length }, (_, i) => <Cell key={i} v={v} sign={a.value[i] ?? ""} lit={at === i} wrong={!!a.says && i >= (a.value.length < length ? a.value.length : 0)} wait={Math.max(0, i - batch) * 45} hum={hum && hum + i * 45} />)}
        </span>
        <input ref={(e) => { el.current = e; a.native(e) }} id={id} name={props.name} value={a.value} required={required} readOnly={!!off} inputMode={letters ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} aria-invalid={!!a.says || undefined} aria-describedby={`${id}says`}
          onChange={(e) => put(e.target.value, e.target)}
          onPaste={(e) => { const s = keep(e.clipboardData.getData("text")); if (!s) return; e.preventDefault(); const i = e.currentTarget, from = s.length >= length ? 0 : i.selectionStart ?? 0, next = (a.value.slice(0, from) + s + a.value.slice(from + s.length)).slice(0, length); i.value = next; i.setSelectionRange(from + s.length, from + s.length); put(next, i) }}
          onKeyDown={(e) => {
            const n = at ?? 0, k = e.key
            if (k === "ArrowLeft" || k === "ArrowRight" || k === "Home" || k === "End") { e.preventDefault(); seat(k === "Home" ? 0 : k === "End" ? last : n + (k === "ArrowRight" ? 1 : -1)) }
            // An empty box takes the one before it, so holding it down empties them all.
            else if (k === "Backspace" && a.value) { e.preventDefault(); const cut = n < a.value.length ? n : n - 1; setBatch(length); setHum(0); a.put(a.value.slice(0, cut) + a.value.slice(cut + 1)); const to = Math.max(0, n < a.value.length && n === cut && cut > 0 ? cut - 1 : cut); requestAnimationFrame(() => seat(to)) }
          }}
          onPointerDown={(e) => { e.preventDefault(); const all = [...cells.current!.children], n = all.findIndex((c) => e.clientX < c.getBoundingClientRect().right + 3); e.currentTarget.focus({ preventScroll: true }); seat(n < 0 ? length - 1 : n) }}
          onFocus={() => requestAnimationFrame(() => seat(at ?? a.value.length))} onBlur={() => { setAt(null); a.leave() }}
          className="absolute -inset-y-1 pointer-coarse:-inset-y-[7px] left-0 w-full cursor-text bg-transparent text-[16px] text-transparent caret-transparent outline-none selection:bg-transparent" />
      </span>
    </Frame>
  )
}
