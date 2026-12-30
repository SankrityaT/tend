/**
 * Which model does which job. Each job goes to the smallest model that does
 * it well, so tokens are spent where they buy something:
 *
 * - light: explaining results the server has already worked out. No tools,
 *   short output. GPT-5.6 Luna.
 * - work: an agent reading a workbook with tools, checking it and proposing
 *   changes. GPT-5.6 Terra, the balanced tier for document and tool work.
 * - deep: building something new, like next month's bill from this one,
 *   which takes more steps and more changes. GPT-5.6 Sol.
 *
 * GPT-6 Astra costs 2.5 times Sol and measures no better on this work, so
 * nothing uses it unless an owner sets it for a job. Each job's model can be
 * set with TEND_MODEL_LIGHT, TEND_MODEL_WORK or TEND_MODEL_DEEP.
 */
export type ModelTask = "light" | "work" | "deep";
type Effort = "low" | "medium";

export const MODELS: Record<ModelTask, { model: string; effort: Effort }> = {
  light: { model: "gpt-5.6-luna", effort: "low" },
  work: { model: "gpt-5.6-terra", effort: "low" },
  deep: { model: "gpt-5.6-sol", effort: "medium" },
};

const ENV: Record<ModelTask, string> = {
  light: "TEND_MODEL_LIGHT",
  work: "TEND_MODEL_WORK",
  deep: "TEND_MODEL_DEEP",
};

export function modelFor(task: ModelTask) {
  const set = process.env[ENV[task]]?.trim();
  return { model: set || MODELS[task].model, effort: MODELS[task].effort };
}

/**
 * Building is deep work; checking and answering is not. Asking for a new
 * bill, a copy, next month's version, a forecast or a dashboard goes to the
 * bigger model.
 * Everything else, including "why is H20 wrong", stays on the workhorse.
 */
export function taskFor(question: string): Exclude<ModelTask, "light"> {
  const build =
    /\b(make|create|build|prepare|draft|generate|set up|copy|duplicate)\b[^.?!]{0,60}\b(bill|invoice|workbook|sheet|copy|version|month|forecast|statement)\b/i;
  const next =
    /\b(next|following|coming) (month|quarter|year|period)(?:'s)? (bill|invoice|forecast|version|statement)\b/i;
  const visual =
    /\b(dashboards?|charts?|graphs?|visuali[sz]\w*|infographic)\b/i;
  return build.test(question) || next.test(question) || visual.test(question)
    ? "deep"
    : "work";
}
