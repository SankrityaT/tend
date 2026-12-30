"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useAnswer } from "./answer"
import { calm, halt, run, Spring } from "./clock"
import { Edge, Frame, Says, useFieldLook, useOwnId, type Seen } from "./look"
import { Pen } from "./pen"
import { FOCUS, HIT, ROW, SIDE, Words } from "./row"
import type { CheckProps, ChecksProps, Choice, RadiosProps } from "./types"

/** A square that is written in. The tick is too big for it, as it is on paper. */
function Square({ v, id, on, some, wrong, off, wait, name, value, says, tell, put, leave, required }: { v: Seen; id: string; on: boolean; some?: boolean; wrong?: boolean; off?: string | false; wait?: number; name?: string; value?: string; says?: string; tell?: (el: HTMLInputElement | null) => void; put: (on: boolean) => void; leave?: () => void; required?: boolean }) {
  const box = useRef<HTMLSpanElement>(null), el = useRef<HTMLInputElement | null>(null), side = SIDE[v.size], [down, setDown] = useState(false), half = !!some && !on
  useEffect(() => { if (el.current) el.current.indeterminate = half }, [half])
  return (
    <span className="relative shrink-0" style={{ width: side, height: side }}>
      <input ref={(e) => { el.current = e; tell?.(e) }} id={id} type="checkbox" name={name} value={value ?? "on"} checked={on} required={required} aria-disabled={off ? true : undefined} aria-invalid={wrong || undefined} aria-describedby={says} className={HIT}
        onChange={(e) => { if (!off) put(e.target.checked) }} onBlur={() => { setDown(false); leave?.() }} onPointerDown={() => setDown(!off)} onPointerUp={() => setDown(false)} onPointerLeave={() => setDown(false)} onPointerCancel={() => setDown(false)} />
      <span ref={box} aria-hidden data-slot="square" className={`relative block size-full ${FOCUS} ${v.finish === "outline" ? "" : "bg-well"} ${off ? "opacity-45" : ""}`} style={{ borderRadius: v.shape === "pill" ? 7 : v.shape === "block" ? 4 : 6 }}>
        <Edge box={box} v={v} wrong={wrong} line="inset-ring-ink/45" hover="transition-[box-shadow] duration-150 group-hover/row:inset-ring-ink/75" />
        <span className={`absolute inset-0 rounded-[inherit] inset-ring-[1.5px] inset-ring-ink [[data-loose]>&]:hidden ${on || half ? "" : "hidden"}`} />
        <Pen className="absolute inset-0" size={side} moves={v.motion.write} shape={on ? "tick" : half ? "dash" : null} touch={down && !on && !half && "tick"} wait={wait} />
      </span>
    </span>
  )
}

/** Yes or no, written with a pen. */
export function Checkbox(props: CheckProps) {
  const { label, note, help, required, off, some, className } = props, v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null)
  const a = useAnswer<boolean>({ ...props, missing: props.missing ?? "This needs a tick", id, start: false, empty: (on) => !on, root }), speaks = !!(required || help || props.check || props.error !== undefined)
  return (
    <div ref={root} data-field data-wrong={a.says ? "" : undefined} data-part={props["data-part"]} className={`relative min-w-0 text-start ${className ?? ""}`}>
      <div className={`${ROW} gap-2.5 py-1.5`}><Square v={v} id={id} on={a.value} some={some} wrong={!!a.says} off={off} name={props.name} required={required} says={`${id}says`} tell={a.native} put={a.put} leave={a.leave} /><Words v={v} id={id} name={label} note={note} off={off} end={props.end} /></div>
      <Says v={v} id={id} says={a.says} words={help} tight={!speaks} />
    </div>
  )
}

