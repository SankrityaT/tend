"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type FormEvent, type ReactNode } from "react"
import { Button } from "@/components/buttons/button"
import type { ButtonProps, Doing } from "@/components/buttons/types"
import type { IconName } from "@/components/icons"
import { FormContext, goTo, type FormTalk, type Told } from "./answer"
import { calm } from "./clock"
import { FieldsContext, useFieldLook } from "./look"
import type { Look } from "./types"

/** What went in, by the name of each field. */
export type Values = Record<string, unknown>
/** By name, what is wrong with it: { email: "Someone uses this one already" }. */
export type Wrongs = Record<string, string>
type Answer = Wrongs | void | undefined | null | false
export type FormProps = Look & {
  children: ReactNode
  /** Called once all of it is right. Give back what your server found wrong and it is said at the field. Throw, or give back false, and it says it didn't work. Nothing that was filled in is lost either way. */
  onSend?: (values: Values, d: Doing) => Answer | Promise<Answer>
  onChange?: (values: Values) => void
  /** What you know already, by name. It is filled in, so nobody is asked twice. */
  known?: Values
  /** A name for this form. What is filled in is then still there after a reload, until it is sent. Passwords and codes never are. */
  keep?: string
  /** How they stand. Without it, one under the other with room between. */
  className?: string
  "data-part"?: string
}
type Talk = { send: (d: Doing, from?: HTMLElement | null) => unknown; /** How many are said to be wrong. */ said: number; /** How many are, said or not. */ wrong: number }
const SendContext = createContext<Talk | null>(null)

const NS = "http://www.w3.org/2000/svg"
/** A thread shoots from the button to the first thing that is wrong. Hot, since it is only there for a moment. */
function shoot(form: HTMLElement, from: HTMLElement, to: HTMLElement) {
  const f = form.getBoundingClientRect(), a = from.getBoundingClientRect(), t = (to.querySelector("[data-slot=box], [data-slot=code], [data-slot=square], [data-dot], [data-slot=chip], [data-slot=card], [data-slot=track], [data-slot=switch]") ?? to).getBoundingClientRect(), rtl = getComputedStyle(form).direction === "rtl"
  const x1 = (rtl ? a.right - 18 : a.left + 18) - f.left, y1 = a.top - f.top, x2 = (rtl ? t.right - Math.min(18, t.width / 2) : t.left + Math.min(18, t.width / 2)) - f.left, y2 = t.bottom - f.top, side = (rtl ? 1 : -1) * Math.min(26, Math.abs(y1 - y2) * 0.12)
  const svg = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path")
  svg.setAttribute("aria-hidden", "true"); svg.dataset.slot = "thread"; svg.style.cssText = "position:absolute;left:0;top:0;margin:0;border:0;width:1px;height:1px;overflow:visible;pointer-events:none;z-index:20;fill:none;stroke:var(--color-hot);stroke-width:1.75;stroke-linecap:round"
  p.setAttribute("d", `M${x1} ${y1}C${x1 + side} ${y1 + (y2 - y1) * 0.3} ${x2 + side} ${y1 + (y2 - y1) * 0.7} ${x2} ${y2}`); p.setAttribute("pathLength", "1"); svg.append(p); form.prepend(svg) // First, not last: "space-y" gives room under all but the last, and the button would hop.
  p.animate([{ strokeDasharray: "0 1.2", strokeDashoffset: 0 }, { strokeDasharray: ".55 1.2", strokeDashoffset: -0.12, offset: 0.4 }, { strokeDasharray: ".3 1.2", strokeDashoffset: -0.7, offset: 0.72 }, { strokeDasharray: "0 1.2", strokeDashoffset: -1 }], { duration: Math.min(520, 300 + Math.abs(y1 - y2) * 0.35), easing: "cubic-bezier(.3,.1,.3,1)" }).onfinish = () => svg.remove()
}

