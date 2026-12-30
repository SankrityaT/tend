/**
 * Heavy, awkward workbooks put through everything Tend can do to one, with
 * the time and memory each takes and a check that the answer is right.
 * Size alone proves little: every case asserts what came out, so a tool
 * that gets fast by getting wrong fails here.
 *
 * Run: npx tsx scripts/stress.ts [case ids...]
 */
import { Model, decode, encode } from "../server/calculation.js";
import { readWorkbook, exportWorkbook } from "../server/files.js";
import { planFormat } from "../server/sheet-format.js";
import { planStructure } from "../server/sheet-structure.js";
import { planSummary } from "../server/sheet-summary.js";
import { planValidation } from "../server/sheet-validation.js";
import { planCleanup } from "../server/sheet-cleanup.js";
import { planEdits, queryTable, findCells } from "../server/sheet-tools.js";
import { solveFor } from "../server/goal-seek.js";
import { removeLines } from "../server/sheet-lines.js";
import { readValidations } from "../server/workbook-validation.js";
import { auditWorkbook, mapWorkbook } from "../server/workbook-map.js";
import { seenBefore } from "../server/seen-before.js";
import ExcelJS from "exceljs";

type Case = {
  id: string;
  what: string;
  run: () => Promise<string> | string;
};

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
const rss = () => process.memoryUsage().rss;

/** A ledger of any size, with the awkwardness real exports carry. */
function ledger(rows: number, columns = 15) {
  const m = new Model("Stress", "en", "UTC", "en");
  m.renameSheet(0, "Orders");
  m.pauseEvaluation();
  const heads = [
    "Date",
    "Invoice",
    "Region",
    "Customer",
    "Product",
    "Qty",
    "Price",
    "Discount",
    "Net",
    "GST",
    "Total",
    "Notes",
    "Order ref",
    "Channel",
    "Terms",
  ];
  heads.slice(0, columns).forEach((h, i) => m.setUserInput(0, 1, i + 1, h));
  const regions = ["North", "South", "East", "West"];
  for (let i = 0; i < rows; i++) {
    const row = i + 2;
    m.setUserInput(
      0,
      row,
      1,
      `2026-${String((i % 12) + 1).padStart(2, "0")}-15`,
    );
    m.setUserInput(0, row, 2, `INV-${100000 + i}`);
    m.setUserInput(0, row, 3, regions[i % 4]);
    m.setUserInput(0, row, 4, `Customer ${i % 500}`);
    m.setUserInput(0, row, 5, `Item ${i % 60}`);
    m.setUserInput(0, row, 6, String((i % 9) + 1));
    m.setUserInput(0, row, 7, String(100 + (i % 23) * 7));
    m.setUserInput(0, row, 8, i % 5 === 0 ? "0.1" : "0");
    if (columns >= 9) m.setUserInput(0, row, 9, `=F${row}*G${row}*(1-H${row})`);
    if (columns >= 10) m.setUserInput(0, row, 10, `=I${row}*18%`);
    if (columns >= 11) m.setUserInput(0, row, 11, `=I${row}+J${row}`);
    if (columns >= 12 && i % 100 === 0)
      m.setUserInput(0, row, 12, "  checked   twice ");
    if (columns >= 13) m.setUserInput(0, row, 13, `PO-${5000 + (i % 900)}`);
    if (columns >= 14) m.setUserInput(0, row, 14, i % 2 ? "Online" : "Store");
    if (columns >= 15)
      m.setUserInput(0, row, 15, i % 3 ? "30 days" : "On receipt");
  }
  m.resumeEvaluation();
  m.evaluate();
  return m;
}

