"use client"

import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useAnswer } from "./answer"
import { calm } from "./clock"
import { Box, Frame, Mini, TYPED, useFieldLook, useOwnId } from "./look"
import type { PasswordProps, Strength } from "./types"

const COMMON = /pass(word|wort)?|qwert|asdf|letmein|welcome|admin|iloveyou|monkey|dragon|12345|abc123|abcd/i
/** Long beats odd. It says the one thing that would help most now. */
export function strengthOf(s: string): Strength {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(s)).length, own = new Set(s.toLowerCase()).size, words = s.trim().split(/[\s\-_.]+/).filter((w) => w.length > 2).length
  if (!s) return { strands: 0, says: "Four odd words are hard to guess" }
  if (COMMON.test(s) && s.length < 20) return { strands: 1, says: "Too many people use it" }
  if (s.length < 8) return { strands: 1, says: `${8 - s.length} more ${8 - s.length === 1 ? "letter" : "letters"} at least` }
  if (own < 5) return { strands: 1, says: "Too much of the same" }
  const points = s.length + kinds * 2 + words * 2
  if (points < 17) return { strands: 2, says: "Another word would help most" }
  if (points < 24) return { strands: 3, says: "Good. One more word, and it is strong" }
  return { strands: 4, says: "Strong" }
}

/** The dots are those of the system: every font has them, and there they are round. */
const DOTS = "system-ui, sans-serif"
const W = 68, H = 14
/** Strands twisted into one line: a thread at first, a rope in the end. */
const strand = (n: number, of: number) => { const turns = of < 2 ? 0.8 : 1.3 + of * 0.3, tall = of < 2 ? 1 : 1.5 + of * 0.75; return `M${Array.from({ length: 49 }, (_, i) => { const u = i / 48; return `${(3 + u * (W - 6)).toFixed(1)} ${(H / 2 + Math.sin(u * turns * Math.PI * 2 + (n / of) * Math.PI * 2) * tall * Math.min(1, u * 9, (1 - u) * 9)).toFixed(2)}` }).join("L")}` }
export function Rope({ strands, moves }: { strands: number; moves: boolean }) {
  return (
    <svg aria-hidden data-strands={strands} width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 fill-none text-ink" strokeLinecap="round">
      {!strands && <path d={`M3 ${H / 2}H${W - 3}`} className="stroke-line" strokeWidth="1.5" />}
      {Array.from({ length: strands }, (_, i) => <path key={i} d={strand(i, strands)} pathLength={1} strokeWidth={strands > 2 ? 1.7 : 1.6} stroke="currentColor" opacity={i % 2 ? 0.62 : 1}
        style={{ strokeDasharray: "1.02 1" }} className={moves ? "transition-[d] duration-300 ease-out [animation:strand_.42s_ease-out] motion-reduce:animate-none motion-reduce:transition-none" : ""} />)}
    </svg>
  )
}