/** Several, each ticked by itself, and one on top for all of them: a dash when it is only some. */
export function Checks(props: ChecksProps) {
  const { label, options, all, help, optional, off, end, className } = props, v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), [wave, setWave] = useState(false)
  const a = useAnswer<string[]>({ ...props, missing: props.missing ?? "Tick at least one", id, start: [], empty: (x) => !x.length, root }), can = options.filter((o) => !o.off), n = can.filter((o) => a.value.includes(o.id)).length
  const put = (ids: string[], many = false) => { setWave(many); a.put(options.filter((o) => ids.includes(o.id)).map((o) => o.id)) }
  return (
    <Frame v={v} id={id} root={root} many label={label} optional={optional} help={help} says={a.says} off={off} fine={a.fine} end={end} className={className} data-part={props["data-part"]}>
      <div role="group" aria-labelledby={`${id}label`} aria-describedby={`${id}says`} className="grid gap-0.5" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) a.leave() }}>
        {all && <div className={`${ROW} gap-2.5 py-1.5`}><Square v={v} id={`${id}all`} on={n === can.length} some={n > 0} off={off} put={() => put(n === can.length ? a.value.filter((x) => !can.some((o) => o.id === x)) : [...a.value, ...can.map((o) => o.id)], true)} /><Words v={v} id={`${id}all`} name={all} off={off && undefined} /></div>}
        {options.map((o, i) => (
          <div key={o.id} className={`${ROW} gap-2.5 py-1.5`} style={all ? { marginInlineStart: SIDE[v.size] + 10 } : undefined}>
            <Square v={v} id={`${id}o${i}`} on={a.value.includes(o.id)} off={off || o.off} wrong={!!a.says} wait={wave ? 40 + i * 45 : 0} name={props.name} value={o.id} tell={i ? undefined : a.native} put={(on) => put(on ? [...a.value, o.id] : a.value.filter((x) => x !== o.id))} />
            <Side v={v} pick={o} /><Words v={v} id={`${id}o${i}`} name={o.name} note={o.note} off={!off && o.off} end={o.end} />
          </div>
        ))}
      </div>
    </Frame>
  )
}
const Side = ({ v, pick }: { v: Seen; pick: Choice }) => { const Icon = pick.icon && v.set[pick.icon]; return pick.mark || Icon ? <span className="grid h-5 shrink-0 place-items-center">{pick.mark ?? (Icon && <span className="text-soft"><Icon size={v.icon} /></span>)}</span> : null }

/** Two dots of the same ink and what is still between them. */
const rubber = (x1: number, y1: number, r1: number, x2: number, y2: number, r2: number, neck: number) => {
  const d = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / d, ny = (x2 - x1) / d, mx = (x1 + x2) / 2, my = (y1 + y2) / 2, f = (n: number) => n.toFixed(2)
  if (d < 0.5) return `M${f(x2 - r2)} ${f(y2)}a${r2} ${r2} 0 1 0 ${2 * r2} 0a${r2} ${r2} 0 1 0 ${-2 * r2} 0Z`
  return `M${f(x1 + nx * r1)} ${f(y1 + ny * r1)}Q${f(mx + nx * neck)} ${f(my + ny * neck)} ${f(x2 + nx * r2)} ${f(y2 + ny * r2)}A${f(r2)} ${f(r2)} 0 0 0 ${f(x2 - nx * r2)} ${f(y2 - ny * r2)}Q${f(mx - nx * neck)} ${f(my - ny * neck)} ${f(x1 - nx * r1)} ${f(y1 - ny * r1)}A${f(r1)} ${f(r1)} 0 0 0 ${f(x1 + nx * r1)} ${f(y1 + ny * r1)}Z`
}

