import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { decode, encode, Model } from "../server/calculation.js";
import { addConnection, migrateConnections } from "../server/connections.js";
import { requestScope } from "../server/context.js";
import type { Group, Shift, Taken } from "../server/edit-marks.js";
import { withWhatArrived } from "../server/landed.js";
import { closeAll, listen } from "../server/live.js";
import {
  editsAfter,
  editsOf,
  forgetBook,
  inTurn,
  takeEdits,
  writeDown,
} from "../server/live-books.js";
import {
  decideProposal,
  getRun,
  migrateRuns,
  startRun,
} from "../server/runs.js";
import { graftSheets } from "../server/files.js";
import {
  Conflict,
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import { syncConnection } from "../server/sync-run.js";
import { openLiveBook, type Owed } from "../src/live-book.js";
import { aboutItself } from "./provider-fixture.js";

/**
 * Payments and suggestions somebody said yes to, landing in a workbook that
 * people have open. The real server functions, database and spreadsheet
 * engine; the accounts are made up and nothing is fetched.
 */
const ids: string[] = [];
before(async () => {
  await migrate();
  await migrateConnections();
  await migrateRuns();
});
after(async () => {
  for (const id of ids) await deleteWorkspace(id).catch(() => {});
  await pool.end();
});

const NAMES = { ana: "Ana Fictional", ben: "Ben Fictional" };
type Who = keyof typeof NAMES;
type Place = Awaited<ReturnType<typeof place>>;
async function place(rows: string[][] = [["Milk", "4"]]) {
  const id = "test-" + randomUUID();
  ids.push(id);
  const as = <T>(who: Who, run: () => Promise<T>) =>
    requestScope.run({ id, userId: who, sample: false, name: NAMES[who] }, run);
  await as("ana", async () => {
    const m = new Model("Books", "en", "UTC", "en");
    rows.forEach((row, r) =>
      row.forEach((text, c) => m.setUserInput(0, r + 1, c + 1, text)),
    );
    await mutate((await getState(id)).revision, (s) => {
      s.importedWorkbook = encode(m);
      s.independentOrigin = "created";
      s.independentCreatedAt = "2026-12-01T00:00:00Z";
    });
    m.free();
  });
  const pages: { close: () => void }[] = [];
  return {
    id,
    as,
    state: () => as("ana", () => getState(id)),
    /** Somebody's page: a copy of the workbook, and the line to it. */
    async open(who: Who) {
      const state = await as(who, () => getState(id)),
        { doc, seq } = editsOf(state),
        model = decode(state.importedWorkbook!);
      let newer = 0,
        busy = false,
        deaf = false;
      const shifts: Shift[][] = [],
        heard: Taken[] = [],
        late: Owed[] = [];
      const live = openLiveBook({
        doc,
        seq,
        model,
        page: randomUUID(),
        busy: () => busy,
        ask: async (of, from) =>
          (await as(who, () => editsAfter(id, of, from))) ?? { doc: null },
        send: (asked) =>
          as(who, () =>
            takeEdits(
              id,
              JSON.parse(JSON.stringify(asked)) as {
                doc: string;
                base: number;
                groups: Group[];
              },
            ),
          ),
        onChanged: (one) => shifts.push(one.shifts),
        onNewer: () => newer++,
        onLate: (one) => late.push(one),
        onStuck: (why) => assert.fail(why),
        soonest: 30,
      });
      listen(
        {
          on: () => {},
          writeHead: () => {},
          end: () => {},
          destroy: () => {},
          socket: {},
          write: (words: string) => {
            const found = /^event: edit\ndata: (.*)\n\n$/.exec(words);
            if (!found || deaf) return;
            const { doc, edit } = JSON.parse(found[1]);
            heard.push(edit);
            live.hear(doc, edit);
          },
        } as unknown as ServerResponse,
        {
          workspace: id,
          person: who,
          name: NAMES[who],
          role: who === "ana" ? "owner" : "editor",
          tab: randomUUID(),
        },
      );
      const page = {
        model,
        live,
        shifts,
        heard,
        late,
        newer: () => newer,
        setBusy: (is: boolean) => (busy = is),
        setDeaf: (is: boolean) => (deaf = is),
        cell: (row: number, column: number, sheet = 0) =>
          model.getCellContent(sheet, row, column),
        type: (row: number, column: number, text: string, sheet = 0) =>
          model.setUserInput(sheet, row, column, text),
        close: () => live.close(),
      };
      pages.push(page);
      return page;
    },
    done() {
      for (const one of pages) one.close();
      closeAll(id);
    },
  };
}
async function until(what: string, is: () => boolean, ms = 4000) {
  for (const end = Date.now() + ms; !is(); await delay(5))
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
}
/** Everything a workbook says, cell by cell. */
const all = (m: Model) =>
  m.getWorksheetsProperties().map(({ name }, sheet) => {
    const cells: Record<string, string> = {};
    for (let c = 1; c <= 40; c++)
      for (const r of m.getRowsWithData(sheet, c))
        cells[`${r}:${c}`] =
          `${m.getCellContent(sheet, r, c)} ${m.getFormattedCellValue(sheet, r, c)} ${JSON.stringify(m.getCellStyle(sheet, r, c).style)}`;
    return { name, cells };
  });
/** Everybody has the same, and it is what the workspace has. */
async function agree(
  at: Place,
  ...pages: Awaited<ReturnType<Place["open"]>>[]
) {
  for (const one of pages) await one.live.settled();
  const { seq } = editsOf(await at.state());
  await until("everybody up to date", () =>
    pages.every((one) => one.live.at() >= seq),
  );
  await at.as("ana", () => inTurn(at.id, () => writeDown(at.id)));
  const m = decode((await at.state()).importedWorkbook!);
  for (const one of pages) assert.deepEqual(all(one.model), all(m));
  m.free();
  // And so it is for whoever opens it from what is in the database alone.
  forgetBook(at.id);
  const again = decode((await at.state()).importedWorkbook!);
  assert.deepEqual(all(pages[0].model), all(again));
  again.free();
}

const payment = (id: string, amount = 1400) => ({
  id,
  created_at: "2026-12-20T10:30:00.000Z",
  updated_at: "2026-12-20T10:30:00.000Z",
  total_money: { amount, currency: "GBP" },
  status: "COMPLETED",
  source_type: "CARD",
  location_id: "L1",
});
/** A till connected to it. What it returns brings in these payments. */
async function till(at: Place, sheet = "Square") {
  const made = await at.as("ana", () =>
    addConnection({
      feed: "square",
      label: "Harbour till",
      credential: { token: "EAAAmadeup1234" },
      sheet,
      every: 0,
    }),
  );
  return (...payments: unknown[]) =>
    at.as("ana", () =>
      syncConnection(made.id, async (url) => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify(
            aboutItself(url) ?? (url.includes("/payments") ? { payments } : {}),
          ),
      })),
    );
}
async function suggest(at: Place, kind: string, payload: unknown) {
  const s = await at.state(),
    run = randomUUID(),
    id = randomUUID();
  await pool.query(
    "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,target,agent_id,question) VALUES($1,$2,$3,$4,'completed','imported','fin','?')",
    [run, at.id, randomUUID(), s.revision],
  );
  await pool.query(
    "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources,agent_id,base_edits) VALUES($1,$2,$3,$4,$5,$6,'because','[]','fin',$7)",
    [
      id,
      at.id,
      run,
      s.revision,
      kind,
      JSON.stringify(payload),
      JSON.stringify(editsOf(s)),
    ],
  );
  /** Somebody says yes to it. */
  return (who: Who = "ana") =>
    at.as(who, async () =>
      decideProposal(id, (await getState(at.id)).revision, true),
    );
}

