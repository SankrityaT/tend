import type { ReactNode } from "react"
import type { Seen } from "./look"

export const SIDE = { small: 18, medium: 20, large: 22 }
export { FOCUS, HIT } from "./hit"

/** The words beside a small control. A press on them is a press on it. */
export const Words = ({ v, id, name, note, off, end }: { v: Seen; id: string; name: ReactNode; note?: ReactNode; off?: string | false; end?: ReactNode }) => (
  <label htmlFor={id} className={`flex min-w-0 flex-1 cursor-pointer items-baseline gap-3 select-none ${v.text} leading-5 ${off ? "text-soft" : ""}`}>
    <span className="min-w-0 flex-1 text-pretty">{name}{(off || note) && <span className="mt-0.5 block text-[13px] leading-[17px] text-pretty text-soft">{off || note}</span>}</span>
    {end !== undefined && <span className="shrink-0 text-[13px] text-soft tabular-nums">{end}</span>}
  </label>
)
export const ROW = "group/row relative flex items-start pointer-coarse:min-h-11 pointer-coarse:items-center"
