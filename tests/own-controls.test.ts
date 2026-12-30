import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The controls the browser draws itself.
 *
 * Two `<input type="month">` survived two passes of looking for these,
 * because both sit inside dialogs that are shut unless somebody is part
 * way through an import, so nothing that reads the running page ever saw
 * them. One of them drew the operating system's calendar in its own
 * typeface and its own blue next to a page in Instrument Sans on warm
 * paper; on Firefox it drew no picker at all, so the same field was a
 * calendar on one machine and a bare text box on another.
 *
 * Reading the source finds them whether or not their dialog is open,
 * which is the only way this stays true. A file picker is the exception
 * and always will be: it is hidden, a button opens it, and the dialog it
 * opens belongs to the operating system because the file does.
 */

const OWN =
  /<select[\s>]|<progress[\s>]|<meter[\s>]|type="(month|date|time|datetime-local|week|color|range)"/;

function sources(dir: string, found: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) sources(path, found);
    else if (/\.(tsx|ts)$/.test(entry)) found.push(path);
  }
  return found;
}

test("every control on the page is the app's own", () => {
  const offending: string[] = [];
  for (const path of sources("src")) {
    // The one that says what these are is allowed to name them.
    if (path.endsWith("MonthField.tsx")) continue;
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (OWN.test(line)) offending.push(`${path}:${i + 1} ${line.trim()}`);
      });
  }
  assert.deepEqual(
    offending,
    [],
    `these are drawn by the browser, not by Tend:\n${offending.join("\n")}`,
  );
});