test("a payment lands in every copy that is open, and nobody loses their undo", async () => {
  const at = await place(),
    pays = await till(at),
    ana = await at.open("ana"),
    ben = await at.open("ben");
  ana.type(2, 1, "Ana's");
  ben.type(3, 1, "Ben's");
  await ana.live.settled();
  await ben.live.settled();
  const { doc } = editsOf(await at.state());

  // The first one makes the sheet it goes on.
  await pays(payment("pay_1"), payment("pay_2", 900));
  await until("it is in both", () =>
    [ana, ben].every((one) => one.model.getWorksheetsProperties().length === 2),
  );
  assert.equal(editsOf(await at.state()).doc, doc, "still the same copies");
  assert.equal(ana.newer() + ben.newer(), 0);
  const landed = ana.heard.at(-1)!;
  assert.equal(landed.name, "Harbour till");
  assert.ok(landed.touches!.length < 20, "said as a few areas");
  assert.deepEqual(landed.shifts, []);
  await agree(at, ana, ben);

  // Another while they go on. Each takes back their own and nothing else.
  ana.type(4, 1, "more");
  await pays(payment("pay_1"), payment("pay_2", 900), payment("pay_3", 700));
  await agree(at, ana, ben);
  ana.model.undo();
  ana.model.undo();
  ben.model.undo();
  await agree(at, ana, ben);
  assert.equal(ana.cell(2, 1), "");
  assert.equal(ana.cell(3, 1), "");
  assert.equal(ana.cell(4, 1), "");
  assert.equal(ana.model.getRowsWithData(1, 1).length, 4);
  ben.model.redo();
  await agree(at, ana, ben);
  assert.equal(ana.cell(3, 1), "Ben's");
  at.done();
});

