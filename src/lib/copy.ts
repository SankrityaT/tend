/**
 * Puts words where a paste finds them, and says whether it worked.
 * It works on a plain http address too, where browsers have no clipboard for scripts: a phone that looks at your computer, or an app inside a company.
 * The focus stays where it is, so what closes when you leave it stays open.
 */
export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* Not there, or not allowed. The old way may still be. */ }
  let took = false
  const put = (e: ClipboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData?.setData("text/plain", text); took = !!e.clipboardData }
  const ask = () => { addEventListener("copy", put, true); try { return document.execCommand("copy") && took } catch { return false } finally { removeEventListener("copy", put, true) } }
  if (ask()) return true
  // Some only copy where something is picked. It has to lie in the dialog that is open, since nothing outside of it can be reached, and it is read only, or a phone brings up its keyboard.
  const el = document.createElement("textarea"), back = document.activeElement as HTMLElement | null
  el.value = text; el.readOnly = true; el.setAttribute("aria-hidden", "true"); el.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px"
  ;(back?.closest("dialog") ?? [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.body).append(el)
  el.focus({ preventScroll: true }); el.select()
  const ok = ask(); el.remove(); back?.focus({ preventScroll: true })
  return ok
}
