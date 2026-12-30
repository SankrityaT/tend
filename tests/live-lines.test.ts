import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { closeAll, letGo, listen, stand, tell } from "../server/live.js";

/** A line that does what the test says, and throws where a real one would. */
class Line extends EventEmitter {
  said = "";
  writableEnded = false;
  destroyed = false;
  writableLength = 0;
  socket = { destroyed: false };
  /** A real one closes once what was said has been read. */
  read = true;
  writeHead() {}
  write(words: string) {
    if (this.writableEnded || this.destroyed)
      this.emit("error", new Error("write after end"));
    this.said += words;
  }
  end() {
    this.writableEnded = true;
    if (this.read) this.destroy();
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("close");
  }
}
const open = (person: string, tab = person, line = new Line()) => {
  listen(line as unknown as ServerResponse, {
    workspace: "w",
    person,
    name: person,
    role: "editor",
    tab,
  });
  return line;
};
const here = (line: Line) =>
  (
    JSON.parse(
      line.said
        .split("\n\n")
        .filter((one) => one.startsWith("event: here"))
        .at(-1)!
        .split("data: ")[1],
    ).here as { name: string }[]
  ).map((one) => one.name);

test("a line ends itself after a while, and somebody who stopped reading brings nothing down", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const ana = open("ana"),
    ben = new Line();
  ben.read = false;
  open("ben", "ben", ben);
  t.mock.timers.tick(100);
  assert.deepEqual(here(ana), ["ben"]);
  t.mock.timers.tick(3 * 60_000);
  assert.ok(ben.said.includes(": \n\n"), "a beat now and then");
  assert.equal(ben.writableEnded, false);
  t.mock.timers.tick(60_000);
  assert.equal(ben.writableEnded, true);
  // It has ended and is not read: nothing more is written to it.
  const until = ben.said;
  const again = open("ana");
  tell("w", { type: "people" });
  t.mock.timers.tick(30_000);
  t.mock.timers.tick(100);
  assert.equal(ben.said, until);
  assert.equal(ben.destroyed, true, "it is let go");
  assert.deepEqual(here(again), [], "and he is not here any more");
  closeAll();
  t.mock.timers.tick(10_000);
});

test("one that is closed already is not listened to", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const ana = open("ana"),
    gone = new Line();
  gone.destroy();
  open("ben", "ben", gone);
  t.mock.timers.tick(100);
  assert.deepEqual(here(ana), []);
  assert.equal(stand("w", "ben", "ben", null), false);
  closeAll();
});

test("the one page comes back on a new line, and the old one's end is not its own", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const ana = open("ana"),
    first = new Line();
  first.read = false;
  open("ben", "ben", first);
  const second = open("ben");
  first.destroy();
  t.mock.timers.tick(20_000);
  assert.deepEqual(here(ana), ["ben"]);
  assert.equal(second.destroyed, false);
  letGo("w", "ben");
  assert.equal(second.destroyed, true);
  t.mock.timers.tick(100);
  assert.deepEqual(here(ana), []);
  closeAll();
});