test("a payment that came in while somebody was typing takes nothing from them", async () => {
  const at = await place(),
    pays = await till(at),
    ana = await at.open("ana");
  ana.setBusy(true);
  // Typed, and it lands before that has been sent.
  ana.type(5, 1, "on its way");
  const landing = pays(payment("pay_1"));
  ana.type(6, 1, "as well");
  await landing;
  ana.setBusy(false);
  await agree(at, ana);
  assert.equal(ana.newer(), 0);
  assert.equal(ana.cell(5, 1), "on its way");
  assert.equal(ana.cell(6, 1), "as well");
  ana.model.undo();
  await agree(at, ana);
  assert.equal(ana.cell(6, 1), "");
  at.done();
});

test("what an account has written over is not taken back", async () => {
  const at = await place(),
    pays = await till(at);
  await pays(payment("pay_1"));
  const ana = await at.open("ana");
  const heading = (name: string) => {
    for (let c = 1; c < 40; c++) if (ana.cell(1, c, 1) === name) return c;
    throw new Error(name);
  };
  // The amount is put right by hand, and then the till says it again.
  ana.type(2, heading("Gross"), "15", 1);
  await ana.live.settled();
  await pays({ ...payment("pay_1", 1600), updated_at: "2026-12-21T09:00:00Z" });
  await agree(at, ana);
  assert.equal(ana.cell(2, heading("Gross"), 1), "16");
  assert.throws(() => ana.model.undo(), /Harbour till has changed that since/);
  assert.equal(ana.cell(2, heading("Gross"), 1), "16");
  await agree(at, ana);
  at.done();
});

test("a suggestion somebody says yes to arrives as a change, under the agent's name", async () => {
  const at = await place([
      ["Milk", "4"],
      ["Tea", "3"],
    ]),
    ana = await at.open("ana"),
    ben = await at.open("ben");
  ben.type(9, 1, "Ben's");
  await ben.live.settled();
  const yes = await suggest(at, "edits", {
    title: "A total",
    changes: [{ cell: "Sheet1!B3", before: "", after: "=SUM(B1:B2)" }],
    fills: [],
    new_sheets: ["Notes"],
  });
  await yes();
  await agree(at, ana, ben);
  assert.equal(ben.model.getFormattedCellValue(0, 3, 2), "7");
  assert.equal(ben.heard.at(-1)!.name, "Fin");
  assert.equal(ana.newer() + ben.newer(), 0);
  ben.model.undo();
  await agree(at, ana, ben);
  assert.equal(ana.cell(9, 1), "");
  assert.equal(ana.cell(3, 2), "=SUM(B1:B2)");
  at.done();
});

