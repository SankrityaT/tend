// What an agent in a chat calls once something long has begun. It only says which job, and the card under its answer goes on by itself: how far it is never comes from the model. Needs no other package, and runs on a server too.
import { line, strangers } from "../../lib/told"
import { sumOf, wholeOf, wordsOf, workOf } from "./sum"
import type { ProgressProps, Work } from "./types"

/** Something your app is doing or did, as <Progress> takes it. */
export type Job = Pick<ProgressProps, "label" | "unit" | "paused" | "stopped" | "end"> & Work

/** Give this to the model as it is. Your own tool that begins a job gives back its id, and that is all this one asks for. */
export const progressTool = {
  name: "show_progress",
  description: [
    "Shows inside your answer how far a long job is. The card goes on by itself, also when you have long finished writing, and the person can ask you other things meanwhile.",
    "Use it right after you began something that takes longer than a few seconds. Not for what is done in a moment.",
    "In your text say in one sentence what is being done. Never write how far it is or how long it still takes: the card stays right, and your text wouldn't.",
    "Don't wait for it. You are told when it is over, and what didn't go. If they ask before that how far it is, show it again instead of naming a number.",
  ].join(" "),
  inputSchema: { type: "object", properties: { job: { type: "string", description: "The id of the job, as you got it when you began it" } }, required: ["job"], additionalProperties: false },
} as const

export type ShownProgress = { ok: true; id: string; /** Send this back to the model as the tool's result. */ tell: string } | { ok: false; tell: string }

const NUMBERS = "job alone, the app knows how far it is", MEANS = { id: "job", name: "job", label: "job", title: "job", ...Object.fromEntries(["at", "percent", "percentage", "progress", "value", "done", "total", "count", "eta", "left", "status", "state", "steps", "things"].map((w) => [w, NUMBERS])) }
const same = (s: string) => line(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[\s_-]+/g, "-")

/** How it stands with one, in a word. */
const howFar = (job: Job) => { const w = workOf(job); return wholeOf(w, job.end) ? "over" : job.stopped ? "stopped" : job.paused ? "paused" : (w.things ? w.things.every((t) => t.state === "waiting") : w.done === 0) ? "not begun" : "going on" }

/** Turns what the model sent into one of your jobs, or into words it can act on. */
export function showProgress(sent: unknown, /** All it may show, by id. */ jobs: Record<string, Job>): ShownProgress {
  let raw = sent, half = false
  if (typeof raw === "string") try { raw = JSON.parse(raw) } catch { half = /^\s*[{[]/.test(sent as string); raw = { job: raw } }
  if (typeof raw === "string") raw = { job: raw }
  const ids = Object.keys(jobs), there = ids.length ? `There ${ids.length === 1 ? "is" : "are"}: ${ids.map((id) => `${id} (${line(jobs[id].label)})`).join(", ")}.` : "Nothing has been begun. Begin it first, and show it then."
  const no = (...w: string[]): ShownProgress => ({ ok: false, tell: `Nothing was shown. Put this right and call it again:\n${w.map((x) => `- ${x}`).join("\n")}` })
  if (half) return no(`That call ended in the middle: ${line(sent).slice(0, 60)}. Send all of it. ${there}`)
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return no(`Send job, the id of the one to show. ${there}`)
  const asked = line((raw as { job?: unknown }).job), wrong = strangers(progressTool.inputSchema, raw, MEANS)
  // Its name does as well as its id, as long as only one is called that.
  const near = ids.filter((id) => same(id) === same(asked) || same(jobs[id].label) === same(asked)), id = ids.find((id) => id === asked) ?? (near.length === 1 ? near[0] : undefined)
  if (!id) wrong.push(!asked ? `Send job, the id of the one to show. ${there}` : near.length > 1 ? `${near.length} jobs are called “${asked}”: ${near.map((id) => `${id} (${howFar(jobs[id])})`).join(", ")}. Send the id of the one you mean.` : `There is no job “${asked}”. ${there}`)
  if (!id || wrong.length) return no(...wrong)
  const job = jobs[id]
  return { ok: true, id, tell: job.stopped || wholeOf(workOf(job), job.end) ? `${tellProgress(job)} The person sees that.` : `The person sees “${line(job.label)}” and how far it is, and it goes on by itself. Don't write how far it is or how long it takes. You are told when it is over.` }
}

/** For the model once it is over or somebody stopped it: how it went, and what didn't go and why. */
export function tellProgress(job: Job): string {
  const work = workOf(job), s = sumOf(work), name = `“${line(job.label)}”`, whole = wholeOf(work, job.end), so = line(whole && job.end && !s.failed.length ? job.end : wordsOf(work, job)), why = new Map<string, string[]>(), most = 12
  for (const t of s.failed) { const w = line(t.why).replace(/[.:]+$/, "") || "Nobody knows why"; why.set(w, [...(why.get(w) ?? []), line(t.name)]) }
  const fell = s.failed.length ? ` ${s.failed.length} didn't go. ${[...why].map(([w, all]) => { const names = all.filter(Boolean); return `${w}${names.length ? `: ${names.slice(0, most).join(", ")}` : ""}${names.length > most ? ` and ${names.length - most} more` : ""}.` }).join(" ")}` : ""
  if (s.total === 0) return `${name} has nothing to do.`
  if (whole) return `${name} is over: ${so}.${fell}`
  if (job.stopped) return `The person stopped ${name}${so && ` at ${so}`}. What is done stays done.${fell}`
  if (job.paused) return `${name} is paused${so && ` at ${so}`}.${fell}`
  if (howFar(job) === "not begun") return `${name} hasn't begun yet.`
  return `${name} is still going on${so && ` at ${so}. Don't write that number, it is wrong a moment later`}.${fell}`
}
