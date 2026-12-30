"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { Common } from "./types"

export type Told = { name?: string; /** Never kept anywhere: a password, a code. */ secret?: boolean; label: string; value: unknown; wrong: string | null; shown: boolean; root: () => HTMLElement | null; show: () => void }
/** What a form and the fields in it tell each other. */
export type FormTalk = { tell: (id: string, t: Told) => void; drop: (id: string) => void; known: Record<string, unknown>; errors: Record<string, string>; forget: (name: string) => void }
export const FormContext = createContext<FormTalk | null>(null)

type Own<T> = Pick<Common<T>, "label" | "name" | "value" | "defaultValue" | "onChange" | "required" | "missing" | "check" | "error" | "off"> & {
  id: string; secret?: boolean; start: T; empty: (v: T) => boolean; root: RefObject<HTMLElement | null>
  /** What is wrong with it whatever you ask for: 14 letters where 10 fit. */
  own?: (v: T) => string | null
}
type Native = HTMLInputElement | HTMLTextAreaElement

/**
 * One answer. It remembers what is filled in, and knows when to speak: not while you type, but when you leave it, or when the
 * form is sent. Once it is right it takes that back at once. A plain HTML form asks it the same things as ours does.
 */
export function useAnswer<T>(o: Own<T>) {
  const form = useContext(FormContext), known = o.name !== undefined && form ? form.known[o.name] : undefined
  const [own, setOwn] = useState<T>((o.value ?? known ?? o.defaultValue ?? o.start) as T), value = o.value !== undefined ? o.value : own
  const [said, setSaid] = useState<string | null>(null), [left, setLeft] = useState(false), [fresh, setFresh] = useState(0), [gone, setGone] = useState<unknown>(null), typed = useRef(false), native = useRef<Native | null>(null), last = useRef(o)
  useLayoutEffect(() => { last.current = o })
  const judge = (v: T): string | null => { const l = last.current; if (l.off) return null; if (l.empty(v)) return l.required ? l.missing ?? `${l.label} is still empty` : null; return l.own?.(v) || l.check?.(v) || null }
  const judgeNow = () => { if (o.off) return null; if (o.empty(value)) return o.required ? o.missing ?? `${o.label} is still empty` : null; return o.own?.(value) || o.check?.(value) || null }
  const wrong = judgeNow(), told = (o.error || (o.name && form?.errors[o.name])) || null, from = told && told !== gone ? told : null
  if (!told && gone !== null) setGone(null)
  // Right again, it is taken back in the same moment. Wrong in another way, the words wait until you leave.
  const says = from ?? (said !== null && wrong ? said : null)
  const latest = useRef({ value, wrong }), out = useRef(form)
  useLayoutEffect(() => { latest.current = { value, wrong }; out.current = form })

  const put = useCallback((v: T, byHand = true) => {
    const l = last.current
    if (byHand) typed.current = true
    setOwn(v); setGone(told); if (l.name) out.current?.forget(l.name)
    // Judged on what it is now, since a checker of yours may look at more than this one.
    if (!judge(v)) setSaid((s) => { if (s !== null) setLeft(true); return null })
    l.onChange?.(v)
  }, [told])
  /** You have gone on. Passing through an empty one says nothing: you may come back. */
  const leave = useCallback(() => { const { value, wrong } = latest.current; if (!typed.current) return; setLeft(true); setSaid(wrong); if (last.current.empty(value)) typed.current = !!wrong }, [])
  const show = useCallback(() => { setSaid(latest.current.wrong); setLeft(true) }, [])
  const taken = useCallback((el: Native | null) => { native.current = el }, [])

  // Found again after a reload, it comes in as if it had been there from the start.
  const given = useRef(known)
  useEffect(() => { if (known === undefined || given.current === known) return; given.current = known; if (typed.current) return; setOwn(known as T); last.current.onChange?.(known as T) }, [known])

  // The browser is told as well, so a plain form holds it back too, and asks us instead of drawing its own bubble.
  useEffect(() => { native.current?.setCustomValidity(from ?? wrong ?? "") })
  useEffect(() => {
    const el = native.current
    if (!el) return
    const bad = (e: Event) => {
      e.preventDefault(); show()
      const first = [...(el.form?.elements ?? [])].find((x) => x.tagName !== "FIELDSET" && "validity" in x && !(x as Native).validity.valid)
      if (first === el && !out.current) goTo(last.current.root.current)
    }
    const back = () => { const l = last.current; typed.current = false; setFresh((n) => n + 1); setOwn((l.defaultValue ?? l.start) as T); setSaid(null); setLeft(false); l.onChange?.((l.defaultValue ?? l.start) as T) }
    const f = el.form
    el.addEventListener("invalid", bad); f?.addEventListener("reset", back)
    return () => { el.removeEventListener("invalid", bad); f?.removeEventListener("reset", back) }
  }, [show])
  const shown = !!says
  useLayoutEffect(() => { form?.tell(o.id, { name: o.name, secret: o.secret, label: o.label, value, wrong: from ?? wrong, shown, root: () => last.current.root.current, show }) })
  useLayoutEffect(() => () => form?.drop(o.id), [form, o.id])
  return { value, put, leave, says, wrong, native: taken, fine: left && !wrong && !says && !o.empty(value), form, /** Goes up when the form is cleared, so what is half typed can go too. */ fresh }
}

/** Takes you to a field: into sight if it isn't, and with the keyboard in it. */
export function goTo(field: HTMLElement | null | undefined) {
  if (!field) return
  const el = field.querySelector<HTMLElement>("input:not([type=hidden]):not(:disabled), textarea, [tabindex='0']"), r = field.getBoundingClientRect()
  if (r.top < 72 || r.bottom > innerHeight - 24) field.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })
  el?.focus({ preventScroll: true })
}
