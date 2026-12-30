import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { connect, EVERY, inPerson, type Here, type Spot } from "../src/live.js";
import { boxIn, type SheetPlan } from "../src/sheet/others-plan.js";

/** A line and a screen that do what the test says. */
function made({ hidden = false, failing = false } = {}) {
  const lines: FakeLine[] = [],
    posted: (Spot | null)[] = [],
    told: string[] = [];
  let seen: () => void = () => {};
  class FakeLine {
    readyState = 1;
    hears = new Map<string, (event: Event) => void>();
    addEventListener(type: string, run: unknown) {
      this.hears.set(type, run as (event: Event) => void);
    }
    close() {
      this.readyState = 2;
    }
    say(type: string, body: unknown = {}) {
      this.hears.get(type)!({ data: JSON.stringify(body) } as MessageEvent);
    }
    fail(readyState: number) {
      this.readyState = readyState;
      this.hears.get("error")!({} as Event);
    }
  }
  const screen = {
    hidden,
    addEventListener: (_: string, run: unknown) => (seen = run as () => void),
    removeEventListener: () => (seen = () => {}),
  };
  const say = { failing, slow: 0 };
  const live = connect({
    open: () => {
      const line = new FakeLine();
      lines.push(line);
      return line as unknown as EventSource;
    },
    post: async (at) => {
      posted.push(at);
      if (say.slow) await delay(say.slow);
      if (say.failing) throw new Error("no");
    },
    screen: screen as unknown as Document,
    onHello: () => told.push("hello"),
    onLost: () => told.push("lost"),
    onMessage: (message) => told.push(message.type),
  });
  return {
    live,
    lines,
    posted,
    told,
    say,
    look(at: boolean) {
      screen.hidden = !at;
      seen();
    },
  };
}
const ben: Here = {
  id: "1",
  person: "b",
  name: "Ben",
  role: "editor",
  at: null,
};
const on = (range: string): Spot => ({
  book: "own:",
  sheet: "Sheet1",
  range,
  typing: false,
});

test("where somebody is goes out only when there is anybody to see it", async () => {
  const { live, lines, posted } = made();
  live.say(on("A1"));
  await delay(20);
  assert.deepEqual(posted, []);
  lines[0].say("here", { here: [ben] });
  await delay(20);
  assert.deepEqual(posted, [on("A1")]);
  live.say(on("A1"));
  await delay(EVERY + 30);
  assert.equal(posted.length, 1, "nothing new, nothing said");
  live.close();
});

test("moving fast says the last place, one at a time", async () => {
  const { live, lines, posted, say } = made();
  lines[0].say("here", { here: [ben] });
  say.slow = 60;
  const began = Date.now();
  for (let row = 1; row <= 40; row++) {
    live.say(on(`B${row}`));
    await delay(5);
  }
  await delay(EVERY * 2 + 80);
  const most = (Date.now() - began) / EVERY + 1;
  assert.ok(posted.length <= most, `said ${posted.length} times`);
  assert.equal(posted.at(-1)!.range, "B40");
  live.close();
});

test("one that didn't get there is said again when the line opens", async () => {
  const { live, lines, posted, say } = made({ failing: true });
  lines[0].say("here", { here: [ben] });
  live.say(on("C1"));
  await delay(20);
  assert.equal(posted.length, 1);
  await delay(EVERY + 40);
  assert.equal(posted.length, 1, "it does not go on trying");
  say.failing = false;
  lines[0].say("hello");
  lines[0].say("here", { here: [ben] });
  await delay(EVERY + 20);
  assert.equal(posted.length, 2);
  live.close();
});

test("a page nobody looks at holds no line, and gets one when they do", () => {
  const { live, lines, look } = made({ hidden: true });
  assert.equal(lines.length, 0);
  look(true);
  assert.equal(lines.length, 1);
  lines[0].say("here", { here: [ben] });
  assert.equal(live.others().length, 1);
  look(false);
  assert.equal(lines[0].readyState, 2);
  assert.equal(live.others().length, 0);
  // Whatever was still on its way down the old one is not listened to.
  lines[0].say("here", { here: [ben] });
  assert.equal(live.others().length, 0);
  look(true);
  assert.equal(lines.length, 2);
  live.close();
  look(true);
  assert.equal(lines.length, 2, "closed is closed");
});

