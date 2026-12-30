import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { decode, encode, Model } from "../server/calculation.js";
import { following, workedOut } from "../server/follow.js";
import { LiveBook } from "../server/live-book.js";
import { ARRIVAL, type Group, type Taken } from "../server/edit-marks.js";
import {
  openLiveBook,
  shiftsSince,
  typeAgain,
  type Asked,
  type LiveBookPage,
  type Owed,
} from "../src/live-book.js";
import { removeLines } from "../server/sheet-lines.js";

/** The same numbers every time for the same seed. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (n: number) => Math.floor(next() * n);
}
const read = (bytes: Uint8Array) => Model.from_bytes(bytes, "en");
function start(rows = 12) {
  const m = new Model("book", "en", "UTC", "en");
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= 4; c++) m.setUserInput(0, r, c, String(r * 10 + c));
    m.setUserInput(0, r, 5, `=SUM(A${r}:D${r})`);
  }
  const bytes = m.toBytes();
  m.free();
  return bytes;
}
function seen(m: Model) {
  const out: string[] = [];
  m.getWorksheetsProperties().forEach((s, sh) => {
    out.push(`# ${s.name}`);
    for (let r = 1; r <= 45; r++) {
      out.push(`${sh} ${r} is ${m.getRowHeight(sh, r)} high`);
      for (let c = 1; c <= 10; c++) {
        const { style } = m.getCellStyle(sh, r, c);
        const says = [
          m.getCellContent(sh, r, c),
          m.getFormattedCellValue(sh, r, c),
          style.font.b ? "bold" : "",
          style.num_fmt === "general" ? "" : style.num_fmt,
        ].join("|");
        if (says !== "|||") out.push(`${sh} ${r}:${c} ${says}`);
      }
    }
  });
  return out;
}

/** The server, without anything it is kept in. */
class Office {
  book: LiveBook;
  log: Taken[] = [];
  pages = new Set<Page>();
  docs = 1;
  untold = 0;
  constructor(bytes: Uint8Array) {
    this.book = new LiveBook(read(bytes), "doc1", 0);
  }
  take(from: Page, asked: Asked) {
    if (asked.doc !== this.book.doc)
      return { seq: 0, took: 0, refused: "MOVED_ON" as const };
    let took = 0;
    for (const group of asked.groups) {
      if (this.book.placeOf(group.id) === undefined) {
        const refused = this.book.refuses(group, asked.base);
        if (refused) return { seq: this.book.seq, took, refused };
        const before = this.book.model.toBytes();
        let told: Group;
        try {
          told = this.book.put(group);
        } catch {
          const { doc, seq: at, lastShift } = this.book;
          this.book = new LiveBook(read(before), doc, at, lastShift);
          return { seq: at, took, refused: "BAD" as const };
        }
        this.tell(told, from.name);
      }
      took++;
    }
    return { seq: this.book.seq };
  }
  after(doc: string, after: number) {
    return doc === this.book.doc
      ? { doc, edits: this.log.filter((one) => one.seq > after) }
      : { doc: null };
  }
  private tell(told: Group, name: string) {
    const edit = { ...told, seq: this.book.seq, person: name, name };
    this.log.push(edit);
    for (const page of this.pages) page.line(this.book.doc, edit);
  }
  /** A payment, or work somebody said yes to: written by the server. */
  arrive(change: (m: Model) => void) {
    const told = following(() => {
      const from = encode(this.book.model),
        m = decode(from);
      change(m);
      const to = encode(m);
      m.free();
      return workedOut(from, to, decode);
    });
    if (!told) this.untold++;
    else if (told.change.diffs.length)
      this.tell(
        this.book.put({ ...told.change, id: `${ARRIVAL}${++this.docs}:1` }),
        "Harbour till",
      );
  }
  /** Something else put another workbook in its place. */
  replace(change: (m: Model) => void) {
    const m = read(this.book.model.toBytes());
    change(m);
    this.book = new LiveBook(m, `doc${++this.docs}`, 0);
    this.log = [];
    for (const page of this.pages) if (!page.down) page.live.catchUp();
  }
}

