"use client"

import { createContext, useContext, type CSSProperties } from "react"
import { iconSets, type IconSet } from "@/components/icons"
import taste from "./dialog.taste.json"
import type { Finish, Look, Material, Motion } from "./types"

export const ALL: Motion = { grow: true, back: true, size: true, go: true, press: true }
export const STILL = { press: false, glide: false, swap: false, heat: false }

/** What the parts in a dialog know about it. */
export type Inside = {
  finish: Finish; icons: IconSet; motion: Motion; material: Material; narrow: boolean
  /** The ids its title and first words go by. */
  title: string; says: string
  /** Asks to leave. */
  leave: () => void
  /** The main button did it: closes without asking about changes. */
  finished: () => void
  busy: boolean; setBusy: (b: boolean) => void
  /** The work went well. */
  did: boolean; setDid: (b: boolean) => void
  /** Someone is holding the button that does it, and for how many milliseconds they have to. 0: nobody is. */
  going: number; setGoing: (ms: number) => void
  trouble: string | null; setTrouble: (t: string | null) => void
  /** Closing was asked for while something was changed. */
  asking: boolean; stay: () => void; drop: () => void; changed?: string
  /** A sheet: its handle, and whether it can be made taller. */
  sheet: boolean; taller: boolean | null; flip: () => void
  /** In an answer or on a page, not over it: there is nothing to close. */
  flat: boolean
  /** What is on it became longer or shorter. */
  fit: () => void
}
export const InsideContext = createContext<Inside | null>(null)
export const useInside = () => { const c = useContext(InsideContext); if (!c) throw new Error("Put this in a Dialog or a DialogCard"); return c }

export const setOf = (icons: Look["icons"] = "dots") => (typeof icons === "string" ? iconSets[icons] : icons)
export const vars = (finish: Finish) => ({ "--r": `${taste.finishes[finish].radius}px`, "--gap": `${taste.finishes[finish].gap}px`, "--in": `${taste.finishes[finish].radius - taste.finishes[finish].gap}px`, "--edge": `${taste.finishes[finish].gap + 10}px` }) as CSSProperties
/** Through glass the quiet words are a little stronger, so they can be read over anything. */
export const SEEN = { "--color-soft": "light-dark(#3a3937, #dad8d3)", "--color-dim": "light-dark(#4a4946, #cbc9c4)", "--color-wash": "light-dark(rgb(30 25 20 / .08), rgb(255 250 240 / .1))" } as CSSProperties
export const VEIL = "bg-[light-dark(rgb(46_38_28/.2),rgb(0_0_0/.5))]"
/** On a dialog that has stepped back: less than on the page, so it is still seen to lie on it. */
export const SHADE = "bg-[light-dark(rgb(46_38_28/.1),rgb(0_0_0/.34))]"

const RIM = "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:p-px after:bg-[linear-gradient(135deg,rgb(255_255_255/var(--rim)),rgb(255_255_255/calc(var(--rim)*.22))_35%_65%,rgb(255_255_255/calc(var(--rim)*.7)))] after:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]"
const DEEP = "0 2px 6px rgb(20 14 8 / .07), 0 18px 44px -12px rgb(20 14 8 / .34)"
const SOLID = "contrast-more:bg-shell! contrast-more:backdrop-filter-none! [@media(prefers-reduced-transparency:reduce)]:bg-shell! [@media(prefers-reduced-transparency:reduce)]:backdrop-filter-none!"
/** What the surface is made of, and its edge, which lies over it and holds its shadow. `flat`: it lies in an answer or on a page, so it throws no long shadow. */
export const surface = (material: Material, finish: Finish, clear: number, flat: boolean): { className: string; style: CSSProperties; edge: { className: string; style: CSSProperties } } => {
  if (material === "solid") return { className: "bg-shell", style: {}, edge: flat ? { className: { compact: "shadow-compact", soft: "shadow-soft", outline: "shadow-outline" }[finish], style: {} }
    : { className: "", style: { boxShadow: finish === "outline" ? "inset 0 0 0 1px var(--color-line), 0 14px 36px -14px rgb(20 14 8 / .3)" : `0 0 0 1px var(--color-edge), ${DEEP}, inset 0 1px 0 light-dark(#fff, rgb(255 250 240 / .08))` } } }
  return { className: SOLID, style: { background: `color-mix(in oklab, var(--color-shell) ${Math.round((1 - clear) * 100)}%, transparent)` }, edge: { className: `[--rim:light-dark(.95,.34)] ${RIM}`, style: { boxShadow: finish === "outline" ? "0 0 0 1px var(--color-line)" : `0 0 0 .5px light-dark(rgb(30 25 20 / .16), rgb(0 0 0 / .4)), ${DEEP}` } } }
}
