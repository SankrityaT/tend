import type { ReactNode } from "react"
import type { Finish, Size } from "@/components/buttons/types"
import type { IconName, IconSet, IconSetName } from "@/components/icons"

export type { Finish, Size } from "@/components/buttons/types"
/** Each can be switched off. All of them also follow the system setting. */
export type Motion = { /** A bead is flicked over and knocks against the others, which give by a pixel. */ knock: boolean; /** What fails drops off the wire, and hops back on. */ fall: boolean; /** At the end the beads close up into one line. */ join: boolean; /** Under the pointer a bead stands up. */ rise: boolean; /** Digits turn over. */ turn: boolean }
export type Look = { finish?: Finish; icons?: IconSetName | IconSet; motion?: Partial<Motion>; size?: Size }

/** waiting: its turn is still to come. doing: now. done. failed: it lies under the wire until it is tried again. */
export type State = "waiting" | "doing" | "done" | "failed"
/** One of the things to do: a photo, a file, a step. */
export type Thing = {
  id: string; name: string; state: State
  /** While it is being done, how far it is, from 0 to 1. Left out, it stands halfway across, and nobody is told a number that isn't known. */
  at?: number
  /** How much there is to it next to the others: bytes, minutes. What is larger takes more of the wire. */
  size?: number
  /** Why it failed, in words for the person: "Too large to send". */
  why?: string
  /** Trying it again would change nothing, because it is too large or gone. Then nothing offers to. */
  final?: boolean
  icon?: IconName
}
/** "photo" and "photos". "bytes" is written as MB and GB. Left out, things are counted, "1 of 3", and anything else is written as 57%. */
export type Unit = string | [one: string, many: string]

/** What is being done. One of three: the things themselves, so many out of so many, or only a sign of life. */
export type Work =
  | { /** The things themselves, in any order. Best of all: every bead is one of them, and says which. */ things: Thing[]; done?: undefined; total?: undefined; beat?: undefined }
  | { things?: undefined; /** So much of it is done. */ done: number; /** Out of so much. Left out, nobody knows how much there will be, and the wire has no end. */ total?: number; beat?: undefined }
  | { things?: undefined; done?: undefined; total?: undefined; /** Nothing is known but that it goes on. Raise it whenever something really happens: a line in the log, an answer from the other side. */ beat: number }

/** What it says by itself, for other languages and other words. */
export type Words = {
  /** "24 of 42 photos" */
  of: (done: string, total: string, unit: string) => string
  /** Where nobody knows how many there will be: "213 mails so far" */
  far: (done: string, unit: string) => string
  /** "2 didn’t go" */
  fell: (n: number) => string
  again: string; pause: string; on: string; stop: string; paused: string; stopped: string
  /** The time left. `n` counts minutes or hours. */
  left: (how: "soon" | "under" | "minute" | "minutes" | "half" | "hour" | "hours" | "day", n: number, /** It takes longer than it said before. */ longer: boolean, /** There is little room: "5 min left". */ short: boolean) => string
  /** How long nothing has moved, or how long all of it took. */
  still: (time: string) => string; took: (time: string) => string
  /** "20 seconds", "2 minutes" */
  time: (n: number, unit: "second" | "minute" | "hour") => string
  /** How a thing went, for whoever points at it. held: on its way, while all of it is paused. */
  is: Record<State, string> & { held?: string }
}

export type WireProps = Look & Work & {
  /** What is being done, for whoever can't see it. */
  label: string
  unit?: Unit
  /** Nothing goes on now, because somebody said so. What was on its way waits where it is, and cools. */
  paused?: boolean
  /** One of the things, pointed at somewhere else on the page. */
  point?: string | null
  /** The thing under the pointer, or null. */
  onPoint?: (id: string | null) => void
  locale?: string
  words?: Partial<Words>
  className?: string
  "data-part"?: string
}
export type RingProps = Omit<WireProps, "size" | "point" | "onPoint"> & { /** How wide, in px. */ across?: number; /** Stands in the middle: a number, an icon. */ children?: ReactNode }

export type ProgressProps = WireProps & {
  /** What it is at just now, where there are no things to name: "Copying harbour.mov". Before it begins, whatever is worth knowing: "For Maya, Sam and Ines". */
  now?: string
  /** When it began, in milliseconds, if that was before it was drawn here. Whatever time it was held doesn't count, so move it on by that. */
  since?: number
  /** When it was over, in milliseconds. With since it says how long all of it took, also to whoever comes back a day later. */
  until?: number
  /** Your own words for the time left, if you know better. False says nothing about how long, before the end or after it. If nothing moves any more it still says so. */
  left?: string | false
  /** Your own words for the end, in place of the number: "All 42 are in the album". If something fell, the number stays. Where nobody knows how many there are, this is what ends it. */
  end?: string
  /** One thing to press before anything has begun: { name: "Send 42 photos", icon: "send", act }. It stands where Pause will be, so nothing moves when it begins. */
  begin?: { name: string; icon?: IconName; act: () => unknown }
  /** Tries again what fell, all of it or one. After a stop it goes on: with every id that is still to come, or with none where there are no things to name. */
  onAgain?: (ids: string[]) => void
  /** With it there is a button that holds it and lets it go on. */
  onPause?: (paused: boolean) => void
  /** With it there is a button that stops it for good. */
  onStop?: () => void
  /** Somebody stopped it. What is done stays done. */
  stopped?: boolean
}
/** A job in a few steps that come one after another, each with its name under its own stretch. */
export type StepsProps = Omit<ProgressProps, "things" | "done" | "total" | "beat" | "unit" | "now"> & { steps: Thing[] }

/** One of the things that fill something. */
export type Fill = { id: string; name: string; size: number; icon?: IconName; /** Any CSS colour. Left out, it gets one of the six for data. */ color?: string; /** Why it has to stay: "Needed to answer at all". */ stays?: string }
/** What something is full of: a disk, a plan, what a model can keep in mind. */
export type MeterProps = Look & {
  label: string; parts: Fill[]; total: number; unit?: Unit
  /** Those lifted off the wire to see what would be free. Nothing is gone yet. */
  out?: string[]; onOut?: (ids: string[]) => void
  /** Takes them out for good. With it there is a button. */
  onTake?: (ids: string[]) => unknown
  /** On that button, starting with a verb: "Take out". */
  take?: string
  locale?: string; className?: string; "data-part"?: string
  words?: Partial<MeterWords>
}
export type MeterWords = { /** Below, until somebody presses one. An empty one says nothing. */ hint: string; /** "69k free" */ free: (n: string, unit: string) => string; /** With something lifted off: "Without Files" */ without: (names: string[]) => string; over: (n: string, unit: string) => string; back: string }

/** Counted by hand: glasses, pages, sets. The beads are pushed over with a finger or the keys. */
export type TallyProps = Look & {
  label: string; total: number; unit?: Unit
  value?: number; defaultValue?: number
  onChange?: (n: number) => void
  /** Why it can't be changed now. */
  off?: string | false
  /** For a form: it is sent under this name. */
  name?: string
  locale?: string; words?: Partial<Pick<Words, "of">>; className?: string; "data-part"?: string
}