/** Somebody's page: a copy, a slow line down and an unsure one up. */
class Page {
  model!: Model;
  live!: LiveBookPage;
  queue: [string, Taken][] = [];
  down = false;
  open = false;
  lost = 0;
  fresh = 0;
  private running = false;
  private tab = 0;
  constructor(
    readonly office: Office,
    readonly name: string,
    readonly roll: (n: number) => number,
    readonly rough: boolean,
  ) {
    office.pages.add(this);
    this.load(null);
  }
  load(late: Owed | null) {
    const { book } = this.office,
      owed = this.live?.close() ?? late;
    const { doc, seq } = book,
      edits = owed ? this.office.after(owed.doc, owed.seq).edits : undefined;
    this.model = read(book.model.toBytes());
    if (owed) this.fresh++;
    this.live = openLiveBook({
      doc,
      seq,
      model: this.model,
      page: `${this.name}-page${++this.tab}`,
      busy: () => this.open,
      ask: async (doc, after) => {
        await this.wait();
        if (this.down) throw new Error("no line");
        return this.office.after(doc, after);
      },
      send: async (asked) => {
        await this.wait();
        if (this.down || (this.rough && !this.roll(6)))
          throw new Error("never got there");
        const answer = this.office.take(this, asked);
        await this.wait();
        if (this.rough && !this.roll(6)) throw new Error("no answer back");
        return answer;
      },
      onChanged: () => {},
      onNewer: () => {
        void delay(this.roll(8)).then(() => this.load(null));
      },
      onLate: () => assert.fail("nothing here is closed early"),
      onStuck: () => {},
      soonest: 10,
    });
    if (
      owed &&
      typeAgain(this.model, owed, shiftsSince(owed, { doc, seq }, edits))
    )
      this.lost++;
  }
  wait = () => delay(this.roll(this.rough ? 12 : 3));
  line(doc: string, edit: Taken) {
    if (this.down) return;
    this.queue.push([doc, edit]);
    void this.run();
  }
  async run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      await this.wait();
      const next = this.queue.shift();
      if (next) this.live.hear(...next);
    }
    this.running = false;
  }
  back() {
    this.down = false;
    this.live.catchUp();
  }
}
async function quiet(office: Office, pages: Page[]) {
  for (const page of pages) {
    page.open = false;
    if (page.down) page.back();
  }
  const end = Date.now() + 20_000;
  let still = 0;
  while (still < 12) {
    if (Date.now() > end)
      throw new Error(
        `It never settled: ${office.book.doc} at ${office.book.seq}, ${pages
          .map(
            (page) =>
              `${page.name} ${page.live.doc} at ${page.live.at()}${page.live.waiting() ? " waiting" : ""}, ${page.queue.length} to hear`,
          )
          .join("; ")}`,
      );
    await delay(25);
    const { doc, seq } = office.book;
    const done = pages.every(
      (page) =>
        page.live.doc === doc &&
        !page.live.waiting() &&
        !page.queue.length &&
        page.live.at() === seq,
    );
    still = done ? still + 1 : 0;
  }
}
const area = (row: number, column: number, height = 1, width = 1) => ({
  sheet: 0,
  row,
  column,
  height,
  width,
});
const show = (office: Office, pages: Page[], seed: number | string) => {
  const real = seen(office.book.model);
  for (const page of pages)
    assert.deepEqual(seen(page.model), real, `${page.name}, run ${seed}`);
};

/** One more payment, on the sheet they go on. */
function payment(m: Model, n: number) {
  const named = () =>
    m.getWorksheetsProperties().findIndex((one) => one.name === "Square");
  if (named() < 0) {
    m.newSheet();
    m.renameSheet(m.getWorksheetsProperties().length - 1, "Square");
  }
  const sheet = named(),
    row = Math.max(0, ...m.getRowsWithData(sheet, 1)) + 1;
  m.setUserInput(sheet, row, 1, `pay_${n}`);
  m.setUserInput(sheet, row, 3, String(n));
  m.updateRangeStyle(
    { sheet, row, column: 3, width: 1, height: 1 },
    "num_fmt",
    "0.00",
  );
}

