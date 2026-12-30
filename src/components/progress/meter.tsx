"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { Button } from "@/components/buttons/buttons"
import { calm, halt, run } from "@/components/fields/clock"
import { dotted, MEASURE, share } from "./beads"
import { useKeep } from "./keep"
import { Beads, SPEED, type Aim } from "./knock"
import { Roll } from "./progress"
import type { MeterProps, MeterWords } from "./types"
import { ROUND, useSeen, useWide } from "./wire"
import { amount, METER_WORDS } from "./words"

const COLORS = [1, 2, 3, 4, 5, 6].map((n) => `var(--color-data-${n})`)
const NOBODY: string[] = []
/** From one bead that leaves to the next, in seconds. */
const LEAVE = 0.009

/** What something is full of: a disk, a plan, what a model can keep in mind. Bare wire is what is free. Press a part and it is lifted off, so you see what taking it out would free before you do it. */
export function Meter({ label, parts, total, unit, out: given, onOut, onTake, take = "Take out", locale, words: own, className = "", ...p }: MeterProps) {
  const v = useSeen(p), m = MEASURE[v.size], words: MeterWords = { ...METER_WORDS, ...own }, root = useRef<HTMLDivElement>(null), box = useRef<HTMLSpanElement>(null), { wide, grain } = useWide(root), id = useId()
  const [mine, setMine] = useState<string[]>(NOBODY), all = given ?? mine, out = all.filter((x) => parts.some((q) => q.id === x)), [near, setNear] = useState<string | null>(null), [why, setWhy] = useState<string | null>(null)
  const put = (ids: string[]) => { setMine(ids); onOut?.(ids) }
  const sum = parts.reduce((n, q) => n + q.size, 0), gone = parts.reduce((n, q) => n + (out.includes(q.id) ? q.size : 0), 0), free = total - sum + gone, most = Math.max(total, sum)
  // Where more is in it than fits, the wire ends at a mark, and what is too much lies beyond it.
  const over = sum > total, clear = over ? m.rib * 2 + 2 : 0, full = (wide ?? m.wide) + m.rib, seams = Math.max(0, parts.length - 1), room = full - clear - (m.rib + 1) * seams
  const many = Math.max(parts.length * 2, Math.floor(room / m.pitch + 1e-6)), pitch = grain && many * m.pitch < room + 0.01 ? m.pitch : room / many, seam = m.rib + 1 + (seams && grain ? dotted(Math.max(0, room - many * pitch) / seams, grain) : 0), stop = over ? Math.max(1, Math.min(many - 1, Math.round((total / most) * many))) : -1
  const row = useMemo(() => {
    const used = Math.max(parts.length, Math.round((sum / most) * many)), k = parts.length ? share(parts.map((q) => q.size), Math.min(many, used)) : []
    let n = 0
    return parts.flatMap((q, i) => Array.from({ length: k[i] }, () => ({ id: n++, part: i, q: q.id })))
  }, [parts, sum, most, many])
  const lay = (away: string[], beyond?: number) => { const map = new Map<number, number>(); let x = 0, last = -1, n = 0; for (const b of row) { if (away.includes(b.q)) continue; if (n++ === stop) x = beyond ?? x + clear; else if (last >= 0 && b.part !== last) x += seam; last = b.part; map.set(b.id, x); x += pitch } return map }
  // Lifted off, a part keeps the place it had, and comes down again on just that place.
  const { homes, lifted, beyond } = useMemo(() => { const beyond = over ? lay([]).get(row[stop]?.id) ?? full : full; return { beyond, homes: lay(out, beyond), lifted: new Map(out.flatMap((q) => { const back = lay(out.filter((x) => x !== q), beyond); return row.filter((b) => b.q === q).map((b) => [b.id, back.get(b.id)!] as const) })) } }, [row, out.join(), seam, pitch, stop, clear, full]) // eslint-disable-line react-hooks/exhaustive-deps
  const at = (x: number) => (grain ? `${+x.toFixed(4)}px` : `${((x / full) * 100).toFixed(4)}%`), mark = beyond - (clear + m.rib) / 2
  /** Coming back, each lands right behind the last that flew over its place. */
  const [were, setWere] = useState(out), [lands, setLands] = useState<{ from: number; after: number } | null>(null)
  if (were.join() !== out.join()) { const back = were.filter((q) => !out.includes(q)), first = row.find((b) => back.includes(b.q)); setWere(out); setLands(first ? { from: homes.get(first.id) ?? 0, after: Math.min(LEAVE * row.length, 0.2) } : null) }

  // Those that stay close up with a knock. Room is made from the far end, before anything comes back. Whoever comes back only counts once there is room: until then the others don't know of it, or they would be pushed off the wire by what isn't there yet.
  const sim = useRef<{ beads: Beads; key: string; /** All of them where they belong, once those that move are there. */ all: Aim[] | null } | null>(null), key = `${row.length} ${pitch.toFixed(3)}`
  const paint = useCallback(() => { const s = sim.current; for (const el of box.current?.querySelectorAll<HTMLElement>("[data-bead]") ?? []) { const b = s?.beads.at(+el.dataset.bead!); const d = b ? (b.x - b.to) * (el.dataset.rtl ? -1 : 1) : 0; el.style.transform = Math.abs(d) < 0.01 ? "" : `translateX(${d.toFixed(2)}px)` } }, [])
  const step = useCallback((dt: number) => { const s = sim.current, on = !!s?.beads.step(dt); if (s?.all && !on) { s.beads.aim(s.all, s.beads.pitch, s.beads.give); s.all = null } paint(); return on }, [paint])
  useEffect(() => () => halt(step), [step])
  useLayoutEffect(() => {
    const s = (sim.current ??= { beads: new Beads(), key: "", all: null }), same = s.key === key, on = row.filter((b) => homes.has(b.id)), moved = on.filter((b) => { const was = s.beads.at(b.id); return was && Math.abs(was.to - homes.get(b.id)!) > 0.5 }), left = moved.length > 0 && homes.get(moved[0].id)! < s.beads.at(moved[0].id)!.to, line = left ? moved : [...moved].reverse(), turn = new Map(line.map((b, i) => [b.id, (left ? 0.16 : 0) + Math.min(i * LEAVE, 0.2)]))
    const aims = (all: typeof on): Aim[] => all.map((b) => ({ id: b.id, to: homes.get(b.id)!, flick: turn.has(b.id), wait: turn.get(b.id) })), still = !same || !v.motion.knock || calm(), here = still ? on : on.filter((b) => s.beads.at(b.id))
    s.key = key; s.beads.ends = [-m.rib / 2, full - pitch + m.rib / 2]; s.all = here.length < on.length ? on.map((b) => ({ id: b.id, to: homes.get(b.id)! })) : null
    s.beads.aim(aims(here), pitch, m.rib * 0.8)
    if (still) { s.beads.rest(); paint(); return }
    paint(); if (moved.length || s.all) run(step)
  }, [homes, key, row, pitch, full, m, v.motion.knock, paint, step])

  const [f, unitOf] = amount(Math.abs(free), unit, locale, total), names = parts.filter((q) => out.includes(q.id)).map((q) => q.name), says = free < 0 ? words.over(f, unitOf) : words.free(f, unitOf), lit = near && !out.includes(near) ? near : null, color = (i: number) => parts[i].color ?? COLORS[i % COLORS.length], small = { ...v.looks, size: "small" as const }
  /** Put back or taken out, it is gone with its buttons, and the keyboard goes back to the part it was about. */
  const about = useRef<string | undefined>(undefined), keep = useKeep(() => { const all = [...root.current!.parentElement!.querySelectorAll<HTMLElement>("[data-chip]")]; return all.find((c) => c.dataset.chip === about.current) ?? all[0] ?? root.current })
  useLayoutEffect(() => { if (out.length) about.current = out[0] })
  const toggle = (part: string, stays?: string) => { if (stays) return setWhy(why === stays ? null : stays); setWhy(null); put(out.includes(part) ? out.filter((x) => x !== part) : [...out, part]) }
  return (
    <div {...keep} data-meter data-part={p["data-part"]} className={`w-full min-w-0 text-[14px] leading-5 text-ink ${className}`}>
      <div className="mb-2.5 flex items-baseline justify-between gap-4"><span id={id} className="min-w-0 truncate font-medium">{label}</span><span data-part="free" className={`shrink-0 ${free < 0 ? "font-medium text-ink" : "text-soft"}`}><Roll says={says} moves={v.motion.turn} /></span></div>
      <div ref={root} role="meter" tabIndex={-1} aria-labelledby={id} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(total, sum - gone)} aria-valuetext={says} data-wire
        onPointerMove={(e) => { const at = (e.target as Element).closest<HTMLElement>("[data-of]")?.dataset.of ?? null; if (at !== near) setNear(at) }} onPointerLeave={() => setNear(null)}
        style={{ "--h": `${m.high}px`, "--rib": `${m.rib}px`, "--round": `${Math.min(ROUND[v.finish], m.high / 2)}px`, height: m.high } as CSSProperties} className="relative w-full outline-none">
        {!over && <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" />}
        <span ref={box} aria-hidden className="absolute inset-y-0 start-0" style={{ insetInlineEnd: -m.rib }}>
          {/* Where it is full. Only seen where more was put in than fits. */}
          {over && <><span style={{ width: at(mark) }} className="absolute start-0 top-1/2 h-px -translate-y-1/2 bg-line" /><span data-slot="full" style={{ insetInlineStart: at(mark - 1) }} className="absolute -inset-y-1 w-0.5 rounded-full bg-ink" /></>}
          {row.map((b, i) => {
            const off = out.includes(b.q), x = homes.get(b.id) ?? lifted.get(b.id) ?? 0, j = i - row.findIndex((x) => x.part === b.part), wait = off ? Math.min(j * 5, 90) : lands ? (lands.after + Math.max(0, x - lands.from) / SPEED) * 1000 + 40 : 0
            return <span key={b.id} data-bead={b.id} data-of={off ? undefined : b.q} data-off={off || undefined} style={{ insetInlineStart: at(x), width: at(pitch), transitionDelay: v.motion.fall && wait ? `${wait.toFixed(0)}ms` : undefined }}
              className={`absolute top-0 h-(--h) ${v.motion.fall ? "transition-[translate,opacity] motion-reduce:transition-none" : ""} ${off ? "pointer-events-none -translate-y-3 opacity-0 duration-180 ease-in" : "duration-260 ease-spring"}`}>
              <i style={{ background: color(b.part) }} className={`block h-full w-[calc(100%-var(--rib))] rounded-(--round) transition-[scale,opacity] duration-200 ${lit === b.q && v.motion.rise ? "[scale:1_1.25]" : lit && lit !== b.q ? "opacity-35" : ""}`} />
            </span>
          })}
        </span>
      </div>
      <div className="-mx-2.5 mt-2.5 flex flex-wrap text-[13px]">
        {parts.map((q, i) => { const off = out.includes(q.id), Icon = q.icon && v.set[q.icon]; return (
          <button key={q.id} type="button" data-chip={q.id} aria-pressed={off} aria-disabled={q.stays ? true : undefined} onClick={() => toggle(q.id, q.stays)} onPointerEnter={() => setNear(q.id)} onPointerLeave={() => setNear(null)} onFocus={(e) => e.currentTarget.matches(":focus-visible") && setNear(q.id)} onBlur={() => setNear(null)}
            className="m-0.5 flex h-[30px] min-w-0 max-w-full items-center gap-2 rounded-[9px] px-2 transition-[background-color,color] duration-150 hover:bg-wash aria-pressed:text-soft pointer-coarse:h-11">
            <i aria-hidden style={{ background: off ? "transparent" : color(i), boxShadow: off ? `inset 0 0 0 1.5px ${color(i)}` : undefined, borderRadius: Math.min(ROUND[v.finish], 3) }} className="h-3.5 w-1.5 shrink-0 transition-[background-color] duration-200" />
            {Icon && <span className="shrink-0 text-soft"><Icon size={14} /></span>}<span className="truncate">{q.name}</span><span className="text-soft tabular-nums">{amount(q.size, unit, locale, total).slice(0, unit === "bytes" ? 2 : 1).join(" ")}</span>
          </button>) })}
      </div>
      <div className="mt-1.5 flex min-h-[30px] items-center justify-between gap-3 text-[13px] pointer-coarse:min-h-11">
        <p aria-live="polite" className="min-w-0 flex-1 text-soft">{why ?? (out.length ? words.without(names) : words.hint)}</p>
        {out.length > 0 && <span className="flex shrink-0 gap-1"><Button {...small} kind="plain" icon="undo" onPress={() => { put([]) }}>{words.back}</Button>{onTake && <Button {...small} kind="quiet" icon="bin" onPress={async () => { const ok = await onTake(out); if (ok !== false) put([]) }}>{take}</Button>}</span>}
      </div>
    </div>
  )
}
