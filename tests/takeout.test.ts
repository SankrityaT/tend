import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test, { after, before } from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { decode, encode } from "../server/calculation.js";
import { requestScope } from "../server/context.js";
import { createWorkbook } from "../server/create-workbook.js";
import { event } from "../server/domain.js";
import { fileJob } from "../server/file-jobs.js";
import type { MemoryItem } from "../server/memory.js";
import { migrateRuns } from "../server/runs.js";
import {
  archiveWorkspace,
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import { nameIn, takeout } from "../server/takeout.js";

/**
 * This is what somebody takes with them before deleting the rest, so what is
 * tested is that nothing is quietly missing from it.
 */

before(async () => {
  await migrate();
  await migrateRuns();
});
after(() => pool.end());

async function inWorkspace(fn: (id: string) => Promise<void>) {
  const id = `ws-takeout-${randomUUID()}`;
  await requestScope.run({ id, userId: id, sample: false }, async () => {
    try {
      await getState();
      await fn(id);
    } finally {
      await deleteWorkspace(id);
    }
  });
}
const now = async () => (await getState()).revision;
async function brought(id: string, name: string, text: string) {
  const file = randomUUID(),
    folder = resolve(".data/originals"),
    path = resolve(folder, file);
  await mkdir(folder, { recursive: true });
  await writeFile(path, text);
  await pool.query(
    "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,$3,$4,$5,$6)",
    [file, id, name, "0".repeat(64), path, text.length],
  );
  return path;
}
const none = (): string => {
  throw new Error("There is no cost project here.");
};

test("everything kept comes out, as files any computer can open", async () => {
  await inWorkspace(async (id) => {
    await mutate(await now(), (s, db) => createWorkbook(s, db, "Harbour Cafe"));
    await mutate(await now(), (s) => {
      const m = decode(s.importedWorkbook!);
      try {
        m.setUserInput(0, 1, 1, "Takings");
        m.setUserInput(0, 1, 2, "=40+2");
        m.evaluate();
        s.importedWorkbook = encode(m);
      } finally {
        m.free();
      }
      event(s, "=HYPERLINK(evil) typed into the record");
    });
    // The same name twice, once in capitals: one file on most computers.
    const statement = "Date,Amount\r\n2026-11-01,-12.50\r\n";
    await brought(id, "statement.csv", statement);
    await brought(id, "STATEMENT.csv", "the second one");
    await pool.query(
      "INSERT INTO tend_runs(id,workspace_id,request_id,base_revision,status,question,output) VALUES($1,$2,$3,1,'completed','Are the totals right?',$4)",
      [
        randomUUID(),
        id,
        randomUUID(),
        JSON.stringify({ answer: { summary: "Yes, all of them." } }),
      ],
    );
    const you = [
      { id: "m1", text: "Pays people on Fridays" },
    ] as unknown as MemoryItem[];
    const out = await takeout(pool, id, await getState(), you, none);
    assert.deepEqual(out.missed, []);

    const zip = await JSZip.loadAsync(
      await out.zip.generateAsync({ type: "nodebuffer" }),
    );
    const read = (path: string) => {
      const entry = zip.file(path);
      assert.ok(entry, `${path} is there`);
      return entry.async("nodebuffer");
    };
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await read("Workbooks/Harbour Cafe.xlsx")) as never);
    assert.equal(book.worksheets[0].getCell("A1").value, "Takings");
    assert.equal(book.worksheets[0].getCell("B1").formula, "40+2");

    assert.equal(
      String(await read("Files you brought in/statement.csv")),
      statement,
      "to the byte",
    );
    assert.equal(
      String(await read("Files you brought in/STATEMENT (2).csv")),
      "the second one",
    );
    const said = String(await read("Conversations.md"));
    assert.match(said, /Are the totals right\?/);
    assert.match(said, /Yes, all of them\./);
    assert.match(
      String(await read("What the agents remember.md")),
      /Pays people on Fridays \(about you\)/,
    );
    // Shown by a spreadsheet, never run by one.
    assert.match(
      String(await read("Work record.csv")),
      /"'=HYPERLINK\(evil\) typed into the record"/,
    );
    const setup = JSON.parse(String(await read("Setup.json")));
    assert.ok(Array.isArray(setup.agents) && setup.agents.length);
    const first = String(await read("Read me first.txt"));
    assert.doesNotMatch(first, /could not be written/);
  });
});

