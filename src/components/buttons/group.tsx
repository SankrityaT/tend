"use client"

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { ActionMenu } from "@/components/sidebar/menu"
import { Button } from "./button"
import { LookContext, rem, useLook } from "./look"
import type { GroupProps, SplitProps } from "./types"

/** Buttons that belong together. One light goes from button to button with you, so two are never lit at once. */
export function ButtonGroup(props: GroupProps) {
  const { label, children, className = "" } = props, v = useLook({ kind: "plain", ...props }), box = useRef<HTMLDivElement>(null), [lit, setLit] = useState<{ x: number; y: number; w: number; on: boolean; jump: boolean }>({ x: 0, y: 0, w: 0, on: false, jump: true })
  const at = (e: PointerEvent) => {
    const b = e.pointerType === "mouse" && (e.target as Element).closest<HTMLElement>("[data-button]")
    if (!b || b.ariaDisabled === "true") return setLit((l) => (l.on ? { ...l, on: false } : l))
    setLit((l) => (l.on && l.x === b.offsetLeft && l.y === b.offsetTop ? l : { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, on: true, jump: !l.on }))
  }
  // One stop for Tab, arrows inside, as in any toolbar. The stop is where you last were.
  const all = () => [...box.current!.querySelectorAll<HTMLElement>("[data-button]")], stop = useRef<HTMLElement>(null)
  const seat = () => { const list = all(); if (!stop.current || !list.includes(stop.current)) stop.current = list[0] ?? null; for (const b of list) b.tabIndex = b === stop.current ? 0 : -1 }
  useLayoutEffect(seat)
  const onKeyDown = (e: KeyboardEvent) => {
    const list = all(), i = list.indexOf(document.activeElement as HTMLElement), way = getComputedStyle(box.current!).direction === "rtl" ? -1 : 1, to = { ArrowRight: i + way, ArrowLeft: i - way, Home: 0, End: list.length - 1 }[e.key]
    if (i < 0 || to === undefined) return
    e.preventDefault()
    list[(to + list.length) % list.length].focus()
  }
  return (
    <div ref={box} role="toolbar" aria-label={label} data-button-group data-part={props["data-part"]} onPointerOver={at} onPointerLeave={() => setLit((l) => ({ ...l, on: false }))} onKeyDown={onKeyDown} onFocus={(e) => { stop.current = (e.target as Element).closest<HTMLElement>("[data-button]"); seat() }}
      style={{ padding: v.gap, borderRadius: v.corner + v.gap }} className={`relative isolate inline-flex max-w-full flex-wrap items-center gap-1 forced-colors:border ${v.finish === "outline" ? "shadow-outline" : "bg-wash"} ${className}`}>
      {v.motion.glide && <span aria-hidden data-slot="light" style={{ width: lit.w, translate: `${lit.x}px ${lit.y}px`, height: rem(v.height), borderRadius: v.corner }} className={`pointer-events-none absolute top-0 left-0 -z-10 bg-[color-mix(in_oklab,var(--color-ink)_6%,transparent)] ${lit.on ? "" : "opacity-0"} ${lit.jump ? "transition-opacity duration-150" : "transition-[translate,width,opacity] duration-260 ease-out"} motion-reduce:transition-none`} />}
      <LookContext value={{ finish: v.finish, icons: v.icons, motion: v.motion, size: v.size, kind: v.kind, group: true }}>{children}</LookContext>
    </div>
  )
}

/** One thing that can be done in a few ways. Picking a way puts it on the button and does nothing yet, so nothing is sent by a look through the list. */
export function SplitButton(props: SplitProps) {
  const { ways, value, onChange, onPress, label, onUndo, off, className = "" } = props, v = useLook({ kind: "main", ...props }), [menu, setMenu] = useState<Element | null>(null), [going, setGoing] = useState<string | null>(null), all = useRef<HTMLSpanElement>(null)
  const look = { finish: v.finish, icons: v.icons, motion: v.motion, size: v.size, kind: v.kind }, inner = 5, way = ways.find((w) => w.id === value) ?? ways[0]
  // One button, whatever the way. While it is at one, or can still take it back, it speaks of that one, and another way picked meanwhile waits its turn.
  const says = (ways.find((w) => w.id === going) ?? way).says, words = ways.flatMap((w) => [{ name: w.name, icon: w.icon }, ...[w.says?.busy, w.says?.done, w.says?.failed].flatMap((name) => (name ? [{ name, icon: "done" as const }] : []))])
  const main = <Button {...look} icon={way.icon} says={says} room={words} onUndo={onUndo} off={off} className="w-full" onPhase={(p) => { if (p === "rest") setGoing(null) }} onPress={(d) => { setGoing(way.id); return onPress(way.id, d) }}>{way.name}</Button>
  if (ways.length < 2) return <span data-split data-part={props["data-part"]} className={`inline-flex max-w-full ${className}`}>{main}</span>
  return (
    <span ref={all} data-split data-part={props["data-part"]} className={`inline-flex max-w-full gap-1 ${className}`} style={{ "--in": `${Math.min(inner, v.corner)}px` } as CSSProperties}>
      <span className="grid min-w-0 [&_[data-button],&_[data-slot=face]]:rounded-r-(--in)!">{main}</span>
      <span data-slot="more" className="shrink-0 [&_[data-button],&_[data-slot=face]]:rounded-l-(--in)!">
        <Button {...look} kind={off && v.kind === "main" ? "quiet" : v.kind} data-part={props["data-part"] && "more"} bare icon="fold" aria-haspopup="menu" aria-expanded={!!menu} onPress={() => setMenu((m) => (m ? null : all.current))}>{label}</Button>
      </span>
      {menu && <ActionMenu label={label} anchor={menu} icons={v.icons} radius={14} grow={v.motion.swap} right onClose={(back) => { setMenu(null); if (back) menu.querySelector<HTMLElement>("[data-slot=more] button")?.focus({ preventScroll: true }) }}
        actions={ways.map((w) => ({ id: w.id, name: w.name, icon: w.icon, note: w.note, on: w.id === value, go: () => onChange(w.id) }))} />}
    </span>
  )
}
