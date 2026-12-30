// What it says: how much of how much, and how long. In whole words, so nobody has to work anything out.
import type { MeterWords, Unit, Words } from "./types"

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`
export const WORDS: Words = {
  of: (done, total, unit) => `${done} of ${total}${unit && ` ${unit}`}`,
  far: (done, unit) => `${done}${unit && ` ${unit}`} so far`,
  fell: (n) => `${n} didn’t go`,
  again: "Try again", pause: "Pause", on: "Go on", stop: "Stop", paused: "Paused", stopped: "Stopped",
  left: (how, n, longer, short) => {
    if (short) { const says = { soon: "seconds", under: "under 1 min", minute: "1 min", minutes: `${n} min`, half: "30 min", hour: "1 hour", hours: `${n} hours`, day: "over a day" }[how]; return longer ? `Now ${says} left` : `${says[0].toUpperCase()}${says.slice(1)} left` }
    const says = { soon: "a few seconds", under: "less than a minute", minute: "about a minute", minutes: `about ${n} minutes`, half: "about half an hour", hour: "about an hour", hours: `about ${n} hours`, day: "more than a day" }[how]
    return longer ? `Now ${says} left` : `${says[0].toUpperCase()}${says.slice(1)} left`
  },
  still: (time) => `Nothing has moved for ${time}`, took: (time) => `Took ${time}`,
  time: (n, unit) => many(n, unit),
  is: { waiting: "still to come", doing: "on its way", held: "paused", done: "done", failed: "didn’t go" },
}
export const METER_WORDS: MeterWords = { hint: "Press one to see what it would free", free: (n, unit) => `${n}${unit && ` ${unit}`} free`, without: (names) => `Without ${names.length > 2 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(" and ")}`, over: (n, unit) => `${n}${unit && ` ${unit}`} too much`, back: "Put back" }

const SIZES = ["bytes", "KB", "MB", "GB", "TB"]
const short = (n: number, locale: string) => n.toLocaleString(locale, { maximumFractionDigits: n < 10 ? 1 : 0 })
const unitFor = (unit: Unit | undefined, n: number) => (!unit ? "" : typeof unit === "string" ? unit : unit[n === 1 ? 0 : 1])
/** "24 of 42 photos", "1.2 of 3.4 GB", "57%". Both numbers are in the same unit, so they can be compared at a look. */
export function saysOf(done: number, total: number | undefined, unit: Unit | undefined, words: Pick<Words, "of" | "far"> = WORDS, locale = "en"): string {
  if (unit === "bytes") {
    const most = Math.max(total ?? done, 1), k = Math.min(SIZES.length - 1, Math.floor(Math.log(most) / Math.log(1000) + 1e-9)), by = 1000 ** k
    // With a digit after the point on one, the other has one too, or 9.8 of 10 turns into 10 of 10 before it is done.
    const fine = k > 0 && most / by < 100, put = (n: number) => (n / by).toLocaleString(locale, { minimumFractionDigits: fine && n < total! ? 1 : 0, maximumFractionDigits: fine ? 1 : 0 }), cut = fine ? Math.floor((done / by) * 10 + 1e-9) / 10 * by : done
    return total === undefined ? words.far(put(done), SIZES[k]) : words.of(put(done >= total ? total : cut), put(total), SIZES[k])
  }
  if (total === undefined) return words.far(Math.floor(done).toLocaleString(locale), unitFor(unit, Math.floor(done)))
  // Never rounded up to all of it.
  if (!unit) return `${Math.floor(Math.max(0, Math.min(1, total > 0 ? done / total : 0)) * 100 + 1e-9).toLocaleString(locale)}%`
  return words.of(short(Math.floor(done), locale), short(total, locale), unitFor(unit, total))
}
/** One number with its unit, short: "84k", "1.2 GB", "3 seats". `most` is the largest of those it stands among, so they are all written alike. */
export function amount(n: number, unit: Unit | undefined, locale = "en", most = n): [number: string, unit: string] {
  if (unit === "bytes") { const k = n < 1 ? 0 : Math.min(SIZES.length - 1, Math.floor(Math.log(n) / Math.log(1000) + 1e-9)), by = 1000 ** k; return [short(n / by, locale), SIZES[k]] }
  const text = Math.abs(most) >= 10000 && Math.abs(n) >= 1000 ? new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: Math.abs(n) < 100000 && n % 1000 ? 1 : 0 }).format(n).replace("K", "k") : short(n, locale)
  return [text, unitFor(unit, n)]
}
/** How long something is, in one unit: "20 seconds", "2 minutes". */
export function span(seconds: number, words: Pick<Words, "time"> = WORDS): string {
  const s = Math.max(1, Math.round(seconds))
  return s < 55 ? words.time(s, "second") : s < 3300 ? words.time(Math.max(1, Math.round(s / 60)), "minute") : words.time(Math.max(1, Math.round(s / 3600)), "hour")
}
