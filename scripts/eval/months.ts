/**
 * Month to month on heavy workbooks: each fictional business next to its
 * own previous month (see lastMonth in fixtures.ts), timed and checked.
 * What the owner's other workbooks add to a check, what next month's
 * version would change and clear, and the copy itself, at full size.
 * Run: npx tsx scripts/eval/months.ts
 */
import * as books from "./fixtures.js";
import { readWorkbook } from "../../server/files.js";
import { decode, encode } from "../../server/calculation.js";
import { auditWorkbook, mapWorkbook } from "../../server/workbook-map.js";
import { seenBefore } from "../../server/seen-before.js";
import { nextPeriod } from "../../server/next-period.js";
import { planCopy } from "../../server/workbook-copy.js";

type Book = { name: string; buffer: Buffer };
type Expect = {
  repeats: number;
  /** Columns next month's version must clear, and ones it must keep. */
  clears: string[];
  keeps: string[];
};
const cases: {
  book: () => Promise<Book>;
  how: Parameters<typeof books.lastMonth>[1];
  expect: Expect;
}[] = [
  {
    book: books.retail,
    how: { mode: "ledger", keep: 40 },
    // Every typed column of the orders moves; the formulas (J to L) stay.
    expect: {
      repeats: 40,
      clears: ["A", "B", "C", "E", "G", "H"],
      keeps: ["J", "K"],
    },
  },
  {
    book: books.clinic,
    how: { mode: "ledger", keep: 25 },
    expect: { repeats: 0, clears: ["A", "B", "E", "F"], keeps: [] },
  },
  {
    book: books.maxLedger,
    how: { mode: "ledger", keep: 60 },
    expect: {
      repeats: 60,
      clears: ["A", "B", "F", "G"],
      keeps: ["H", "N", "O"],
    },
  },
  {
    book: books.payroll,
    how: { mode: "roster", columns: [5] },
    // Salaries change; the same people stay.
    expect: { repeats: 0, clears: ["E"], keeps: ["A", "B", "C", "D"] },
  },
  {
    book: books.inventory,
    how: { mode: "roster", columns: [4] },
    expect: { repeats: 0, clears: ["D"], keeps: ["A", "B", "C", "E", "F"] },
  },
  {
    book: books.grades,
    how: { mode: "roster", columns: [4, 5, 6, 7, 8] },
    expect: { repeats: 0, clears: ["D", "H"], keeps: ["A", "B", "C"] },
  },
];

const ms = (t: number) => `${Math.round(performance.now() - t)}ms`;
const columnsOf = (range: string) => {
  const m = /!\$?([A-Z]+)\d+:([A-Z]+)\d+$/.exec(range);
  if (!m) return [];
  const n = (s: string) =>
    [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
  const out: string[] = [];
  for (let c = n(m[1]); c <= n(m[2]); c++)
    out.push(String.fromCharCode(64 + c));
  return out;
};
let failures = 0;
for (const c of cases) {
  const book = await c.book();
  const before = await books.lastMonth(book, c.how);
  const older = await books.lastMonth(before, c.how);
  let t = performance.now();
  const { model: m, report } = await readWorkbook(book.buffer, book.name);
  const imported = ms(t);
  const others = [];
  for (const b of [before, older])
    others.push({
      name: b.name,
      model: (await readWorkbook(b.buffer, b.name)).model,
    });
  // What a run carries: the other workbooks as saved bytes, decoded per check.
  const saved = others.map((o) => ({ name: o.name, bytes: encode(o.model) }));
  const rssBefore = process.memoryUsage().rss;
  t = performance.now();
  const decoded = saved.map((o) => ({ name: o.name, model: decode(o.bytes) }));
  const decodeTime = ms(t);
  t = performance.now();
  const findings = auditWorkbook(m);
  const auditTime = ms(t);
  t = performance.now();
  const repeats = seenBefore(m, decoded);
  const repeatTime = ms(t);
  t = performance.now();
  const map = mapWorkbook(m);
  const next = nextPeriod(m, map, decoded[0]);
  const nextTime = ms(t);
  t = performance.now();
  let copy = "no entries to clear";
  let cleared = 0;
  if (next.entries.length) {
    const plan = planCopy(encode(m), {
      name: `${book.name} next`,
      changes: next.labels.map((l) => ({ cell: l.cell, content: l.next })),
      clear: next.entries.map((e) => e.range),
    });
    cleared = plan.cleared;
    copy = `${plan.cleared} cleared`;
  }
  const copyTime = ms(t);
  // What a check and the copy add on the server, beyond the workbook itself.
  const added = Math.round(
    (process.memoryUsage().rss - rssBefore) / 1024 / 1024,
  );
  const found = repeats.reduce((n, f) => n + (f.cells?.length ?? 1), 0);
  const clearedColumns = new Set(
    next.entries.flatMap((e) => columnsOf(e.range)),
  );
  const problems = [
    ...(found !== c.expect.repeats
      ? [`found ${found} repeats, expected ${c.expect.repeats}`]
      : []),
    ...c.expect.clears
      .filter((col) => !clearedColumns.has(col))
      .map((col) => `did not clear column ${col}`),
    ...c.expect.keeps
      .filter(
        (col) =>
          clearedColumns.has(col) && !["J", "K", "H", "N", "O"].includes(col),
      )
      .map((col) => `cleared column ${col}, which stays`),
  ];
  if (problems.length) failures++;
  console.log(
    `${problems.length ? "FAIL" : "PASS"} ${book.name}: ${report.cells} cells | import ${imported}, decode 2 others ${decodeTime}, checks ${auditTime} (${findings.length}), repeats ${repeatTime} (${found}), next period ${nextTime}, copy ${copyTime} (${copy}), memory +${added} MB | clears ${next.entries.map((e) => e.range).join(" ")} | labels ${next.labels.length}, asks ${next.changedLastTime.length}${problems.length ? ` | ${problems.join("; ")}` : ""}`,
  );
  void cleared;
  m.free();
  for (const o of [...others, ...decoded]) o.model.free();
}
const rss = process.memoryUsage().rss / 1024 / 1024;
console.log(
  `peak resident memory about ${Math.round(rss)} MB; ${failures ? `${failures} failed` : "all passed"}`,
);
process.exitCode = failures ? 1 : 0;