/** A password. Shown, each dot opens into its letter where that letter goes. New ones say what would make them stronger. */
export function PasswordField(props: PasswordProps) {
  const { label, help, required, optional, off, end, inline, className, kind = "current", measure = strengthOf } = props
  const v = useFieldLook(props), id = useOwnId(props.id), root = useRef<HTMLDivElement>(null), el = useRef<HTMLInputElement>(null), over = useRef<HTMLSpanElement>(null), [open, setOpen] = useState(false), [turning, setTurning] = useState<{ open: boolean; n: number } | null>(null)
  const a = useAnswer<string>({ ...props, id, secret: true, start: "", empty: (s) => !s, root, own: kind === "new" ? (s) => (measure(s).strands < 2 ? measure(s).says : null) : undefined })
  const strong = useMemo(() => (kind === "new" ? measure(a.value) : null), [kind, measure, a.value]), letters = [...a.value]
  const flip = () => {
    const i = el.current!, at = [i.selectionStart, i.selectionEnd] as const
    setOpen(!open)
    if (v.motion.turn && !calm() && a.value && letters.length < 60) setTurning((t) => ({ open: !open, n: (t?.n ?? 0) + 1 }))
    requestAnimationFrame(() => { if (document.activeElement === i) i.setSelectionRange(...at) })
  }
  useLayoutEffect(() => {
    if (!turning || !over.current) return
    // Dots are as wide as each other, letters are not: each goes from the one place to the other.
    const c = document.createElement("canvas").getContext("2d")!, s = getComputedStyle(over.current)
    c.font = `${s.fontWeight} ${s.fontSize} ${DOTS}`
    const dot = c.measureText("•").width
    c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    const x = letters.map((_, i) => c.measureText(letters.slice(0, i).join("")).width), wait = Math.min(16, 170 / letters.length), all: Animation[] = []
    ;[...over.current.children].forEach((cell, i) => {
      const [d, l] = cell.children as unknown as HTMLElement[], o = { duration: 190, delay: i * wait, easing: "ease-in-out", fill: "both" as const, direction: turning.open ? "normal" as const : "reverse" as const }
      all.push(cell.animate([{ transform: `translateX(${i * dot}px)` }, { transform: `translateX(${x[i]}px)` }], o))
      all.push(d.animate([{ transform: "none", opacity: 1 }, { transform: "scale(1.5,.2)", opacity: 0, offset: 0.5 }, { transform: "scale(1.5,0)", opacity: 0 }], o), l.animate([{ transform: "scaleY(0)", opacity: 0 }, { transform: "scaleY(.2)", opacity: 0, offset: 0.4 }, { transform: "none", opacity: 1 }], o))
    })
    const id = setTimeout(() => setTurning(null), 190 + letters.length * wait)
    return () => { clearTimeout(id); all.forEach((x) => x.cancel()) }
    // Typed on while it turns, the drawing goes and the words are there.
  }, [turning])
  const pad = v.size === "small" ? 10 : v.size === "large" ? 16 : 12
  return (
    <Frame v={v} id={id} root={root} label={label} optional={optional} help={strong ? (a.value || !help ? strong.says : help) : help} says={a.says} off={off} fine={a.fine} inline={inline} end={end ?? (strong && a.value ? <Rope strands={strong.strands} moves={v.motion.line} /> : undefined)} className={className} data-part={props["data-part"]} >
      <Box v={v} wrong={!!a.says} off={!!off} style={{ paddingInlineStart: pad, paddingInlineEnd: 3 }}>
        {inline && <span aria-hidden className="me-1.5 shrink-0 text-soft">{label}</span>}
        <span className="relative flex min-w-0 flex-1 self-stretch items-center">
          <input ref={(e) => { el.current = e; a.native(e) }} id={id} name={props.name} size={1} type={open ? "text" : "password"} value={a.value} required={required} readOnly={!!off} autoComplete={kind === "new" ? "new-password" : "current-password"} style={open ? undefined : { fontFamily: DOTS }} autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={!!a.says || undefined} aria-describedby={`${id}says`} aria-label={inline ? label : undefined}
            onChange={(e) => { setTurning(null); a.put(e.target.value) }} onBlur={a.leave} className={`w-full min-w-0 self-stretch ${TYPED} ${turning ? "text-transparent caret-ink" : ""}`} />
          {turning && <span ref={over} aria-hidden data-slot="turning" className="pointer-events-none absolute inset-0 flex items-center overflow-clip whitespace-pre pointer-coarse:text-[16px]">{letters.map((l, i) => <span key={i} className="absolute start-0"><span style={{ fontFamily: DOTS }} className="absolute start-0 inline-block">•</span><span className="inline-block origin-center">{l}</span></span>)}</span>}
        </span>
        {!off && <Mini v={v} data-slot="eye" icon={open ? "unseen" : "see"} says={open ? "Hide" : "Show"} onPress={flip} />}
      </Box>
    </Frame>
  )
}
