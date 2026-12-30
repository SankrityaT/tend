import type { ReactNode } from "react"
import type { Finish, Shape, Size } from "@/components/buttons/types"
import type { IconName, IconSet, IconSetName } from "@/components/icons"

export type { Finish, Shape, Size } from "@/components/buttons/types"
/** Each can be switched off. All of them also follow the system setting. */
export type Motion = { /** The line gives, goes slack and is pulled tight. */ line: boolean; /** Ticks are written, and a line is drawn round what you take. */ write: boolean; /** Switches, dots and handles have weight. */ weight: boolean; /** Digits and letters turn over. */ turn: boolean }
/** solid: a well in the page. frost: blurred behind. glass: the same, and its rim bends what is behind it. */
export type Material = "solid" | "frost" | "glass"
export type Look = { finish?: Finish; icons?: IconSetName | IconSet; motion?: Partial<Motion>; size?: Size; /** Left out, the finish decides. */ shape?: Shape; material?: Material; /** For frost and glass: how much of what is behind comes through, from 0 to 1. */ clear?: number; /** Lines kept below for what may be wrong, so nothing moves. One, unless a narrow field has much to say. */ room?: number }

/** What every field has, whatever is filled in. */
export type Common<T> = Look & {
  /** What it is, in a word or two. Always there to be read. */
  label: string
  /** One quiet line below: what to put here, or why it is asked. When something is wrong, that stands here instead. */
  help?: string
  /** What is wrong, told by you: what only a server can know. It goes when the answer changes. */
  error?: string | false | null
  /** It can't be left empty. */
  required?: boolean
  /** Said when it is empty and can't be: "What is it for?" */
  missing?: string
  /** Says so beside the label. */
  optional?: boolean
  /** Give back what is wrong, in words for the person, or nothing if it is right. */
  check?: (value: T) => string | null | undefined | false
  /** For a form: it is sent under this name. */
  name?: string
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Why it can't be changed now, in words for the person. */
  off?: string | false
  /** Something small at the end of the label's line. */
  end?: ReactNode
  /** For a row with buttons: the label stands inside, and what is wrong hangs below without taking room. */
  inline?: boolean
  className?: string
  id?: string
  "data-part"?: string
}

export type FieldProps = Common<string> & {
  type?: "text" | "email" | "url" | "tel" | "search"
  icon?: IconName
  /** Before the words: a picture, "https://". */
  before?: ReactNode
  /** After them: a unit, a small button. */
  after?: ReactNode
  /** A cross that empties it. Pressed again in the same spot, it brings the words back. */
  wipe?: boolean
  /** Several lines. It starts with this many and grows with what you write. */
  lines?: number
  /** The most letters. More can be typed and are never cut off, but it says how many are too many. */
  most?: number
  placeholder?: string
  autoComplete?: string
  onEnter?: () => void
}

export type NumberProps = Common<number | null> & {
  min?: number; max?: number; step?: number
  /** "people", "%", "kg". Give two for one and many: ["person", "people"]. */
  unit?: string | [string, string]
  /** "USD", "EUR". */
  money?: string
}
export type PasswordProps = Common<string> & {
  /** new: it is being made up, so it says how strong it is. current: it is only typed in. */
  kind?: "new" | "current"
  /** Your own measure: from 0 to 4 strands, and what would help. */
  measure?: (value: string) => Strength
}
export type Strength = { strands: number; says: string }
export type CodeProps = Common<string> & { /** How many boxes. */ length?: number; /** Letters as well as digits. */ letters?: boolean; /** Called once the last box is filled. */ onDone?: (code: string) => void }
export type Country = { id: string; name: string; code: string; /** How it is written: "## ### ## ##". */ groups: string; flag?: ReactNode }
/** Sent as "+46 70 123 45 67". */
export type PhoneProps = Common<string> & { countries?: Country[]; /** Where it starts. */ country?: string }

/** One of those to choose from. */
export type Choice = { id: string; name: string; icon?: IconName; /** A drawing of it, in place of the icon. */ mark?: ReactNode; note?: string; end?: ReactNode; /** Why not now. */ off?: string | false }
export type TagsProps = Common<string[]> & {
  icon?: IconName
  /** What there is to pick from. It shows while you type. */
  options?: Choice[]
  /** Only what is on the list can be added. */
  only?: boolean
  most?: number
  placeholder?: string
}
export type CheckProps = Common<boolean> & { note?: string; /** Some of what is under it, not all. */ some?: boolean }
export type SwitchProps = Common<boolean> & { icon?: IconName; note?: string; /** The switch stands before its words, not at the end of the line. */ first?: boolean }
export type ChecksProps = Common<string[]> & { options: Choice[]; /** One line on top that takes them all. */ all?: string }
export type RadiosProps = Common<string | null> & { options: Choice[]; /** Side by side. */ across?: boolean }
export type ChipsProps = (Common<string[]> & { many: true; /** How many at most. */ most?: number; options: Choice[] }) | (Common<string | null> & { many?: false; most?: undefined; options: Choice[] })
export type CardsProps = ChipsProps & { /** The least width of a card, in px. */ least?: number }

export type SliderProps = Look & Omit<Common<number>, "value" | "defaultValue" | "onChange" | "check" | "inline"> & {
  min?: number; max?: number; step?: number
  /** How a value is written: (n) => `$${n}`. */
  says?: (n: number) => string
  /** Named places on the line, or true for one at every step. */
  marks?: boolean | { at: number; name?: string }[]
  /** How many there are at each place along the line, from the least to the most. */
  bars?: number[]
  /** Standing up, this many px tall. */
  tall?: number
} & ({ two?: false; value?: number; defaultValue?: number; onChange?: (n: number) => void; check?: (n: number) => string | null | undefined | false } | { /** Two handles: from and to. */ two: true; value?: [number, number]; defaultValue?: [number, number]; onChange?: (n: [number, number]) => void; check?: (n: [number, number]) => string | null | undefined | false })