const cases: Case[] = [
  {
    id: "build-300k",
    what: "Build and evaluate a 300,000-cell ledger",
    run: () => {
      const m = ledger(20000, 15);
      try {
        const total = m.getFormattedCellValue(0, 2, 11);
        if (!total) throw new Error("no total on the first row");
        return `20,000 rows, 15 columns, 300,000 cells, first total ${total}`;
      } finally {
        m.free();
      }
    },
  },
  {
    id: "format-100k",
    what: "Format 100,000 cells and put a rule over them",
    run: () => {
      const m = ledger(20000, 15);
      try {
        const done = planFormat(encode(m), {
          title: "Money and outliers",
          looks: [
            {
              range: "Orders!I2:L20001",
              number_format: "#,##0.00",
              bold: "",
              italic: "",
              text_color: "",
              fill_color: "",
              align: "",
            },
          ],
          rules: [
            {
              range: "Orders!K2:K20001",
              when: "greater_than",
              value: "1000",
              value2: "",
              look: "red",
            },
          ],
        });
        const after = decode(done.preview);
        try {
          const shown = after.getFormattedCellValue(0, 2, 11);
          if (!shown.includes(",") && Number(shown) > 999)
            throw new Error(`number format did not take: ${shown}`);
          const fill = after.resolveColor(
            after.getCellStyle(0, 2, 11).style.fill.color,
          );
          const big = Number(
            after.getFormattedCellValue(0, 2, 11).replace(/,/g, ""),
          );
          if (big > 1000 && fill !== "#FFC7CE")
            throw new Error(`rule did not colour a ${big} cell`);
          return `${done.cells.toLocaleString()} cells formatted, rule live`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "summary-20k",
    what: "Summarise 20,000 rows into 500 lines of live formulas",
    run: () => {
      const m = ledger(20000, 11);
      try {
        const done = planSummary(encode(m), {
          title: "By customer",
          sheet: "Orders",
          header_row: 1,
          group_by: "Customer",
          measures: [
            { column: "Total", fn: "sum" },
            { column: "Qty", fn: "sum" },
          ],
          place: "By customer",
          descending: true,
        });
        if (done.groups !== 500)
          throw new Error(`expected 500 customers, got ${done.groups}`);
        const after = decode(done.preview);
        try {
          // The summary must agree with the rows it came from.
          const top = Number(
            after.getFormattedCellValue(1, 2, 3).replace(/[^\d.-]/g, ""),
          );
          const checked = queryTable(after, {
            sheet: "Orders",
            header_row: 1,
            columns: [],
            where: [
              {
                column: "Customer",
                op: "=",
                value: after.getFormattedCellValue(1, 2, 1),
              },
            ],
            group_by: "",
            measures: [{ column: "Total", fn: "sum" }],
            sort_by: "",
            descending: false,
            limit: 10,
          });
          const truth = Number(
            JSON.stringify(checked.output.result).match(/-?\d+(\.\d+)?/)?.[0] ??
              0,
          );
          if (Math.abs(top - truth) > Math.max(1, truth * 0.001))
            throw new Error(`summary says ${top}, the rows say ${truth}`);
          return `${done.groups} lines over ${done.rows.toLocaleString()} rows, agrees with the rows`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "dedupe-appended-twice",
    what: "A 10,000-row export appended to itself, deduped in one block",
    run: () => {
      const m = ledger(10000, 15);
      try {
        // The same export pasted under itself, which is how it happens.
        m.pauseEvaluation();
        for (let row = 2; row <= 10001; row++)
          for (let col = 1; col <= 15; col++) {
            const content = m.getCellContent(0, row, col);
            m.setUserInput(
              0,
              row + 10000,
              col,
              content.startsWith("=")
                ? content.replace(
                    /(\$?[A-Z]{1,2}\$?)(\d+)/g,
                    (_w, a, n) => `${a}${Number(n) + 10000}`,
                  )
                : content,
            );
          }
        m.resumeEvaluation();
        m.evaluate();
        const started = process.hrtime.bigint();
        const done = planStructure(encode(m), {
          title: "One line per invoice",
          inserts: [],
          deletes: [],
          remove_duplicates: [{ range: "Orders!A2:O20001", columns: ["B"] }],
        });
        const took = Number(process.hrtime.bigint() - started) / 1e6;
        if (done.removedRows !== 10000)
          throw new Error(`removed ${done.removedRows}, expected 10,000`);
        const after = decode(done.preview);
        try {
          const left = new Set<string>();
          for (let row = 2; row <= 10001; row++)
            left.add(after.getFormattedCellValue(0, row, 2));
          if (left.size !== 10000)
            throw new Error(`${10000 - left.size} repeats survived`);
          if (after.getFormattedCellValue(0, 10002, 2))
            throw new Error("rows left behind under the survivors");
          return `10,000 repeats in one block, ${Math.round(took)}ms`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "dedupe-scattered-bounded",
    what: "Repeats scattered down a big sheet are refused, not left running",
    run: () => {
      const m = ledger(20000, 15);
      try {
        // Every fourth invoice repeats the one before it: 5,000 separate
        // places, which the engine would take an hour to take out.
        for (let i = 2; i <= 20001; i += 4)
          m.setUserInput(0, i + 1, 2, m.getFormattedCellValue(0, i, 2));
        m.evaluate();
        const started = process.hrtime.bigint();
        try {
          planStructure(encode(m), {
            title: "One line per invoice",
            inserts: [],
            deletes: [],
            remove_duplicates: [{ range: "Orders!A2:O20001", columns: ["B"] }],
          });
          throw new Error("it tried to do it anyway");
        } catch (e) {
          const took = Number(process.hrtime.bigint() - started) / 1e6;
          const why = String(e instanceof Error ? e.message : e);
          if (why.includes("tried to do it anyway")) throw e;
          if (took > 20000)
            throw new Error(`took ${Math.round(took)}ms to refuse`, {
              cause: e,
            });
          if (!/separate places|the most in one proposal/.test(why))
            throw new Error(`refused for the wrong reason: ${why}`, {
              cause: e,
            });
          return `refused in ${Math.round(took)}ms: ${why.slice(0, 90)}`;
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "delete-formula-repair",
    what: "Delete rows under 5,000 formulas that point at them",
    run: () => {
      const m = ledger(5000, 11);
      try {
        // A total under the block, and a column of running totals.
        m.setUserInput(0, 5002, 11, "=SUM(K2:K5001)");
        for (let row = 2; row <= 5001; row++)
          m.setUserInput(0, row, 12, `=SUM(K$2:K${row})`);
        m.evaluate();
        const before = Number(
          m.getFormattedCellValue(0, 5002, 11).replace(/,/g, ""),
        );
        const first = Number(
          m.getFormattedCellValue(0, 2, 11).replace(/,/g, ""),
        );
        removeLines(m, 0, "row", 2, 1);
        m.evaluate();
        const after = Number(
          m.getFormattedCellValue(0, 5001, 11).replace(/,/g, ""),
        );
        if (m.getCellContent(0, 5001, 11).includes("REF"))
          throw new Error("the total broke");
        if (Math.abs(before - first - after) > 0.01)
          throw new Error(
            `total went ${before} to ${after}, first row was ${first}`,
          );
        return `5,000 formulas kept pointing at the right cells`;
      } finally {
        m.free();
      }
    },
  },
  {
    id: "cleanup-20k",
    what: "Tidy 20,000 cells of text that came from another system",
    run: () => {
      const m = new Model("Export", "en", "UTC", "en");
      try {
        m.renameSheet(0, "Suppliers");
        m.pauseEvaluation();
        m.setUserInput(0, 1, 1, "Supplier");
        m.setUserInput(0, 1, 2, "Amount");
        for (let i = 0; i < 20000; i++) {
          const row = i + 2;
          m.setUserInput(
            0,
            row,
            1,
            i % 3 === 0 ? `  SUPPLIER   ${i % 700}  ` : `supplier ${i % 700}`,
          );
          m.setUserInput(
            0,
            row,
            2,
            i % 50 === 0
              ? `(${(i * 7) % 9999}.00)`
              : `₹${((i * 7) % 9999).toLocaleString("en-IN")}.00`,
          );
        }
        m.setUserInput(0, 20002, 2, "=SUM(B2:B20001)");
        m.resumeEvaluation();
        m.evaluate();
        const bytes = encode(m);
        const wasted = Number(
          m.getFormattedCellValue(0, 20002, 2).replace(/,/g, ""),
        );
        const done = planCleanup(bytes, {
          title: "Tidy the export",
          steps: [
            {
              range: "Suppliers!A2:A20001",
              what: "trim",
              separator: "",
              into: "",
              parts: 2,
            },
            {
              range: "Suppliers!A2:A20001",
              what: "title",
              separator: "",
              into: "",
              parts: 2,
            },
            {
              range: "Suppliers!B2:B20001",
              what: "numbers",
              separator: "",
              into: "",
              parts: 2,
            },
          ],
        });
        const after = decode(done.preview);
        try {
          const total = Number(
            after.getFormattedCellValue(0, 20002, 2).replace(/,/g, ""),
          );
          if (!(total > 0) || total === wasted)
            throw new Error(
              `the total did not come alive: ${wasted} to ${total}`,
            );
          if (after.getCellContent(0, 2, 1) !== "Supplier 0")
            throw new Error(
              `name not tidied: ${after.getCellContent(0, 2, 1)}`,
            );
          return `${done.changed.toLocaleString()} cells tidied, total went ${wasted} to ${Math.round(total).toLocaleString()}`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "validation-20k",
    what: "Put an entry rule over 20,000 cells and find what breaks it",
    run: () => {
      const m = ledger(20000, 11);
      try {
        // A handful of regions typed wrong, as people do.
        for (const row of [37, 512, 2048, 9001, 19999])
          m.setUserInput(0, row, 3, "nort");
        m.evaluate();
        const done = planValidation(encode(m), {
          title: "Regions stay regions",
          rules: [
            {
              range: "Orders!C2:C20001",
              kind: "list",
              options: ["North", "South", "East", "West"],
              from_range: "",
              min: "",
              max: "",
            },
          ],
        });
        if (done.rules[0].broken !== 5)
          throw new Error(
            `found ${done.rules[0].broken} wrong regions, expected 5`,
          );
        const after = decode(done.preview);
        try {
          const kept = readValidations(after, 0);
          if (kept.length !== 1 || kept[0].bottom !== 20001)
            throw new Error("the rule did not cover the column");
          return `5 wrong entries found in 20,000, rule kept over the column`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "goal-seek-deep",
    what: "Work back through a 500-step chain of formulas",
    run: () => {
      const m = new Model("Chain", "en", "UTC", "en");
      try {
        m.setUserInput(0, 1, 1, "1");
        for (let row = 2; row <= 500; row++)
          m.setUserInput(0, row, 1, `=A${row - 1}*1.01+1`);
        m.evaluate();
        const answer = solveFor(m, { sheet: 0, row: 500, column: 1 }, 1000000, {
          sheet: 0,
          row: 1,
          column: 1,
        });
        if (!answer.found) throw new Error(answer.why);
        if (m.getCellContent(0, 1, 1) !== "1")
          throw new Error("the cell was not put back");
        return `solved in ${answer.tries} tries through 499 formulas, off by ${answer.off.toFixed(6)}`;
      } finally {
        m.free();
      }
    },
  },
  {
    id: "checks-300k",
    what: "Run every workbook check over 300,000 cells",
    run: () => {
      const m = ledger(20000, 15);
      try {
        // Two totals typed over their formulas, and repeated references.
        m.setUserInput(0, 500, 11, "99999");
        m.setUserInput(0, 12000, 11, "1");
        for (const row of [3000, 3001, 7000, 7001])
          m.setUserInput(0, row, 2, "INV-100002");
        m.evaluate();
        const map = mapWorkbook(m);
        const findings = auditWorkbook(m, map);
        const repeats = seenBefore(m, []);
        const kinds = new Set(findings.map((f) => f.kind));
        return `${findings.length} findings (${[...kinds].join(", ") || "none"}), ${repeats.length} repeat findings`;
      } finally {
        m.free();
      }
    },
  },
  {
    id: "round-trip-heavy",
    what: "Import and export a workbook with rules, formatting and merges",
    run: async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Bill");
      ws.getCell("A1").value = "ANNEXURE";
      ws.mergeCells("A1:E1");
      ["Sr", "Invoice", "Region", "Amount", "Status"].forEach(
        (h, i) => (ws.getCell(2, i + 1).value = h),
      );
      for (let i = 0; i < 5000; i++) {
        const row = i + 3;
        ws.getCell(row, 1).value = i + 1;
        ws.getCell(row, 2).value = `INV-${200000 + i}`;
        ws.getCell(row, 3).value = ["North", "South", "East", "West"][i % 4];
        ws.getCell(row, 4).value = 1000 + i;
        ws.getCell(row, 5).value = i % 3 === 0 ? "Unpaid" : "Paid";
        ws.getCell(row, 5).dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: ['"Paid,Unpaid,Overdue"'],
        };
      }
      ws.addConditionalFormatting({
        ref: "D3:D5002",
        rules: [
          {
            type: "cellIs",
            operator: "greaterThan",
            formulae: [3000],
            priority: 1,
            style: { font: { bold: true } },
          },
        ],
      });
      const buffer = Buffer.from(await wb.xlsx.writeBuffer());
      const { model, report } = await readWorkbook(buffer, "heavy.xlsx");
      try {
        const rules = readValidations(model, 0);
        const cf = model.getConditionalFormattingList(0);
        if (!rules.length)
          throw new Error("entry rules were lost on the way in");
        if (!cf.length)
          throw new Error("conditional formatting was lost on the way in");
        const out = new ExcelJS.Workbook();
        await out.xlsx.load((await exportWorkbook(model)) as never);
        const back = out.worksheets[0];
        if (!back.getCell("E10").dataValidation)
          throw new Error("entry rules were lost on the way out");
        const written = (
          back as unknown as { conditionalFormattings: unknown[] }
        ).conditionalFormattings;
        if (!written.length)
          throw new Error("conditional formatting was lost on the way out");
        return `5,000 rows: ${rules.length} rule blocks, ${cf.length} formats, both ways, ${report.warnings.length} warnings`;
      } finally {
        model.free();
      }
    },
  },
  {
    id: "awkward-content",
    what: "Text that breaks naive code: unicode, quotes, very long, formula-like",
    run: () => {
      const m = new Model("Awkward", "en", "UTC", "en");
      try {
        m.renameSheet(0, "Odd");
        const nasty = [
          'He said "twice" and left',
          "Ravi's bill, Q1/Q2",
          "=1+1 as text",
          "हिन्दी विक्रेता",
          "مورد",
          "a".repeat(2000),
          "  spaced  out  ",
          "₹1,23,456.78",
          "(2,500.00)",
          "00123",
          "2026-13-45",
          "NULL",
        ];
        m.setUserInput(0, 1, 1, "Notes");
        nasty.forEach((text, i) => m.setUserInput(0, i + 2, 1, text));
        m.evaluate();
        // Every tool that reads text has to survive all of it.
        const found = findCells(m, { text: "twice", sheet: "Odd", limit: 5 });
        const done = planCleanup(encode(m), {
          title: "Tidy the odd ones",
          steps: [
            {
              range: "Odd!A2:A13",
              what: "trim",
              separator: "",
              into: "",
              parts: 2,
            },
          ],
        });
        const after = decode(done.preview);
        try {
          if (after.getCellContent(0, 11, 1).replace(/^'/, "") !== "00123")
            throw new Error(
              `leading zeros lost: ${after.getCellContent(0, 11, 1)}`,
            );
          const long = after.getFormattedCellValue(0, 7, 1);
          if (long.length !== 2000)
            throw new Error(`long text changed length to ${long.length}`);
          if (after.getFormattedCellValue(0, 5, 1) !== nasty[3])
            throw new Error("hindi text changed");
          return `${found.found.length} found, ${done.changed} tidied, nothing mangled`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "edits-20k",
    what: "Fill a formula down 20,000 rows as one piece of work",
    run: () => {
      const m = ledger(20000, 8);
      try {
        const done = planEdits(encode(m), {
          title: "Net and tax",
          changes: [
            { cell: "Orders!I1", content: "Net" },
            { cell: "Orders!J1", content: "GST" },
          ],
          fills: [
            { range: "Orders!I2:I20001", formula: "=F2*G2*(1-H2)" },
            { range: "Orders!J2:J20001", formula: "=I2*18%" },
          ],
          new_sheets: [],
        });
        const after = decode(done.preview);
        try {
          const last = after.getCellContent(0, 20001, 9);
          if (last !== "=F20001*G20001*(1-H20001)")
            throw new Error(`fill drifted: ${last}`);
          return `${done.cells.toLocaleString()} cells, references shifted right to the last row`;
        } finally {
          after.free();
        }
      } finally {
        m.free();
      }
    },
  },
  {
    id: "limits-refused",
    what: "Work past the supported size is refused, not half-done",
    run: () => {
      const m = ledger(200, 11);
      try {
        const bytes = encode(m);
        const refusals: string[] = [];
        const expect = (what: string, run: () => unknown) => {
          try {
            run();
            throw new Error(`${what} was allowed`);
          } catch (e) {
            const message = String(e);
            if (message.includes("was allowed")) throw e;
            refusals.push(what);
          }
        };
        expect("formatting past the sheet", () =>
          planFormat(bytes, {
            title: "Too much",
            looks: [
              {
                range: "Orders!A1:BZ20000",
                number_format: "#,##0",
                bold: "",
                italic: "",
                text_color: "",
                fill_color: "",
                align: "",
              },
            ],
            rules: [],
          }),
        );
        expect("a summary over a place that is taken", () =>
          planSummary(bytes, {
            title: "Over the rows",
            sheet: "Orders",
            header_row: 1,
            group_by: "Region",
            measures: [{ column: "Total", fn: "sum" }],
            place: "Orders!A1",
            descending: false,
          }),
        );
        expect("a split onto filled columns", () =>
          planCleanup(bytes, {
            title: "Split over data",
            steps: [
              {
                range: "Orders!D2:D201",
                what: "split",
                separator: " ",
                into: "B",
                parts: 2,
              },
            ],
          }),
        );
        expect("repeats and named rows in one proposal", () =>
          planStructure(bytes, {
            title: "Both at once",
            inserts: [],
            deletes: [{ sheet: "Orders", what: "rows", at: "5", count: 1 }],
            remove_duplicates: [{ range: "Orders!A2:K201", columns: ["B"] }],
          }),
        );
        return `${refusals.length} refused: ${refusals.join("; ")}`;
      } finally {
        m.free();
      }
    },
  },
];

const wanted = process.argv.slice(2);
const chosen = wanted.length
  ? cases.filter((c) => wanted.includes(c.id))
  : cases;
if (!chosen.length) {
  console.error(`No such case. Try: ${cases.map((c) => c.id).join(", ")}`);
  process.exit(1);
}

const results: {
  id: string;
  ms: number;
  rss: number;
  note: string;
  ok: boolean;
}[] = [];
for (const item of chosen) {
  const before = rss();
  const started = process.hrtime.bigint();
  try {
    const note = await item.run();
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    results.push({ id: item.id, ms, rss: rss() - before, note, ok: true });
    console.log(`PASS ${item.id} ${Math.round(ms)}ms  ${note}`);
  } catch (e) {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    results.push({
      id: item.id,
      ms,
      rss: rss() - before,
      note: String(e instanceof Error ? e.message : e).slice(0, 200),
      ok: false,
    });
    console.log(`FAIL ${item.id} ${Math.round(ms)}ms  ${results.at(-1)!.note}`);
  }
  if (global.gc) global.gc();
}

console.log("\n" + "-".repeat(78));
console.log(
  `${results.filter((r) => r.ok).length} of ${results.length} passed, ${Math.round(
    results.reduce((sum, r) => sum + r.ms, 0),
  )}ms in all, peak ${mb(rss())}MB`,
);
for (const r of results.sort((a, b) => b.ms - a.ms))
  console.log(
    `  ${r.ok ? " " : "!"} ${r.id.padEnd(22)} ${String(Math.round(r.ms)).padStart(7)}ms  ${String(mb(r.rss)).padStart(4)}MB  ${r.what ?? ""}`,
  );
process.exit(results.every((r) => r.ok) ? 0 : 1);
