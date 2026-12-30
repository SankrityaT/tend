import assert from "node:assert/strict";
import test from "node:test";
import { wantOf, type Want } from "../src/chat/wants.js";

const CHRISTMAS = new Date(2026, 11, 25);
const wants = (said: string) => wantOf(said, CHRISTMAS);
const all = (want: Want, ...said: string[]) => {
  for (const one of said) assert.deepEqual(wants(one), want, one);
};

test("closing the books is asked for the way people say it", () => {
  all(
    { kind: "month", period: "2026-11" },
    "close November",
    "Can you close november please?",
    "let's finish last month",
    "sign off nov",
    "Is November done?",
    "What's still left in November?",
    "November",
    "reopen November 2026",
  );
  all(
    { kind: "month" },
    "month end",
    "month-end",
    "do the books",
    "tie out the bank",
    "close the books",
  );
  assert.deepEqual(wants("close november 2025"), {
    kind: "month",
    period: "2025-11",
  });
  assert.deepEqual(wants("close this month"), {
    kind: "month",
    period: "2026-12",
  });
  assert.deepEqual(wants("May"), { kind: "month", period: "2026-05" });
  // The last one of that name, never one still to come.
  assert.deepEqual(wantOf("close december", new Date(2026, 0, 9)), {
    kind: "month",
    period: "2025-12",
  });
  assert.deepEqual(wantOf("close last month", new Date(2026, 0, 9)), {
    kind: "month",
    period: "2025-12",
  });
});

test("everything else that used to be a page is a sentence away", () => {
  all(
    { kind: "versions" },
    "what changed?",
    "show me the history",
    "go back to yesterday",
    "I want to go back to an earlier version",
    "who made this change",
    "undo that",
  );
  all(
    { kind: "accounts" },
    "connect my bank",
    "connect Stripe",
    "accounts & files",
    "where do the numbers come from in my files",
    "show my files",
  );
  all(
    { kind: "money" },
    "sort out payments",
    "reconcile my bank",
    "what payments came in?",
    "check the bank deposits",
  );
  all({ kind: "agents" }, "who works here?", "your agents", "manage agents");
  all(
    { kind: "agents", making: true },
    "make a new agent",
    "create another agent",
  );
  all({ kind: "memory" }, "what do you remember?", "what do you know about me");
  all(
    { kind: "settings" },
    "settings",
    "change my password",
    "delete my account",
    "download everything",
  );
  all(
    { kind: "people" },
    "share this workbook",
    "invite somebody",
    "add my accountant",
    "who can see this sheet?",
    "who has access",
  );
  all(
    { kind: "outside" },
    "use Tend in Claude",
    "connect ChatGPT",
    "can I use this with my own AI?",
    "add this to Cursor",
  );
  all({ kind: "theme", to: "dark" }, "dark mode", "make it dark please");
  all({ kind: "theme", to: "light" }, "switch to light mode");
  all(
    { kind: "bring" },
    "import an excel file",
    "bring in a bank statement",
    "add a csv file",
  );
  all({ kind: "new" }, "new workbook", "start a blank spreadsheet");
  all({ kind: "download" }, "download this workbook", "export to excel");
  all({ kind: "print" }, "print this sheet");
});

test("a question about the workbook is never taken for one of them", () => {
  for (const said of [
    "",
    "Are the totals right?",
    "What changed in wages between October and November?",
    "What changed in the cost report this month, and what needs my attention?",
    "Why was November quieter than October?",
    "How much did we take in November?",
    "Check the wages sheet before I pay people on Friday.",
    "Make next month's version of this workbook, the same way as this one.",
    "Remember that Rook Coffee always bills on the 11th",
    "Is the November rent in the bank yet?",
    "Which files does the wages total use?",
    "Close the gap between takings and deposits",
    "Undo the change to the overtime column on Wages",
    "Print the invoice numbers that are missing",
    "Add a column for tips",
    "How many people worked in October?",
    "What share of takings is coffee?",
    "Did somebody pay the milk bill twice?",
    "How much did we pay the accountant?",
    "Propose fixes for everything you found, together as one piece of work for me to approve.",
  ])
    assert.equal(wants(said), null, `${said} → ${JSON.stringify(wants(said))}`);
});
