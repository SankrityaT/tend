// What an agent in a chat calls when it needs a few details at once: how many, when, from where. It names what it wants to know, and the right kind of field is drawn. Needs no other package, and runs on a server too.
import { line, plain as clean, strangers } from "../../lib/told"

const KINDS = ["text", "lines", "email", "phone", "number", "yes", "one", "many", "slider", "between", "tags"] as const
export type Kind = (typeof KINDS)[number]
export type Asks = {
  id: string; kind: Kind; label: string; help?: string; optional?: boolean
  options?: { id: string; name: string; note?: string }[]
  min?: number; max?: number; step?: number; unit?: string; money?: string; most?: number
  /** Filled in from the start, for the person to change. */ guess?: Answered
}
export type Answered = string | number | boolean | string[] | [number, number] | null
export type Answers = Record<string, Answered>
export type Asked = { title: string; why?: string; send: string; fields: Asks[] }

/** Give this to the model as it is. */
export const formTool = {
  name: "ask_form",
  description: [
    "Asks the person for two to five details at once, as a small form inside your answer. They fill it in and you get the answers back.",
    "Use it when you can't go on without them and would otherwise ask several questions one after the other. For one question with a few answers, offer a choice instead. For something open, ask in words.",
    "Only ask what you need now. Never ask for what they have told you: put it in guess, or leave it out.",
    "Never ask for passwords, codes, card numbers or keys.",
    "Pick the kind that is least work: one or many when the answers can be listed, slider when a rough amount will do, number when it has to be exact, yes for something that is on or off.",
    "Stop after calling it and wait. Don't list the questions in your text as well.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "What it is for, in a few words: A cabin for the weekend" },
      why: { type: "string", description: "One short sentence, only if it isn't plain why you ask" },
      send: { type: "string", description: "What the button says, starting with a verb: Find cabins" },
      fields: {
        type: "array", minItems: 2, maxItems: 5, description: "The easiest one first",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "A short name for you: guests" },
            kind: { type: "string", enum: KINDS, description: "text: a few words. lines: several sentences. number: exact, typed or stepped. yes: on or off. one: one of the options. many: several of them. slider: an amount between min and max. between: from and to, such as a price. tags: several words of their own" },
            label: { type: "string", description: "What it is, one to four words. No question mark: Guests" },
            help: { type: "string", description: "What to put there, only if it isn't plain" },
            optional: { type: "boolean", description: "True if you can go on without it" },
            options: { type: "array", minItems: 2, maxItems: 8, items: { type: "object", properties: { name: { type: "string", description: "One to three words" }, note: { type: "string", description: "What it means for them, in a few words" } }, required: ["name"], additionalProperties: false }, description: "For one and many. For tags: words to suggest" },
            min: { type: "number" }, max: { type: "number", description: "slider and between need min and max" }, step: { type: "number" },
            unit: { type: "string", description: "After a number: people, km, nights" }, money: { type: "string", description: "Instead of a unit, for an amount: USD, EUR" },
            most: { type: "number", description: "For many and tags: how many at most" },
            guess: { description: "What you already know or suppose. It is filled in and they can change it. For many and tags a list, for between two numbers, for yes true or false" },
          },
          required: ["kind", "label"], additionalProperties: false,
        },
      },
    },
    required: ["title", "fields"],
    additionalProperties: false,
  },
} as const