test("what cannot be written is said, and the rest still comes", async () => {
  await inWorkspace(async (id) => {
    await mutate(await now(), (s, db) => createWorkbook(s, db, "Books"));
    await unlink(await brought(id, "gone.csv", "x"));
    await brought(id, "here.csv", "still here");
    const out = await takeout(pool, id, await getState(), [], none);
    assert.equal(out.missed.length, 1);
    assert.match(out.missed[0], /gone\.csv: the file could not be read/);
    assert.ok(out.files.includes("Files you brought in/here.csv"));
    assert.ok(out.files.includes("Workbooks/Books.xlsx"));
    const first = await out.zip.file("Read me first.txt")!.async("string");
    assert.match(first, /These could not be written:\r\n- .*gone\.csv/);
  });
});

test("a name is safe on any computer and never taken twice", () => {
  const taken = new Set<string>();
  assert.equal(nameIn(taken, "A/", "Q3: in/out?.xlsx"), "A/Q3 in out.xlsx");
  assert.equal(nameIn(taken, "A/", "q3 in out.XLSX"), "A/q3 in out (2).XLSX");
  assert.equal(nameIn(taken, "B/", "Q3 in out.xlsx"), "B/Q3 in out.xlsx");
  assert.equal(nameIn(taken, "", "../../etc/passwd"), "etc passwd");
  assert.equal(nameIn(taken, "", "   "), "Untitled");
});

test("a workbook with a mistake in it still comes, and so does one with many sheets", async () => {
  await inWorkspace(async (id) => {
    await mutate(await now(), (s, db) => createWorkbook(s, db, "Real life"));
    await mutate(await now(), (s) => {
      const m = decode(s.importedWorkbook!);
      try {
        m.setUserInput(0, 1, 1, "=1/0");
        m.setUserInput(0, 2, 1, "still here");
        // A year of signed months is a sheet for each.
        for (let n = 0; n < 14; n++) m.newSheet();
        m.evaluate();
        s.importedWorkbook = encode(m);
      } finally {
        m.free();
      }
      event(s, "Typed");
    });
    const out = await takeout(pool, id, await getState(), [], none);
    assert.deepEqual(out.missed, []);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(
      (await out.zip
        .file("Workbooks/Real life.xlsx")!
        .async("nodebuffer")) as never,
    );
    assert.equal(book.worksheets.length, 15);
    assert.equal(book.worksheets[0].getCell("A1").formula, "1/0");
    assert.equal(book.worksheets[0].getCell("A2").value, "still here");
  });
});

test("other files being opened at the same time make it wait, not go without", async () => {
  await inWorkspace(async (id) => {
    await mutate(await now(), (s, db) => createWorkbook(s, db, "Patient"));
    const { importedWorkbook: bytes } = await getState();
    const others = [1, 2].map(() =>
      fileJob({ kind: "export", bytes: bytes ?? "" }),
    );
    const out = await takeout(pool, id, await getState(), [], none);
    await Promise.all(others);
    assert.deepEqual(out.missed, []);
    assert.ok(out.files.includes("Workbooks/Patient.xlsx"));
  });
});

test("the months approved in a workbook since put away come too, and so do documents", async () => {
  await inWorkspace(async (id) => {
    const project = (await getState()).workbook;
    await mutate(await now(), async (s, db) => {
      s.reports = [
        {
          id: randomUUID(),
          period: "2026-01",
          at: "2026-02-03T09:00:00.000Z",
          workbook: project,
          sourceRecords: [],
        } as unknown as (typeof s.reports)[number],
      ];
      s.archivedName = "Alder Court";
      await archiveWorkspace(db, s, "project");
      s.reports = [];
      s.projectWorkbookHidden = true;
    });
    await pool.query(
      "INSERT INTO tend_documents(id,workspace_id,name,sha256,size_bytes,pages,chars,content) VALUES($1,$2,'Bill 7.pdf',$3,9,2,20,$4)",
      [
        randomUUID(),
        id,
        "0".repeat(64),
        JSON.stringify({
          pages: [
            { number: 1, lines: ["Bill 7", "Total 750.00"] },
            { number: 2, lines: ["Thank you"] },
          ],
          chars: 20,
        }),
      ],
    );
    const out = await takeout(pool, id, await getState(), [], () => project);
    assert.deepEqual(out.missed, []);
    assert.ok(
      out.files.includes(
        "Approved reports/Alder Court 2026-01 approved 2026-02-03.xlsx",
      ),
      out.files.join("\n"),
    );
    const bill = await out.zip
      .file("Documents you attached/Bill 7.txt")!
      .async("string");
    assert.match(bill, /Page 1\r?\nBill 7\r?\nTotal 750\.00/);
    assert.match(bill, /Page 2\r?\nThank you/);
  });
});
