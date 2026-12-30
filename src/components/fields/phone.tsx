"use client"

import { useMemo, useRef, useState } from "react"
import { rem } from "@/components/buttons/look"
import { useMenuLook } from "@/components/menus/rows"
import { PickList } from "@/components/menus/select"
import { useOpen, usePress } from "@/components/menus/trigger"
import { useAnswer } from "./answer"
import { COUNTRIES } from "./countries"
import { Box, Frame, TOUCH, TYPED, useFieldLook, useOwnId } from "./look"
import type { Country, PhoneProps } from "./types"

const digits = (s: string) => s.replace(/\D/g, "")
/** Puts the spaces where that country puts them. What is too long goes on at the end. */
export const spaced = (d: string, groups: string) => { const out: string[] = []; let i = 0; for (const g of groups.split(" ")) { if (i >= d.length) break; out.push(d.slice(i, i + g.length)); i += g.length } if (i < d.length) out.push(d.slice(i)); return out.join(" ") }
/** "+46 70 123 45 67", or 0046, says its country itself. The longest code that fits, and of two alike the one you are in. */
const read = (s: string, all: Country[], now: Country): [Country, string] | null => { const d = abroad(s); if (d === null) return null; const c = [now, ...all].filter((x) => d.startsWith(x.code)).sort((a, b) => b.code.length - a.code.length)[0]; return c ? [c, c.id === "it" ? d.slice(c.code.length) : d.slice(c.code.length).replace(/^0+/, "")] : null }
/** What comes after + or 00. The (0) people write between the code and the number is only for calls at home. */
const abroad = (s: string) => { const t = s.trim().replace(/\(0\)/, ""); return t.startsWith("+") ? digits(t) : /^00/.test(t) ? digits(t).slice(2) : null }

/** A phone number with its country. Paste a whole one and the country comes with it. */
export function PhoneField(props: PhoneProps) {
  const { label, help, required, optional, off, end, className, countries = COUNTRIES } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), el = useRef<HTMLInputElement>(null), side = useRef<HTMLSpanElement>(null), menu = useMenuLook({ ...v.looks, motion: { roll: v.motion.turn } }), o = useOpen(side)
  const home = countries.find((c) => c.id === props.country) ?? countries[0], [own, setCountry] = useState(home), whole = (s: string) => abroad(s) !== null && !read(s, countries, own), Web = v.set.web
  // Nobody writes the first 0 after the code of the country, but many type it.
  const a = useAnswer<string>({ ...props, id, start: "", empty: (s) => { const x = read(s, countries, own); return x ? !x[1] : !digits(s) }, root, own: (s) => { if (whole(s)) { const n = abroad(s)!.length; return n < 8 ? "Too short for a whole number" : n > 15 ? "Too long. Fifteen digits at most" : null } const [c, d] = read(s, countries, own) ?? [own, digits(s)], most = digits(c.groups.replace(/#/g, "0")).length, least = Math.min(most, Math.max(7, most - 2)); return d.length < least ? `Too short for ${c.name}` : d.length > most + 1 ? `Too long for ${c.name}` : null } })
  /** With + or 00 in front, and no country we have for it, or none yet: it stays as it is written, code and all. */
  const far = whole(a.value), [c, d] = far ? [own, ""] : read(a.value, countries, own) ?? [own, digits(a.value)], shown = far ? a.value : spaced(d, c.groups), tell = (n: string, x: Country) => a.put(n ? `+${x.code} ${spaced(n, x.groups)}` : "")
  const press = usePress(o.open, o.show, o.hide, (t) => pick.current?.(t)), pick = useRef<((el: Element) => void) | null>(null), Fold = v.set.fold, chose = useRef(false), caret = useRef(0)
  const options = useMemo(() => countries.map((x) => ({ id: x.id, name: x.name, note: undefined, mark: <span className="grid size-7 place-items-center">{x.flag}</span>, words: `+${x.code} ${x.code}` })), [countries])
  const type = (raw: string, i: HTMLInputElement) => {
    // The key before this one may still be about to move the caret.
    cancelAnimationFrame(caret.current)
    const known = read(raw, countries, c)
    if (known) { setCountry(known[0]); return known[1] ? tell(known[1], known[0]) : a.put("") }
    if (abroad(raw) !== null) return a.put(raw.trimStart().replace(/[^\d+ ]/g, "").replace(/(?!^)\+/g, "").replace(/ {2,}/g, " "))
    let n = digits(raw)
    // A 0 alone may be the first of the two that mean +.
    if (n === "0") return a.put("0")
    if (n.length > 1 && n[0] === "0" && c.id !== "it") n = n.slice(1)
    // The caret stays behind the same digit, whatever spaces come and go.
    const before = digits(raw.slice(0, i.selectionStart ?? raw.length)).length - (digits(raw).length - n.length)
    tell(n, c)
    caret.current = requestAnimationFrame(() => { const s = i.value; let at = 0, seen = 0; while (at < s.length && seen < before) { if (/\d/.test(s[at])) seen++; at++ } if (document.activeElement === i) i.setSelectionRange(at, at) })
  }
  return (
    <Frame v={v} id={id} root={root} label={label} optional={optional} help={help} says={a.says} off={off} fine={a.fine} end={end} className={className} data-part={props["data-part"]}>
      <Box v={v} wrong={!!a.says} off={!!off} style={{ paddingInlineStart: 3, paddingInlineEnd: 12 }}>
        <span ref={side} className="me-2 shrink-0">
          <button type="button" data-trigger role="combobox" aria-haspopup="listbox" aria-expanded={o.open} aria-label={far ? "Country: by its code" : `Country: ${c.name}, +${c.code}`} aria-disabled={off ? true : undefined} {...(off ? {} : press)} style={{ height: rem(v.height - 6), ...v.corners(v.height, 3) }}
            className={`${TOUCH} flex cursor-pointer items-center gap-1.5 ps-2 pe-1.5 font-medium select-none hover:bg-wash ${o.open ? "bg-[color-mix(in_oklab,var(--color-ink)_10%,transparent)]!" : ""}`}>
            {far ? <Web size={18} /> : c.flag ?? <span className="text-[11px]">{c.id.toUpperCase()}</span>}{!far && <span dir="ltr" className="tabular-nums">+{c.code}</span>}<span className={`opacity-60 ${v.motion.write ? "transition-transform duration-260 ease-out motion-reduce:transition-none" : ""} ${o.open ? "-scale-y-100" : ""}`}><Fold size={12} /></span>
          </button>
          {o.up && <PickList id={`${id}c`} label="Country" options={options} look={menu} how="under" from={() => side.current} picked={far ? [] : [c.id]} find out={o.out} onGone={o.gone} onDone={(back) => { const took = chose.current; chose.current = false; o.hide(false); if (back !== false) (took ? el.current : side.current?.querySelector("button"))?.focus({ preventScroll: true }) }} pick={pick} onPick={(x) => { chose.current = true; const next = countries.find((y) => y.id === x)!; setCountry(next); if (d) tell(d, next); else if (far) a.put("") }} />}
        </span>
        <input ref={(e) => { el.current = e; a.native(e) }} id={id} size={1} type="tel" inputMode="tel" autoComplete="tel-national" value={shown} required={required} readOnly={!!off} dir="ltr" aria-invalid={!!a.says || undefined} aria-describedby={`${id}says`}
          onChange={(e) => type(e.target.value, e.target)} onBlur={a.leave} className={`min-w-0 flex-1 self-stretch tabular-nums rtl:text-right ${TYPED}`} />
      </Box>
      {props.name && <input type="hidden" name={props.name} value={a.value} />}
    </Frame>
  )
}
