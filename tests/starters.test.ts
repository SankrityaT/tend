import { test } from "node:test";
import assert from "node:assert/strict";
import { Model } from "../server/calculation.js";
import {
  STARTERS,
  applyStarter,
  findStarter,
  matchStarter,
} from "../server/starters.js";

test("starter descriptions resolve deterministically, and ambiguity returns nothing", () => {
  assert.equal(
    matchStarter("monthly project costs by vendor with invoices")?.id,
    "project-costs",
  );
  assert.equal(
    matchStarter("rent received from tenants across my properties")?.id,
    "rental-properties",
  );
  assert.equal(
    matchStarter("landed cost and margin per SKU for my products")?.id,
    "product-margins",
  );
  assert.equal(
    matchStarter("weekly café sales, labor and food cost")?.id,
    "weekly-operations",
  );
  assert.equal(matchStarter("hello there"), null);
  assert.equal(matchStarter(""), null);
  // One keyword from two starters is a tie, which must not guess.
  assert.equal(matchStarter("rent product"), null);
  assert.equal(findStarter("nope"), undefined);
});

test("every starter writes bold headers, example rows, live formulas and a total that evaluates", () => {
  for (const starter of STARTERS) {
    const model = new Model("Untitled workbook", "en", "UTC", "en");
    try {
      applyStarter(model, starter);
      assert.equal(model.getWorksheetsProperties()[0].name, starter.sheet);
      starter.headers.forEach((header, index) =>
        assert.equal(model.getCellContent(0, 1, index + 1), header),
      );
      assert.equal(
        Boolean(model.getCellStyle(0, 1, 1).style.font.b),
        true,
        `${starter.id} header bold`,
      );
      for (const formula of starter.formulas ?? []) {
        const content = model.getCellContent(0, 2, formula.column);
        assert.ok(content.startsWith("="), `${starter.id} formula present`);
        const value = model.getFormattedCellValue(0, 2, formula.column);
        assert.ok(
          !/#/.test(value),
          `${starter.id} formula evaluates: ${value}`,
        );
      }
      const totalRow = starter.rows.length + 2;
      if (starter.totals.length) {
        assert.equal(model.getCellContent(0, totalRow, 1), "TOTAL");
        for (const column of starter.totals) {
          const value = model.getFormattedCellValue(0, totalRow, column);
          assert.ok(!/#/.test(value), `${starter.id} total evaluates`);
        }
      }
      assert.equal(model.getFrozenRowsCount(0), 1);
    } finally {
      model.free();
    }
  }
});

test("the project-cost starter's example arithmetic is independently specified", () => {
  const starter = findStarter("project-costs")!;
  const model = new Model("Untitled workbook", "en", "UTC", "en");
  try {
    applyStarter(model, starter);
    // Remaining = approved budget - invoiced, row 2: 150000 - 50000.
    assert.equal(model.getFormattedCellValue(0, 2, 8), "100,000.00");
    // Budget total: 150000 + 480000 + 150000.
    assert.equal(model.getFormattedCellValue(0, 5, 4), "780,000.00");
  } finally {
    model.free();
  }
});
