// How much of it is done, counted in one place: the wire, the ring, the words and what an agent is told all read it here. It knows nothing of a screen.
import type { ProgressProps, Thing, Work } from "./types"
import { amount, saysOf, WORDS } from "./words"

const count = (n?: number) => (Number.isFinite(n) ? Math.max(0, n!) : 0)
/** What it was given, made fit to be drawn: a total that isn't a number is one nobody knows, and nothing is ever less than none or more than all. */
export const workOf = (p: { things?: Thing[]; done?: number; total?: number; beat?: number }): Work => {
  if (p.things) return { things: p.things }
  if (p.beat !== undefined) return { beat: count(p.beat) }
  const total = p.total !== undefined && Number.isFinite(p.total) && p.total >= 0 ? p.total : undefined
  return { done: Math.min(count(p.done), total ?? Infinity), total }
}
/** So much is done, out of so much. What failed is done with, but not done. */
export function sumOf(w: Work) {
  if (!w.things) return { done: w.done ?? 0, total: w.total, share: w.total ? Math.min(1, w.done! / w.total) : undefined, failed: [] as Thing[], doing: [] as Thing[], over: w.total !== undefined && w.total > 0 && w.done! >= w.total }
  const by = (s: Thing["state"]) => w.things!.filter((t) => t.state === s), done = by("done"), failed = by("failed"), doing = by("doing"), much = (t: Thing) => (t.size! > 0 && Number.isFinite(t.size) ? t.size! : 1), weigh = (all: Thing[]) => all.reduce((n, t) => n + much(t), 0), all = weigh(w.things) - weigh(failed)
  return { done: done.length, total: w.things.length, share: all > 0 ? (weigh(done) + doing.reduce((n, t) => n + much(t) * Math.min(1, count(t.at)), 0)) / all : 0, failed, doing, over: w.things.length > 0 && done.length + failed.length === w.things.length }
}
/** Whether something goes on at this moment. */
export const goingOf = (w: Work, paused?: boolean) => !paused && (w.things ? w.things.some((t) => t.state === "doing") : w.total === undefined || w.done! < w.total)
/** Whether it is over. Where nobody knew how many there would be, it is over once somebody has said how it ended. */
export const wholeOf = (w: Work, end?: string) => { const s = sumOf(w); return s.over || !!end && s.total === undefined }
/** "24 of 42 photos". Things can be counted, also where nobody said what they are called: "1 of 3". Nothing to do is no share of anything: "0 files". */
export const wordsOf = (w: Work, p: Pick<ProgressProps, "unit" | "locale" | "words">) => {
  const { done, total } = sumOf(w), words = { ...WORDS, ...p.words }, n = (x: number) => amount(x, undefined, p.locale)[0]
  if (w.beat !== undefined) return ""
  if (total === 0 && (w.things || p.unit)) return amount(0, p.unit, p.locale).filter(Boolean).join(" ")
  return w.things && !p.unit ? words.of(n(done), n(total!), "") : saysOf(done, total, p.unit, words, p.locale)
}