const LOOK = {
  range: "Sheet1!A1:B1",
  number_format: "",
  bold: "on",
  italic: "",
  underline: "",
  strike: "",
  text_color: "",
  fill_color: "amber",
  align: "center",
  vertical: "",
  wrap: "",
  font_size: 14,
  border: "outer",
  border_style: "",
};
/** One of each kind of thing an agent can suggest for the sheet. */
const KINDS: Record<string, unknown> = {
  format: { title: "Headings", looks: [LOOK], rules: [] },
  structure: {
    title: "Room above",
    inserts: [{ sheet: "Sheet1", what: "rows", at: "3", count: 2 }],
    deletes: [{ sheet: "Sheet1", what: "columns", at: "C", count: 1 }],
    remove_duplicates: [],
  },
  summary: {
    title: "By what",
    sheet: "Sheet1",
    header_row: 1,
    group_by: "What",
    measures: [{ column: "Cost", fn: "sum" }],
    place: "Totals",
    descending: true,
  },
  cleanup: {
    title: "Spaces",
    steps: [
      {
        range: "Sheet1!A2:A4",
        what: "trim",
        separator: "",
        into: "",
        parts: 2,
      },
    ],
  },
};
for (const [kind, plan] of Object.entries(KINDS))
  test(`accepted work of the kind ${kind} arrives as it is`, async () => {
    const at = await place([
        ["What", "Cost", ""],
        ["Milk ", "4", "gone"],
        ["Tea", "3", ""],
        ["Milk", "=B2+B3", ""],
      ]),
      ana = await at.open("ana");
    await (
      await suggest(at, kind, { title: "It", plan })
    )();
    await agree(at, ana);
    assert.equal(ana.newer(), 0, "and in the copy that was open");
    assert.equal(ana.heard.length, 1);
    at.done();
  });

test("a rule that brings a look of its own can't be told, and everybody gets a new copy", async () => {
  const at = await place([
      ["What", "Cost"],
      ["Milk", "4"],
    ]),
    ana = await at.open("ana");
  await (
    await suggest(at, "format", {
      plan: {
        title: "What is dear",
        looks: [],
        rules: [
          {
            range: "Sheet1!B2:B4",
            when: "greater_than",
            value: "3",
            value2: "",
            look: "red",
          },
        ],
      },
    })
  )();
  ana.live.catchUp();
  await until("it says so", () => ana.newer() === 1);
  const next = await at.open("ana");
  assert.equal(next.model.getCellStyle(0, 2, 2).style.fill?.color, "#FFC7CE");
  await agree(at, next);
  at.done();
});

test("rows that are put in under somebody with something to undo give them a new copy, with what they typed", async () => {
  const at = await place([
      ["What", "Cost"],
      ["Milk", "4"],
      ["Tea", "3"],
    ]),
    ana = await at.open("ana");
  ana.type(3, 3, "hers");
  await ana.live.settled();
  await (
    await suggest(at, "structure", {
      plan: { ...(KINDS.structure as object), deletes: [] },
    })
  )();
  await until("it says so", () => ana.newer() === 1);
  const next = await at.open("ana");
  assert.equal(next.cell(5, 3), "hers");
  await agree(at, next);
  at.done();
});

test("a suggestion that names its cells is still good after a payment, and one about all of it isn't", async () => {
  const at = await place(),
    pays = await till(at),
    cell = await suggest(at, "cell", {
      cell: "Sheet1!B1",
      before: "4",
      after: "5",
    }),
    whole = await suggest(at, "cleanup", { plan: {} });
  await pays(payment("pay_1"));
  await assert.rejects(whole(), Conflict);
  await cell();
  const m = decode((await at.state()).importedWorkbook!);
  assert.equal(m.getCellContent(0, 1, 2), "5");
  m.free();
  at.done();
});

test("whoever was away when it landed gets it when they are back", async () => {
  const at = await place(),
    pays = await till(at),
    ana = await at.open("ana");
  ana.setDeaf(true);
  await pays(payment("pay_1"));
  await pays(payment("pay_1"), payment("pay_2"));
  assert.equal(ana.model.getWorksheetsProperties().length, 1);
  ana.setDeaf(false);
  ana.live.catchUp();
  await until("caught up", () => ana.live.at() === 2);
  assert.equal(ana.newer(), 0);
  await agree(at, ana);
  at.done();
});