async function anything(seed: number, rough: boolean) {
  const roll = dice(seed),
    office = new Office(start()),
    pages = ["Ana", "Ben", "Cal"].map(
      (name) => new Page(office, name, roll, rough),
    );
  let word = 0;
  const cell = () => [1 + roll(16), 1 + roll(7)] as const;
  for (let step = 0; step < 90; step++) {
    const page = pages[roll(3)],
      m = page.model,
      [row, column] = cell();
    try {
      const what = roll(30);
      if (!roll(12))
        // Mostly where nobody is, and now and then where somebody may be.
        office.arrive((now) =>
          roll(3)
            ? payment(now, step)
            : now.setUserInput(0, row, column, `put ${step}`),
        );
      else if (what < 10)
        m.setUserInput(
          roll(m.getWorksheetsProperties().length),
          row,
          column,
          `w${++word}`,
        );
      else if (what < 11)
        // One formula that fills several cells, and one line above another.
        m.setUserInput(
          0,
          row,
          column,
          roll(2) ? `=SEQUENCE(${2 + roll(3)})` : `w${++word}\nand more`,
        );
      else if (what < 12) m.setUserInput(0, row, column, `0${roll(99)}%`);
      else if (what < 14) m.setUserInput(0, row, column, `=A${1 + roll(9)}+1`);
      else if (what < 16)
        m.updateRangeStyle(area(row, column, 2, 2), "font.b", "true");
      else if (what < 17)
        m.rangeClearContents(0, row, column, row + 1, column + 1);
      else if (what < 18) m.autoFillRows(area(row, column), row + 3);
      else if (what < 19) m.setColumnsWidth(0, column, column, 60 + roll(90));
      else if (what < 20) m.insertRows(0, row, 1 + roll(2));
      else if (what < 21) removeLines(m, 0, "row", row, 1);
      else if (what < 22) m.insertColumns(0, column, 1);
      else if (what < 25) {
        if (m.canUndo()) m.undo();
      } else if (what < 26) {
        if (m.canRedo()) m.redo();
      } else if (what < 27) page.open = !page.open;
      else if (rough && what < 28) {
        if (page.down) page.back();
        else {
          page.down = true;
          page.queue = [];
        }
      } else if (what === 28 && !roll(6)) m.newSheet();
      else if (what === 29 && !roll(6))
        office.replace((now) => now.setUserInput(0, 1, 8, `agent ${step}`));
    } catch (e) {
      // What the engine or the page says no to is no change at all.
      assert.ok(e instanceof Error);
    }
    if (roll(3)) await delay(roll(6));
  }
  await quiet(office, pages);
  show(office, pages, seed);
  assert.equal(office.untold, 0, "all that arrived could be told");
  assert.ok(office.docs > 1, "and something did");
  return pages.reduce((n, page) => n + page.fresh, 0);
}

test("three people doing anything at all end with the same workbook", async () => {
  const fresh = await Promise.all(
    Array.from({ length: 12 }, (_, i) => anything(i + 1, false)),
  );
  // Or it was never put to the test.
  assert.ok(fresh.some((n) => n > 0));
});

test("so they do when the line drops, messages get lost and answers never come", async () => {
  await Promise.all(
    Array.from({ length: 12 }, (_, i) => anything(i + 101, true)),
  );
});

test("nothing typed is lost without a word, whatever moves around it", async () => {
  await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const seed = i + 201,
        roll = dice(seed),
        office = new Office(start(3)),
        pages = ["Ana", "Ben", "Cal"].map(
          (name) => new Page(office, name, roll, i % 2 === 1),
        ),
        words: string[] = [];
      for (let step = 0; step < 60; step++) {
        const who = roll(3),
          page = pages[who],
          what = roll(12);
        if (what < 1) page.model.insertRows(0, 1 + roll(20), 1);
        else if (what < 2) page.open = !page.open;
        else {
          // Each somewhere empty of their own, below the others' numbers.
          const word = `${page.name}${step}`,
            row = 5 + roll(30);
          if (page.model.getCellContent(0, row, 6 + who)) continue;
          page.model.setUserInput(0, row, 6 + who, word);
          words.push(word);
        }
        if (roll(3)) await delay(roll(5));
      }
      await quiet(office, pages);
      show(office, pages, seed);
      const there: string[] = [];
      for (let r = 1; r <= 120; r++)
        for (let c = 6; c <= 8; c++) {
          const word = office.book.model.getCellContent(0, r, c);
          if (word) there.push(word);
        }
      const missing = words.filter((word) => !there.includes(word)).length;
      assert.equal(new Set(there).size, there.length, "nothing is in twice");
      const said = pages.reduce((n, page) => n + page.lost, 0);
      assert.ok(
        missing === 0 || said > 0,
        `${missing} gone and nobody was told, run ${seed}`,
      );
    }),
  );
});

