import assert from "node:assert/strict";
import test from "node:test";
import { decimals } from "../src/sheet/SheetMenus.js";

test("more and fewer decimals keep the rest of the format as it was", () => {
  assert.equal(decimals("general", 1), "#,##0.0");
  assert.equal(decimals('"$"#,##0.00', 1), '"$"#,##0.000');
  assert.equal(decimals('"$"#,##0.00', -1), '"$"#,##0.0');
  assert.equal(decimals("0.0%", -1), "0%");
  assert.equal(decimals("0%", 1), "0.0%");
  assert.equal(decimals("0", -1), "0");
  assert.equal(decimals("#,##0.00;(#,##0.00)", 1), "#,##0.000;(#,##0.000)");
  assert.equal(decimals("mmm d, yyyy", 1), "mmm d, yyyy");
});
