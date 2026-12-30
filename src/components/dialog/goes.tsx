"use client"

import { useState, type CSSProperties, type ReactNode } from "react"
import { Button, Segments } from "@/components/buttons/buttons"
import { useInside } from "./look"
import { DialogBody, DialogFoot, DialogHead, DialogMain } from "./parts"
import type { QuestionProps, Thing } from "./types"

/** Prints on a table: each lies a little differently, and always the same way. */
const LEAN = [-5, 3.5, -2.5, 5, -3.5, 2.5, -4.5, 4], DROP = [2, -3, 3, -1, 2, -2, 1, -3]

function Picture({ thing, size }: { thing: Thing; size: number }) {
  const c = useInside(), Icon = c.icons.icons[thing.icon ?? "file"]
  return thing.picture ? <span className="block size-full overflow-hidden rounded-[inherit] *:block *:size-full">{thing.picture}</span> : <span className="grid size-full place-items-center rounded-[inherit] bg-panel text-ink"><Icon size={size} /></span>
}

/** A name that is too long loses its middle, so two that only end differently can be told apart. */
export function Named({ children: name }: { children: string }) {
  const at = name.lastIndexOf(" "), cut = at > 0 && name.length - at <= 8 ? at : name.length > 12 ? name.length - 6 : name.length
  return <span dir="auto" className="flex w-fit max-w-full whitespace-pre"><span className="min-w-0 truncate">{name.slice(0, cut)}</span><span className="shrink-0">{name.slice(cut)}</span></span>
}
/** Under a picture a name has two lines. Only what doesn't fit there, or has nowhere to break, loses its middle. */
const Under = ({ children: name }: { children: string }) => (name.length < 28 && /\S\s+\S/.test(name) ? <span dir="auto" className="block text-balance break-words">{name}</span> : <Named>{name}</Named>)
/** Where one lay: marked as the seat of a dialog is. A light goes over it while the work goes on. */
const Seat = ({ i, on, n, did }: { i: number; on: boolean; n: number; did: boolean }) => <span aria-hidden data-goes-seat={on ? (did ? "did" : "on") : ""} style={{ "--i": i, "--n": n } as CSSProperties} className="absolute inset-0 rounded-[inherit]" />

/** When the last one starts to go, so it is gone just as the button is full. */
const lasts = (hold: number) => Math.max(0, (hold || 900) - 300)

const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n)
/** The things themselves. While the button is held they go, one after the other. Let go, and they come back. */
export function DialogGoes({ things, more = 0, going: told }: { things: Thing[]; more?: number; going?: boolean }) {
  const c = useInside(), going = told ?? c.going > 0, most = 7, shown = things.slice(0, more || things.length > most ? most - 1 : most), left = more + things.length - shown.length, n = shown.length + (left ? 1 : 0)
  const slot = (i: number): CSSProperties => ({
    rotate: going ? `${i % 2 ? 9 : -9}deg` : undefined, translate: going ? "0 34px" : undefined, scale: going ? ".72" : undefined, opacity: going ? 0 : 1,
    ...(c.motion.go ? { transition: `rotate ${going ? ".34s" : ".28s"} ease-in, translate ${going ? ".34s" : ".28s"} var(--ease-out), scale .3s var(--ease-out), opacity ${going ? ".26s" : ".18s"} linear`, transitionDelay: going ? `${Math.round((i / Math.max(1, n - 1)) * lasts(c.going))}ms` : `${(n - i) * 14}ms` } : {}),
  })
  const print = (i: number, key: string, child: ReactNode, title?: string) => (
    <span key={key} title={title} style={{ rotate: `${LEAN[i % 8]}deg`, translate: `0 ${DROP[i % 8]}px`, zIndex: i }} className="relative -me-[13px] block aspect-square w-0 max-w-[76px] flex-1 rounded-[9px]">
      <Seat i={i} n={n} on={going} did={c.did} />
      <span style={slot(i)} className="relative block size-full rounded-[inherit] bg-[light-dark(#fff,#e9e6e0)] p-[3px] shadow-[0_0_0_.5px_rgb(30_20_10/.16),0_2px_5px_-1px_rgb(30_20_10/.28)]">{child}</span>
    </span>
  )
  return (
    <div data-part="goes" data-going={going || undefined} role="img" aria-label={`${shown.map((t) => t.name).join(", ")}${left ? ` and ${left} more` : ""}`} className="flex justify-center ps-4 pe-[29px] pt-3 pb-3">
      {shown.map((t, i) => print(i, t.id, <span className="block size-full rounded-[6px]"><Picture thing={t} size={22} /></span>, t.name))}
      {left > 0 && print(shown.length, "more", <span className="grid size-full place-items-center rounded-[6px] bg-[light-dark(#efece6,#d9d5cd)] text-[15px] font-semibold text-[#2a2825] tabular-nums">+{short(left)}</span>)}
    </div>
  )
}

