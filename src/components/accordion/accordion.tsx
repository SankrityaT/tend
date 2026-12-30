"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react"
import { flushSync } from "react-dom"
import { Button } from "@/components/buttons/button"
import { rem } from "@/components/buttons/look"
import { Work } from "@/components/buttons/work"
import { Alive } from "@/components/icons/alive"
import { Blind, Blinds } from "./blind"
import { DEAD, Pad, READ, SHOWN, Stack, TALLER, TEXT, useBlindLook, type Seen } from "./stack"
import type { AccordionProps, Section, Words } from "./types"

export { More } from "./more"

const SHEET = "relative rounded-(--radius) bg-(--sheet) [overflow:clip]"
/** Only while its own part is open, not one around it: a closed name has nothing to stay over, and pushed down it would lie on other words. */
const STAYS = "fade-under [[data-open]>div>&]:sticky [[data-open]>div>&]:top-(--stay,0px) [[data-moving]>div>&]:sticky [[data-moving]>div>&]:top-(--stay,0px)"
/** An outline lies over what is in it, so a name that stays on top doesn't cover it. */
const CAST = { compact: "shadow-compact", soft: "shadow-soft", outline: "after:pointer-events-none after:absolute after:inset-0 after:z-3 after:rounded-[inherit] after:shadow-outline" }

const WORDS: Words = { open: "Open all", close: "Close all", done: "Done", wrong: "To see to" }
/** There is something behind it, and it can be opened now. */
const opens = (s: Section) => !s.off && (!!s.busy || !(s.body === undefined || s.body === null || s.body === "" || s.body === false))
/** Whatever the keyboard goes to in there comes clear of the name that stays on top, with what stands over it. */
const CLEAR = "[&_:is(a,button,input,select,textarea,summary,[tabindex])]:[scroll-margin-top:calc(var(--stay,0px)+44px)]"

