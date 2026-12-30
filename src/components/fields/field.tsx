"use client"

import { useRef, useState } from "react"
import { useAnswer } from "./answer"
import { Box, Frame, Mini, TYPED, useFieldLook, useOwnId } from "./look"
import type { FieldProps } from "./types"

const usual: Record<string, (v: string) => string | null> = {
  email: (v) => (!v.includes("@") ? "An email has an @ in it" : !/^\S+@[^\s@.]+(\.[^\s@.]+)+$/.test(v.trim()) ? "The end is missing, such as .com" : null),
  url: (v) => (/^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(v.trim()) ? null : "An address looks like bakery.com"),
}

/** One thing to write. It says what is wrong when you leave it, never while you type, and takes it back the moment it is right. */
export function Field(props: FieldProps) {
  const { label, help, required, optional, off, end, inline, className, type = "text", icon, before, after, wipe, lines, most, placeholder, autoComplete, onEnter } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), el = useRef<HTMLInputElement & HTMLTextAreaElement>(null), [was, setWas] = useState<string | null>(null), Icon = icon && v.set[icon]
  const a = useAnswer<string>({ ...props, id, start: "", empty: (s) => !s.trim(), root, own: (s) => { const over = most ? [...s].length - most : 0; return over > 0 ? `${over} ${over === 1 ? "letter" : "letters"} too many` : usual[type]?.(s) ?? null } })
  const left = most ? most - [...a.value].length : 0, write = (s: string) => { setWas(null); a.put(s) }
  const set = (e: (HTMLInputElement & HTMLTextAreaElement) | null) => { el.current = e; a.native(e) }
  const own = {
    ref: set, id, name: props.name, value: a.value, placeholder, autoComplete, required, readOnly: !!off, "aria-invalid": !!a.says || undefined, "aria-describedby": `${id}says`, ...(inline && { "aria-label": label }), ...(off && { "aria-disabled": true }),
    onChange: (e: { target: { value: string } }) => write(e.target.value), onBlur: a.leave,
  }
  const pad = v.size === "small" ? 10 : v.size === "large" ? 16 : 12
  return (
    <Frame v={v} id={id} root={root} label={label} optional={optional} help={help} says={a.says} off={off} fine={a.fine} inline={inline} className={className} data-part={props["data-part"]}
      end={end ?? (most && a.value ? <span className={left < 0 ? "font-medium text-ink" : ""}>{left < 0 ? `${-left} too many` : left ? `${left} left` : "Full"}</span> : undefined)}>
      <Box v={v} wrong={!!a.says} off={!!off} style={{ paddingInlineStart: pad, paddingInlineEnd: wipe || after ? 3 : pad }} className={lines ? "items-start! py-2" : ""}>
        {Icon && <span className="me-2 grid shrink-0 place-items-center text-soft" style={{ width: v.icon, height: lines ? 20 : undefined }}><Icon size={v.icon} /></span>}
        {inline && <span aria-hidden className="me-1.5 shrink-0 text-soft">{label}</span>}
        {before !== undefined && <span className="me-1 shrink-0 text-soft">{before}</span>}
        {lines ? (
          // The same words once more, unseen, hold the box open: it is as tall as they are.
          <span className="grid min-w-0 flex-1 leading-5 pointer-coarse:text-[16px]">
            <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-pre-wrap wrap-anywhere" style={{ minHeight: lines * 20 }}>{a.value}{"\u200b"}</span>
            <textarea {...own} rows={1} className={`col-start-1 row-start-1 h-full w-full resize-none overflow-hidden leading-5 ${TYPED}`} />
          </span>
        ) : <input {...own} size={1} type={type} onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") onEnter?.(); if (e.key === "Escape" && wipe && a.value) { e.stopPropagation(); setWas(a.value); a.put("") } }} className={`min-w-0 flex-1 self-stretch truncate [&::-webkit-search-cancel-button]:hidden ${TYPED}`} />}
        {after !== undefined && <span className="ms-2 me-[9px] shrink-0 text-soft">{after}</span>}
        {/* In the same spot: first it empties, then it brings back. Nothing written is ever lost by a slip. */}
        {wipe && !off && <span className={`ms-1 ${a.value || was ? "" : "invisible"} ${lines ? "-my-[5px]" : ""}`}><Mini v={v} data-slot="clear" icon={a.value ? "close" : "undo"} says={a.value ? `Clear ${label.toLowerCase()}` : "Bring it back"} onPress={() => { if (a.value) { setWas(a.value); a.put("") } else if (was) { a.put(was); setWas(null) } el.current?.focus() }} /></span>}
      </Box>
    </Frame>
  )
}
