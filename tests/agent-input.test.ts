import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentRunRequestSchema,
  questionWithSelection,
} from "../server/agent-input.js";

const request = {
  revision: 2,
  question: "Explain the selected costs",
  requestId: "4583cc0c-778b-4181-ad56-93b50cbb6b20",
};
test("selected range is bounded data and never truncates a valid user prompt", () => {
  const question = "x".repeat(1500);
  const parsed = agentRunRequestSchema.parse({
    ...request,
    question,
    selection: { sheet: 'Budget "draft"\nnotes', range: "B5:G9" },
  });
  assert.equal(parsed.question, question);
  const compiled = questionWithSelection(parsed);
  assert.ok(compiled.startsWith(question + "\n\n"));
  assert.ok(compiled.endsWith(JSON.stringify(parsed.selection)));
  assert.equal(
    questionWithSelection(agentRunRequestSchema.parse(request)),
    request.question,
  );
});
test("range metadata rejects invalid, unordered or out-of-bounds cell references", () => {
  for (const range of [
    "A0",
    "XFE1",
    "A1048577",
    "B2:A1",
    "A1:B",
    "A1;DROP TABLE",
    "http://example.com",
    "A1:B2:C3",
  ]) {
    assert.equal(
      agentRunRequestSchema.safeParse({
        ...request,
        selection: { sheet: "AC", range },
      }).success,
      false,
      range,
    );
  }
  assert.equal(
    agentRunRequestSchema.safeParse({
      ...request,
      selection: { sheet: "AC", range: "XFD1048576" },
    }).success,
    true,
  );
  assert.equal(
    agentRunRequestSchema.safeParse({ ...request, question: "x".repeat(1501) })
      .success,
    false,
  );
});
