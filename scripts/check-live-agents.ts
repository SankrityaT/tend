// Opt-in live model check using only a three-cell fictional in-memory workbook.
// No customer files, account connectors, or business writes are read or made.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { runAgents } from "../server/team-loop.js";
import { newState } from "../server/domain.js";
import { Model, encode } from "../server/calculation.js";
if (process.env.TEND_LIVE_AGENT_CHECK !== "true")
  throw new Error(
    "Set TEND_LIVE_AGENT_CHECK=true to authorize the bounded live check.",
  );
if (existsSync(".env")) {
  const local = parseEnv(readFileSync(".env", "utf8"));
  if (local.OPENAI_API_KEY) process.env.OPENAI_API_KEY = local.OPENAI_API_KEY;
}
if (!process.env.OPENAI_API_KEY)
  throw new Error("No server API key is configured.");
const model = new Model("Fictional agent check", "en", "UTC", "en");
const state = newState();
try {
  model.setUserInput(0, 1, 1, "40");
  model.setUserInput(0, 1, 2, "2");
  model.setUserInput(0, 1, 3, "=A1+B1");
  model.evaluate();
  state.importedWorkbook = encode(model);
  state.workbook = state.importedWorkbook;
} finally {
  model.free();
}
state.projects = [];
state.records = [];
state.pending = [];
state.exceptions = [];
state.reports = [];
state.activity = [];
state.questions = [];
state.rules = { ...state.rules, confirmed: false, mappings: {} };
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 190000);
const events: { name: string; agentId?: string; status: string }[] = [];
try {
  const output = await runAgents(
    state,
    "Inspect the fictional Sheet1 range A1:C1 and check whether its formula matches the inputs. This is a general spreadsheet check, not a project-cost setup. Do not propose mappings, business rules, formula changes or dashboards. Keep numeric values and cell references out of the summary; put exact cell references in sources.",
    async (event) => {
      events.push({
        name: event.name,
        agentId: event.agentId,
        status: event.status,
      });
    },
    undefined,
    controller.signal,
    "team",
  );
  console.log(
    JSON.stringify({
      successful: true,
      fictional: true,
      model: output.model,
      agents: output.participants?.map((p) => ({
        id: p.agentId,
        model: p.model,
        mode: p.answer.mode,
      })),
      inputTokens: output.inputTokens,
      outputTokens: output.outputTokens,
      proposals: output.proposals.length,
      events,
    }),
  );
} catch (error) {
  console.log(
    JSON.stringify({
      successful: false,
      fictional: true,
      error: error instanceof Error ? error.message : "Live check failed",
      events,
    }),
  );
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
