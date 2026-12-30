"use client"

import { useRef } from "react"
import { rem } from "@/components/buttons/look"
import { useAnswer } from "./answer"
import { Bare } from "./bare"
import { Says, useFieldLook, useOwnId } from "./look"
import { ROW, Words } from "./row"
import type { SwitchProps } from "./types"

/** On or off, with its words beside it. It counts at once. */
export function Switch(props: SwitchProps) {
  const { label, note, icon, first, help, required, off, className } = props, v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), Icon = icon && v.set[icon]
  const a = useAnswer<boolean>({ ...props, missing: props.missing ?? "This has to be on", id, start: false, empty: (on) => !on, root }), on = a.value, speaks = !!(required || help || props.check || props.error !== undefined)
  const control = <Bare on={on} onChange={a.put} id={id} name={props.name} required={required} off={off} size={v.size} weight={v.motion.weight} outline={v.finish === "outline"} wrong={!!a.says} says={`${id}says`} tell={a.native} onLeave={a.leave} />
  return (
    <div ref={root} data-field data-wrong={a.says ? "" : undefined} data-part={props["data-part"]} className={`relative min-w-0 text-start ${className ?? ""}`}>
      <div className={`${ROW} gap-3 py-1.5`} style={{ minHeight: rem(v.height - 4) }}>
        {first && control}
        {Icon && <span className={`grid h-5 shrink-0 place-items-center ${on ? "text-ink" : "text-soft"}`}><Icon size={v.icon} /></span>}
        <Words v={v} id={id} name={label} note={note} off={off} end={props.end} />
        {!first && control}
      </div>
      <Says v={v} id={id} says={a.says} words={help} tight={!speaks} />
    </div>
  )
}
