import type { Model } from "./calculation.js";

/**
 * Starter structures for an empty workbook created inside Tend. Fin proposes
 * one as a preview; the owner's click is the approval, and the server writes
 * it as a new saved revision with a "Fin" activity entry. Every starter is
 * deterministic, so the first run works without a model provider. Values are
 * illustrative placeholders, clearly labeled, never business data.
 */
export type Starter = {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  sheet: string;
  headers: string[];
  rows: string[][];
  /** Columns (1-based) that get a SUM in the total row, plus formula columns. */
  totals: number[];
  formulas?: { column: number; template: (row: number) => string }[];
  numberColumns: number[];
  widths: number[];
};

const money = (row: number, from: string, to: string) =>
  `=${from}${row}-${to}${row}`;

export const STARTERS: Starter[] = [
  {
    id: "project-costs",
    label: "Project costs by vendor",
    description:
      "Budget, committed, invoiced and paid per work package, with forecast and remaining.",
    keywords: [
      "project",
      "vendor",
      "invoice",
      "budget",
      "construction",
      "contractor",
      "development",
      "commit",
      "forecast",
      "cost",
    ],
    sheet: "Project costs",
    headers: [
      "Cost code",
      "Work package",
      "Vendor",
      "Approved budget",
      "Committed",
      "Invoiced",
      "Paid",
      "Remaining",
    ],
    rows: [
      [
        "100",
        "Site works",
        "Example vendor A",
        "150000",
        "120000",
        "50000",
        "30000",
      ],
      [
        "200",
        "Structure",
        "Example vendor B",
        "480000",
        "425000",
        "50000",
        "0",
      ],
      ["300", "Services", "Example vendor C", "150000", "100000", "0", "0"],
    ],
    totals: [4, 5, 6, 7, 8],
    formulas: [{ column: 8, template: (row) => money(row, "D", "F") }],
    numberColumns: [4, 5, 6, 7, 8],
    widths: [90, 170, 170, 130, 120, 120, 120, 120],
  },
  {
    id: "rental-properties",
    label: "Rental income and expenses",
    description:
      "Rent charged, rent received, expenses and net per property for one month.",
    keywords: [
      "rent",
      "rental",
      "tenant",
      "property",
      "properties",
      "landlord",
      "unit",
      "lease",
    ],
    sheet: "Properties",
    headers: [
      "Property",
      "Unit",
      "Rent charged",
      "Rent received",
      "Expenses",
      "Net",
      "Notes",
    ],
    rows: [
      ["Example property 1", "A", "1800", "1800", "250", "", "Placeholder"],
      ["Example property 1", "B", "1650", "0", "0", "", "Placeholder"],
      ["Example property 2", "Main", "2400", "2400", "600", "", "Placeholder"],
    ],
    totals: [3, 4, 5, 6],
    formulas: [{ column: 6, template: (row) => `=D${row}-E${row}` }],
    numberColumns: [3, 4, 5, 6],
    widths: [180, 80, 120, 130, 110, 110, 160],
  },
  {
    id: "product-margins",
    label: "Product costs and margins",
    description:
      "Unit cost, freight and duties, landed cost and margin per SKU.",
    keywords: [
      "sku",
      "product",
      "margin",
      "inventory",
      "freight",
      "duty",
      "duties",
      "wholesale",
      "shopify",
      "ecommerce",
      "batch",
    ],
    sheet: "Products",
    headers: [
      "SKU",
      "Product",
      "Unit cost",
      "Freight per unit",
      "Duties per unit",
      "Landed cost",
      "Sale price",
      "Margin",
    ],
    rows: [
      [
        "SKU-001",
        "Example product 1",
        "12.50",
        "1.20",
        "0.80",
        "",
        "34.00",
        "",
      ],
      ["SKU-002", "Example product 2", "8.00", "0.90", "0.40", "", "22.00", ""],
      [
        "SKU-003",
        "Example product 3",
        "21.00",
        "2.10",
        "1.30",
        "",
        "59.00",
        "",
      ],
    ],
    totals: [],
    formulas: [
      { column: 6, template: (row) => `=C${row}+D${row}+E${row}` },
      { column: 8, template: (row) => `=G${row}-F${row}` },
    ],
    numberColumns: [3, 4, 5, 6, 7, 8],
    widths: [100, 180, 100, 120, 120, 110, 100, 100],
  },
  {
    id: "weekly-operations",
    label: "Weekly operating review",
    description:
      "Sales, purchases, labor and estimated food cost for a café or restaurant week.",
    keywords: [
      "cafe",
      "café",
      "restaurant",
      "kitchen",
      "weekly",
      "sales",
      "labor",
      "labour",
      "food",
      "menu",
      "toast",
      "pos",
    ],
    sheet: "Weekly review",
    headers: [
      "Week",
      "Sales",
      "Purchases",
      "Labor",
      "Food cost %",
      "Labor %",
      "Notes",
    ],
    rows: [
      ["Example week 1", "18400", "5900", "6100", "", "", "Placeholder"],
      ["Example week 2", "17250", "5400", "5900", "", "", "Placeholder"],
      ["Example week 3", "19800", "6300", "6400", "", "", "Placeholder"],
    ],
    totals: [2, 3, 4],
    formulas: [
      { column: 5, template: (row) => `=IF(B${row}=0,0,C${row}/B${row})` },
      { column: 6, template: (row) => `=IF(B${row}=0,0,D${row}/B${row})` },
    ],
    numberColumns: [2, 3, 4, 5, 6],
    widths: [150, 110, 110, 110, 110, 100, 160],
  },
];

