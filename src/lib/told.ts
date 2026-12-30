// For the tools an agent in a chat calls. Each says in its schema which words it knows, and this finds the ones it doesn't.
/** What a model sent as one line: no line breaks, and nothing that takes room and can't be seen. The two joiners stay inside a word: Persian and Hindi are spelled with them, and they hold a family of emoji together. A number sent for a word is that word. */
export const line = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? `${v}` : typeof v === "string" ? v.replace(/[\p{Cc}\u2800\u3164\uffa0]|(?![\u200c\u200d])\p{Cf}/gu, " ").replace(/\s+/g, " ").replace(/^[\s\u200c\u200d]+|[\s\u200c\u200d]+$/g, "") : "")

/** The same without the signs Markdown writes with. A name or an answer is drawn as it comes, and a star in it would stay a star. Only what stands around a word goes: `2**3`, `C#`, `__init__` and "the ** operator" are what they mean. Of a link the words are left. With `partial` a sign that waits for its other half goes too, so none flashes up while it is written. */
export const plain = (v: unknown, partial = false) => {
  let s = line(v).replace(/^#{1,6}\s+/, "").replace(/(?<![\p{L}\p{N}*])(\*{2,3}|`+)(?=[^\s*`])(.*?[^\s*`])\1(?![\p{L}\p{N}*])/gu, "$2").replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_./-])(?!__[a-z\d]+__(?![\p{L}\p{N}_]))(__?)(?=[^\s_])([^_]*[^\s_])\1(?![\p{L}\p{N}_./-]*[\p{L}\p{N}_])/gu, "$2").replace(/!?\[([^\][]+)\]\((?:https?:\/\/|mailto:|tel:)[^\s()]*\)/g, "$1")
  if (partial) s = s.replace(/(^|\s)(?:\*{1,3}|`+)(?=[^\s*`][^*`]*[*`]*$)/, "$1").replace(/(?<=[^\s*`])[*`]+$|(?:^|\s)(?:#{1,6}|[*`]+)$/, "")
    .replace(/(^|\s)__?(?=\p{L}[^_.]*_?$|$)/u, "$1").replace(/(?<![\p{L}\p{N})\]])!?\[(?:(?=\S)([^\][]*)(?:\](?:\([^\s()]*)?)?)?$/u, "$1")
  return s.trim()
}

type Shape = { type?: string; properties?: Record<string, Shape>; items?: Shape }

/** Every word the model sent that the tool has no place for, said so it can be put right. Left alone, what it meant would be lost and nobody would know. `means` turns the usual wrong words into the right ones: { "taken.until": "to, the last day, included" }. */
export function strangers(schema: unknown, sent: unknown, means: Record<string, string> = {}, at = ""): string[] {
  const shape = (schema ?? {}) as Shape
  let x = sent
  // Some models send a list as the text of a list.
  if (typeof x === "string" && (shape.items || shape.properties)) try { x = JSON.parse(x) } catch { return [] }
  if (Array.isArray(x)) return [...new Set(x.flatMap((one) => strangers(shape.items, one, means, at)))]
  if (!shape.properties || !x || typeof x !== "object") return []
  const known = Object.keys(shape.properties)
  return [...new Set(Object.entries(x).flatMap(([word, v]) => {
    // Sent empty, it means nothing.
    if (v === undefined || v === null || v === "") return []
    if (known.includes(word)) return strangers(shape.properties![word], v, means, word)
    const right = means[`${at}.${word}`] ?? means[word]
    return [`“${word}”${at ? ` in ${at}` : ""} is a word this tool doesn’t know. ${right ? `Use ${right}.` : `It knows ${known.join(", ")}.`}`]
  }))]
}
