import type { IconName, IconSet } from "./types"

/**
 * An icon that acts out what it means when you point at what it stands on: a bell rings, a pencil writes, a folder opens.
 * The movement belongs to the meaning, not to the drawing, so it works with every set, yours too (components/theme.css, "Alive").
 * Put data-lively on whatever is pointed at. Under data-still, or for people who asked for less motion, it holds still.
 */
export function Alive({ name, icons, size, t }: { name: IconName; icons: IconSet; size: number; t?: number }) {
  const Icon = icons.icons[name]
  return <span data-alive={name} className="block"><Icon size={size} t={t} /></span>
}
