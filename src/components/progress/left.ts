// How long it still takes, in words nobody has to take back. No clock in here: it is told the time.
import type { Words } from "./types"

type How = Parameters<Words["left"]>[0]
/** From short to long, and up to how many seconds each is said. */
const SAYS: [upto: number, how: How, n: number][] = [
  [9, "soon", 0], [44, "under", 0], [90, "minute", 1], ...[2, 3, 4].map((n): [number, How, number] => [n * 60 + 30, "minutes", n]), [360, "minutes", 5], [510, "minutes", 7], ...[10, 15, 20, 25].map((n): [number, How, number] => [n * 60 + 150, "minutes", n]),
  [40 * 60, "half", 30], [52 * 60, "minutes", 45], [85 * 60, "hour", 1], ...[2, 3, 4, 5, 6, 8, 10, 12, 16, 20].map((n): [number, How, number] => [n * 3600 + (n < 6 ? 1800 : 3600), "hours", n]), [Infinity, "day", 1],
]

export class TimeLeft {
  /** When, and how much was done by then, from 0 to 1. */
  private marks: [t: number, x: number][] = []
  /** How long it took from one to the next, lately. */
  private gaps: number[] = []
  private said = -1
  private since = 0
  private more = 0
  private longer = -Infinity
  /** Is told how far it is, whenever that changes. In seconds. */
  tell(x: number, t: number) {
    const last = this.marks.at(-1)
    if (last && last[1] === x) return
    if (last && x < last[1] * 0.5) { this.marks = []; this.gaps = []; this.said = -1; this.longer = -Infinity } // It began again.
    else if (last) {
      // A little less than before: one of the things fell, and what had come of it went with it. That is no other speed.
      if (x < last[1]) { const k = x / last[1]; this.marks = this.marks.map(([t, was]) => [t, was * k]) }
      // While it stood still it had no speed at all, so that time counts for nothing. But nobody may only have looked for a while: whatever was done meanwhile took its time.
      const gap = t - last[0], most = quiet(this.gaps), [first] = this.marks, pace = (last[1] - first[1]) / (last[0] - first[0]), took = pace > 0 ? (x - last[1]) / pace : 0
      if (this.gaps.length > 2 && gap > most) this.skip(Math.max(0, gap - Math.max(most / 5, took)))
      else { this.gaps.push(gap); if (this.gaps.length > 30) this.gaps.shift() }
    }
    this.marks.push([t, x])
    if (this.marks.length > 400) this.marks = this.marks.filter((_, i) => i < 1 || i % 2 || i > 300)
  }
  /** Somebody held it for so long. That is nobody's speed. */
  skip(seconds: number) { this.marks = this.marks.map(([t, x]) => [t + seconds, x]); this.since += seconds }
  /** For how long nothing has moved, once that is longer than usual. */
  still(t: number): number | null { const last = this.marks.at(-1), gap = last ? t - last[0] : 0; return last && gap >= quiet(this.gaps) ? gap : null }
  /** In seconds. Null for as long as nobody could know. */
  guess(now: number): number | null {
    const [first, last] = [this.marks[0], this.marks.at(-1)]
    if (!first || !last || this.marks.length < 4) return null
    const t = Math.min(now, last[0] + quiet(this.gaps))
    const went = t - first[0], far = last[1] - first[1]
    if (went < 2.5 || far <= 0.02) return null
    // How it went all along, and how it goes lately. Lately counts for more.
    const back = Math.max(6, went * 0.3), near = this.marks.findLast((m) => m[0] <= t - back) ?? first, lately = (last[1] - near[1]) / Math.max(0.5, t - near[0]), all = far / went, rate = 0.35 * all + 0.65 * (lately || all * 0.2)
    return rate > 0 ? (1 - last[1]) / rate : null
  }
  /** What to say, or null. A shorter time is said once it is sure to be, a longer one when the first can't be true any more, and never one right after the other. */
  says(t: number): { how: How; n: number; longer: boolean } | null {
    const s = this.guess(t)
    if (s === null) return null
    const at = SAYS.findIndex(([upto]) => s <= upto), now = this.said, held = t - this.since, put = (to: number, longer: boolean) => { this.said = to; this.since = t; this.more = 0; this.longer = longer ? t : -Infinity }
    if (now < 0) put(at, false)
    else if (at < now) { this.more = 0; if (s < SAYS[at][0] * 0.94 && (held > 6 || !at)) put(at, false) }
    else if (at > now && s > SAYS[now][0] * 1.2) { this.more ||= t; if (t - this.more > 3) put(at, true) }
    // The minute it spoke of has gone by, and it is still about a minute.
    else { this.more = 0; if (now > 1 && held > SAYS[now][0] * 0.75) put(now, true) }
    const [, how, n] = SAYS[this.said]
    return { how, n, longer: t - this.longer < 8 }
  }
}
/** How long nothing may move before it is worth a word: longer than it usually takes from one to the next. */
export const quiet = (gaps: number[]) => { const by = [...gaps].sort((a, b) => a - b), usual = by[Math.floor(by.length / 2)] ?? 0; return Math.min(120, Math.max(10, usual * 5)) }
/** Said in steps, so it doesn't count up in front of you. */
export const rounded = (seconds: number) => { const steps = [10, 20, 30, 45, 60, 120, 180, 300, 600, 900, 1200, 1800, 2700, 3600]; return seconds >= 7200 ? Math.floor(seconds / 3600) * 3600 : steps.findLast((s) => seconds >= s) ?? steps[0] }
