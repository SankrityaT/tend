import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * A proposal's payload must never reach the page as an object.
 *
 * The fallback list in FinConversation rendered each value straight into
 * a <dd>. That holds while every value is a string, and a piece of
 * spreadsheet work is not: propose_edits carries `fills`, an array of
 * objects, and React answers an object child by tearing the whole
 * application down. Asking Fin to fill a formula down a column crashed
 * the screen that was meant to show the owner what it wanted to do.
 */
test("no proposal payload value is rendered raw", () => {
  const source = readFileSync("src/fin/FinConversation.tsx", "utf8");
  const fallback = source.slice(
    source.indexOf("Object.entries(proposal.payload)"),
  );
  assert.ok(
    fallback.startsWith("Object.entries(proposal.payload)"),
    "the fallback list is still there to check",
  );
  assert.ok(
    !/<dd>\{value\}<\/dd>/.test(fallback),
    "a payload value goes to the page unconverted",
  );
  assert.match(fallback.slice(0, 400), /<dd>\{plain\(value\)\}<\/dd>/);
});

test("a fill, a cell edit and a stray shape all come out as words", async () => {
  // The helper is not exported, so it is exercised through the same
  // shapes the server actually sends.
  const source = readFileSync("src/fin/FinConversation.tsx", "utf8");
  const body = source.slice(
    source.indexOf("function plain(value: unknown): string {"),
  );
  const end = body.indexOf("\n}\n");
  const plain = new Function(
    `${body
      .slice(0, end + 2)
      .replace(
        "function plain(value: unknown): string {",
        "function plain(value) {",
      )
      .replace(/ as Record<string, unknown>/g, "")}; return plain;`,
  )() as (v: unknown) => string;

  assert.equal(
    plain([
      {
        range: "Orders!N2:N12001",
        formula: '=IF(L2>25000,"High","Normal")',
        cells: 12000,
        sample: [],
      },
    ]),
    'Orders!N2:N12001 filled with =IF(L2>25000,"High","Normal")',
  );
  assert.equal(
    plain({ cell: "Summary!B5", after: "=SUM(A1:A9)" }),
    "Summary!B5 becomes =SUM(A1:A9)",
  );
  assert.equal(plain("a plain string"), "a plain string");
  assert.equal(plain(42), "42");
  assert.equal(plain(null), "");
  // Anything unrecognised still reads as text rather than as a blank page.
  assert.match(plain({ odd: "shape", deeper: { in: "here" } }), /odd shape/);
});
