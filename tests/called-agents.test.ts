import { test } from "node:test";
import assert from "node:assert/strict";
import { agentLabel, agentOptions, calledIn } from "../src/agents.js";
import { STARTERS, type AgentDef } from "../server/agent-defs.js";

const one = (
  id: string,
  name: string,
  owner?: { name: string; you: boolean },
  more: Partial<AgentDef> = {},
): AgentDef => ({
  id: `a-${id.padStart(12, "0")}`,
  name,
  title: "",
  description: "",
  instructions: "",
  avatar: { shape: "blob", color: "violet" },
  can: { edit: true, sources: false },
  ...(owner ? { owner: { id: owner.name, ...owner } } : {}),
  ...more,
});
const ben = { name: "Ben Fictional", you: false },
  me = { name: "Ana Fictional", you: true };
const data = {
  agents: [
    ...(STARTERS as AgentDef[]),
    one("1", "Mo"),
    one("2", "Moira", me),
    one("3", "Mo", me),
    one("4", "Mo", ben),
    one("5", "Old", ben, { away: true }),
  ],
};
const options = agentOptions(data);
const who = (text: string) => calledIn(text, options)?.label ?? null;

test("each goes by a name of its own", () => {
  assert.deepEqual(
    options.map((option) => option.label),
    [
      "Fin",
      "Rey",
      "Benji",
      "Mo",
      "Moira",
      "My Mo",
      "Ben Fictional’s Mo",
      "Together",
    ],
  );
  // One that was here is still called what it was, and can't be asked.
  assert.equal(agentLabel(data, "a-000000000005"), "Ben Fictional’s Old");
});

test("the one that is called is the one that was written", () => {
  assert.equal(who("@Fin what did milk cost?"), "Fin");
  assert.equal(who("what did milk cost, @rey?"), "Rey");
  assert.equal(who("@Moira and not the other"), "Moira");
  assert.equal(who("@Mo, please"), "Mo");
  assert.equal(who("@My Mo please"), "My Mo");
  assert.equal(who("@Ben Fictional’s Mo please"), "Ben Fictional’s Mo");
  assert.equal(who("ask @Rey and then @Fin"), "Rey");
});

test("what only looks like a call is none", () => {
  for (const text of [
    "what did milk cost?",
    "write to ana@fin.example",
    "@Final figures please",
    "@Nobody",
    "@",
  ])
    assert.equal(who(text), null, text);
});

test("whichever apostrophe, whichever Ben, and a workbook is not an agent", () => {
  assert.equal(who("@Ben Fictional's Mo please"), "Ben Fictional’s Mo");
  const two = agentOptions({
    agents: [
      one("1", "Mo", ben),
      one("2", "Mo", { name: "Ben Fictional", you: false }),
    ],
  });
  assert.deepEqual(
    two.map((option) => option.label),
    ["Ben Fictional’s Mo", "Ben Fictional’s Mo 2"],
  );
  assert.equal(
    calledIn("@Ben Fictional’s Mo 2 please", two)?.value,
    "a-000000000002",
  );
  const books = ["Fin accounts 2026"];
  assert.equal(calledIn("compare @Fin accounts 2026", options, books), null);
  assert.equal(
    calledIn("@Fin compare @Fin accounts 2026", options, books)?.label,
    "Fin",
  );
});