export type Shown = { ok: true; asked: Asked; /** Send this back to the model as the tool's result. */ tell: string } | { ok: false; tell: string }
const num = (n: unknown) => { const x = typeof n === "string" && n.trim() ? +n : n; return typeof x === "number" && Number.isFinite(x) ? x : undefined }
/** The signs that belong to a letter stay with it: Größe is größe, and दिन isn't दीन. */
const slug = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "")
/** What opens something or pays for it. Each only in the words that mean that: a token budget, a secret Santa and a pin on a map may be asked about. */
const SECRETS = [
  /\bpass ?(word|code|phrase|key)s?\b/i, /\bpin ?(code|number|no)\b/i, /^((your|the|my|current|new|card|sim|phone|bank|account|door|4.digit|four.digit) )*pin$/i, /\bcv[vc]2?\b/i, /\b(credit|debit|bank) ?card\b/i, /\bcard (number|no|code)\b/i,
  /\b(security|verification|confirmation|authenti(cation|cator)|auth|login|log.?in|sign.?in|access|activation|recovery|backup|reset|sms|one.time|single.use|two.factor|2.?fa|mfa) (code|pin|number|link|phrase)s?\b/i, /\b(otp|totp|2fa|mfa)\b/i, /\bcode\b.{0,16}\b(text|sms|e-?mail|app|authenticator|message|phone)(ed)?\b/i, /\bcode (we|they|you) (sent|got|received)\b/i,
  /\b(api|private|secret|encryption|ssh|licen[cs]e) ?keys?\b/i, /\b(client|app|shared|api) secret\b/i, /^(your |the )?secret( (word|phrase|question|answer|code))?$/i, /\bsecret (word|phrase|question|answer|code)\b/i, /\b(api|access|auth|bearer|session|refresh|personal|security|bot) tokens?\b/i, /^(your |the )?token$/i, /\b(seed|recovery|mnemonic) (phrase|words)\b/i, /\bsocial security\b/i, /\bssn\b/i,
]
const isSecret = (s: string) => SECRETS.some((r) => r.test(s))
/** One of it, and many: person, people. Words that aren't counted stay as they are: km, Celsius. */
export function unitsOf(unit = ""): [one: string, many: string] {
  const u = unit.trim(), odd = ({ people: "person", children: "child", knives: "knife", loaves: "loaf", halves: "half", shelves: "shelf", leaves: "leaf", men: "man", women: "woman", feet: "foot" } as Record<string, string>)[u.toLowerCase()]
  if (odd) return [odd, u]
  if (!/[aeiou].*s$|ys$/i.test(u) || /(ss|us|is|celsius|always)$/i.test(u) || u.length < 4) return [u, u]
  if (/(movies|cookies|calories|brownies|selfies|zombies)$|^(pies|ties)$/i.test(u)) return [u.slice(0, -1), u]
  if (/[^aeiou]ies$/i.test(u)) return [`${u.slice(0, -3)}y`, u]
  if (/(ss|x|zz|ch|sh)es$|(tomat|potat|her)oes$/i.test(u)) return [u.slice(0, -2), u]
  return [u.slice(0, -1), u]
}
const isMoney = (c: string) => { try { new Intl.NumberFormat("en-US", { style: "currency", currency: c }); return /^[A-Z]{3}$/.test(c) } catch { return false } }

