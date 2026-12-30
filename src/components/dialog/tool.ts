// What an agent in a chat calls when it wants to do something with the person's own things that can't be undone. It names them by id, and your app says what they are. Needs no other package, and runs on a server too.
import { plain as clean, strangers } from "../../lib/told"
import type { IconName } from "@/components/icons"
import type { Says } from "@/components/buttons/types"

/** Something your app can do with things. Whether it can be undone is yours to say, never the agent's. */
export type Can = {
  id: string; /** What it does, for the agent: "Deletes photos for good". */ does: string
  /** A verb, for the button: "Delete". */ name: string; icon?: IconName; says?: Says
  /** It can be undone, so it is pressed and not held. Better still, let the agent do it and offer Undo. */ undo?: boolean
  /** One detail it needs, such as which album. The agent may suggest one, the person picks. */ choice?: { label: string; options: { id: string; name: string; icon?: IconName }[] }
  /** What else happens, and what stays: said by your app, so it is true. */ also?: { icon: IconName; says: string }[]
}
/** One of the person's things, as your app knows it. */
export type Has = { id: string; name: string; icon?: IconName }

/** Give this to the model as it is and put the ids in the system prompt, or call toolFor to have what the app can do in it. */
export const askFirstTool = {
  name: "ask_first",
  description: [
    "Asks the person before you do something with their own things that can't be undone: delete photos, send files, close accounts.",
    "They see the things themselves, take out the ones they want to keep, and say yes or no.",
    "Don't use it for what can be undone: do that and say so. Don't ask in words as well, and don't call it twice for the same thing.",
    "Nothing happens until they answer. You are told what they said yes to, and it may be fewer than you asked for.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      do: { type: "string", description: "Which action, from the list of the app" },
      things: { type: "array", minItems: 1, maxItems: 60, items: { type: "string" }, description: "The ids of the things it is about, exactly as you got them" },
      title: { type: "string", description: "Asks it in one short line that names what it is about: Delete 4 blurred photos?" },
      why: { type: "string", description: "Why these, in one sentence: They are out of focus, and each has a sharp one beside it." },
      choice: { type: "string", description: "If the action needs a detail: the option you suggest" },
    },
    required: ["do", "things", "title"],
    additionalProperties: false,
  },
} as const

/** The same tool, with what your app can do written into it. */
export function toolFor(can: Can[]) {
  const s = askFirstTool.inputSchema
  return { ...askFirstTool, description: `${askFirstTool.description} The app can: ${can.map((c) => `${c.id} (${c.does}${c.choice ? `; choice: ${c.choice.options.map((o) => o.id).join(", ")}` : ""})`).join("; ")}.`, inputSchema: { ...s, properties: { ...s.properties, do: { ...s.properties.do, enum: can.map((c) => c.id) } } } }
}

export type Question = { title: string; says?: string; things: Has[]; choice?: { label: string; options: { id: string; name: string; icon?: IconName }[]; value: string }; also?: { icon: IconName; says: string }[]; does: { name: string; icon?: IconName; says?: Says; hold: boolean } }
export type Asked = { ok: true; id: string; question: Question; /** Send this back to the model as the tool's result. */ tell: string } | { ok: false; tell: string }

/** Without marks that can't be seen, which can hide a word or turn it round. */
const list = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(", ")} and ${names.length - 8} more` : names.join(", "))

/** Turns what the model sent into a question, or into words it can act on. */
export function askFirst(sent: unknown, { can, things }: { can: Can[]; things: Has[] }): Asked {
  const no = (...w: string[]): Asked => ({ ok: false, tell: `Nothing was asked. Put this right and call it again:\n${w.map((x) => `- ${x}`).join("\n")}` })
  let raw = sent
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { raw = null }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return no("Send do, things and title.")
  const g = raw as Record<string, unknown>, act = can.find((c) => c.id === clean(g.do)), wrong: string[] = strangers(askFirstTool.inputSchema, raw)
  if (!act) wrong.push(`The app can't do ${clean(g.do) || "nothing"}. It can: ${can.map((c) => c.id).join(", ")}.`)
  const ids = [...new Set((Array.isArray(g.things) ? g.things : typeof g.things === "string" ? [g.things] : []).map((t) => (typeof t === "number" ? `${t}` : clean(t && typeof t === "object" ? (t as { id?: unknown }).id : t))).filter(Boolean))]
  if (!ids.length) wrong.push("Send things: the ids of what it is about.")
  if (ids.length > 60) wrong.push(`That is ${ids.length} things. Nobody can look at more than 60 at once: ask about a part of them.`)
  const known = ids.map((id) => things.find((t) => t.id === id)), lost = ids.filter((_, i) => !known[i])
  // One it made up would make the yes be about something else.
  if (lost.length) wrong.push(`There is no ${list(lost)}. Use the ids as you got them.`)
  const title = clean(g.title), why = clean(g.why)
  if (!title) wrong.push("Send a title that names what it is about.")
  else if (title.length > 70) wrong.push("The title is too long. One line, seventy letters at most. Reasons go in why.")
  // A number in the title that doesn't agree with what is shown is worse than none.
  const said = title.match(/^\D*?\b(\d{1,3})\b(?!\s*(?:%|[ap]\.?m|:))/)?.[1]
  if (said && ids.length && !lost.length && +said !== ids.length && !known.some((t) => t!.name.includes(said))) wrong.push(`The title says ${said}, and you sent ${ids.length} different things.`)
  if (why.length > 200) wrong.push("Say why in one sentence.")
  const wish = clean(g.choice), option = act?.choice?.options.find((o) => o.id === wish || o.name.toLowerCase() === wish.toLowerCase())
  if (act && wish && !act.choice) wrong.push(`${act.id} has nothing to choose. Leave choice out.`)
  if (act?.choice && wish && !option) wrong.push(`There is no ${wish} to choose. There is: ${act.choice.options.map((o) => o.id).join(", ")}.`)
  if (wrong.length || !act) return no(...wrong)
  return {
    ok: true, id: act.id,
    question: { title, ...(why && { says: why }), things: known as Has[], ...(act.choice && { choice: { ...act.choice, value: (option ?? act.choice.options[0]).id } }), ...(act.also && { also: act.also }), does: { name: act.name, icon: act.icon, says: act.says, hold: !act.undo } },
    tell: `The person sees the question with ${ids.length === 1 ? known[0]!.name : `${ids.length} things`} and hasn't answered. Nothing has been done. Stop here and wait for what they say.`,
  }
}

/** What the person said, in words for the model. Send it once they have answered, and only say it was done if it was. */
export function whatTheySaid(asked: Asked & { ok: true }, a: { yes: boolean; left?: Has[]; choice?: string; failed?: boolean }) {
  const { question: q } = asked, left = a.left ?? q.things, out = q.things.filter((t) => !left.some((l) => l.id === t.id)), option = q.choice?.options.find((o) => o.id === a.choice)?.name
  if (!a.yes) return `They said no. Nothing was done with any of the ${q.things.length}. Don't ask again unless they bring it up.`
  if (a.failed) return "They said yes, but it didn't work. Nothing was changed, and they can see that and try again."
  return `They said yes, and it is done: ${asked.id} for ${left.length} of ${q.things.length}${option ? ` (${option})` : ""}: ${list(left.map((t) => `${t.name} [${t.id}]`))}.${out.length ? ` They took out ${list(out.map((t) => `${t.name} [${t.id}]`))}: leave those alone.` : ""}`
}
