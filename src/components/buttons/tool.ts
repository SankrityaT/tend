// What an agent in a chat calls to offer things to do under its answer. It picks from your list, so it can't offer what your app can't do. Needs no other package, and runs on a server too.
import { plain as clean, strangers } from "../../lib/told"
import type { IconName } from "@/components/icons"
import type { Says } from "./types"

/** Something your app can do. Whether it can be undone is yours to say, never the agent's. */
export type Can = { id: string; /** What it does, for the agent: "Sends the letter that is open". */ does: string; name: string; icon?: IconName; says?: Says; undo?: boolean }
export type Offered = Can & { main: boolean; hold: boolean; /** What it is about, as the agent sent it. */ about?: string; /** Its own, also when the same thing is offered twice. */ key: string }

/** Give this to the model as it is, and put the ids and `does` of your list in the system prompt, or call toolFor to have them in it. */
export const actionsTool = {
  name: "offer_actions",
  description: [
    "Puts up to three buttons under your answer, for what the person most likely wants to do next. They press one and the app does it. You don't.",
    "Only offer what the app can do. Leave it out when there is nothing obvious to do next.",
    "Afterwards don't name the buttons again. Never say that something was done: you will be told when it is.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      actions: {
        type: "array", minItems: 1, maxItems: 3, description: "The most likely one first",
        items: { type: "object", properties: { id: { type: "string", description: "Which one, from the list of the app" }, name: { type: "string", description: "Better words for it here, three or four at most. They start with the same word as the name in the app: Send it, Send to Ines" }, about: { type: "string", description: "What it is about, if there is more than one: a file name, an id" } }, required: ["id"], additionalProperties: false },
      },
    },
    required: ["actions"],
    additionalProperties: false,
  },
} as const

/** The same tool, with what your app can do written into it. */
export function toolFor(can: Can[]) {
  const s = actionsTool.inputSchema, items = s.properties.actions.items
  return { ...actionsTool, description: `${actionsTool.description} The app can: ${can.map((c) => `${c.id} (${c.does})`).join("; ")}.`, inputSchema: { ...s, properties: { actions: { ...s.properties.actions, items: { ...items, properties: { ...items.properties, id: { ...items.properties.id, enum: can.map((c) => c.id) } } } } } } }
}

export type Shown = { ok: true; actions: Offered[]; /** Send this back to the model as the tool's result. */ tell: string } | { ok: false; tell: string }

/** Without marks that can't be seen, which can hide a word or turn it round. */
const first = (s: string) => s.toLowerCase().split(/\s+/)[0]

/** Turns what the model sent into buttons, or into words it can act on. */
export function showActions(sent: unknown, { can }: { can: Can[] }): Shown {
  const no = (...w: string[]): Shown => ({ ok: false, tell: `No buttons were shown. Put this right and call it again:\n${w.map((x) => `- ${x}`).join("\n")}` })
  let raw = sent
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { raw = null }
  const list = raw && typeof raw === "object" ? (Array.isArray(raw) ? raw : (raw as { actions?: unknown }).actions) : null
  if (!Array.isArray(list) || !list.length) return no("Send actions: a list with one to three of them.")
  if (list.length > 3) return no(`That is ${list.length}. Three at most: only what is most likely next.`)
  const wrong: string[] = strangers(actionsTool.inputSchema, raw), actions: Offered[] = []
  for (const a of list) {
    const g = (typeof a === "string" ? { id: a } : a && typeof a === "object" ? a : {}) as Record<string, unknown>, str = (v: unknown) => (typeof v === "string" ? clean(v) || undefined : undefined), id = str(g.id), own = can.find((c) => c.id === id), name = str(g.name), about = str(g.about)
    if (!own) { wrong.push(`The app can't do ${id ?? "one without an id"}. It can: ${can.map((c) => c.id).join(", ")}.`); continue }
    if (name && (name.length > 28 || name.split(/\s+/).length > 5)) { wrong.push(`“${name}” is too long for a button. Four words at most.`); continue }
    // It may say more about it, never something else: Send can’t be offered as Save.
    if (name && first(name) !== first(own.name)) { wrong.push(`“${name}” is not what ${own.id} does. Its name has to start with “${own.name.split(/\s+/)[0]}”, as in “${own.name}”.`); continue }
    if (actions.some((x) => x.id === id && x.about === about)) { wrong.push(`${id} is in it twice.`); continue }
    if (actions.some((x) => x.name.toLowerCase() === (name ?? own.name).toLowerCase())) { wrong.push(`Two buttons say “${name ?? own.name}”. Give each a name that says which one it is.`); continue }
    // What can't be undone is never the easy one to press, whatever its place in the list.
    actions.push({ ...own, name: name ?? own.name, main: false, hold: !own.undo, key: `${own.id} ${about ?? ""}`, ...(about && { about }) })
  }
  if (wrong.length) return no(...wrong)
  const main = actions.find((a) => !a.hold)
  if (main) main.main = true
  return { ok: true, actions, tell: `The person sees ${actions.length === 1 ? "one button" : `${actions.length} buttons`}: ${actions.map((a) => a.name).join(", ")}.${actions.some((a) => a.hold) ? ` ${actions.filter((a) => a.hold).map((a) => a.name).join(" and ")} can't be undone, so it has to be held.` : ""} Nothing has been done yet.` }
}