/** Turns what the model sent into a form, or into words it can act on. `known` is what your app knows already, by id: those are not asked again. */
export function askForm(sent: unknown, { known = {} }: { known?: Answers } = {}): Shown {
  let raw = sent
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { raw = null }
  const no = (...w: string[]): Shown => ({ ok: false, tell: `No form was shown. Put this right and call it again:\n${w.map((x) => `- ${x}`).join("\n")}` })
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return no("Send a title and fields.")
  const g = raw as Record<string, unknown>, list = Array.isArray(g.fields) ? g.fields : [], wrong: string[] = strangers(formTool.inputSchema, raw), fields: Asks[] = [], had: string[] = [], title = clean(g.title), why = clean(g.why), send = clean(g.send) || "Send"
  if (!title) wrong.push("Send a title that says what it is for.")
  else if (title.length > 60) wrong.push("The title is too long. Sixty letters at most.")
  if (why.length > 160) wrong.push("Say why in one short sentence.")
  if (send.length > 24) wrong.push(`“${send}” is too long for a button. Three words at most.`)
  if (!list.length) wrong.push("Send fields: two to five of them.")
  else if (list.length === 1) wrong.push("That is one question. Ask it in words, or offer its answers as a choice. A form is for two to five.")
  else if (list.length > 5) wrong.push(`That is ${list.length} fields. Five at most: ask what you need first, and the rest once you know that.`)
  for (const f of list.slice(0, 5)) {
    const x = (f && typeof f === "object" ? f : {}) as Record<string, unknown>, label = clean(x.label).replace(/[:?]+$/, ""), kind = KINDS.find((k) => k === clean(x.kind)), own = slug(clean(x.id)), from = slug(label), help = clean(x.help)
    // Two names can differ by a sign that no id has room for: C and C++. Then the second one counts.
    const id = own || (from && !fields.some((y) => y.id === from) ? from : `${from || "field"}-${fields.length + 1}`)
    if (!label) { wrong.push("Every field needs a label."); continue }
    const at = `“${label}”`
    if (!kind) { wrong.push(`${at} has no kind there is. Kinds: ${KINDS.join(", ")}.`); continue }
    if (isSecret(label) || isSecret(clean(x.id).replace(/[_-]/g, " ")) || isSecret(help)) { wrong.push(`${at} asks for something that must never go into a chat. Leave it out, and let the app ask for it in its own place.`); continue }
    if (label.length > 36) { wrong.push(`${at} is too long. One to four words, the rest goes in help.`); continue }
    if (help.length > 90) { wrong.push(`The help of ${at} is too long. One short line.`); continue }
    if (fields.some((y) => y.id === id || y.label.toLowerCase() === label.toLowerCase())) { wrong.push(`${at} is in it twice.`); continue }
    if (known[id] !== undefined && known[id] !== null && known[id] !== "") { had.push(`${label}: ${known[id]}`); continue }
    const out: Asks = { id, kind, label, ...(help && { help }), ...(x.optional === true && { optional: true }) }
    if (Array.isArray(x.options)) {
      const names = x.options.map((o) => (typeof o === "object" && o ? { name: clean((o as { name?: unknown }).name), note: clean((o as { note?: unknown }).note) } : { name: clean(o), note: "" })).filter((o) => o.name), twice = names.find((o, i) => names.findIndex((p) => p.name.toLowerCase() === o.name.toLowerCase()) !== i), long = names.find((o) => o.name.length > 32 || o.note.length > 60)
      if (twice) { wrong.push(`“${twice.name}” is twice in the options of ${at}.`); continue }
      if (long) { wrong.push(`“${long.name}” in ${at} is too long. One to three words, and a few in its note.`); continue }
      // C, C++ and C# are three things. Where the short form is the same, each keeps its own signs.
      if (names.length) out.options = names.map((o) => ({ id: slug(o.name) && names.filter((p) => slug(p.name) === slug(o.name)).length === 1 ? slug(o.name) : o.name.toLowerCase().replace(/\s+/g, "-"), name: o.name, ...(o.note && { note: o.note }) }))
    }
    if (kind === "one" || kind === "many") { if ((out.options?.length ?? 0) < 2) { wrong.push(`${at} needs options: two to eight.`); continue } if (out.options!.length > 8) { wrong.push(`${at} has ${out.options!.length} options. Eight at most.`); continue } } else if (kind !== "tags") delete out.options
    const min = num(x.min), max = num(x.max), step = num(x.step), money = clean(x.money).toUpperCase(), unit = clean(x.unit)
    if (["number", "slider", "between"].includes(kind)) {
      if (kind !== "number" && (min === undefined || max === undefined)) { wrong.push(`${at} needs min and max.`); continue }
      if (min !== undefined && max !== undefined && min >= max) { wrong.push(`In ${at} min has to be less than max.`); continue }
      if (step !== undefined && step <= 0) { wrong.push(`The step of ${at} has to be more than 0.`); continue }
      if (money && !isMoney(money)) { wrong.push(`${at}: “${money}” is no currency. Use three letters such as EUR.`); continue }
      Object.assign(out, min !== undefined && { min }, max !== undefined && { max }, step !== undefined && { step }, money ? { money } : unit && unit.length <= 14 && { unit })
      if (kind !== "number" && step === undefined) out.step = ((max! - min!) / 100 >= 1 ? 10 ** Math.floor(Math.log10((max! - min!) / 50)) : (max! - min!) <= 1 ? (max! - min!) / 20 : 1)
    }
    const most = num(x.most)
    if (most !== undefined && (kind === "many" || kind === "tags")) { if (most < 2 || !Number.isInteger(most)) { wrong.push(`${at}: with one at most, use kind one.`); continue } out.most = most }
    const guess = guessOf(out, x.guess)
    if (guess !== undefined) out.guess = guess
    fields.push(out)
  }
  if (wrong.length) return no(...wrong)
  if (!fields.length) return { ok: false, tell: `No form was shown, because all of it is known already. ${had.join(". ")}. Go on with that.` }
  return { ok: true, asked: { title, ...(why && { why }), send, fields }, tell: `The person sees the form with ${fields.length === 1 ? "one field" : `${fields.length} fields`} and hasn't filled it in yet.${had.length ? ` Not asked, because it is known: ${had.join(". ")}.` : ""} Stop here and wait for what they say.` }
}
/** A guess that doesn't fit is left out. It is only a help. */
function guessOf(f: Asks, g: unknown): Answered | undefined {
  if (g === undefined || g === null) return undefined
  const has = (s: unknown) => f.options?.find((o) => o.name.toLowerCase() === clean(s).toLowerCase()) ?? f.options?.find((o) => o.id === clean(s).toLowerCase()) ?? f.options?.find((o) => o.id === slug(clean(s))), fit = (n: unknown) => { const x = num(n); return x === undefined ? undefined : Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, x)) }
  switch (f.kind) {
    case "yes": return typeof g === "boolean" ? g : undefined
    case "number": case "slider": return fit(g)
    case "between": { const [a, b] = Array.isArray(g) ? g.map(fit) : []; return a !== undefined && b !== undefined && a <= b ? [a, b] : undefined }
    case "one": return has(g)?.id
    case "many": { const l = (Array.isArray(g) ? g : [g]).map((x) => has(x)?.id).filter((x): x is string => !!x); return l.length ? [...new Set(l)].slice(0, f.most) : undefined }
    case "tags": { const l = (Array.isArray(g) ? g : [g]).map((x) => clean(x)).filter(Boolean); return l.length ? [...new Set(l)].slice(0, f.most) : undefined }
    // What stands in a field to be written on stays as it was sent.
    default: return line(g) || undefined
  }
}

