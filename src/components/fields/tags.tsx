"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { rem } from "@/components/buttons/look"
import { useMenuLook } from "@/components/menus/rows"
import { fits, PickList } from "@/components/menus/select"
import { useOpen } from "@/components/menus/trigger"
import { useAnswer } from "./answer"
import { calm } from "./clock"
import { wrap } from "./line"
import { Box, Frame, TYPED, useFieldLook, useOwnId, type Seen } from "./look"
import type { Choice, TagsProps } from "./types"

/** One thing in the field. The line is tied round the word where it was written. Loosened, it runs back and the gap closes. */
function Tag({ v, name, pick, marked, gone, fresh, onGone, onTake }: { v: Seen; name: string; pick?: Choice; marked: boolean; gone: boolean; fresh: boolean; onGone: () => void; onTake: () => void }) {
  const box = useRef<HTMLSpanElement>(null), done = useRef(onGone), Icon = pick?.icon && v.set[pick.icon], Close = v.set.close, high = v.height - 8
  useLayoutEffect(() => { done.current = onGone })
  useLayoutEffect(() => { if (fresh) { delete box.current!.dataset.wrapping; wrap(box.current!, true, { moves: v.motion.write, width: 1, color: "var(--color-soft)" }) } }, [])
  useLayoutEffect(() => {
    if (!gone) return
    const el = box.current!
    if (!v.motion.write || calm()) return done.current()
    wrap(el, false, { moves: true, width: 1.5 })
    const w = el.getBoundingClientRect().width, a = el.animate([{ width: `${w}px`, marginInlineEnd: "0px", opacity: 1 }, { width: `${w}px`, marginInlineEnd: "0px", opacity: 0.4, offset: 0.4 }, { width: "0px", marginInlineEnd: "-4px", opacity: 0 }], { duration: 230, easing: "ease-in-out", fill: "forwards" })
    a.onfinish = () => done.current()
    return () => a.cancel()
  }, [gone])
  return (
    <span ref={box} data-tag={name} data-marked={marked || undefined} inert={gone || undefined} style={{ height: rem(high), ...v.corners(v.height, 4) }}
      className={`group/tag relative inline-flex max-w-full shrink-0 items-center overflow-clip [overflow-clip-margin:2px] font-medium whitespace-nowrap select-none ${v.size === "small" ? "text-xs" : "text-[13px]"} ${marked ? "bg-ink text-page" : "bg-wash"}`}>
      <span aria-hidden className={`pointer-events-none absolute inset-0 rounded-[inherit] [corner-shape:inherit] inset-ring inset-ring-line [[data-wrapping]>&]:opacity-0 ${marked ? "opacity-0" : ""}`} />
      {(pick?.mark || Icon) && <span className="ms-1.5 grid size-4 shrink-0 place-items-center overflow-hidden [&>*]:max-h-full [&>*]:max-w-full">{pick?.mark ?? (Icon && <Icon size={13} />)}</span>}
      <span className={`${gone ? "shrink-0" : "truncate"} ${pick?.mark || Icon ? "ps-1.5" : "ps-2"}`}>{name}</span>
      <button type="button" tabIndex={-1} aria-label={`Take away ${name}`} onMouseDown={(e) => e.preventDefault()} onClick={onTake} className={`grid h-full w-[22px] shrink-0 cursor-pointer place-items-center pointer-coarse:w-7 ${marked ? "" : "text-soft hover:text-ink"}`}><Close size={11} /></button>
    </span>
  )
}

