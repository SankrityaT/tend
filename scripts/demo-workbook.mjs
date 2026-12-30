import ExcelJS from "exceljs";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * A month of billing, kept the way a small business in India actually
 * keeps it: one sheet per month, copied from last month, formulas dragged
 * down, GST worked out by hand in the grid.
 *
 * Every fault planted below is one that happens to a real sheet, and not
 * one of them is visible by looking. That is the point of the demo: the
 * owner knows the business perfectly and still cannot see these, because
 * seeing them means checking eight hundred rows against their own
 * formulas.
 *
 *   1. The summary's SUM stops short. Rows were added under it last month
 *      and the range was never extended, so the month's revenue is
 *      understated and every figure built on it is wrong.
 *   2. Five invoice totals were typed over their formula. Somebody fixed
 *      a number by hand instead of fixing what produced it.
 *   3. A block of taxable values arrived as text, pasted out of the bank
 *      portal with their rupee signs, so SUM silently skips them.
 *   4. Two invoices are entered twice, a fortnight apart, which double
 *      counts the revenue and the tax on it.
 *   5. Three rows carry the wrong GST split: an inter-state sale charged
 *      CGST and SGST as though it were local.
 *
 * Deterministic: the same seed makes the same workbook, so a rehearsal
 * and the real thing show the same numbers.
 */

let seed = 20260928;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const bold = { font: { bold: true } };
const money = '#,##0.00';

const PARTIES = [
  ["Shree Balaji Enterprises", "Maharashtra"],
  ["Kohinoor Hardware Stores", "Maharashtra"],
  ["Gupta Trading Company", "Maharashtra"],
  ["Anand Electricals", "Maharashtra"],
  ["Deccan Supply Agency", "Maharashtra"],
  ["Nandi Steel Traders", "Karnataka"],
  ["Surya Infra Supplies", "Gujarat"],
  ["Meenakshi Distributors", "Tamil Nadu"],
  ["Ravi Kumar & Sons", "Telangana"],
  ["Bharat Tools Depot", "Madhya Pradesh"],
];
const GOODS = [
  ["MS Angle 50x50", "7216"],
  ["GI Pipe 25mm", "7306"],
  ["Cement OPC 53 Grade", "2523"],
  ["TMT Bar 12mm", "7214"],
  ["Copper Wire 2.5sqmm", "8544"],
  ["PVC Conduit 20mm", "3917"],
  ["Plywood 18mm", "4412"],
  ["Hinges, Steel", "8302"],
];
const HOME = "Maharashtra";

const wb = new ExcelJS.Workbook();
wb.creator = "Tend demo";
const ws = wb.addWorksheet("Sales Register");

const head = [
  "Date",
  "Invoice No",
  "Party",
  "State",
  "Item",
  "HSN",
  "Qty",
  "Rate",
  "Taxable Value",
  "CGST 9%",
  "SGST 9%",
  "IGST 18%",
  "Invoice Total",
];
head.forEach((h, i) => Object.assign(ws.getCell(1, i + 1), { value: h, style: bold }));
ws.getColumn(1).width = 12;
ws.getColumn(2).width = 14;
ws.getColumn(3).width = 26;
ws.getColumn(4).width = 16;
ws.getColumn(5).width = 22;
[9, 10, 11, 12, 13].forEach((c) => (ws.getColumn(c).numFmt = money));
ws.views = [{ state: "frozen", ySplit: 1 }];

const ROWS = 820;
const truth = { rows: ROWS, shortBy: 0, typedOver: [], asText: [], repeated: [], wrongSplit: [] };

for (let i = 0; i < ROWS; i++) {
  const row = i + 2;
  const [party, state] = pick(PARTIES);
  const [item, hsn] = pick(GOODS);
  const local = state === HOME;
  ws.getCell(row, 1).value = new Date(Date.UTC(2026, 8, int(1, 30)));
  ws.getCell(row, 1).numFmt = "dd-mmm-yyyy";
  ws.getCell(row, 2).value = `SI/26-27/${String(1000 + i)}`;
  ws.getCell(row, 3).value = party;
  ws.getCell(row, 4).value = state;
  ws.getCell(row, 5).value = item;
  ws.getCell(row, 6).value = hsn;
  ws.getCell(row, 7).value = int(1, 60);
  ws.getCell(row, 8).value = int(85, 4200);
  ws.getCell(row, 9).value = { formula: `G${row}*H${row}` };
  ws.getCell(row, 10).value = local ? { formula: `I${row}*9%` } : 0;
  ws.getCell(row, 11).value = local ? { formula: `I${row}*9%` } : 0;
  ws.getCell(row, 12).value = local ? 0 : { formula: `I${row}*18%` };
  ws.getCell(row, 13).value = { formula: `I${row}+J${row}+K${row}+L${row}` };
}