/** An answer as you would say it. */
export function sayAnswer(f: Asks, a: Answered | undefined): string {
  const n = (x: number) => (f.money ? new Intl.NumberFormat("en-US", { style: "currency", currency: f.money, currencyDisplay: "narrowSymbol", minimumFractionDigits: Number.isInteger(x) ? 0 : 2 }).format(x) : x.toLocaleString("en-US")), unit = (x: number) => (f.unit && !f.money ? ` ${unitsOf(f.unit)[Math.abs(x) === 1 ? 0 : 1]}` : ""), name = (id: string) => f.options?.find((o) => o.id === id)?.name ?? id
  if (typeof a === "boolean") return a ? "Yes" : "No"
  if (a === undefined || a === null || a === "" || (Array.isArray(a) && !a.length)) return "Left open"
  if (f.kind === "between" && Array.isArray(a)) return a[0] === a[1] ? `${n(a[0] as number)}${unit(a[0] as number)}` : `${n(a[0] as number)} to ${n(a[1] as number)}${unit(a[1] as number)}`
  if (Array.isArray(a)) return a.map((x) => name(`${x}`)).join(", ")
  return typeof a === "number" ? `${n(a)}${unit(a)}` : f.kind === "one" ? name(a) : `${a}`
}
/** What to send to the model once they have answered, or changed an answer. */
export const tellForm = (asked: Asked, a: Answers, again = false) => `They ${again ? "changed it to" : "filled it in"}:\n${asked.fields.map((f) => `- ${f.label} [${f.id}]: ${sayAnswer(f, a[f.id])}`).join("\n")}`
