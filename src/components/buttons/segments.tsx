"use client"

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useGlass } from "./glass"
import { ICON, rem, TEXT, useLook } from "./look"
import type { SegmentsProps, Shape } from "./types"

/** The corners of the tray, and those of the thumb inside it: every one of them less the gap between the two. A round one is never more than half a narrow thumb, or the browser shrinks that one alone. */
function corners(shape: Shape | undefined, high: number, usual: number, pad: number, most: number): { outer: CSSProperties; inner: CSSProperties } {
  const [a, b] = ({ pill: [high / 2, high / 2], squircle: [high * 0.44, high * 0.44], block: [7, 7], leaf: [high / 2, 7] } as Record<Shape, [number, number]>)[shape!] ?? [usual, usual]
  const all = (less: number) => ({ borderRadius: [a, b, a, b].map((r) => (shape && r > 7 ? `calc(min(${rem(r)}, ${most + pad}px) - ${less}px)` : `${r - less}px`)).join(" "), ...(shape === "squircle" && { cornerShape: "squircle" }) }) as CSSProperties
  return { outer: all(0), inner: all(pad) }
}
/** A bright line round glass, brightest where light from the top left comes in and where it leaves. */
const RIM = "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:[corner-shape:inherit] after:p-px after:bg-[linear-gradient(135deg,rgb(255_255_255/var(--rim)),rgb(255_255_255/calc(var(--rim)*.25))_35%_65%,rgb(255_255_255/calc(var(--rim)*.8)))] after:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]"

