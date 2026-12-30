// What an agent in a chat calls to give a long answer in parts, each with its point beside its name. Needs no other package, and runs on a server too.
import { line, plain, strangers } from "../../lib/told"

/** fine: a check. look: they have to see to it. */
const IS = ["fine", "look"] as const
export type Part = { id: string; name: string; says: string; text: string; is?: (typeof IS)[number] }
export type AskedParts = { about: string; parts: Part[]; /** The one that is open at first. */ open?: string; /** The one that is still being written. */ writing?: string }

/** Give this to the model as it is. */
export const partsTool = {
  name: "show_parts",
  description: [
    "Shows a long answer in two to twelve parts. Each is closed under its name, with what it comes to beside it, so the person reads every point at a glance and opens only what they want to know more about. For what you checked in a contract, the findings of a review, the answers to several questions at once, a plan with a reason for each step.",
    "Whatever they must not miss goes in says or in your text, never only inside a part. Don't use it for an answer of one or two paragraphs, for things to choose from, or for several versions of one thing: there are better tools.",
    "Put what matters most first. Say in one line above it what it comes to as a whole, and don't write the parts in your text as well.",
    "Nothing comes back from it, so go on after calling it if there is more to do.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      about: { type: "string", description: "What they are parts of, in a few words: Your lease, checked" },
      parts: {
        type: "array", minItems: 2, maxItems: 12,
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "What it is about, in one to five words, or a short question: Deposit, Can I bring the cat? Never Part 1" },
            is: { type: "string", enum: IS, description: "For things you checked: fine, or look if they have to see to it. On every part or on none" },
            says: { type: "string", description: "What it comes to, so they needn't open it: One month too many. Never See inside or More details" },
            text: { type: "string", description: "The rest: why, where it stands, what to do about it. Written as you write in a chat. It says more than says does" },
          },
          required: ["name", "says", "text"], additionalProperties: false,
        },
      },
      open: { type: "string", description: "The name of the one part they should read in full whatever happens. Mostly there is none: leave it out" },
    },
    required: ["about", "parts"],
    additionalProperties: false,
  },
} as const