// 1. Five totals typed over the formula that made them.
for (const row of [37, 180, 341, 509, 733]) {
  ws.getCell(row, 13).value = int(9000, 90000);
  truth.typedOver.push(`Sales Register!M${row}`);
}

// 2. A run of taxable values pasted out of the bank portal as text. SUM
//    passes over them without a word.
for (const row of [244, 245, 246, 247, 248, 249]) {
  const qty = ws.getCell(row, 7).value,
    rate = ws.getCell(row, 8).value;
  ws.getCell(row, 9).value = `₹ ${(qty * rate).toLocaleString("en-IN")}`;
  truth.asText.push(`Sales Register!I${row}`);
}

// 3. Two bills entered a second time, a fortnight apart.
for (const [first, again] of [
  [88, 402],
  [161, 655],
]) {
  for (const col of [2, 3, 4, 5, 6, 7, 8]) {
    ws.getCell(again, col).value = ws.getCell(first, col).value;
  }
  truth.repeated.push(String(ws.getCell(first, 2).value));
}

// 4. Three inter-state sales charged as though they were local: CGST and
//    SGST on a bill that should carry IGST. The total still adds up, so
//    nothing looks wrong, and the return is wrong.
for (const row of [96, 318, 620]) {
  ws.getCell(row, 4).value = "Karnataka";
  ws.getCell(row, 10).value = { formula: `I${row}*9%` };
  ws.getCell(row, 11).value = { formula: `I${row}*9%` };
  ws.getCell(row, 12).value = 0;
  truth.wrongSplit.push(`Sales Register!${row}`);
}

// 5. The totals row, whose SUM stops where the sheet used to end.
const last = ROWS + 1;
const short = last - 60;
truth.shortBy = last - short;
const totalRow = last + 2;
ws.getCell(totalRow, 8).value = "TOTAL";
ws.getCell(totalRow, 8).style = bold;
for (const col of [9, 10, 11, 12, 13]) {
  const L = ws.getColumn(col).letter;
  // Taxable value is the one that was never extended.
  const end = col === 9 ? short : last;
  ws.getCell(totalRow, col).value = { formula: `SUM(${L}2:${L}${end})` };
  ws.getCell(totalRow, col).style = { ...bold, numFmt: money };
}

const summary = wb.addWorksheet("Summary");
["Party", "Taxable Value", "Tax", "Invoice Total"].forEach((h, i) =>
  Object.assign(summary.getCell(1, i + 1), { value: h, style: bold }),
);
summary.getColumn(1).width = 26;
[2, 3, 4].forEach((c) => (summary.getColumn(c).numFmt = money));
[...new Set(PARTIES.map(([p]) => p))].forEach((party, i) => {
  const row = i + 2;
  summary.getCell(row, 1).value = party;
  summary.getCell(row, 2).value = {
    formula: `SUMIF('Sales Register'!C2:C${last},A${row},'Sales Register'!I2:I${last})`,
  };
  summary.getCell(row, 3).value = {
    formula: `SUMIF('Sales Register'!C2:C${last},A${row},'Sales Register'!J2:J${last})+SUMIF('Sales Register'!C2:C${last},A${row},'Sales Register'!K2:K${last})+SUMIF('Sales Register'!C2:C${last},A${row},'Sales Register'!L2:L${last})`,
  };
  summary.getCell(row, 4).value = { formula: `B${row}+C${row}` };
});
const sumLast = PARTIES.length + 1;
summary.getCell(sumLast + 2, 1).value = "TOTAL";
summary.getCell(sumLast + 2, 1).style = bold;
for (const col of [2, 3, 4]) {
  const L = summary.getColumn(col).letter;
  summary.getCell(sumLast + 2, col).value = { formula: `SUM(${L}2:${L}${sumLast})` };
  summary.getCell(sumLast + 2, col).style = { ...bold, numFmt: money };
}

const name = "Sales Register September 2026.xlsx";
mkdirSync("tmp/demo", { recursive: true });
const bytes = await wb.xlsx.writeBuffer();
writeFileSync(`tmp/demo/${name}`, Buffer.from(bytes));
writeFileSync("tmp/demo/what-is-wrong.json", JSON.stringify(truth, null, 2));

console.log(`
  tmp/demo/${name}

  ${ROWS} invoices, two sheets, and five faults, none of them visible:

  1. The taxable-value total sums to row ${short}, not ${last}.
     The last ${truth.shortBy} invoices of the month are missing from it.
  2. Five invoice totals typed over their formula:
     ${truth.typedOver.join(", ")}
  3. Six taxable values pasted in as text with a rupee sign, so the
     total steps over them: ${truth.asText[0]} to ${truth.asText.at(-1)}
  4. Two bills entered twice: ${truth.repeated.join(" and ")}
  5. Three inter-state sales charged CGST+SGST instead of IGST.

  tmp/demo/what-is-wrong.json has the full list, for checking what Fin
  finds against what is actually there.
`);