/** The same things, each of which can be left out. */
export function DialogPicks({ things, out, onChange }: { things: Thing[]; out: Set<string>; onChange: (out: Set<string>) => void }) {
  const c = useInside(), Done = c.icons.icons.done
  const flip = (id: string) => { const next = new Set(out); if (!next.delete(id)) next.add(id); onChange(next) }
  return (
    <ul data-part="goes" data-going={c.going > 0 || undefined} className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1.5">
      {things.map((t, i) => {
        const on = !out.has(t.id), gone = c.going > 0 && on
        return (
          <li key={t.id} className="min-w-0">
            <button type="button" aria-pressed={on} title={t.name} onClick={() => flip(t.id)} className="group block w-full rounded-(--in) p-1.5 text-start hover:bg-wash">
              <span className="relative block rounded-[max(4px,calc(var(--in)-6px))]"><Seat i={i} n={things.length} on={gone} did={c.did} /><span style={gone ? { opacity: 0, scale: ".8", transitionDelay: `${(i / Math.max(1, things.length - 1)) * lasts(c.going)}ms` } : undefined} className={`relative block aspect-[4/3] w-full rounded-[max(4px,calc(var(--in)-6px))] ${c.motion.go ? "transition-[opacity,scale] duration-300 ease-out motion-reduce:transition-none" : ""}`}>
                <span className={`block size-full rounded-[inherit] ${c.motion.go ? "transition-[opacity,scale,filter] duration-200 motion-reduce:transition-none" : ""} ${on ? "" : "scale-[.92] opacity-40 grayscale"}`}><Picture thing={t} size={20} /></span>
                <span className={`absolute end-1 top-1 grid size-[18px] place-items-center rounded-full shadow-[0_0_0_1.5px_var(--color-shell),0_1px_3px_rgb(20_14_8/.3)] ${on ? "bg-ink text-page" : "bg-shell/85 text-transparent"}`}><Done size={11} /></span>
              </span></span>
              <span className={`mt-1 block px-0.5 text-[12px] leading-4 ${on ? "text-ink" : "text-dim"}`}><Under>{t.name}</Under></span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** A question before something happens: what it is about, what else comes with it, and two answers of the same size. Put it in a Dialog, or in a DialogCard in an answer. */
export function DialogQuestion({ title, says, things = [], more, picks, also = [], choice, keep = "Keep", does, onDo, onKeep }: QuestionProps) {
  const c = useInside(), [out, setOut] = useState<Set<string>>(new Set()), [picked, setPicked] = useState(choice?.value), left = things.filter((t) => !out.has(t.id))
  return (
    <>
      <DialogHead title={title} says={says} />
      <DialogBody className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
        {things.length > 0 && (picks ? <DialogPicks things={things} out={out} onChange={setOut} /> : <DialogGoes things={things} more={more} />)}
        {choice && <div className="grid gap-1.5"><p className="px-2.5 text-[13px] text-soft">{choice.label}</p><Segments wide label={choice.label} value={picked!} onChange={setPicked} options={choice.options} /></div>}
        {also.length > 0 && <ul data-part="also" className="grid gap-1 px-2.5 pt-0.5 pb-1 text-[14px] leading-5 text-soft">{also.map((a) => { const Icon = c.icons.icons[a.icon]; return <li key={a.says} className="flex gap-2.5"><span className="mt-0.5 grid size-4 shrink-0 place-items-center text-ink"><Icon size={16} /></span><span className="min-w-0 text-pretty wrap-anywhere">{a.says}</span></li> })}</ul>}
      </DialogBody>
      {/* Both as wide: neither is pushed at you. The one that changes nothing is the dark one. Long words get the room they need, and a line of their own if there is none. */}
      <DialogFoot className={Math.max(does.name.length, keep.length) > 13 ? "flex-wrap *:min-w-fit *:flex-1" : "*:min-w-0 *:flex-1"}>
        <DialogMain kind={does.hold ? "quiet" : "main"} data-part="does" icon={does.icon} hold={does.hold} says={does.says} why={does.why} off={picks && !left.length && "Nothing is picked"} onPress={(d) => onDo(left, picked, d)}>{picks && things.length > 1 ? `${does.name} ${left.length}` : does.name}</DialogMain>
        <Keep main={!!does.hold} off={c.busy} onPress={onKeep}>{keep}</Keep>
      </DialogFoot>
    </>
  )
}
/** Has the keyboard first, so a quick Enter changes nothing. */
function Keep({ main, off, onPress, children }: { main: boolean; off: boolean; onPress: () => void; children: string }) {
  return <span data-first className="flex [&>button]:flex-1"><Button data-part="keep" kind={main ? "main" : "quiet"} off={off && "It has begun"} onPress={onPress}>{children}</Button></span>
}

const SMALL = "-ms-2 block size-8 rounded-[7px] bg-[light-dark(#fff,#e9e6e0)] p-[2px] shadow-[0_0_0_.5px_rgb(30_20_10/.16),0_1px_3px_rgb(30_20_10/.25)]"
/** What became of a question in an answer, in one line. */
export function DialogAnswered({ says, things = [], icon = "done", end }: { says: string; things?: Thing[]; icon?: "done" | "stopped" | "trouble"; end?: ReactNode }) {
  const c = useInside(), Icon = c.icons.icons[icon]
  return (
    <div className="flex min-h-12 items-center gap-2.5 py-1.5 ps-(--edge) pe-(--gap)">
      <span className="shrink-0 text-soft"><Icon size={16} /></span>
      <h2 id={c.title} role="status" className="min-w-0 flex-1 text-[14px] leading-5 font-medium text-pretty">{says}</h2>
      {things.length > 0 && <span aria-hidden className="flex shrink-0 ps-2">{things.slice(0, things.length > 4 ? 3 : 4).map((t, i) => <span key={t.id} style={{ rotate: `${LEAN[i]}deg` }} className={SMALL}><span className="block size-full rounded-[5px]"><Picture thing={t} size={14} /></span></span>)}
        {things.length > 4 && <span style={{ rotate: `${LEAN[3]}deg` }} className={SMALL}><span className="grid size-full place-items-center rounded-[5px] bg-[light-dark(#efece6,#d9d5cd)] text-[12px] font-semibold text-[#2a2825] tabular-nums">+{short(things.length - 3)}</span></span>}</span>}
      {end}
    </div>
  )
}