test("a dropped line mends itself, and a refused one is asked for again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { live, lines, told } = made();
  lines[0].say("here", { here: [ben] });
  // Dropped: the browser is already trying.
  lines[0].fail(0);
  assert.deepEqual(told, []);
  assert.equal(live.others().length, 1);
  t.mock.timers.tick(8000);
  assert.equal(live.others().length, 0, "nobody is left standing");
  lines[0].say("hello");
  lines[0].say("here", { here: [ben] });
  assert.equal(live.others().length, 1);
  assert.deepEqual(told, ["hello"]);

  // Refused: the browser has given up, so this side asks again, less often.
  lines[0].fail(2);
  assert.deepEqual(told, ["hello", "lost"]);
  t.mock.timers.tick(2000);
  assert.equal(lines.length, 2);
  lines[1].fail(2);
  t.mock.timers.tick(2000);
  assert.equal(lines.length, 2);
  t.mock.timers.tick(2000);
  assert.equal(lines.length, 3);
  live.close();
});

test("what happened is passed on", () => {
  const { live, lines, told } = made();
  for (const type of ["moved", "run", "people"]) lines[0].say(type);
  assert.deepEqual(told, ["moved", "run", "people"]);
  live.close();
});

test("two pages of one person are one face, on the sheet", () => {
  const sheet = { ...ben, id: "2", at: on("B2") },
    ana = { ...ben, id: "3", person: "a", name: "Ana" };
  assert.deepEqual(inPerson([ben, sheet, ana]), [sheet, ana]);
  assert.deepEqual(inPerson([sheet, ben]), [sheet]);
});

/** Rows 20 high, columns 100 wide, one row and one column that stay put. */
const plan = (more: Partial<SheetPlan> = {}): SheetPlan => ({
  gutter: 44,
  header: 28,
  rowCount: 100,
  columnCount: 10,
  frozenRows: 1,
  frozenColumns: 1,
  scrollTop: 0,
  projected: false,
  indexOf: (row) => (row <= 100 ? row - 1 : undefined),
  top: (index) => index * 20,
  left: (column) => (column - 1) * 100,
  right: (column) => column * 100,
  merges: [],
  ...more,
});
const panes = (range: string, p = plan()) =>
  [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ].map(([head, frozen]) => boxIn(p, range, { head, frozen }));

test("a selection is drawn in the panes it is in, and nowhere else", () => {
  const [body, side, top, corner] = panes("C5");
  assert.deepEqual([side, top, corner], [null, null, null]);
  assert.deepEqual(
    [body!.x, body!.y, body!.width, body!.height, body!.named],
    [244, 60, 100, 20, true],
  );
  // Across all four, each has its own part and only the outside has edges.
  const all = panes("A1:C3");
  assert.deepEqual(
    all.map((box) => [box!.x, box!.y, box!.width, box!.height]),
    [
      [144, 0, 200, 40],
      [44, 0, 100, 40],
      [144, 28, 200, 20],
      [44, 28, 100, 20],
    ],
  );
  assert.deepEqual(
    all.map((box) => box!.named),
    [false, false, false, true],
  );
  assert.deepEqual(all[0]!.edges, {
    top: false,
    left: false,
    bottom: true,
    right: true,
  });
  assert.deepEqual(panes("C3:A1"), all, "whichever way it was dragged");
});

test("the name goes under the cell where there is no room above", () => {
  assert.equal(panes("C2")[0]!.below, true);
  assert.equal(panes("C5")[0]!.below, false);
  assert.equal(panes("C5", plan({ scrollTop: 50 }))[0]!.below, true);
  assert.equal(panes("C1")[2]!.below, true);
});

test("merged cells, a sorted view, and places this sheet does not reach", () => {
  const merged = plan({
    merges: [{ top: 5, left: 3, bottom: 6, right: 4 }],
  });
  const [body] = panes("D6", merged);
  assert.deepEqual([body!.x, body!.width, body!.height], [244, 200, 40]);
  // Sorted, row 7 is third and row 8 is somewhere else.
  const sorted = plan({
    projected: true,
    indexOf: (row) => (row === 7 ? 2 : row === 8 ? 40 : undefined),
  });
  assert.equal(panes("C7:D8", sorted)[0]!.height, 20);
  assert.equal(panes("C7:D8", sorted)[0]!.width, 100);
  assert.deepEqual(panes("C9", sorted), [null, null, null, null]);
  assert.deepEqual(panes("Z5"), [null, null, null, null]);
  assert.deepEqual(panes("C500"), [null, null, null, null]);
  // One that goes on past what is drawn is drawn as far as there is.
  assert.equal(panes("C50:C900")[0]!.height, 51 * 20);
  assert.deepEqual(panes("nonsense"), [null, null, null, null]);
});
