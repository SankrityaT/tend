/**
 * What every call to a model costs before it has read anything.
 *
 * Tools are sent whole on every turn: their names, their descriptions and
 * their full JSON schemas. That is a fixed toll on each request, and it
 * grows with every domain the product learns to handle, which is the
 * opposite of what breadth needs. This says what the toll is now, so any
 * change to it can be judged rather than asserted.
 *
 * Run: npx tsx scripts/eval/tool-cost.mts
 */
import { z } from "zod";
import {
  schemas,
  descriptions,
  instructions,
} from "../../server/agent-loop.js";
import { AGENT_PROFILES } from "../../server/agent-profiles.js";
import { toolsFor } from "../../server/agents.js";

/** Four characters to a token is rough and is only ever used to compare. */
const tokens = (chars: number) => Math.round(chars / 4);
const payload = (names: string[]) =>
  names.map((name) => ({
    type: "function",
    name,
    description: descriptions[name as keyof typeof descriptions],
    strict: true,
    parameters: z.toJSONSchema(
      schemas[name as keyof typeof schemas] as z.ZodType,
      {
        target: "draft-7",
      },
    ),
  }));
const chars = (v: unknown) => JSON.stringify(v).length;

const all = Object.keys(schemas);
console.log(`tools defined: ${all.length}`);
const whole = chars(payload(all));
console.log(
  `all of them:   ${whole.toLocaleString()} chars  ~${tokens(whole).toLocaleString()} tokens\n`,
);

for (const [id, profile] of Object.entries(
  AGENT_PROFILES as Record<string, { tools: string[] }>,
)) {
  const names = (profile.tools ?? []).filter((n) => n in schemas);
  const t = chars(payload(names));
  const i = instructions(profile as never, false).length;
  console.log(
    `${id.padEnd(11)} ${String(names.length).padStart(2)} tools  ` +
      `tools ~${tokens(t).toLocaleString().padStart(5)}  ` +
      `instructions ~${tokens(i).toLocaleString().padStart(5)}  ` +
      `every turn ~${tokens(t + i)
        .toLocaleString()
        .padStart(5)} tokens`,
  );
}

console.log("\nheaviest tools, which is where any trimming starts:");
for (const one of all
  .map((name) => ({ name, n: chars(payload([name])) }))
  .sort((a, b) => b.n - a.n)
  .slice(0, 10))
  console.log(
    `  ${one.name.padEnd(24)} ~${tokens(one.n).toLocaleString().padStart(5)} tokens`,
  );

// What an agent as the owner actually has it carries. A starter profile is
// not the payload: an agent that may edit is granted ten more tools, and
// they are the expensive ones.
console.log("\nwhat a real agent carries, by what it is allowed to do:");
for (const [what, can] of [
  ["reads only", { edit: false, sources: false, dashboards: false }],
  ["reads + sources", { edit: false, sources: true, dashboards: false }],
  ["may edit", { edit: true, sources: true, dashboards: false }],
  ["may edit + dashboards", { edit: true, sources: true, dashboards: true }],
] as const) {
  const names = toolsFor(can as never).filter((n) => n in schemas);
  const t = chars(payload(names));
  console.log(
    `  ${what.padEnd(23)} ${String(names.length).padStart(2)} tools  ~${tokens(t).toLocaleString().padStart(5)} tokens a turn`,
  );
}
console.log("\nevery tool, cheapest last:");
for (const one of all
  .map((name) => ({ name, n: chars(payload([name])) }))
  .sort((a, b) => b.n - a.n))
  console.log(
    `  ${one.name.padEnd(24)} ~${tokens(one.n).toLocaleString().padStart(5)}`,
  );
