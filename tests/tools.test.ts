import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_NAMES } from "../server/agent-loop.js";
import { AGENT_PROFILES } from "../server/agent-profiles.js";
import { toolsFor } from "../server/agents.js";

/**
 * A tool lives in four places: the schema that parses its arguments, the
 * description the model reads to know when to use it, the list of what
 * each agent may call, and the switch that runs it. Adding one means
 * editing all four by hand, and the failure when you miss one is silent:
 * the tool simply never gets offered, and nothing says so.
 */

test("every tool an agent may call is a tool that exists", () => {
  const real = new Set(TOOL_NAMES());
  for (const profile of Object.values(AGENT_PROFILES))
    for (const tool of profile.tools)
      assert.ok(
        real.has(tool),
        `${profile.name} is offered ${tool}, which is not a tool`,
      );
  // And the same for the tools an owner's own agent is given.
  for (const can of [
    { edit: false, sources: false, dashboards: false },
    { edit: true, sources: true, dashboards: true },
  ])
    for (const tool of toolsFor(can))
      assert.ok(real.has(tool), `${tool} is handed out but is not a tool`);
});

test("every tool that exists is offered to somebody", () => {
  const offered = new Set<string>();
  for (const profile of Object.values(AGENT_PROFILES))
    for (const tool of profile.tools) offered.add(tool);
  for (const tool of toolsFor({ edit: true, sources: true, dashboards: true }))
    offered.add(tool);
  const orphans = TOOL_NAMES().filter((name) => !offered.has(name));
  assert.deepEqual(
    orphans,
    [],
    "a tool nobody may call is a tool that was half added",
  );
});
