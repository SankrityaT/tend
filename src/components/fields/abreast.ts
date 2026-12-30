import { useLayoutEffect, useState, type RefObject } from "react"

/** How many stand in a row: as many as there is room for, but never so many that one is left over for the last. */
export const abreast = (n: number, fit: number) => { for (let c = Math.min(n, fit); c > 1; c--) if (n % c !== 1) return c; return n === 3 ? 1 : Math.max(1, Math.min(n, fit)) }
/** The same for a grid on the page, whose things need at least this much room. 0 until it has been measured. */
export function useAbreast(grid: RefObject<HTMLElement | null>, n: number, least: number, gap = 8) {
  const [row, setRow] = useState(0)
  useLayoutEffect(() => {
    const el = grid.current!, read = () => { const s = getComputedStyle(el); setRow(abreast(n, Math.floor((el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + gap) / (least + gap)))) }
    read(); const o = new ResizeObserver(read); o.observe(el); return () => o.disconnect()
  }, [n, least, gap])
  return row
}