/** A few views of the same thing, one at a time. Press one, or take the thumb and slide it. Too narrow for the words beside the icons, they go under them. */
export function Segments(props: SegmentsProps) {
  const { label, options, value, onChange, wide, name, shape, material = "solid", bare, className = "" } = props, v = useLook(props), n = options.length, at = Math.max(0, options.findIndex((o) => o.id === value)), none = !options.some((o) => o.id === value)
  const box = useRef<HTMLDivElement>(null), need = useRef(0), [tight, setTight] = useState(false), [half, setHalf] = useState(999), drag = useRef<{ x: number; from: number; on: boolean; was: string }>(null), [slide, setSlide] = useState<number | null>(null), skip = useRef(false)
  const glass = material === "glass", see = glass || material === "frost", line = material === "line", ink = material === "ink", clear = Math.max(0, Math.min(1, props.clear ?? 0.25))
  const tray = useRef<HTMLSpanElement>(null), lens = useRef<HTMLSpanElement>(null), [held, setHeld] = useState(false), [passing, setPassing] = useState(false), first = useRef(value)
  const pad = line ? 0 : v.finish === "soft" ? 4 : 3, gap = 4, can = !bare && options.every((o) => o.icon), key = options.map((o) => `${o.name}${o.icon}${o.end ?? ""}`).join("|")

  useLayoutEffect(() => {
    const el = box.current!, up = el.parentElement!
    // The words are measured whole, also while they are cut short, so it knows when there is room for them again.
    const read = () => {
      const s = getComputedStyle(up), room = up.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
      need.current = Math.max(...[...el.querySelectorAll<HTMLElement>("[data-slot=full]")].map((x) => x.offsetWidth)) * n + (n - 1) * gap + pad * 2
      setTight(can && need.current > room + 0.5)
      setHalf(Math.min(999, Math.floor((el.clientWidth - pad * 2 - gap * (n - 1)) / n / 2)))
    }
    read()
    void document.fonts.ready.then(read)
    const o = new ResizeObserver(read)
    o.observe(up)
    o.observe(el)
    return () => o.disconnect()
  }, [n, pad, can, key, v.size])

  const step = (from: number, by: number) => { for (let i = 1; i <= n; i++) { const o = options[(from + by * i + n * i) % n]; if (!o.off) return o } return options[from] }
  const pick = (id: string) => { if (id !== value) onChange(id) }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && drag.current?.on) { pick(drag.current.was); drag.current = null; setSlide(null); return }
    const way = getComputedStyle(box.current!).direction === "rtl" ? -1 : 1
    const to = ({ ArrowRight: () => step(at, way), ArrowDown: () => step(at, 1), ArrowLeft: () => step(at, -way), ArrowUp: () => step(at, -1), Home: () => step(-1, 1), End: () => step(n, -1) } as Record<string, () => (typeof options)[number]>)[e.key]?.()
    if (!to) return
    e.preventDefault()
    pick(to.id)
    box.current!.querySelectorAll<HTMLElement>("[role=radio]")[options.indexOf(to)].focus()
  }
  const wideOne = () => (box.current!.clientWidth - pad * 2 - gap * (n - 1)) / n + gap
  const down = (e: PointerEvent) => { if (e.button !== 0) return; skip.current = false; const el = (e.target as Element).closest<HTMLElement>("[role=radio]"); if (el?.ariaChecked === "true") drag.current = { x: e.clientX, from: at, on: false, was: value }; if (drag.current) setHeld(true) }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    // Let go somewhere outside, where nobody told us.
    if (!e.buttons) return up()
    if (!d.on) { if (Math.abs(e.clientX - d.x) < 4) return; d.on = true; box.current!.setPointerCapture(e.pointerId) }
    const w = wideOne(), rtl = getComputedStyle(box.current!).direction === "rtl" ? -1 : 1, p = Math.max(0, Math.min(n - 1, d.from + (rtl * (e.clientX - d.x)) / w))
    setSlide(p)
    const o = options[Math.round(p)]
    if (!o.off) pick(o.id)
  }
  const up = () => { if (drag.current?.on) { skip.current = true; setTimeout(() => (skip.current = false)) } drag.current = null; setSlide(null); setHeld(false) }
  useEffect(() => {
    if (!held) return
    const end = () => { drag.current = null; setSlide(null); setHeld(false) }
    // Later than its own, so a slide that ends here still counts as one.
    addEventListener("pointerup", end); addEventListener("pointercancel", end); addEventListener("blur", end)
    return () => { removeEventListener("pointerup", end); removeEventListener("pointercancel", end); removeEventListener("blur", end) }
  }, [held])
  // On its way the lens lies over the words and bends them. Once it lies still it goes under them, so what you picked is drawn clean.
  const travels = glass && v.motion.glide
  useEffect(() => {
    if (first.current === value) return
    first.current = value
    if (!travels) return
    setPassing(true)
    const id = setTimeout(() => setPassing(false), 460)
    return () => clearTimeout(id)
  }, [value, travels])
  const seat = slide ?? at, high = tight ? v.height + 12 : v.height, { outer, inner } = corners(shape, high, v.corner, pad, half)
  const under = useGlass(tray, glass, { rim: 16, by: 16, blur: 0.6, split: 0.2 }, `${shape}${v.finish}${high}${half}`), over = useGlass(lens, glass, { rim: 12, by: 5 }, `${shape}${v.finish}${high}${half}`)
  const across = `(100% - ${pad * 2 + gap * (n - 1)}px) / ${n}`, glides = v.motion.glide && slide === null
  const place: CSSProperties = { top: pad, bottom: pad, insetInlineStart: pad, width: `calc(${across})`, translate: `calc(var(--way) * ${seat} * (100% + ${gap}px)) 0` }
  const goes = `[--way:1] rtl:[--way:-1] ${none ? "opacity-0" : ""} ${glides ? (glass ? "transition-[translate,scale] duration-[420ms] ease-[cubic-bezier(.3,1.25,.5,1)]" : "transition-[translate] duration-300 ease-out") : "transition-[scale] duration-200"} motion-reduce:transition-none`
  // Taken hold of, the lens comes up to your finger, wider than the tray it lay in.
  const swell = glass && held && v.motion.press ? { scale: "1.06 1.2" } : undefined
  // The words again in the colour of the paper, seen only where the dark thumb is. It turns them letter by letter as it passes.
  const from = `(${pad}px + ${seat} * (${across} + ${gap}px))`, to = `(100% - ${from} - ${across})`, cut = `inset(${pad}px calc((1 + var(--way)) / 2 * ${to} + (1 - var(--way)) / 2 * ${from}) ${pad}px calc((1 + var(--way)) / 2 * ${from} + (1 - var(--way)) / 2 * ${to}))`
  const face = (o: (typeof options)[number], full?: boolean) => {
    const Icon = o.icon && v.icons.icons[o.icon]
    return (
      <span className={`flex h-full min-w-0 items-center justify-center ${bare ? "" : tight ? "flex-col gap-0.5 px-1 leading-3.5" : v.size === "small" ? "gap-1.5 px-2" : "gap-2 px-3"} ${v.motion.press && !o.off ? "transition-[scale] duration-200 group-active:scale-[.96] motion-reduce:transition-none" : ""}`}>
        {Icon && <span className="shrink-0"><Icon size={ICON[v.size]} /></span>}
        {!bare && <span className={tight ? "flex h-3.5 w-full flex-wrap justify-center gap-x-1 overflow-hidden" : "contents"}>
          {/* Without room for both, the number goes to a second line nobody sees, and the name stays whole. Cut short, the whole word is one rest of the pointer away. */}
          <span onPointerEnter={full ? undefined : (e) => { const t = e.currentTarget; t.title = t.scrollWidth > t.clientWidth ? o.name : "" }} className={tight ? "max-w-full shrink-0 truncate" : "max-w-full min-w-[3ch] shrink truncate"}>{o.name}</span>
          {o.end !== undefined && <span className="min-w-0 truncate opacity-60 tabular-nums">{o.end}</span>}
        </span>}
      </span>
    )
  }
  return (
    <div ref={box} role="radiogroup" aria-label={label} data-segments data-material={material} data-shape={shape} data-part={props["data-part"]} data-tight={tight || undefined} onKeyDown={onKeyDown} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ padding: pad, height: rem(high), gap, gridTemplateColumns: `repeat(${n}, ${bare && !wide ? rem(high - pad * 2 + 4) : "minmax(0, 1fr)"})`, ...(line ? {} : outer) }}
      className={`relative isolate grid max-w-full forced-colors:border touch-pan-y select-none ${wide || tight ? "w-full" : "w-max"} ${see ? "" : line ? "shadow-[inset_0_-1px_0_var(--color-edge)]" : v.finish === "outline" ? "shadow-outline" : "bg-wash"} ${tight ? "text-[.6875rem]" : TEXT[v.size]} font-medium ${className}`}>
      {/* What lies behind is bent or blurred here and not on the box, or the thumb would only see the tray. */}
      {see && <span aria-hidden ref={tray} data-slot="tray" className={`pointer-events-none absolute inset-0 -z-20 [--rim:light-dark(.9,.32)] ${RIM} ${glass ? "shadow-[0_6px_20px_-6px_rgb(20_15_10/.28),0_1px_3px_rgb(20_15_10/.14)]" : "shadow-[0_0_0_.5px_var(--color-edge),0_4px_14px_-6px_rgb(20_15_10/.2)]"} contrast-more:bg-shell! [@media(prefers-reduced-transparency:reduce)]:bg-shell!`}
        style={{ ...outer, ...(glass ? under.style : { backdropFilter: "blur(16px) saturate(1.6)", WebkitBackdropFilter: "blur(16px) saturate(1.6)" }), background: `color-mix(in oklab, var(--color-shell) ${Math.round((1 - clear) * 100)}%, transparent)` }} />}
      <span aria-hidden data-slot="corner" className={`pointer-events-none absolute forced-colors:border-2 ${ink ? "z-1 forced-colors:-z-10" : "-z-10"} ${goes} ${line ? "" : ink ? "bg-ink" : glass ? "bg-[light-dark(rgb(255_255_255/.42),rgb(255_250_240/.1))]" : material === "frost" ? "bg-[light-dark(rgb(255_255_255/.72),rgb(255_250_240/.1))] shadow-[0_0_0_.5px_var(--color-edge),0_1px_2px_rgb(30_20_10/.1)]" : v.finish === "outline" ? "bg-[color-mix(in_oklab,var(--color-ink)_9%,transparent)] inset-ring inset-ring-line" : "bg-[light-dark(var(--color-shell),color-mix(in_oklab,var(--color-ink)_17%,var(--color-shell)))] shadow-[0_0_0_.5px_var(--color-edge),0_1px_2px_rgb(30_20_10/.1),inset_0_1px_0_light-dark(#fff,rgb(255_250_240/.07))]"}`}
        style={{ ...place, ...inner, ...swell }}>
        {line && <span className={`absolute bottom-0 h-0.5 rounded-t-full bg-ink ${tight ? "inset-x-1" : v.size === "small" ? "inset-x-2" : "inset-x-3"}`} />}
      </span>
      {options.map((o, i) => {
        const Icon = o.icon && v.icons.icons[o.icon], is = o.id === value
        return (
          <button key={o.id} type="button" role="radio" aria-label={bare ? o.name : undefined} title={bare ? o.name : undefined} data-part={is && props["data-part"] ? "choice" : undefined} aria-checked={is} aria-disabled={o.off || undefined} tabIndex={is || (none && i === 0) ? 0 : -1} onClick={() => { if (!skip.current && !o.off) pick(o.id) }} style={inner}
            className={`group relative min-w-0 ${line ? "-outline-offset-2" : ""} pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:top-1/2 pointer-coarse:after:h-11 pointer-coarse:after:-translate-y-1/2 ${o.off ? "cursor-default text-dim/70" : is || see ? `text-ink ${is ? "" : "hover:bg-wash"}` : `text-soft hover:text-ink ${line ? "" : "hover:bg-wash"}`}`}>
            {face(o)}
            {/* The same, whole and out of sight: how much room the words want. */}
            {!bare && <span aria-hidden data-slot="full" className={`invisible absolute top-0 left-0 flex h-0 w-max items-center overflow-hidden ${TEXT[v.size]} ${v.size === "small" ? "gap-1.5 px-2" : "gap-2 px-3"}`}>{Icon && <span style={{ width: ICON[v.size] }} />}<span>{o.name}</span>{o.end !== undefined && <span>{o.end}</span>}</span>}
          </button>
        )
      })}
      {ink && !none && <span aria-hidden data-slot="turned" className={`pointer-events-none absolute inset-0 z-2 grid text-shell [--way:1] rtl:[--way:-1] forced-colors:hidden ${glides ? "transition-[clip-path] duration-300 ease-out" : ""} motion-reduce:transition-none`} style={{ padding: pad, gap, gridTemplateColumns: "inherit", clipPath: cut }}>{options.map((o) => <span key={o.id} className="min-w-0">{face(o, true)}</span>)}</span>}
      {/* The lens lies over the words, so it bends those it passes. */}
      {glass && <span aria-hidden ref={lens} data-slot="lens" className={`pointer-events-none absolute contrast-more:backdrop-filter-none! forced-colors:hidden [@media(prefers-reduced-transparency:reduce)]:backdrop-filter-none! ${held || passing ? "z-2" : "-z-10"} [--rim:light-dark(1,.5)] shadow-[0_0_0_.5px_light-dark(rgb(30_25_20/.14),rgb(0_0_0/.3)),0_2px_6px_-1px_rgb(20_15_10/.2)] ${RIM} ${goes}`} style={{ ...place, ...inner, ...over.style, ...swell }} />}
      {under.filter}{over.filter}
      {name && <input type="hidden" name={name} value={value} />}
    </div>
  )
}
