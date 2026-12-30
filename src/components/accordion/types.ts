import type { ReactNode } from "react"
import type { IconName, IconSet, IconSetName } from "@/components/icons"
import type { Finish, Size } from "@/components/buttons/types"

export type { Finish, Size } from "@/components/buttons/types"
/** Each can be switched off. All of them also follow the system setting. */
export type Motion = {
  /** What is in there comes down line by line, and each line turns to face you. */ blind: boolean
  /** The lines under a name come apart a little when you point at it. */ loosen: boolean
  /** The line that is being written right now is drawn as far as it has come. */ writes: boolean
}
export type Look = { finish?: Finish; icons?: IconSetName | IconSet; size?: Size; motion?: Partial<Motion> }

export type Section = {
  id: string
  /** What is in it, in a few words. A question may be one. */
  name: string
  /** What it comes to, or how it is set now: "Yes, up to 8 kg". It is seen without opening anything. */
  says?: string
  icon?: IconName
  /** A face, a number or a colour, in place of the icon. */
  mark?: ReactNode
  /** What it opens to. A function is only asked for it once it is opened, and until then nothing can say how much it is. Left empty there is nothing to open, and it has no arrow. */
  body?: ReactNode | (() => ReactNode)
  /** done: a check in place of its icon. wrong: `says` tells what has to be put right. */
  state?: "done" | "wrong"
  /** What is going on in it right now, in words: "Looking at the timetable". */
  busy?: string
  /** Why it can't be opened now, in words for the person. It stands where `says` would, and nothing of its body is on the page until it is over. */
  off?: string | false
}
/** Everything it says by itself, for a page in another language. */
export type Words = { /** On the button for all of them. */ open: string; close: string; /** What its state is called for whoever can't see the icon. */ done: string; wrong: string }

export type AccordionProps = Look & {
  sections: Section[]
  /** What the sections have in common. A screen reader says it first. */
  label?: string
  /** Which ones are open. Left out, it keeps that itself. */
  open?: string[]
  /** Those that are open at first. The usual is none. */
  start?: string[]
  onChange?: (open: string[]) => void
  /** card: all of them on one card. cards: a card for each. line: no card, on a page that is one already. */
  look?: "card" | "cards" | "line"
  /** Opening one closes the one before. For steps that come one after another, never for things to compare. */
  one?: boolean
  /** With this there is a button that opens and closes all of them, at the end of the title. False says that it may still come, and keeps its height, so nothing moves when it does. */
  all?: boolean
  /** Stands over them, with `all` beside it. */
  title?: string
  /** Which heading a name is on this page: 2 to 6. The usual is 3. */
  level?: 2 | 3 | 4 | 5 | 6
  /** A name stays in sight while you read what is under it. It does, unless you say no. */
  stay?: boolean
  /** Each has an address of its own, #its-id, and opens for whoever comes with it. */
  links?: boolean
  /** What it says by itself: Open all, Close all, Done, To see to. */
  words?: Partial<Words>
  className?: string
}

export type MoreProps = Look & {
  /** One long text. Paragraphs, lists and pictures, whatever has lines. */
  children: ReactNode
  /** How many lines are read without asking for more. */
  lines?: number
  /** What pressing it does, what it does once all of it is there, and how many lines are left: (n) => `${n} more lines`. */
  words?: [open: string, close: string, left?: (lines: number) => string]
  /** Whether all of it is there. Left out, it keeps that itself. */
  open?: boolean
  start?: boolean
  onChange?: (open: boolean) => void
  className?: string
}