/** One of a few. There is one dot, and it is pulled from ring to ring like rubber. */
export function Radios(props: RadiosProps) {
  const { label, options, help, required, optional, off, end, across, className } = props, v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), blob = useRef<SVGPathElement>(null), side = SIDE[v.size], R = Math.round(side * 0.23)
  const a = useAnswer<string | null>({ ...props, missing: props.missing ?? "Pick one", value: props.value, id, start: null, empty: (x) => x === null, root })
  const s = useRef({ hx: new Spring(0, 950, 44), hy: new Spring(0, 950, 44), tx: new Spring(0, 420, 34), ty: new Spring(0, 420, 34), r: new Spring(1, 900, 30) }), was = useRef(a.value)
  const step = useCallback((dt: number) => {
    const { hx, hy, tx, ty, r } = s.current, on = [hx, hy, tx, ty].map((x) => x.step(dt, 0.05)).some(Boolean), grows = r.step(dt, 0.01), d = Math.hypot(hx.x - tx.x, hy.x - ty.x), thin = 1 - 0.3 * Math.min(1, d / 44)
    if (!on && !grows) { delete list.current?.dataset.pulling; blob.current?.setAttribute("d", ""); return false }
    blob.current?.setAttribute("d", rubber(tx.x, ty.x, Math.max(0.2, R * thin * r.x), hx.x, hy.x, Math.max(0.2, R * (0.94 + 0.06 * thin) * r.x), Math.max(0.5, R * r.x * (1 - d / 34))))
    return true
  }, [R])
  useLayoutEffect(() => {
    const from = was.current, to = a.value
    if (from === to) return
    was.current = to
    const l = list.current!, at = (x: string | null) => { const ring = x === null ? null : l.querySelector(`[data-dot="${CSS.escape(x)}"]`); if (!ring) return null; const p = ring.getBoundingClientRect(), q = l.getBoundingClientRect(); return { x: p.left - q.left + p.width / 2, y: p.top - q.top + p.height / 2 } }
    const b = at(to), c = at(from)
    if (!b || !v.motion.weight || calm()) return
    const { hx, hy, tx, ty, r } = s.current
    if (l.dataset.pulling === undefined) { const p = c ?? b; hx.put(p.x); hy.put(p.y); tx.put(p.x); ty.put(p.y); r.put(c ? 1 : 0.2) }
    hx.to = tx.to = b.x; hy.to = ty.to = b.y; r.to = 1
    l.dataset.pulling = ""; run(step)
  }, [a.value, v.motion.weight, step])
  useEffect(() => () => halt(step), [step])
  return (
    <Frame v={v} id={id} root={root} many label={label} optional={optional} help={help} says={a.says} off={off} fine={a.fine} end={end} className={className} data-part={props["data-part"]}>
      <div ref={list} role="radiogroup" aria-labelledby={`${id}label`} aria-describedby={`${id}says`} aria-required={required} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) a.leave() }} className={`relative ${across ? "flex flex-wrap gap-x-6 gap-y-0.5" : "grid gap-0.5"}`}>
        {options.map((o, i) => {
          const on = a.value === o.id, no = off || o.off
          return (
            <div key={o.id} className={`${ROW} gap-2.5 py-1.5`}>
              <span className="relative shrink-0" style={{ width: side, height: side }}>
                <input ref={i ? undefined : a.native} id={`${id}o${i}`} type="radio" name={props.name ?? id} form={props.name || required ? undefined : ""} value={o.id} checked={on} aria-disabled={no ? true : undefined} aria-describedby={`${id}says`} className={HIT} onChange={() => { if (!no) a.put(o.id) }} />
                <Ring v={v} id={o.id} on={on} r={R} wrong={!!a.says} off={!!no} />
              </span>
              <Side v={v} pick={o} /><Words v={v} id={`${id}o${i}`} name={o.name} note={o.note} off={!off && o.off} end={o.end} />
            </div>
          )
        })}
        <svg aria-hidden data-slot="rubber" className="pointer-events-none absolute inset-0 hidden size-full overflow-visible fill-ink [[data-pulling]>&]:block"><path ref={blob} /></svg>
      </div>
    </Frame>
  )
}
function Ring({ v, id, on, r, wrong, off }: { v: Seen; id: string; on: boolean; r: number; wrong: boolean; off: boolean }) {
  const box = useRef<HTMLSpanElement>(null)
  return (
    <span ref={box} aria-hidden data-dot={id} className={`relative grid size-full place-items-center rounded-full ${FOCUS} ${v.finish === "outline" ? "" : "bg-well"} ${off ? "opacity-45" : ""}`}>
      <Edge box={box} v={v} wrong={wrong} line="inset-ring-ink/45" hover="transition-[box-shadow] duration-150 group-hover/row:inset-ring-ink/75" />
      <span className={`absolute inset-0 rounded-full inset-ring-[1.5px] inset-ring-ink [[data-loose]>&]:hidden ${on ? "" : "hidden"}`} />
      <span className={`rounded-full bg-ink ${on ? "[[data-pulling]_&]:invisible" : `scale-0 opacity-40 ${off ? "" : "group-active/row:scale-60"} ${v.motion.weight ? "transition-[scale] duration-120 motion-reduce:transition-none" : ""}`}`} style={{ width: 2 * r, height: 2 * r }} />
    </span>
  )
}