type OneProps = { s: Section; v: Seen; is: boolean; last: boolean; marks: boolean; kind: NonNullable<AccordionProps["look"]>; id: string; level: number; stay: boolean; region: boolean; links: boolean; words: Words; blinds: Blinds; onPick: (e: MouseEvent<HTMLButtonElement>) => void; onFound: () => void }
function One({ s, v, is, last, marks, kind, id, level, stay, region, links, words, blinds, onPick, onFound }: OneProps) {
  const section = useRef<HTMLElement>(null), head = useRef<HTMLHeadingElement>(null), box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), pad = useRef<HTMLDivElement>(null), turning = useRef<HTMLDivElement>(null), stack = useRef<HTMLDivElement>(null), blind = useRef<Blind | null>(null)
  const [first] = useState(is), [opened, setOpened] = useState(is), drew = useRef(is), now = useRef({ is, onFound, busy: !!s.busy }), H = `h${level}` as "h3", Fold = v.icons.icons.fold, off = s.off || undefined, can = opens(s), card = kind === "cards", onEdge = kind === "card" && last
  if (is && !opened) setOpened(true)
  useLayoutEffect(() => { now.current = { is, onFound, busy: !!s.busy } })

  useLayoutEffect(() => {
    // Until now a rule kept it out of sight, that only holds where there are scripts. From here on the blind does.
    body.current!.classList.remove("hidden")
    const b = new Blind({ section: section.current!, head: head.current!, box: box.current!, body: body.current!, pad: pad.current!, turning: turning.current!, /* A pad takes the room its sheets need, so its whole part has to know how many there are. */ stack: card ? section.current! : stack.current! }, now.current.is)
    blind.current = b; blinds.all.set(s.id, b); drew.current = now.current.is; b.measure(); b.rest()
    /** While it is written closed, the last line is drawn as far as its words go. */
    const writes = () => { const el = stack.current!, w = b.lines.at(-1)?.wide ?? 0, was = parseFloat(el.style.getPropertyValue("--w")) || 0, line = el.querySelector<HTMLElement>("[data-slot=now]"); if (line) line.style.transitionDuration = w < was ? "0s" : ""; el.style.setProperty("--w", w.toFixed(3)) }
    let id: ReturnType<typeof setTimeout> | undefined
    const again = () => { id = undefined; if (b.live) b.grown(); else if (!b.open) { b.measure(); if (now.current.busy) writes() } }, later = () => { id ??= setTimeout(again, 90) }
    const text = new MutationObserver(later), size = new ResizeObserver(() => { const tall = pad.current!.getBoundingClientRect().height; if (b.live) { if (Math.abs(tall - b.tall) > 1) b.grown() } else if (b.open) b.tall = tall; /* A name of two lines is taller, and what stays on top in here stands under it. */ section.current?.style.setProperty("--head", `${head.current?.offsetHeight ?? 0}px`) })
    text.observe(pad.current!, { childList: true, characterData: true, subtree: true }); size.observe(pad.current!); size.observe(head.current!); if (now.current.busy) writes()
    // The browser's own search has found something in there, or a link leads to it.
    const el = body.current!, found = () => { b.go(Infinity, false, { top: 0, bottom: 0 }); drew.current = true; now.current.onFound() }
    el.addEventListener("beforematch", found)
    return () => { clearTimeout(id); text.disconnect(); size.disconnect(); el.removeEventListener("beforematch", found); if (b.live) b.rest(); blinds.all.delete(s.id) }
  }, [s.id, blinds, card])
  useLayoutEffect(() => { if (drew.current !== is) { drew.current = is; blinds.go(s.id, is ? Infinity : 0, v.motion.blind) } }, [is, blinds, s.id, v.motion.blind])

  // On paper all of it is there, also what nobody has opened yet.
  const waits = !opened && !off && typeof s.body === "function"
  useEffect(() => { if (!waits) return; const all = () => flushSync(() => setOpened(true)); addEventListener("beforeprint", all); return () => removeEventListener("beforeprint", all) }, [waits])

  const icon = s.busy ? <Work name={s.icon ?? "think"} icons={v.icons} size={v.px} /> : s.state ? <Alive name={s.state === "done" ? "done" : "trouble"} icons={v.icons} size={v.px} /> : s.mark ?? (s.icon && <Alive name={s.icon} icons={v.icons} size={v.px} />), says = off ?? s.busy ?? s.says, state = marks && !s.busy && s.state && !off ? (s.state === "done" ? words.done : words.wrong) : ""
  return (
    <section ref={section} id={links ? s.id : undefined} data-section={s.id} data-open={first || undefined} className={`relative min-w-0 [scroll-margin-top:var(--stay,0px)] ${card ? "isolate [--n:1] mb-[calc((var(--n)-1)*3px)] print:[--n:1]!" : ""}`} style={{ "--under": "calc(var(--stay, 0px) + var(--head, var(--row)))" } as CSSProperties}>
      {card && <Pad v={v} part={!is} set={(el) => { stack.current = el }} busy={!!s.busy && !is} still={!marks} className={is || !can || !v.motion.loosen ? "" : "[@media(hover:hover)]:[[data-section]:hover>&]:[--pitch:4px] [[data-section]:active>&]:[--pitch:2px]!"} />}
      <div className={card ? "rounded-(--radius) py-1 [overflow:clip]" : "contents"}>
      <H ref={head} className={`peer/head group/head relative z-2 ${stay ? STAYS : ""} bg-(--sheet) font-medium`}>
        <button type="button" id={`${id}-name`} data-part="heading" data-slot="row" data-lively disabled={!can && !off} aria-expanded={can || off ? is : undefined} aria-controls={can ? `${id}-body` : undefined} aria-labelledby={`${id}-words`} aria-describedby={[state && `${id}-state`, says && `${id}-says`].filter(Boolean).join(" ") || undefined} aria-disabled={off ? true : undefined} onClick={onPick}
          className={`relative grid min-h-(--row) w-full content-center pointer-coarse:min-h-11 items-start gap-x-2.5 px-(--in) py-2 text-start outline-none select-none [-webkit-touch-callout:none] ${marks ? "grid-cols-[auto_minmax(0,1fr)_auto] print:grid-cols-[auto_minmax(0,1fr)] [@media(scripting:none)]:grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_auto] print:grid-cols-1 [@media(scripting:none)]:grid-cols-1"} ${can ? "cursor-pointer [@media(scripting:none)]:pointer-events-none" : "cursor-default"} ${is ? "" : "after:absolute after:inset-x-0 after:top-full after:h-(--zone)"}`}>
          {/* Lit while it is pressed, at once, and gone a little later. That is seen without a mouse, and without anything that moves. */}
          <span aria-hidden data-slot="lit" className={`pointer-events-none absolute -z-1 inset-x-(--gap) inset-y-[3px] rounded-(--inner) outline-2 -outline-offset-2 outline-transparent [:focus-visible>&]:outline-ink ${can ? "transition-colors duration-300 motion-reduce:transition-none [:active>&]:bg-wash [:active>&]:duration-0" : ""}`} />
          {marks && <span data-part={icon ? "mark" : undefined} data-slot="mark" className={`grid h-[1lh] min-w-(--px) place-items-center ${off ? "text-dim" : s.state === "wrong" ? "text-ink" : "text-soft"}`}>{icon}{state && <span id={`${id}-state`} className="sr-only">{state}</span>}</span>}
          <span className="flex min-w-0 flex-col items-start @md/acc:flex-row @md/acc:items-baseline @md/acc:gap-5">
            <span id={`${id}-words`} data-part="name" dir="auto" className={`max-w-full min-w-0 text-pretty wrap-break-word ${off ? "text-dim" : ""}`}>{s.name}</span>
            {says && <span id={`${id}-says`} data-part={s.busy ? "work" : "says"} dir="auto" onPointerEnter={(e) => { const el = e.currentTarget; el.title = el.scrollHeight > el.clientHeight + 1 ? says : "" }} className={`max-w-full min-w-0 text-[.934em] leading-[1.45] font-normal text-pretty wrap-break-word @md/acc:min-w-[34%] @md/acc:flex-1 @md/acc:text-end ${is || !can ? "" : "line-clamp-2 print:line-clamp-none"} ${s.state === "wrong" && !off ? "text-ink" : "text-soft"}`}>{says}</span>}
          </span>
          {!can ? <span aria-hidden className={`w-(--px) ${DEAD}`} /> : <span data-part="fold" className={`self-center text-soft group-active/head:text-ink [@media(hover:hover)]:group-hover/head:text-ink ${DEAD} ${v.motion.blind ? "transition-[scale] duration-320 ease-out motion-reduce:transition-none" : ""} ${is ? "-scale-y-100" : ""}`}><span className={`block ${v.motion.loosen ? "transition-[translate] duration-200 ease-out motion-reduce:transition-none [@media(hover:hover)]:group-hover/head:translate-y-[1.5px]" : ""}`}><Fold size={v.px} /></span></span>}
        </button>
      </H>
      <div ref={box} data-slot="box" style={first ? undefined : { height: 0, overflowY: "clip" }} className={`relative ${SHOWN}`}>
        <div ref={body} id={`${id}-body`} {...(region && is ? { role: "region", "aria-labelledby": `${id}-words` } : {})} className={`${first ? "" : "hidden"} ${READ} ${CLEAR}`} style={stay ? { "--stay": "var(--under)" } as CSSProperties : undefined}>
          <div ref={pad} data-part={is ? "text" : undefined} data-slot="text" className={`relative pe-(--in) pb-(--below) wrap-break-word text-soft ${marks ? "ps-(--in) @lg/acc:ps-[calc(var(--in)+var(--px)+10px)]" : "ps-(--in)"} [&>*+*]:mt-2.5 [&>:is(p,ul,ol)]:max-w-[580px] [&>p]:text-pretty`}>
            {!off && (opened || typeof s.body !== "function") ? (typeof s.body === "function" ? s.body() : typeof s.body === "string" ? s.body.split(/\n{2,}/).map((p, i) => <p key={i} dir="auto">{p}</p>) : s.body) : null}
          </div>
        </div>
        <div ref={turning} aria-hidden inert data-still data-slot="turning" className="pointer-events-none absolute inset-0" />
      </div>
      {!card && <Stack v={v} part={!is} set={(el) => { stack.current = el }} onEdge={onEdge} busy={!!s.busy && !is} still={!marks} className={`${onEdge ? "h-(--foot)" : "h-(--zone)"} ${is || !can || !v.motion.loosen ? "" : "[@media(hover:hover)]:peer-hover/head:[--pitch:4px] [@media(hover:hover)]:peer-hover/head:[&>i]:bg-bar peer-active/head:[--pitch:2px]!"}`} />}
      </div>
    </section>
  )
}