const two = (rows = 12) => {
  const office = new Office(start(rows)),
    roll = () => 0;
  return {
    office,
    ana: new Page(office, "Ana", roll, false),
    ben: new Page(office, "Ben", roll, false),
  };
};

test("the later of two in one cell stands, for both", async () => {
  const { office, ana, ben } = two();
  ana.model.setUserInput(0, 2, 2, "hers");
  ben.model.setUserInput(0, 2, 2, "his");
  ben.model.setUserInput(0, 3, 1, "1000");
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "one cell");
  assert.equal(ana.model.getCellContent(0, 2, 2), "his");
  assert.equal(ana.model.getFormattedCellValue(0, 3, 5), "1099");
});

test("a row added above somebody typing takes what they typed along", async () => {
  const { office, ana, ben } = two();
  ben.open = true;
  ana.model.insertRows(0, 2, 1);
  await delay(80);
  // He has had the cell open all this time, and now presses Enter.
  ben.model.setUserInput(0, 6, 6, "for row six");
  ben.open = false;
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "a row above");
  assert.equal(office.book.model.getCellContent(0, 7, 6), "for row six");
  assert.equal(office.book.model.getCellContent(0, 7, 1), "61");
  assert.equal(ben.lost, 0);
});

test("typed in a row that was taken out, it is said to be lost", async () => {
  const { office, ana, ben } = two();
  ben.open = true;
  removeLines(ana.model, 0, "row", 6, 1);
  await delay(80);
  ben.model.setUserInput(0, 6, 6, "nowhere to go");
  ben.open = false;
  await quiet(office, [ana, ben]);
  assert.equal(ben.lost, 1);
  assert.ok(!seen(office.book.model).join().includes("nowhere to go"));
});

test("another workbook in its place keeps what was being typed, in the row it was for", async () => {
  const { office, ana, ben } = two();
  ben.open = true;
  await delay(20);
  office.replace((m) => m.insertRows(0, 1, 2));
  await delay(30);
  ben.model.setUserInput(0, 6, 6, "row six, wherever it is");
  ben.open = false;
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "replaced");
  // Nobody says rows moved, and the sixth is another row now: not guessed.
  assert.equal(ben.lost, 1);
  office.replace((m) => m.setUserInput(0, 1, 1, "paid"));
  ben.model.setUserInput(0, 6, 6, "same row");
  await quiet(office, [ana, ben]);
  assert.equal(office.book.model.getCellContent(0, 6, 6), "same row");
  assert.equal(ben.lost, 1);
});

test("undo takes back one's own, and never what somebody else wrote since", async () => {
  const { office, ana, ben } = two();
  ana.model.setUserInput(0, 1, 1, "a1");
  ana.model.setUserInput(0, 2, 1, "a2");
  await quiet(office, [ana, ben]);
  ben.model.setUserInput(0, 5, 1, "b5");
  await quiet(office, [ana, ben]);
  ana.model.undo();
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "undo");
  assert.equal(ben.model.getCellContent(0, 2, 1), "21");
  assert.equal(ben.model.getCellContent(0, 5, 1), "b5");
  ana.model.redo();
  await quiet(office, [ana, ben]);
  assert.equal(ben.model.getCellContent(0, 2, 1), "a2");

  ben.model.setUserInput(0, 2, 1, "his now");
  await quiet(office, [ana, ben]);
  assert.throws(() => ana.model.undo(), /Ben has changed that since/);
  await quiet(office, [ana, ben]);
  assert.equal(office.book.model.getCellContent(0, 2, 1), "his now");
  show(office, [ana, ben], "undo refused");
});

test("one that got there and whose answer didn't is not in twice", async () => {
  const { office, ana, ben } = two();
  const take = office.take.bind(office);
  let first = true;
  office.take = (from, asked) => {
    const answer = take(from, asked);
    if (first) {
      first = false;
      throw new Error("no answer back");
    }
    return answer;
  };
  ana.model.insertRows(0, 3, 1);
  await delay(60);
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "sent twice");
  assert.equal(office.book.seq, 1);
});

