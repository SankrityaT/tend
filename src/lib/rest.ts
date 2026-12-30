/**
 * Where something stands when nobody presses it. A button that is pressed in is a little smaller, so what opens on the press and is measured
 * against it would stand beside its place by a pixel or two. `up` is the last one round it that can be pressed in.
 */
export function atRest(x: Element, up: Element = x) {
  let { left, right, top, bottom } = x.getBoundingClientRect()
  for (let e: Element | null = x; e; e = e === up ? null : e.parentElement) {
    const k = parseFloat(getComputedStyle(e).scale)
    if (!k || k === 1) continue
    const o = e.getBoundingClientRect(), midX = (o.left + o.right) / 2, midY = (o.top + o.bottom) / 2, out = (n: number, mid: number) => mid + (n - mid) / k
    left = out(left, midX); right = out(right, midX); top = out(top, midY); bottom = out(bottom, midY)
  }
  return { left, right, top, bottom }
}