/**
 * One name for each part, and what is in it closed under it. Closed, its lines lie edge-on under the name: a short answer is one line, a long one five.
 * Press the name and they come down like a blind and turn to face you. The name you pressed doesn't move, and stays in sight while you read.
 */
export function Accordion(props: AccordionProps) {
  const { sections, label, open: told, start, onChange, look: kind = "card", one, all, title, level = 3, stay = true, links = false, className = "" } = props, words = { ...WORDS, ...props.words }, v = useBlindLook(props), uid = useId(), base = `a${uid.replace(/\W/g, "")}`
  const [mine, setMine] = useState<string[]>(start ?? []), open = told ?? mine, status = useRef<HTMLParagraphElement>(null), root = useRef<HTMLDivElement>(null), [blinds] = useState(() => new Blinds(() => root.current)), can = sections.filter(opens).map((s) => s.id), every = can.length > 0 && can.every((id) => open.includes(id))
  // What can't be opened any more has closed. It doesn't open by itself once it can be again.
  const kept = mine.filter((id) => !sections.some((s) => s.id === id && s.off)); if (kept.length < mine.length) setMine(kept)
  const set = (next: string[]) => { if (told === undefined) setMine(next); onChange?.(next) }
  const now = useRef({ open, set, can }); useLayoutEffect(() => { now.current = { open, set, can } })
  const pick = (s: Section, e: MouseEvent<HTMLButtonElement>) => {
    if (!opens(s)) return
    const is = open.includes(s.id)
    blinds.press(e.currentTarget.parentElement!)
    // With Alt it does the same to all of them.
    if (e.altKey && !one) return set(is ? [] : can)
    set(is ? open.filter((id) => id !== s.id) : one ? [s.id] : [...open, s.id])
  }

  useEffect(() => () => blinds.stop(), [blinds])
  // Work that begins in a part, and what has come of it, is said to whoever can't see it. A chat says by itself what comes in.
  const at = useRef<string[]>(null)
  useEffect(() => {
    const was = at.current, is = (at.current = sections.filter((s) => s.busy).map((s) => s.id)), both = (a?: string, b?: string | false) => [a, b].filter(Boolean).join(": ")
    if (!was || root.current!.closest("[role=log], [aria-live]")) return
    const said = [...sections.filter((s) => was.includes(s.id) && !is.includes(s.id)).map((s) => both(s.name, s.off || s.says)), ...sections.filter((s) => is.includes(s.id) && !was.includes(s.id)).map((s) => both(s.name, s.busy))]
    if (said.length) status.current!.textContent = said.join(". ")
  })
  // Narrower, the same words take more lines.
  useEffect(() => {
    let wide = root.current!.clientWidth, id: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => { const w = root.current?.clientWidth ?? 0; if (w === wide || !w) return; wide = w; clearTimeout(id); id = setTimeout(() => { for (const b of blinds.all.values()) if (b.live) b.grown(); else if (!b.open) b.measure() }, 120) })
    ro.observe(root.current!); return () => { clearTimeout(id); ro.disconnect() }
  }, [blinds])
  useEffect(() => {
    if (!links) return
    const go = () => { const id = decodeURIComponent(location.hash.slice(1)); if (!id || !blinds.all.has(id)) return; const { open, set, can } = now.current; if (can.includes(id) && !open.includes(id)) set(one ? [id] : [...open, id]); requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" })) }
    go(); addEventListener("hashchange", go); return () => removeEventListener("hashchange", go)
  }, [links, one, blinds])

  const f = v.f, bare = kind === "line", /* Work alone makes no room for icons: it comes and goes, and every name would go with it. Its line says it. */ marks = sections.some((s) => s.icon || s.mark || s.state), T = `h${Math.max(2, level - 1)}` as "h2"
  const vars = { "--floor": "var(--ground, var(--color-page))", "--sheet": bare || v.finish === "outline" ? "var(--floor)" : "var(--color-shell)", "--radius": `${f.radius}px`, "--gap": bare ? "-8px" : `${f.gap}px`, "--inner": bare ? "8px" : `${f.radius - f.gap}px`, "--edge": v.finish === "outline" ? "0px" : "-1px", "--in": bare ? "0px" : `${f.room}px`, "--row": rem(f.row + TALLER[v.size]), "--zone": `${f.zone}px`, "--foot": `${f.foot}px`, "--below": `${f.below}px`, "--px": `${v.px}px` } as CSSProperties
  return (
    <div ref={root} data-accordion data-look={kind} role={label ? "group" : undefined} aria-label={label} className={`@container/acc relative min-w-0 text-ink ${TEXT[v.size]} ${className}`} style={vars}>
      {(title || all) && <div className={`mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 ${bare ? "" : "ps-(--in)"}`}>
        {title && <T dir="auto" className="min-w-0 flex-auto text-[1.13em] font-semibold tracking-[-.01em] text-balance">{title}</T>}
        {/* Not there yet, but on its way: its height is kept, so no name moves when it comes. */}
        {all !== undefined && !one && <span data-part={all ? "all" : undefined} inert={!all} className={`ms-auto flex transition-opacity duration-300 motion-reduce:transition-none ${DEAD} ${all ? "" : "-ms-4! w-0 overflow-hidden opacity-0"}`}><Button finish={v.finish} icons={v.icons} size="small" room={[{ name: words.open }, { name: words.close }]} onPress={() => set(every ? [] : can)}>{every ? words.close : words.open}</Button></span>}
      </div>}
      <div data-slot={kind === "card" ? "card" : undefined} className={kind === "card" ? `${SHEET} ${CAST[v.finish]} pt-1.5` : kind === "cards" ? "grid grid-cols-1 gap-[18px]" : ""}>
        <div className={kind === "cards" ? "contents" : ""} style={{ "--ground": "var(--sheet)" } as CSSProperties}>
          {sections.map((s, i) => <One key={s.id} s={s} v={v} is={opens(s) && open.includes(s.id)} last={i === sections.length - 1} marks={marks} kind={kind} id={`${base}-${s.id.replace(/\s/g, "·")}`} level={level} stay={stay} region={sections.length < 7} links={links} words={words} blinds={blinds} onPick={(e) => pick(s, e)} onFound={() => { const { open, set } = now.current; if (!open.includes(s.id)) set(one ? [s.id] : [...open, s.id]) }} />)}
        </div>
      </div>
      <p ref={status} role="status" className="sr-only" />
    </div>
  )
}