export function findStarter(id: string): Starter | undefined {
  return STARTERS.find((starter) => starter.id === id);
}

/**
 * Deterministic description matching for the local-checks mode. It scores
 * keyword hits per starter and returns the best one when it is unambiguous.
 */
export function matchStarter(text: string): Starter | null {
  const words = text
    .toLowerCase()
    .split(/[^a-zÀ-ɏ0-9]+/)
    .filter(Boolean);
  if (!words.length) return null;
  const scored = STARTERS.map((starter) => ({
    starter,
    score: starter.keywords.reduce(
      (sum, keyword) =>
        sum +
        (words.some((word) => word === keyword || word.startsWith(keyword))
          ? 1
          : 0),
      0,
    ),
  })).sort((a, b) => b.score - a.score);
  if (!scored[0].score) return null;
  if (scored[1] && scored[1].score === scored[0].score) return null;
  return scored[0].starter;
}

const letter = (column: number) => String.fromCharCode(64 + column);

/** Write a starter into the first worksheet of an empty model. */
export function applyStarter(model: Model, starter: Starter): void {
  const sh = 0;
  model.pauseEvaluation();
  model.renameSheet(sh, starter.sheet);
  starter.headers.forEach((header, index) =>
    model.setUserInput(sh, 1, index + 1, header),
  );
  starter.rows.forEach((values, rowIndex) => {
    const row = rowIndex + 2;
    values.forEach((value, index) => {
      if (value !== "") model.setUserInput(sh, row, index + 1, value);
    });
    for (const formula of starter.formulas ?? [])
      model.setUserInput(sh, row, formula.column, formula.template(row));
  });
  const totalRow = starter.rows.length + 2;
  if (starter.totals.length) {
    model.setUserInput(sh, totalRow, 1, "TOTAL");
    for (const column of starter.totals)
      model.setUserInput(
        sh,
        totalRow,
        column,
        `=SUM(${letter(column)}2:${letter(column)}${totalRow - 1})`,
      );
    model.updateRangeStyle(
      {
        sheet: sh,
        row: totalRow,
        column: 1,
        width: starter.headers.length,
        height: 1,
      },
      "font.b",
      "true",
    );
  }
  model.updateRangeStyle(
    { sheet: sh, row: 1, column: 1, width: starter.headers.length, height: 1 },
    "font.b",
    "true",
  );
  for (const column of starter.numberColumns)
    model.updateRangeStyle(
      { sheet: sh, row: 2, column, width: 1, height: starter.rows.length + 1 },
      "num_fmt",
      column === 5 && starter.id === "weekly-operations"
        ? "0.0%"
        : column === 6 && starter.id === "weekly-operations"
          ? "0.0%"
          : "#,##0.00",
    );
  starter.widths.forEach((width, index) =>
    model.setColumnsWidth(sh, index + 1, index + 1, width),
  );
  model.setFrozenRowsCount(sh, 1);
  model.setSelectedSheet(sh);
  model.setSelectedCell(2, 1);
  model.resumeEvaluation();
  model.evaluate();
}