test("undo and doing it again never take what somebody else has put there", async () => {
  const no = /Ben has changed that since/;
  const cases: [
    string,
    (ana: Page, both: () => Promise<void>) => Promise<void>,
    [number, number],
  ][] = [
    [
      "in a row that was put in",
      async (ana) => ana.model.insertRows(0, 3, 1),
      [3, 1],
    ],
    [
      "in a column that was put in",
      async (ana) => ana.model.insertColumns(0, 2, 1),
      [9, 2],
    ],
    [
      "in a cell that has since moved down",
      async (ana, both) => {
        ana.model.setUserInput(0, 5, 1, "hers");
        await both();
        ana.model.insertRows(0, 2, 1);
      },
      [6, 1],
    ],
  ];
  for (const [what, does, [row, column]] of cases) {
    const { office, ana, ben } = two(),
      both = () => quiet(office, [ana, ben]);
    await does(ana, both);
    await both();
    ben.model.setUserInput(0, row, column, "his");
    await both();
    // As far back as it goes, and it stops at his.
    let stopped = "";
    for (let i = 0; i < 3 && !stopped && ana.model.canUndo(); i++)
      try {
        ana.model.undo();
        await both();
      } catch (e) {
        stopped = (e as Error).message;
      }
    assert.match(stopped, no, what);
    show(office, [ana, ben], what);
    assert.ok(seen(office.book.model).join().includes("his"), what);
  }

  // Taken out and brought back, he writes in it. It isn't taken out again.
  const { office, ana, ben } = two();
  ana.model.deleteRows(0, 4, 1);
  await quiet(office, [ana, ben]);
  ana.model.undo();
  await quiet(office, [ana, ben]);
  ben.model.setUserInput(0, 4, 6, "his");
  await quiet(office, [ana, ben]);
  assert.throws(() => ana.model.redo(), no);
  assert.equal(office.book.model.getCellContent(0, 4, 6), "his");
  show(office, [ana, ben], "done again");
});

test("a sheet somebody else has written in is not taken back", async () => {
  const { office, ana, ben } = two();
  ana.model.newSheet();
  await quiet(office, [ana, ben]);
  ben.model.setUserInput(1, 1, 1, "his");
  await quiet(office, [ana, ben]);
  assert.throws(() => ana.model.undo(), /Ben has changed that since/);
  assert.equal(office.book.model.getCellContent(1, 1, 1), "his");
});

test("a formula that fills the cells beside it still does after an undo", async () => {
  for (const put of [
    (m: Model) => m.setUserInput(0, 14, 1, "=SEQUENCE(3)"),
    (m: Model) => m.setUserArrayFormula(0, 14, 1, 1, 3, "=A1:A3*2"),
  ])
    for (const does of [
      (m: Model) => m.insertRows(0, 2, 1),
      (m: Model) => m.deleteRows(0, 20, 1),
      (m: Model) => m.rangeClearContents(0, 13, 1, 18, 2),
    ]) {
      const { office, ana, ben } = two();
      put(ana.model);
      await quiet(office, [ana, ben]);
      const before = ana.model.getFormattedCellValue(0, 16, 1);
      does(ana.model);
      await quiet(office, [ana, ben]);
      ana.model.undo();
      await quiet(office, [ana, ben]);
      show(office, [ana, ben], "spilled");
      assert.equal(ben.model.getFormattedCellValue(0, 16, 1), before);
    }
});

test("told no for good, it says so and does not ask for ever", async () => {
  const { office, ana, ben } = two();
  let asked = 0;
  office.take = () => {
    asked++;
    throw Object.assign(new Error("no"), { status: 403 });
  };
  ben.model.setUserInput(0, 1, 6, "not any more");
  await delay(300);
  assert.equal(asked, 1);
  assert.equal(ben.lost, 1);
  show(office, [ana, ben], "barred");
});

test("one that has its place already is not said to be lost", async () => {
  const { office, ana, ben } = two();
  // His line is so slow that hers is in before he hears of his own.
  ben.wait = () => delay(15);
  ben.model.setUserInput(0, 1, 6, "his");
  await delay(35);
  ana.model.insertRows(0, 1, 1);
  await quiet(office, [ana, ben]);
  show(office, [ana, ben], "slow to hear");
  assert.equal(ben.lost, 0);
  assert.equal(office.book.model.getCellContent(0, 2, 6), "his");
});
