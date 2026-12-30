import { strangers } from "../../lib/told"
import type { Thing } from "./types"

/** What an agent sends when it shows what it found. Ids and exact words, never a retelling. */
export type FoundInput = { for: string; things: { id: string; line?: string }[]; more?: number }
export type FoundThing = { thing: Thing; line?: string }
export type Shown = { ok: true; for: string; things: FoundThing[]; words: string[]; more: number; tell: string } | { ok: false; tell: string }

export const showFoundTool = {
  name: "show_found",
  description: "Shows what you found as a list inside your answer: each with its picture, its name and the line that matches. The person can open one or narrow the list down. Use it when you looked something up in their things and found two or more that fit. For one thing, name it in your answer. For their files alone, use show_files.",
  inputSchema: {
    type: "object",
    properties: {
      for: { type: "string", description: "What you looked for, in the few words that should be lit in the results: \"shade fern\". Not a sentence." },
      things: { type: "array", minItems: 2, maxItems: 12, description: "What fits, best first.", items: { type: "object", properties: { id: { type: "string", description: "Its id, exactly as your search gave it." }, line: { type: "string", description: "The words in its text that show why it is here, copied exactly. Leave it out if its name already says it." } }, required: ["id"], additionalProperties: false } },
      more: { type: "integer", minimum: 0, description: "How many others fit that you left out." },
    },
    required: ["for", "things"],
    additionalProperties: false,
  },
} as const

const flat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim()

/** Checks it against your own things. What isn't true isn't shown, and `tell` says it to the agent in words it can act on. */
export function showFound(input: unknown, { things }: { things: Thing[] | ((id: string) => Thing | undefined) }): Shown {
  let sent = input
  if (typeof sent === "string") try { sent = JSON.parse(sent) } catch { /* Said below, as what is missing. */ }
  const i = (typeof sent === "object" && sent ? sent : {}) as Partial<FoundInput>, no = (tell: string): Shown => ({ ok: false, tell }), asked = typeof i.for === "string" ? i.for.trim() : "", odd = strangers(showFoundTool.inputSchema, sent)
  if (odd.length) return no(odd.join(" "))
  if (!asked) return no("Say what you looked for in `for`, in a few words.")
  if (asked.length > 60) return no("`for` is lit in the results, so it is a few words, not a sentence. Send the words themselves.")
  if (!Array.isArray(i.things) || !i.things.length) return no("There is nothing in `things`. If you found nothing, say so in your answer and don't call this.")
  if (i.things.length > 12) return no(`${i.things.length} is too many to read in an answer. Send the best 12 at most, and how many you left out in \`more\`.`)
  const get = typeof things === "function" ? things : ((all) => (id: string) => all.get(id))(new Map(things.map((t) => [t.id, t]))), seen = new Set<string>(), out: FoundThing[] = [], strange: string[] = [], untrue: string[] = []
  for (const x of i.things) {
    const id = typeof x === "string" ? x : x?.id, t = typeof id === "string" ? get(id) : undefined
    if (!t) { strange.push(String(id)); continue }
    if (seen.has(t.id)) continue
    seen.add(t.id)
    const line = typeof x === "object" && typeof x.line === "string" && x.line.trim() ? x.line.trim() : undefined
    if (line && !flat(`${t.text ?? ""} ${t.note ?? ""} ${t.name}`).includes(flat(line))) { untrue.push(t.name); continue }
    out.push({ thing: t, line })
  }
  if (strange.length) return no(`There is nothing with the id ${strange.map((s) => `"${s}"`).join(", ")}. Use the ids your search gave you, and send all of it again.`)
  if (untrue.length) return no(`The line for ${untrue.join(", ")} isn't in it word for word. Copy it exactly or leave it out, and send all of it again.`)
  if (out.length < 2) return no(`Only ${out[0].thing.name} is in it, and one thing isn't a list. Name it in your answer instead, and say why it fits.`)
  const more = Number.isInteger(i.more) && i.more! > 0 ? i.more! : 0
  return { ok: true, for: asked, things: out, words: flat(asked).split(" ").filter(Boolean), more, tell: `Shown as a list in your answer: ${out.map((f) => f.thing.name).join(", ")}${more ? `, and that there are ${more} more` : ""}. Don't list them again. Say in a sentence what they have in common or which one to start with.` }
}
/** What the person did with it, as a line for the agent. */
export const whatTheyDid = (did: { opened: Thing } | { narrowed: string; left: number }) => "opened" in did ? `They opened "${did.opened.name}" (${did.opened.id}).` : `They narrowed the list down to "${did.narrowed}", which leaves ${did.left}.`
