"use client"

import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { useAnswer } from "./answer"
import { Box, Frame, Mini, TYPED, useFieldLook, useOwnId } from "./look"
import { useWheels } from "./turn"
import type { NumberProps } from "./types"

const places = (n: number) => (`${n}`.split(".")[1] ?? "").length
/** Reads what people write: 1,204.50 and 1 204,50 and $12. */
export function readNumber(s: string): number | null {
  const t = s.replace(/[\s\u00a0'’$€£¥%]/g, ""), dot = t.lastIndexOf("."), comma = t.lastIndexOf(",")
  const plain = comma > dot && (dot >= 0 || !/,\d{3}(?!\d)/.test(t)) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "")
  return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? +plain : null
}

/** A number: typed, stepped with the buttons or the arrows, or pulled sideways by its name. Its digits turn over one by one. */
export function NumberField(props: NumberProps) {
  const { label, help, required, optional, off, end, inline, className, min = -Infinity, max = Infinity, step = 1, unit, money } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), el = useRef<HTMLInputElement>(null), over = useRef<HTMLSpanElement>(null), pluck = useRef<((px?: number) => void) | null>(null)
  const start = props.value !== undefined ? props.value : props.defaultValue ?? null, fine = money && places(step) ? 2 : Math.max(places(step), Number.isFinite(min) ? places(min) : 0)
  const write = useMemo(() => { const f = new Intl.NumberFormat("en-US", { minimumFractionDigits: fine, maximumFractionDigits: Math.max(fine, 2) }); return (n: number | null) => (n === null ? "" : f.format(n)) }, [fine])
  const sign = useMemo(() => (money ? new Intl.NumberFormat("en-US", { style: "currency", currency: money, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")!.value : ""), [money]), full = (n: number) => `${sign}${write(n)}`
  // Steps are counted from the least there is: 5, 15, 25. The last of them may be short of the most.
  const base = Number.isFinite(min) ? min : 0, top = Number.isFinite(max) ? +(base + Math.floor((max - base) / step + 1e-6) * step).toFixed(fine) : max
  /** What is being typed, letter for letter. Null once it is read. */
  const [raw, setRaw] = useState<string | null>(null), [note, setNote] = useState<string | null>(null), [held, setHeld] = useState(false), wheels = useWheels(over, v.motion.turn)
  const a = useAnswer<number | null>({ ...props, value: props.value, id, start, empty: (n) => n === null && !raw?.trim(), root, own: (n) => (n === null ? "Digits only, such as 12" : n > max ? `${full(max)} at most` : n < min ? `${full(min)} at least` : Math.abs((n - base) / step - Math.round((n - base) / step)) > 1e-6 ? (step === 1 && Number.isInteger(base) ? "Whole numbers only" : `In steps of ${step}${Math.abs(base / step - Math.round(base / step)) > 1e-6 ? `, from ${full(base)}` : ""}`) : null) })
  const [fresh, setFresh] = useState(a.fresh); if (fresh !== a.fresh) { setFresh(a.fresh); setRaw(null); setNote(null) }
  const now = useRef(a.value), text = raw ?? write(a.value), n = a.value ?? 0, word = Array.isArray(unit) ? unit[Math.abs(n) === 1 ? 0 : 1] : unit
  useLayoutEffect(() => { now.current = a.value }, [a.value])

  const go = (to: number, by = Math.sign(to - (now.current ?? 0))) => {
    if (off) return
    const was = now.current, round = +(base + Math.round((to - base) / step) * step).toFixed(fine), next = Math.max(min, Math.min(top, round)), k = 10 ** fine
    setRaw(null)
    // At its end it gives a little, and says where the end is.
    if (was === next) { if (round !== next) { setNote(`${full(next)} is the ${next === top ? "most" : "least"}`); wheels.turn(Math.round(next * k), Math.round(next * k), write(next), write(next), by * 7); pluck.current?.(1.5) } return }
    setNote(null); now.current = next; a.put(next)
    wheels.turn(Math.round((was ?? next) * k), Math.round(next * k), write(was ?? next), write(next))
  }
  // From nothing the first press goes to the least there is, not one past it.
  const by = (d: number) => go(now.current === null ? (Number.isFinite(min) ? min : d > 0 ? step : 0) : now.current + d * step, Math.sign(d))
  const pull = useRef<{ x: number; from: number; on: boolean; way: number } | null>(null), dragged = useRef(false)
  const label2 = off ? {} : {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (e.button) return; dragged.current = false; pull.current = { x: e.clientX, from: now.current ?? (Number.isFinite(min) ? min : 0), on: false, way: getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1 }; e.currentTarget.setPointerCapture(e.pointerId) },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { const p = pull.current; if (!p) return; const d = (e.clientX - p.x) * p.way; if (!p.on) { if (Math.abs(d) < 4) return; p.on = true; dragged.current = true; setHeld(true) } go(p.from + Math.round(d / 7) * step * (e.shiftKey ? 10 : 1), Math.sign(d)) },
    onPointerUp: () => { pull.current = null; setHeld(false) }, onPointerCancel: () => { pull.current = null; setHeld(false) },
    onClick: (e: React.MouseEvent) => { if (dragged.current) { dragged.current = false; e.preventDefault() } },
    title: "Pull sideways to change it",
    className: "cursor-ew-resize touch-pan-y select-none [-webkit-touch-callout:none]",
  }
  const pad = v.size === "small" ? 10 : v.size === "large" ? 16 : 12, Back = v.set.back, Next = v.set.next, arrow = `grid w-2.5 place-items-center transition-[translate,opacity] duration-200 motion-reduce:transition-none ${held ? "opacity-100" : "opacity-55"}`
  return (
    <Frame v={v} id={id} root={root} optional={optional} help={help} says={a.says} note={note} off={off} fine={a.fine} inline={inline} end={end} className={className} data-part={props["data-part"]} onLabel={label2}
      label={<>{label}{!off && <span aria-hidden className="ms-1.5 inline-flex h-3 gap-1 align-[-1.5px] text-soft rtl:flex-row-reverse"><span className={arrow} style={{ translate: held ? "-2px 0" : undefined }}><Back size={10} /></span><span className={arrow} style={{ translate: held ? "2px 0" : undefined }}><Next size={10} /></span></span>}</>}>
      <Box v={v} wrong={!!a.says} off={!!off} pluck={pluck} style={{ paddingInlineStart: pad, paddingInlineEnd: 3 }}>
        {inline && <span aria-hidden className="me-1.5 shrink-0 text-soft">{label}</span>}
        <span className="flex min-w-0 flex-1 self-stretch items-center">
          {sign && <span className="shrink-0 text-soft pointer-coarse:text-[16px]">{sign}</span>}
          <span className="relative inline-grid max-w-full shrink-0 self-stretch items-center tabular-nums">
            {/* As wide as what stands in it, so the unit comes right after. */}
            <span aria-hidden className={`${wheels.on ? "hidden" : ""} invisible col-start-1 row-start-1 h-0 min-w-[1ch] overflow-hidden whitespace-pre pe-px pointer-coarse:text-[16px]`}>{text}</span>
            <input ref={(e) => { el.current = e; a.native(e) }} id={id} value={text} readOnly={!!off} required={required} size={1} inputMode={fine ? "decimal" : min < 0 ? "text" : "numeric"} autoComplete="off" role="spinbutton" aria-valuenow={a.value ?? undefined} aria-valuetext={a.value === null ? undefined : `${full(a.value)}${word ? ` ${word}` : ""}`} aria-valuemin={Number.isFinite(min) ? min : undefined} aria-valuemax={Number.isFinite(max) ? max : undefined} aria-invalid={!!a.says || undefined} aria-describedby={`${id}says`} aria-label={inline ? label : undefined}
              onChange={(e) => { setNote(null); setRaw(e.target.value); const r = readNumber(e.target.value); now.current = r; a.put(r) }}
              onBlur={() => { a.leave(); setNote(null); if (a.value !== null || !raw?.trim()) setRaw(null) }}
              onKeyDown={(e) => { const d = ({ ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 } as Record<string, number>)[e.key]; if (d && !e.altKey) { e.preventDefault(); by(d * (e.shiftKey ? 10 : 1)) } }}
              className={`absolute inset-0 size-full min-w-0 leading-5 ${TYPED} ${wheels.on ? "text-transparent caret-ink" : ""}`} />
            {wheels.on && <span ref={over} aria-hidden data-slot="wheels" className="pointer-events-none col-start-1 row-start-1 flex self-stretch pe-px items-center overflow-clip whitespace-nowrap [overflow-clip-margin:1px] [mask:linear-gradient(transparent,#000_30%_70%,transparent)] pointer-coarse:text-[16px]">{wheels.drawn()}</span>}
          </span>
          {/* The number always has its room. A word that doesn't fit whole goes to a second line, which isn't seen. */}
          {word && <span className="flex h-5 min-w-0 flex-auto flex-wrap overflow-hidden text-soft leading-5 pointer-coarse:text-[16px]"><i className="h-5 w-0" /><span className="ms-[.4ch] whitespace-nowrap">{word}</span></span>}
        </span>
        {!off && <span className="ms-1 flex shrink-0 gap-1"><Mini v={v} data-slot="less" tabIndex={-1} hold icon="less" says={`Less: ${label}`} off={a.value !== null && a.value <= min} onPress={({ far }) => by(-far)} /><Mini v={v} data-slot="more" tabIndex={-1} hold icon="add" says={`More: ${label}`} off={a.value !== null && a.value >= top} onPress={({ far }) => by(far)} /></span>}
      </Box>
      {props.name && <input type="hidden" name={props.name} value={a.value ?? ""} />}
    </Frame>
  )
}