/** Several things in one field. Enter or a comma adds one. Backspace first marks the last one, and only then takes it away. */
export function TagsField(props: TagsProps) {
  const { label, help, required, optional, off, end, className, icon, options = [], only, most, placeholder } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), pluck = useRef<((px?: number) => void) | null>(null), el = useRef<HTMLInputElement>(null), wrapEl = useRef<HTMLSpanElement>(null), o = useOpen(wrapEl), menu = useMenuLook({ ...v.looks, motion: { roll: v.motion.turn } }), Icon = icon && v.set[icon]
  const [text, setText] = useState(""), [marked, setMarked] = useState(false), [note, setNote] = useState<string | null>(null), [lit, setLit] = useState<string | null>(null), [going, setGoing] = useState<{ name: string; at: number }[]>([]), first = useRef<Set<string> | null>(null)
  const a = useAnswer<string[]>({ ...props, id, start: [], empty: (all) => !all.length, root, own: (all) => (most && all.length > most ? `${all.length - most} too many` : null) }), all = a.value
  first.current ??= new Set(all)
  const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase(), left = options.filter((x) => !all.some((n) => same(n, x.name))), found = text.trim() ? left.filter((x) => fits(x, text)) : left, open = o.open && found.length > 0
  const say = (s: string) => { setNote(s); pluck.current?.(2.5) }
  /** Many at once, with commas or lines between them. What can't go in stays written, so nothing is lost. */
  const several = (raw: string, rest = "") => {
    const next = [...all], left: string[] = []; let off = false
    for (const p of raw.split(/[,;\n\t]/)) { const n = p.trim().replace(/\s+/g, " "), own = options.find((x) => same(x.name, n)); if (!n || next.some((y) => same(y, n))) continue; if ((only && !own) || own?.off) { left.push(n); off = true } else if (most && next.length >= most) left.push(n); else { next.push(own?.name ?? n); first.current!.delete(own?.name ?? n) } }
    if (next.length > all.length) a.put(next)
    setText([...left, rest].filter((x, i) => x || (i && i === left.length)).join(", "))
    if (left.length) say(off ? (left.length > 1 ? `${left.length} of them aren’t on the list` : `${left[0]} isn’t on the list`) : `${left.length} left over. ${most} at most`)
    return !left.length
  }
  const add = (raw: string) => {
    if (/[,;\n]/.test(raw)) return several(raw)
    const name = raw.trim().replace(/\s+/g, " "), own = options.find((x) => same(x.name, name))
    if (!name) return false
    if (all.some((n) => same(n, name))) { say(`${name} is in it already`); return false }
    if (only && !own) { say(`There is no ${name} on the list`); return false }
    if (own?.off) { say(own.off); return false }
    if (most && all.length >= most) { say(`${most} at most. Take one away first`); return false }
    setNote(null); first.current!.delete(own?.name ?? name); setText(""); setMarked(false); setGoing((g) => g.filter((x) => !same(x.name, name))); a.put([...all, own?.name ?? name])
    return true
  }
  const take = (name: string) => { const at = all.indexOf(name); setMarked(false); setNote(null); setGoing((g) => [...g, { name, at }]); a.put(all.filter((n) => n !== name)); el.current?.focus({ preventScroll: true }) }
  /** The list keeps its own keys. We only pass them on, since the keyboard stays in the field. */
  const pass = (key: string) => wrapEl.current?.querySelector("[data-panel]")?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  useEffect(() => { if (open && text.trim()) pass("Home") }, [text, open])
  // All of it, with those on their way out still in their place.
  const drawn = all.map((name) => ({ name, gone: false }))
  for (const g of [...going].sort((x, y) => x.at - y.at)) if (!all.includes(g.name)) drawn.splice(Math.min(g.at, drawn.length), 0, { name: g.name, gone: true })
  return (
    <Frame v={v} id={id} root={root} label={label} optional={optional} help={help} says={a.says} note={note} off={off} fine={a.fine} className={className} data-part={props["data-part"]} end={end ?? (most && all.length ? (all.length < most ? `${most - all.length} more` : "Full") : undefined)}>
      <span ref={wrapEl} className="block" onMouseDown={(e) => { if ((e.target as Element).closest("[data-panel]")) e.preventDefault() }}>
        <Box v={v} box={box} wrong={!!a.says} off={!!off} pluck={pluck} style={{ paddingBlock: 4, paddingInlineStart: 4, paddingInlineEnd: 10 }} className="flex-wrap gap-1">
          {Icon && <span className="ms-2 me-0.5 grid shrink-0 place-items-center text-soft" style={{ width: v.icon }}><Icon size={v.icon} /></span>}
          {drawn.map(({ name, gone }) => <Tag key={`${name}${gone ? " gone" : ""}`} v={v} name={name} pick={options.find((x) => x.name === name)} fresh={!gone && !first.current!.has(name)} gone={gone} marked={!gone && marked && name === all.at(-1)} onGone={() => setGoing((g) => g.filter((x) => x.name !== name))} onTake={() => take(name)} />)}
          <span className={`inline-grid min-w-[3ch] flex-1 items-center overflow-hidden ${drawn.length || Icon ? "ps-1" : "ps-2"}`} style={{ height: rem(v.height - 8) }}>
            <span aria-hidden className="invisible col-start-1 row-start-1 h-0 whitespace-pre pointer-coarse:text-[16px]">{text || (all.length ? "" : placeholder)}</span>
            <input ref={(e) => { el.current = e; a.native(e) }} id={id} value={text} size={1} readOnly={!!off} placeholder={all.length ? undefined : placeholder} autoComplete="off" role={options.length ? "combobox" : undefined} aria-expanded={options.length ? open : undefined} aria-controls={open ? `${id}olist` : undefined} aria-activedescendant={open && lit ? `${id}o${lit}` : undefined} aria-autocomplete={options.length ? "list" : undefined} aria-required={required} aria-invalid={!!a.says || undefined} aria-describedby={`${id}says ${id}has`}
              onChange={(e) => { const s = e.target.value; setNote(null); setMarked(false); setLit(null); if (/[,;]/.test(s) && !(text.includes(",") && s.length < text.length)) { const at = Math.max(s.lastIndexOf(","), s.lastIndexOf(";")), one = s.slice(0, at).trim(); if (/[,;]/.test(one)) return void several(one, s.slice(at + 1).trimStart()); setText(one || s.slice(at + 1).trimStart()); if (one && add(one)) setText(s.slice(at + 1).trimStart()); return } setText(s); if (options.length) o.show(false) }}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[\n\t]/.test(t.trim())) { e.preventDefault(); several(text + t) } }}
              onFocus={() => { if (options.length && !off) o.show(false) }} onClick={() => { if (options.length && !off) o.show(false) }}
              // What was written but not added yet is not lost: it goes in, or stays to be put right.
              onBlur={(e) => { if (wrapEl.current?.contains(e.relatedTarget)) return; o.hide(false); setMarked(false); if (text.trim()) add(text); a.leave() }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                const k = e.key
                if (open && (k === "ArrowDown" || k === "ArrowUp")) { e.preventDefault(); return void pass(k) }
                if (!open && k === "ArrowDown" && options.length) { e.preventDefault(); return o.show(false) }
                if (k === "Enter") { if (open && lit) { e.preventDefault(); return void pass("Enter") } if (text.trim()) { e.preventDefault(); add(text) } return }
                if (k === "Escape" && o.open) { e.preventDefault(); e.stopPropagation(); return o.hide(false) }
                if (k === "Escape" && marked) return setMarked(false)
                if (k === "Backspace" && !text && all.length && !e.repeat) { e.preventDefault(); if (marked) take(all.at(-1)!); else setMarked(true); return }
                if (marked && k !== "Shift") setMarked(false)
              }}
              className={`col-start-1 row-start-1 h-full w-full min-w-0 ${TYPED} ${marked ? "caret-transparent" : ""}`} />
          </span>
        </Box>
        {o.up && found.length > 0 && <PickList id={`${id}o`} label={label} options={found} look={menu} how="under" from={() => box.current} picked={[]} many={false} out={o.out} onGone={o.gone} onDone={() => {}} onLook={setLit} takes={false} onPick={(x) => { const p = options.find((y) => y.id === x)!; add(p.name); if (most && all.length + 1 >= most) o.hide(false) }} />}
      </span>
      <span id={`${id}has`} className="sr-only" aria-live="polite">{marked ? `Backspace again takes away ${all.at(-1)}` : all.length ? `In it: ${all.join(", ")}` : ""}</span>
      {props.name && all.map((n) => <input key={n} type="hidden" name={props.name} value={n} />)}
    </Frame>
  )
}
