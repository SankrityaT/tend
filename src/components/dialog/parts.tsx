"use client"

import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react"
import { Button } from "@/components/buttons/buttons"
import type { IconName } from "@/components/icons"
import { useInside } from "./look"
import { still } from "./morph"
import type { MainProps } from "./types"

/** What it is, and the way out. On a sheet it is also what you take hold of. */
export function DialogHead({ title, says, icon, step, close = true, end }: { title: string; says?: ReactNode; icon?: IconName; /** Which step of how many, from 1. */ step?: [number, number]; close?: boolean; /** Beside the way out. */ end?: ReactNode }) {
  const c = useInside(), Icon = icon && c.icons.icons[icon]
  return (
    <header data-slot="head" data-part="head" className={`relative shrink-0 ${c.sheet ? "touch-none pt-3 select-none" : ""}`}>
      {c.sheet && (c.taller === null
        ? <span aria-hidden className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-bar" />
        : <button type="button" data-slot="grip" data-part="grip" aria-label={c.taller ? "Make it shorter" : "Make it taller"} aria-expanded={c.taller} onClick={c.flip} className="group absolute top-0 left-1/2 z-1 h-5 w-16 -translate-x-1/2 rounded-full after:absolute after:-inset-x-4 after:-top-2 after:h-11"><span className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-bar transition-[width,background-color] duration-200 group-hover:w-11 group-hover:bg-ink" /></button>)}
      <div className={`flex items-start gap-2 ps-(--edge) pt-(--gap) ${end || (close && !c.flat) ? "pe-(--gap)" : "pe-(--edge)"}`}>
        {Icon && <span className="mt-[9px] grid size-[18px] shrink-0 place-items-center text-soft"><Icon size={17} /></span>}
        <div className="min-w-0 flex-1 py-[6px]">
          <h2 id={c.title} className="text-[17px] leading-6 font-semibold tracking-[-.012em] text-balance wrap-anywhere">{title}</h2>
          {says && <p id={c.says} className="mt-0.5 text-[14px] leading-5 text-pretty wrap-anywhere text-soft">{says}</p>}
        </div>
        {step && <Steps at={step[0]} of={step[1]} smooth={c.motion.size} />}
        {end}
        {close && !c.flat && <span data-part="close" className={`shrink-0 transition-opacity duration-200 motion-reduce:transition-none ${c.busy ? "opacity-40" : ""}`}><Button bare kind="plain" icon="close" size="medium" says={{}} off={c.busy && "It stays until this is done"} onPress={c.leave}>Close</Button></span>}
      </div>
    </header>
  )
}

/** One mark for each step. The one you are at is long. */
function Steps({ at, of, smooth }: { at: number; of: number; smooth: boolean }) {
  return (
    <span role="img" aria-label={`Step ${at} of ${of}`} className="me-1 flex h-9 shrink-0 items-center gap-1">
      {Array.from({ length: of }, (_, i) => <span key={i} className={`h-1.5 rounded-full ${i + 1 === at ? "w-5 bg-ink" : i + 1 < at ? "w-1.5 bg-ink" : "w-1.5 bg-line"} ${smooth ? "transition-[width,background-color] duration-300 ease-out motion-reduce:transition-none" : ""}`} />)}
    </span>
  )
}

/** The part that scrolls, between a head and a foot that stay. Its words start where the title starts, and its boxes at the edge of the buttons. */
export function DialogBody({ children, className = "", gone }: { children: ReactNode; className?: string; /** Set by DialogSteps on the one that leaves. */ gone?: boolean }) {
  const c = useInside(), long = useRef<HTMLDivElement>(null), fit = c.fit
  useEffect(() => {
    if (gone) return
    const o = new ResizeObserver(() => fit())
    o.observe(long.current!)
    return () => o.disconnect()
  }, [fit, gone])
  return (
    <div data-slot="scroll" data-gone={gone || undefined} onPointerDown={c.asking ? c.stay : undefined} className={`hold-scroll min-h-0 flex-auto overflow-x-clip overflow-y-auto [scrollbar-width:none] ${c.flat ? "" : "fade-both"} ${c.asking ? "opacity-45" : ""} transition-opacity duration-200`}>
      <div ref={long} className={`px-(--gap) pt-1.5 pb-1 ${className}`}>{children}</div>
    </div>
  )
}

/** Words in the body, on the same edge as the title. */
export function DialogWords({ children, className = "" }: { children: ReactNode; className?: string }) { return <p className={`px-2.5 text-[14px] leading-5 text-pretty wrap-anywhere text-soft ${className}`}>{children}</p> }

/** The buttons. When something would be lost by closing, the question stands here, in the same place. */
export function DialogFoot({ children, className = "" }: { children: ReactNode; className?: string }) {
  const c = useInside(), Trouble = c.icons.icons.trouble, ask = c.asking, move = c.motion.size ? "transition-[opacity,translate,visibility] duration-260 ease-out motion-reduce:transition-none" : ""
  return (
    <footer data-slot="foot" data-part="foot" className="shrink-0">
      {c.trouble && <p role="alert" className="flex items-start gap-2.5 px-(--edge) pt-3 text-[14px] leading-5"><span className="mt-0.5 shrink-0"><Trouble size={16} /></span><span className="min-w-0 text-pretty wrap-anywhere">{c.trouble}</span></p>}
      <div className="grid grid-cols-[minmax(0,1fr)] p-(--gap)">
        <div inert={ask} className={`col-start-1 row-start-1 flex min-w-0 items-center gap-2 ${c.narrow ? "[&>[data-button=main]]:flex-1" : ""} ${ask ? "invisible translate-y-2.5 opacity-0" : ""} ${move} ${className}`}>{children}</div>
        {!c.flat && <div inert={!ask} role={ask ? "alert" : undefined} data-slot="unsaved" className={`col-start-1 row-start-1 flex min-w-0 items-center gap-2 ${ask ? "" : "invisible -translate-y-2.5 opacity-0"} ${move}`}>
          <p className="min-w-0 flex-1 ps-2.5 text-[14px] leading-[18px] text-pretty"><span className="font-medium">Leave without saving?</span>{c.changed && <span className="block text-[13px] text-soft">{c.changed}</span>}</p>
          <Button kind="plain" onPress={c.drop}>Leave</Button><Button kind="main" onPress={c.stay}>Stay</Button>
        </div>}
      </div>
    </footer>
  )
}

/** The button that does it. The dialog follows it: it stays while there is work, says why it failed, and goes when it is done. */
export function DialogMain({ why, says = {}, onPress, onPhase, ...rest }: MainProps) {
  const c = useInside(), over = useRef<ReturnType<typeof setTimeout>>(undefined), last = useRef(c)
  useLayoutEffect(() => { last.current = c })
  useEffect(() => () => clearTimeout(over.current), [])
  const go = () => last.current.finished()
  return (
    <Button kind="main" {...rest} says={says}
      onPress={async (d) => {
        c.setTrouble(null)
        try {
          const r = await onPress?.(d)
          if (r === false) throw new Error()
          if (!says.done) go()
          return r
        } catch (e) { if (!d.signal.aborted) c.setTrouble(why?.(e) ?? "That didn’t work."); throw e }
      }}
      onPhase={(p) => {
        c.setBusy(p === "busy" || p === "done"); c.setDid(p === "done")
        if (rest.hold) c.setGoing(p === "holding" || p === "busy" || p === "done" ? (rest.hold === true ? 900 : rest.hold) : 0)
        // Long enough to read that it went well.
        if (p === "done") over.current = setTimeout(go, 700)
        onPhase?.(p)
      }} />
  )
}

/** Several short questions, one at a time, in one dialog that is as tall as the one you are at. */
export function DialogSteps({ at, children }: { at: string; children: ReactNode }) {
  const c = useInside(), all = Children.toArray(children).filter(isValidElement) as ReactElement<{ id: string; children: ReactNode; className?: string }>[], ids = all.map((x) => x.props.id)
  const [now, setNow] = useState({ at, was: null as string | null, way: 1 }), box = useRef<HTMLDivElement>(null)
  if (now.at !== at) setNow({ at, was: c.motion.size ? now.at : null, way: ids.indexOf(at) > ids.indexOf(now.at) ? 1 : -1 })
  useEffect(() => { if (!now.was) return; const t = setTimeout(() => setNow((n) => ({ ...n, was: null })), 260); return () => clearTimeout(t) }, [now])
  // The keyboard goes along to what is asked now.
  const first = useRef(at)
  useEffect(() => {
    if (first.current === at) return
    first.current = at
    const el = box.current!.querySelector<HTMLElement>("[data-step]:not([data-gone])")
    if (!el || (document.activeElement && document.activeElement !== document.body && !el.closest("[data-dialog]")?.contains(document.activeElement))) return
    const field = matchMedia("(pointer: fine)").matches && el.querySelector<HTMLElement>("input, textarea")
    ;(field || el).focus({ preventScroll: true })
  }, [at])
  const moves = !!now.was && !(box.current && still(box.current))
  return (
    <div ref={box} className="relative flex min-h-0 flex-auto flex-col overflow-x-clip">
      {all.map((x) => {
        const is = x.props.id === at, leaves = x.props.id === now.was
        if (!is && !leaves) return null
        return (
          <div key={x.props.id} data-step={x.props.id} data-gone={leaves && !is ? "" : undefined} tabIndex={-1} inert={!is} style={{ "--go": `${(is ? 36 : -28) * now.way}px` } as CSSProperties}
            className={`flex min-h-0 flex-col outline-none [--from:var(--go)] rtl:[--from:calc(var(--go)*-1)] ${is ? `flex-auto ${moves ? "animate-[step-in_.32s_.06s_var(--ease-out)_backwards]" : ""}` : "pointer-events-none absolute inset-x-0 top-0 animate-[step-out_.12s_ease-out_both]"}`}>
            <DialogBody className={x.props.className} gone={!is}>{x.props.children}</DialogBody>
          </div>
        )
      })}
    </div>
  )
}
/** One of the steps. */
export function DialogStep(_: { id: string; children: ReactNode; className?: string }): ReactNode { return null }