/** Puts fields together. Sent too early, it takes you to the first one that is wrong, and the button counts down as you put them right. */
export function Form(props: FormProps) {
  const { children, onSend, onChange, known: given, keep, className = "space-y-2", finish, icons, motion, size, shape, material, clear, room } = props
  const root = useRef<HTMLFormElement>(null), all = useRef(new Map<string, Told>()), [errors, setErrors] = useState<Wrongs>({}), [kept, setKept] = useState<Values>({}), [, seen] = useReducer((n: number) => n + 1, 0), last = useRef({ onSend, onChange }), going = useRef(false), due = useRef(0)
  useLayoutEffect(() => { last.current = { onSend, onChange } })
  const look = useMemo<Look>(() => ({ finish, icons, motion, size, shape, material, clear, room }), [finish, icons, motion, size, shape, material, clear, room]), v = useFieldLook(look)
  const values = useCallback(() => { const out: Values = {}; for (const t of all.current.values()) if (t.name) out[t.name] = t.value; return out }, [])
  // Kept in this tab only, and never what is secret.
  const place = keep && `fields:${keep}`
  useEffect(() => { if (!place) return; try { const s = sessionStorage.getItem(place); if (s) setKept(JSON.parse(s)) } catch { /* It starts empty. */ } }, [place])
  const changed = useCallback(() => {
    cancelAnimationFrame(due.current)
    due.current = requestAnimationFrame(() => { last.current.onChange?.(values()); if (place) try { const out: Values = {}; for (const t of all.current.values()) if (t.name && !t.secret) out[t.name] = t.value; sessionStorage.setItem(place, JSON.stringify(out)) } catch { /* No room, or not allowed: it works without. */ } })
  }, [values, place])
  useEffect(() => () => cancelAnimationFrame(due.current), [])

  const talk = useMemo<FormTalk>(() => ({
    known: { ...given, ...kept }, errors,
    tell: (id, t) => { const was = all.current.get(id); all.current.set(id, t); if (!was || was.wrong !== t.wrong || was.shown !== t.shown) seen(); if (was && was.value !== t.value) changed() },
    drop: (id) => { if (all.current.delete(id)) seen() },
    forget: (name) => setErrors((e) => { if (!(name in e)) return e; const { [name]: _, ...rest } = e; return rest }),
  }), [errors, given, kept, changed])
  /** In the order you see them. */
  const wrongs = () => [...all.current.values()].filter((t) => t.wrong).sort((a, b) => { const x = a.root(), y = b.root(); return x && y && x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1 })
  const visit = (from?: HTMLElement | null) => {
    const list = wrongs(), here = list.findIndex((t) => t.root()?.contains(document.activeElement)), next = list[0]
    if (!next) return
    for (const t of list) t.show()
    const el = (here >= 0 && list.length > 1 && from ? list[(here + 1) % list.length] : next).root()
    if (el && from && root.current && v.motion.line && !calm()) shoot(root.current, from, el)
    goTo(el)
  }
  const latest = useRef(visit)
  useLayoutEffect(() => { latest.current = visit })
  const send = useCallback((d: Doing, from?: HTMLElement | null) => {
    if ([...all.current.values()].some((t) => t.wrong)) return void latest.current(from)
    if (going.current) return
    const after = (r: Answer) => {
      going.current = false
      if (r === false) return false
      if (r && Object.keys(r).length) { setErrors(r); requestAnimationFrame(() => requestAnimationFrame(() => latest.current(from))); return false }
      if (place) try { cancelAnimationFrame(due.current); sessionStorage.removeItem(place) } catch { /* Nothing was kept. */ }
    }
    going.current = true
    try {
      const r = last.current.onSend?.(values(), d)
      return r instanceof Promise ? r.then(after, (e) => { going.current = false; throw e }) : after(r)
    } catch (e) { going.current = false; throw e }
  }, [values, place])
  const list = [...all.current.values()], bar: Talk = { send, said: list.filter((t) => t.wrong && t.shown).length, wrong: list.filter((t) => t.wrong).length }
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // Our own button has dealt with it. Any other that sends a form gets the same care.
    const by = (e.nativeEvent as SubmitEvent).submitter
    if (by?.hasAttribute("data-button")) return
    void send({ signal: new AbortController().signal, progress: () => {} }, by)
  }
  return (
    <FieldsContext value={look}><FormContext value={talk}><SendContext value={bar}>
      <form ref={root} noValidate onSubmit={onSubmit} data-part={props["data-part"]} className={`relative ${className}`}>{children}</form>
    </SendContext></FormContext></FieldsContext>
  )
}

/** The button of a form. While something is wrong it says how much is left, and a press takes you to the next one. */
export function Send({ children, icon: own = "send", says = {}, className = "", ...rest }: { /** False for none. */ icon?: IconName | false } & Pick<ButtonProps, "children" | "says" | "off" | "className" | "size" | "end" | "data-part">) {
  const icon = own || undefined, form = useContext(SendContext), v = useFieldLook({ size: rest.size }), root = useRef<HTMLSpanElement>(null), said = form?.said ?? 0, was = useRef(said), words = { busy: "Sending", done: "Sent", failed: "Try again", ...says }
  useLayoutEffect(() => {
    const from = was.current
    was.current = said
    if (from === said || !v.motion.turn || calm()) return
    // The words turn over like the digits do: down from above when there is more, up from below when there is less.
    root.current?.querySelector("[data-say=rest]")?.animate([{ translate: `0 ${said > from ? -9 : 9}px`, opacity: 0 }, { translate: `0 ${said > from ? 1.5 : -1.5}px`, opacity: 1, offset: 0.7 }, { translate: "0 0" }], { duration: 230, easing: "ease-out" })
  }, [said, v.motion.turn])
  return (
    <span ref={root} className={`inline-flex max-w-full ${className}`}>
      <Button {...v.looks} {...rest} className="w-full" type="submit" kind="main" icon={said ? "trouble" : icon} says={form?.wrong ? {} : words} room={[{ name: children, icon }, { name: "99 to fix", icon: "trouble" }, { name: words.busy, icon }, { name: words.done, icon: "done" }, { name: words.failed, icon: "again" }]}
        onPress={(d) => form?.send(d, root.current?.querySelector("button"))}>{said ? `${said} to fix` : children}</Button>
    </span>
  )
}