test("another workbook in its place, or one that can't be told, is still a new copy", async () => {
  const at = await place(),
    ana = await at.open("ana");
  const doc = async () => editsOf(await at.state()).doc,
    first = await doc();
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      s.importedWorkbook = s.workbook;
    }),
  );
  const second = await doc();
  assert.notEqual(second, first);
  ana.live.catchUp();
  await until("it says so", () => ana.newer() === 1);
  // More than is worth sending down a line.
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      const m = decode(s.importedWorkbook!);
      m.pauseEvaluation();
      for (let r = 1; r <= 9000; r++)
        m.setUserInput(
          0,
          r,
          30,
          `Something rather long to say about ${r}, for once`,
        );
      m.resumeEvaluation();
      s.importedWorkbook = encode(m);
      m.free();
    }),
  );
  assert.notEqual(await doc(), second);
  // Written again with nothing done to it, it is what it was.
  const third = await doc();
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      const m = decode(s.importedWorkbook!);
      s.importedWorkbook = encode(m);
      m.free();
    }),
  );
  assert.equal(await doc(), third);
  at.done();
});

test("what isn't saved is not told to anybody", async () => {
  const at = await place(),
    ana = await at.open("ana");
  await assert.rejects(
    at.as("ana", async () =>
      mutate((await getState(at.id)).revision, (s) => {
        const m = decode(s.importedWorkbook!);
        m.setUserInput(0, 1, 1, "never");
        s.importedWorkbook = encode(m);
        m.free();
        throw new Error("Not after all.");
      }),
    ),
    /Not after all/,
  );
  ana.type(2, 1, "after it");
  await agree(at, ana);
  assert.equal(ana.cell(1, 1), "Milk");
  assert.equal(ana.heard.length, 1);
  at.done();
});

test("a statement put beside what is there arrives in every copy", async () => {
  const at = await place(),
    ana = await at.open("ana");
  ana.type(2, 1, "Ana's");
  await ana.live.settled();
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      const into = decode(s.importedWorkbook!),
        from = new Model("Bank", "en", "UTC", "en");
      from.renameSheet(0, "Bank");
      from.setUserInput(0, 1, 1, "2026-12-20");
      from.setUserInput(0, 1, 2, "12.50");
      graftSheets(into, from);
      s.importedWorkbook = encode(into);
      into.free();
      from.free();
    }),
  );
  await agree(at, ana);
  assert.equal(ana.newer(), 0);
  assert.equal(ana.model.getWorksheetsProperties()[1].name, "Bank");
  ana.model.undo();
  await agree(at, ana);
  at.done();
});

test("a sheet somebody adds before they hear of the one a payment made is on nobody's wrong side", async () => {
  const at = await place(),
    pays = await till(at),
    ana = await at.open("ana"),
    ben = await at.open("ben");
  ana.setDeaf(true);
  await pays(payment("pay_1"));
  await until("he has it", () => ben.live.at() === 1);
  ben.setDeaf(true);
  ana.model.newSheet();
  await ana.live.settled();
  // He writes beside the payment, and her sheet has gone in before it.
  ben.type(2, 20, "a note", 1);
  await ben.live.settled();
  ben.setDeaf(false);
  ana.setDeaf(false);
  ben.live.catchUp();
  ana.live.catchUp();
  await until("both need a new copy", () => ana.newer() + ben.newer() === 2);
  const now = decode((await at.state()).importedWorkbook!);
  now.getWorksheetsProperties().forEach(({ name }, sheet) => {
    if (name !== "Square")
      assert.notEqual(now.getCellContent(sheet, 2, 20), "a note", name);
  });
  now.free();
  // What he wrote is with him, to be put where it was meant for.
  const left = ben.live.close()!;
  assert.deepEqual(
    left.typed.map((one) => [one.name, one.text]),
    [["Square", "a note"]],
  );
  at.done();
});

test("what somebody types where a payment has gone meanwhile doesn't go over it, and they are told", async () => {
  const at = await place(),
    pays = await till(at);
  await pays(payment("pay_1"));
  const ana = await at.open("ana");
  ana.setDeaf(true);
  await pays(payment("pay_1"), payment("pay_2", 900));
  // For her that row is still empty.
  assert.equal(ana.cell(3, 6, 1), "");
  ana.type(3, 6, "100", 1);
  await until("it says so", () => ana.newer() === 1);
  const m = decode((await at.state()).importedWorkbook!);
  assert.equal(m.getCellContent(1, 3, 6), "9");
  m.free();
  // Also where the server was started again in between.
  forgetBook(at.id);
  const next = await at.open("ana");
  next.setDeaf(true);
  await pays(payment("pay_1"), payment("pay_2", 900), payment("pay_3"));
  forgetBook(at.id);
  next.type(4, 6, "100", 1);
  await until("and again", () => next.newer() === 1);
  at.done();
});

