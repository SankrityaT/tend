// What an agent in a chat calls to ask a question that has a few answers. Needs no other package, and runs on a server too.
import { plain as clean, strangers } from "../../lib/told"
import type { IconName } from "@/components/icons"

/** The icons an agent may name. Few, and each with one meaning. */
const MARKS = ["people", "file", "image", "chart", "web", "folder", "bell", "clock", "place", "history", "send", "edit", "share", "download", "link", "note", "video", "sound", "code", "sheet"] as const satisfies readonly IconName[]
export type Asked = { question: string; many: boolean; options: { id: string; name: string; note?: string; icon?: IconName }[] }

/** Give this to the model as it is. */
export const choiceTool = {
  name: "ask_choice",
  description: [
    "Asks the person one question with two to six answers to press, inside your answer. Use it when you can't go on without knowing, and the answers can be listed.",
    "Don't use it for yes or no, for something you can find out yourself, or for a thing with a sensible usual way: do that, and say so.",
    "Stop after calling it. You will be sent what they took. Don't write the answers in your text as well.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "One short question, ending in a question mark" },
      many: { type: "boolean", description: "True if more than one can be taken" },
      options: {
        type: "array", minItems: 2, maxItems: 6, description: "What you would advise comes first",
        items: { type: "object", properties: { name: { type: "string", description: "One to five words" }, note: { type: "string", description: "What it means for them, in a few words: a price, a time, what is lost" }, icon: { type: "string", enum: MARKS } }, required: ["name"], additionalProperties: false },
      },
    },
    required: ["question", "options"],
    additionalProperties: false,
  },
} as const

export type Shown = { ok: true; asked: Asked; /** Send this back to the model as the tool's result. */ tell: string } | { ok: false; tell: string }

/** Turns what the model sent into a question to show, or into words it can act on. */
export function showChoice(sent: unknown): Shown {
  let raw = sent
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { raw = null }
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, question = clean(g.question), list = Array.isArray(g.options) ? g.options : [], wrong: string[] = strangers(choiceTool.inputSchema, raw), options: Asked["options"] = []
  if (!question) wrong.push("Send a question.")
  else if (question.length > 140) wrong.push(`The question has ${question.length} letters. Keep it under 140, and put the rest in your text.`)
  if (list.length < 2) wrong.push("Send at least two options. With one there is nothing to choose.")
  if (list.length > 6) wrong.push(`That is ${list.length} options. Six at most: leave out what they would hardly take.`)
  for (const o of list.slice(0, 6)) {
    const x = (typeof o === "string" ? { name: o } : o && typeof o === "object" ? o : {}) as Record<string, unknown>, name = clean(x.name), note = clean(x.note), icon = MARKS.find((m) => m === x.icon)
    if (!name) { wrong.push("Every option needs a name."); continue }
    if (name.length > 40) { wrong.push(`“${name}” is too long. Five words at most, the rest goes in its note.`); continue }
    if (note.length > 90) { wrong.push(`The note of “${name}” is too long. Say it in a few words.`); continue }
    if (options.some((y) => y.name.toLowerCase() === name.toLowerCase())) { wrong.push(`“${name}” is in it twice.`); continue }
    options.push({ id: `${options.length + 1}`, name, ...(note && { note }), ...(icon && { icon }) })
  }
  if (!wrong.length && options.length === 2 && options.every((o) => /^(yes|no|ok|okay|sure|cancel)\b/i.test(o.name))) wrong.push("That is a yes or no question. Ask it in words, or name what each answer does.")
  if (wrong.length) return { ok: false, tell: `No question was shown. Put this right and call it again:\n${wrong.map((w) => `- ${w}`).join("\n")}` }
  // An icon on some and not on others looks like a mistake.
  if (options.some((o) => !o.icon)) for (const o of options) delete o.icon
  return { ok: true, asked: { question, many: g.many === true, options }, tell: `The person sees the question with ${options.length} answers. They haven't answered yet.` }
}

/** What to send to the model once they have. */
export const tellChoice = (asked: Asked, ids: string[]) => `They took: ${asked.options.filter((o) => ids.includes(o.id)).map((o) => o.name).join(", ")}.`
