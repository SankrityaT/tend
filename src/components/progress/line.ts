// What has room on the one line below the wire. It goes by how long the words are, so it is right at any width and in any language.

/** About how wide some words are at 13px, and rather a little more: within a tenth of it in most typefaces. Letters that fill a square are twice as wide. */
export const px = (s: string) => [...s].reduce((n, c) => n + (c > "\u2e80" ? 13.5 : /[iljtfrI.,:;'’|!()\s]/.test(c) ? 4 : /[mwMW@%—]/.test(c) ? 11.2 : /[A-Z\u0410-\u042f]/.test(c) ? 8.7 : 7.3), 0)
/** Whether two of them have room side by side in the line above, which is a little larger. If not, the name of the job is not what gives way. With `least` it may be cut, down to so much of it. */
export const beside = (a: string, b: string, wide: number, least = Infinity) => (Math.min(px(a), least) + px(b)) * 1.08 + 16 <= wide
/** Between two things on it, and what stands around the words of a button and of what didn't go. */
const GAP = 12, KEY = 40, FELL = 48
export type Said = {
  /** Which one is pointed at, and how it went. */
  told?: string
  /** "2 didn't go" */
  fell?: string
  /** What it is at. */
  name?: string
  /** How it ended, where the line above has no room for it. */
  end?: string
  time?: string
  /** The same in fewer words. */
  brief?: string
  /** Nothing goes on any more, so this is the least of it: how long it took, or "Stopped" next to a button that says "Go on". */
  over?: boolean
  /** The buttons at the end. An empty one has only its icon. */
  keys: string[]
}
/** How it ended goes first, then the time, then that something didn't go, then the name. Before any of them leaves, the time is said in fewer words. Whatever is cut has enough left to be understood, or isn't there. */
export function lineOf({ told, fell, name, end, time = "", brief = time, over, keys }: Said, wide: number): { /** The time, if there is room for it. */ time: string; name: string; /** What didn't go is only a number. */ short: boolean; /** The time stands at the start, because nothing else does. */ first: boolean } {
  const room = wide - (keys.length ? keys.reduce((n, k) => n + px(k) + KEY, GAP) : 0), enough = (s: string, has: number, least = 76) => has >= Math.min(least, px(s) + 8), after = (t: string) => room - (t ? px(t) + GAP : 0)
  const times = [...new Set([time, brief])], first = (fits: (t: string) => boolean) => times.find(fits)
  if (told) return { time: first((t) => after(t) >= px(told)) ?? "", name: "", short: false, first: false }
  if (end) return { time: first((t) => after(t) >= px(end) + 8) ?? "", name: end, short: false, first: false }
  if (fell) {
    const all = px(fell) + FELL, whole = first((t) => after(t) >= all) ?? (over && room >= all ? "" : undefined)
    if (whole !== undefined) return { time: whole, name: "", short: false, first: false }
    const has = room - FELL - GAP - 7, t = first((t) => px(t) + 8 <= has) ?? (enough(brief, has, 90) ? brief : "")
    return { time: t, name: "", short: after(t) < all, first: false }
  }
  const both = name ? first((t) => enough(name, after(t))) : undefined
  return { time: both ?? time, name: both === undefined ? "" : name!, short: false, first: !!time && both === undefined && (!!name || (wide < 380 && !!keys.length)) }
}