test("an answer from before a payment is not the latest word", async () => {
  const at = await place(),
    pays = await till(at);
  let resolve = () => {};
  const promise = new Promise<void>((done) => (resolve = done));
  await at.as("ana", async () => {
    const run = await startRun(
      (await getState(at.id)).revision,
      "What came in?",
      randomUUID(),
      (async () => {
        await promise;
        return {
          answer: {
            summary: "Nothing at all.",
            sources: [],
            questions: [],
            mode: "model",
            tokens: 1,
          },
          proposals: [],
          model: "fixture",
        };
      }) as never,
      "imported",
    );
    await pays(payment("pay_1"));
    resolve();
    let now;
    for (let i = 0; i < 100; i++) {
      now = await getRun(run.id);
      if (now.status !== "running") break;
      await delay(20);
    }
    assert.equal(now!.status, "completed", now!.error);
  });
  assert.notEqual((await at.state()).explanation, "Nothing at all.");
  await pool.query("DELETE FROM tend_run_budget WHERE workspace_id=$1", [
    at.id,
  ]);
  at.done();
});

test("a total worked out before a payment can't be said yes to after it", async () => {
  const at = await place(),
    pays = await till(at);
  await pays(payment("pay_1"));
  const total = (cell: string, after: string) =>
    suggest(at, "edits", {
      title: "Total",
      changes: [{ cell, before: "", after }],
      fills: [],
      new_sheets: [],
    });
  const across = await total("Sheet1!B5", "=SUM(Square!F2:F2)"),
    there = await total("Square!T1", "=SUM(F2:F2)"),
    elsewhere = await total("Sheet1!B6", "=B1*2");
  await pays(payment("pay_1"), payment("pay_2", 900));
  await assert.rejects(across(), /changed after this was suggested/);
  await assert.rejects(there(), /changed after this was suggested/);
  await elsewhere();
  at.done();
});

test("what was typed and not put away yet is in before a payment, whatever happened to the open copy", async () => {
  const at = await place(),
    pays = await till(at),
    ana = await at.open("ana");
  ana.type(7, 1, "typed");
  await ana.live.settled();
  // As if the server had been started again before it was.
  forgetBook(at.id);
  await pays(payment("pay_1"));
  await agree(at, ana);
  assert.equal(ana.cell(7, 1), "typed");
  assert.equal(ana.newer(), 0);
  at.done();
});

test("a large workbook is not read again from end to end for every payment", async () => {
  const at = await place(),
    pays = await till(at);
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      const m = decode(s.importedWorkbook!);
      m.pauseEvaluation();
      for (let r = 1; r <= 9000; r++)
        for (let c = 1; c <= 6; c++) m.setUserInput(0, r, c, String(r + c));
      m.resumeEvaluation();
      s.importedWorkbook = encode(m);
      m.free();
    }),
  );
  const { doc } = editsOf(await at.state());
  await pays(payment("pay_1"));
  const now = await at.state();
  assert.equal(editsOf(now).doc, doc, "and it is still told as a change");
  at.done();
});

test("a whole copy is only put together with a payment if it was made from what was there", async () => {
  const at = await place(),
    pays = await till(at);
  // By hand, so that it is known what came after it.
  await at.as("ana", async () =>
    mutate((await getState(at.id)).revision, (s) => {
      const m = decode(s.importedWorkbook!);
      m.setUserInput(0, 5, 1, "hand");
      s.importedWorkbook = encode(m);
      m.free();
    }),
  );
  const was = await at.state(),
    read = editsOf(was);
  await pays(payment("pay_1"));
  await at.as("ana", async () => {
    const both = await withWhatArrived(
      was.importedWorkbook!,
      was.revision,
      read,
    );
    assert.deepEqual(both.edits, editsOf(await getState(at.id)));
    await assert.rejects(
      withWhatArrived(was.importedWorkbook!, was.revision, {
        ...read,
        seq: read.seq - 1,
      }),
      Conflict,
    );
  });
  at.done();
});