export type ShownParts = { ok: true; asked: AskedParts; /** Send this back to the model as the tool's result. Empty while it is still writing. */ tell: string } | { ok: false; tell: string }
/** The lines of it stay as they are: it may be code. */
const body = (v: unknown) => (typeof v === "number" ? line(v) : typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\p{Cc}\u2800\u3164\uffa0]/gu, (c) => (c === "\n" || c === "\t" ? c : " ")).replace(/^\s*\n/, "").trimEnd() : "")
/** Two of them are one if only capitals, spaces and what stands around them differ. Everything else can be all the difference there is: C and C++, A+ and A-, 4 °C and -4 °C, दिन and दीन. */
const bare = (s: string) => s.normalize("NFC").toLowerCase().replace(/(?<=\p{L})[-‐‑–—](?=\p{L})/gu, " ").replace(/^[\s"'“”„‘’‚«»(\[]+|[\s"'“”‘’«»)\].,:;!?…]+$/g, "") || s
/** A name that only counts. */
const COUNTS = /^(?:(?:part|section|point|item|step|chapter|topic|question|finding|answer|no\.?|nr\.?|#)\s*(?:[a-l]|\d{1,2}|one|two|three|four|five|six)|\d{1,2}|first|second|third|fourth|fifth|sixth)$/i
/** A line that only asks to be opened, and doesn't say what is in there. It has nothing but empty words in it: "Tap water is fine here" and "Open to all" are answers. */
const TEASES = /^(?:please )?(?:(?:see|read|show|view|learn|find out|look|click|tap|press|expand|open(?= (?:it|this|up|for|here|below|inside|in full|to (?:see|read|learn|find out|view|know|get)\b)))(?: (?:here|inside|below|above|on|up|it|this|all|more|the|full|in|to|for|and|a|see|read|show|view|learn|find out|know|get|open|expand|details?|info|information|explanation|answer|text|rest|section|part))*|(?:(?:the|all|full|more|further|some) )*(?:details|info|information|explanation|explained|overview|summary)(?: (?:here|inside|below|in full))?|(?:more|all) about\b.*|(?:(?:the|all|full|more|further|some|an?) )*(?:details|info|information|notes|overview|summary|explanation) (?:about|on|of|for|regarding)\b.*)[\s.!…→›>]*$/iu
/** No word in it at all. */
const EMPTY = /^[^\p{L}\p{N}\p{S}\p{Extended_Pictographic}]*$/u
/** The usual wrong words, and the right ones. */
const MEANS = Object.fromEntries([...["title", "label", "heading", "question", "id", "header"].map((w) => [`parts.${w}`, "name"]), ...["content", "body", "value", "markdown", "message", "answer", "details", "description"].map((w) => [`parts.${w}`, "text"]), ...["summary", "subtitle", "point", "short", "result", "verdict", "note"].map((w) => [`parts.${w}`, "says"]),
  ...["status", "state", "ok", "severity", "icon", "type"].map((w) => [`parts.${w}`, "is, with fine or look"]), ...["open", "expanded", "defaultOpen"].map((w) => [`parts.${w}`, "open beside parts, with the name of the one"]), ...["title", "label", "heading", "question", "summary"].map((w) => [w, "about"]), ...["sections", "items", "questions", "steps", "points", "findings"].map((w) => [w, "parts"]), ["defaultOpen", "open"], ["expanded", "open"]]) as Record<string, string>

/** Turns what the model sent into parts to show, or into words it can act on. With `partial` it takes what has come so far, and refuses nothing. */
export function showParts(sent: unknown, { partial = false }: { partial?: boolean } = {}): ShownParts {
  let raw = sent
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { raw = null }
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, about = plain(g.about, partial), first = plain(g.open)
  let list = g.parts
  if (typeof list === "string") try { list = JSON.parse(list) } catch { list = undefined }
  const all = Array.isArray(list) ? list.map((o) => (o && typeof o === "object" ? o : {}) as Record<string, unknown>) : [], parts: Part[] = all.slice(0, 12).flatMap((x, i) => { const name = plain(x.name, partial), is = IS.find((m) => m === x.is); return name || !partial ? [{ id: `${i + 1}`, name, says: plain(x.says, partial), text: body(x.text), ...(is && { is }) }] : [] })
  const open = parts.find((p) => first && bare(p.name) === bare(first))?.id, asked = { about, parts, ...(open && { open }) }
  // While a name is being written it changes with every letter. It is shown once what it says has begun.
  if (partial) { const last = `${all.length}`, begun = parts.filter((p) => p.says || p.text || p.id !== last); return begun.length ? { ok: true, asked: { ...asked, parts: begun, ...(begun.at(-1)!.id === last && { writing: last }) }, tell: "" } : { ok: false, tell: "" } }
  const wrong = strangers(partsTool.inputSchema, raw, MEANS)
  if (!about) wrong.push("Say in about what they are parts of.")
  else if (about.length > 80) wrong.push(`about has ${about.length} letters. A few words are enough, 80 letters at most.`)
  if (g.parts !== undefined && !Array.isArray(list)) wrong.push('parts has to be a list of { "name": …, "says": …, "text": … }.')
  else if (all.length < 2) wrong.push(all.length ? "That is one part. Write it in your answer." : "Send two to twelve parts.")
  if (all.length > 12) wrong.push(`That is ${all.length} parts. Twelve at most: put together what belongs together.`)
  for (const [i, p] of parts.entries()) {
    const called = p.name ? `“${p.name}”` : `Part ${i + 1}`
    if (!p.name) wrong.push(`Part ${i + 1} needs a name.`)
    else if (p.name.length > 60) wrong.push(`${called} is too long for a name. One to five words or a short question, 60 letters at most.`)
    else if (COUNTS.test(p.name)) wrong.push(`${called} only counts. Say what it is about.`)
    if (p.name && parts.findIndex((o) => bare(o.name) === bare(p.name)) < i) wrong.push(`${called} is in it twice.`)
    if (!p.says) wrong.push(`${called} needs says: what it comes to, in a few words. It is all they see before they open it.`)
    else if (EMPTY.test(p.says)) wrong.push(`${called} says “${p.says}”, which is nothing. Say what it comes to: One month too many.`)
    else if (TEASES.test(p.says)) wrong.push(`${called} says “${p.says}”. That only asks to be opened. Say what is in there: One month too many.`)
    else if (bare(p.says) === bare(p.name)) wrong.push(`${called} says its own name again. Say what it comes to.`)
    else if (p.says.length > 90) wrong.push(`What ${called} says is too long for one line: 90 letters at most. The rest goes in text.`)
    if (!p.text) wrong.push(`${called} has no text, so there would be nothing to open. Put it in your answer, or say more about it.`)
    else if (bare(p.text) === bare(p.says)) wrong.push(`The text of ${called} is what it says already. Say more, or leave the part out and put it in your answer.`)
    if (p.text.length > 6000) wrong.push(`${called} has ${p.text.length} letters. That is a document: 6000 at most here.`)
  }
  const bad = all.find((x) => x.is !== undefined && x.is !== null && x.is !== "" && !IS.some((m) => m === x.is))
  if (bad) wrong.push(`is can be fine or look, not ${JSON.stringify(bad.is)}.`)
  else { const some = parts.filter((p) => p.is), none = parts.find((p) => !p.is); if (some.length && none) wrong.push(`Say is on every part or on none: “${none.name}” has none.`) }
  if (g.open !== undefined && g.open !== null && g.open !== false && g.open !== "" && !open) wrong.push(`${first ? `There is no part called “${first}” to open.` : "open doesn’t say which."} It takes the name of the one they should read in full, as it stands in parts${parts[0]?.name ? `: ${parts[0].name}` : ""}. Leave it out if there is none.`)
  if (wrong.length) return { ok: false, tell: `Nothing was shown. Put this right and call it again:\n${[...new Set(wrong)].map((w) => `- ${w}`).join("\n")}` }
  const names = parts.map((p) => `${p.name} (${p.says})`).join("; "), full = parts.find((p) => p.id === open)
  return { ok: true, asked, tell: `The person sees ${parts.length} parts, ${full ? `“${full.name}” open and the others closed` : "all of them closed"}, each with its name and what it comes to: ${names}. They open what they want to read. Nothing will come back.` }
}
