import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A request that doesn't say which workspace it is about goes to the
 *  person's own. That is the wrong books, and nothing would say so. */
const files = (at: string): string[] =>
  readdirSync(at, { withFileTypes: true }).flatMap((one) =>
    one.isDirectory()
      ? files(join(at, one.name))
      : /\.tsx?$/.test(one.name)
        ? [join(at, one.name)]
        : [],
  );
/** These are about the person and not about a workspace, and health is about
 *  this copy of Tend. */
const ANYWHERE = /\/api\/(auth\b|me\b|health\b|invites\/(look|join)\b|hooks\/)/;

test("everything the page asks for says which workspace it is about", () => {
  const loose: string[] = [];
  let seen = 0;
  for (const file of files("src")) {
    const code = readFileSync(file, "utf8");
    for (const found of code.matchAll(
      /["'`](?:\$\{origin\})?\/api\b[^"'`]*/g,
    )) {
      const at = found.index;
      if (ANYWHERE.test(found[0])) continue;
      seen++;
      const before = code.slice(Math.max(0, at - 120), at);
      // Its address says it, or the request around it does.
      if (/\b(placed|download|downloadFile)\(\s*$/.test(before)) continue;
      if (
        /fetch\(\s*$/.test(before) &&
        code.slice(at, at + 400).includes("...placeHeaders()")
      )
        continue;
      const line = code.slice(0, at).split("\n").length;
      loose.push(`${file}:${line} ${found[0].slice(1)}`);
    }
  }
  assert.ok(seen > 12, `only ${seen} were found`);
  assert.deepEqual(loose, []);
  assert.match(
    readFileSync("src/download.ts", "utf8"),
    /fetch\(placed\(path\)/,
  );
});
