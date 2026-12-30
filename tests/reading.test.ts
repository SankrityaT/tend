import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dateIn,
  dateOrderOf,
  moneyIn,
  readColumn,
  sniffDelimiter,
} from "../server/reading.js";

test("one unambiguous date settles which way round the whole column is", () => {
  // A day over twelve can only be a day, so the rest read the same way.
  assert.deepEqual(dateOrderOf(["03/04/2026", "15/04/2026", "01/05/2026"]), {
    order: "dmy",
    ambiguous: false,
  });
  assert.deepEqual(dateOrderOf(["03/04/2026", "04/15/2026", "05/01/2026"]), {
    order: "mdy",
    ambiguous: false,
  });
  assert.deepEqual(dateOrderOf(["2026-04-15", "2026-05-01"]), {
    order: "ymd",
    ambiguous: false,
  });
  // Nothing in the column settles it, and that is said rather than hidden.
  assert.deepEqual(dateOrderOf(["03/04/2026", "05/06/2026"]), {
    order: "dmy",
    ambiguous: true,
  });
  // Both readings appear: the commoner one wins and the column is flagged.
  const mixed = dateOrderOf(["15/04/2026", "04/15/2026", "16/04/2026"]);
  assert.equal(mixed.order, "dmy");
  assert.equal(mixed.ambiguous, true);
});

test("a date is written the way the workbook holds it, and a day that does not exist is refused", () => {
  assert.equal(dateIn("03/04/2026", "dmy"), "2026-04-03");
  assert.equal(dateIn("03/04/2026", "mdy"), "2026-03-04");
  assert.equal(dateIn("15-04-26", "dmy"), "2026-04-15");
  assert.equal(dateIn("2026-04-15 13:45:00", "ymd"), "2026-04-15");
  assert.equal(dateIn("15 Apr 2026", "dmy"), "2026-04-15");
  assert.equal(dateIn("April 15, 2026", "mdy"), "2026-04-15");
  // 31 April is not a day, however it is written.
  assert.equal(dateIn("31/04/2026", "dmy"), null);
  assert.equal(dateIn("not a date", "dmy"), null);
});

test("money is read the way it was written, whichever country wrote it", () => {
  assert.equal(moneyIn("1,234.56")?.value, 1234.56);
  assert.equal(moneyIn("1.234,56", ",")?.value, 1234.56);
  assert.equal(moneyIn("119,90", ",")?.value, 119.9);
  assert.equal(moneyIn("₹15,703.00")?.value, 15703);
  assert.equal(moneyIn("€1 234,56", ",")?.value, 1234.56);
  // The three ways a statement writes a negative.
  assert.equal(moneyIn("(45.99)")?.value, -45.99);
  assert.equal(moneyIn("45.99-")?.value, -45.99);
  assert.equal(moneyIn("-45.99")?.value, -45.99);
  assert.equal(moneyIn("(45.99)")?.negatives, "brackets");
  assert.equal(moneyIn("₹1,000")?.currency, "₹");
  assert.equal(moneyIn("text"), null);
  assert.equal(moneyIn(""), null);
});

test("a column is read as a whole: what it is, how much of it fits, and what does not", () => {
  const dates = readColumn(["03/04/2026", "15/04/2026", "", "16/04/2026"]);
  assert.equal(dates.kind, "date");
  assert.equal(dates.order, "dmy");
  assert.equal(dates.filled, 3);

  const euros = readColumn(["119,90", "1.234,56", "89,00"]);
  assert.equal(euros.kind, "number");
  assert.equal(euros.decimal, ",");

  const money = readColumn(["₹15,703.00", "(1,200.00)", "₹400.00"]);
  assert.equal(money.kind, "money");
  assert.equal(money.negatives, "brackets");
  assert.equal(money.currency, "₹");

  // Codes that must stay text, and why.
  const codes = readColumn(["00123", "00456", "00789"]);
  assert.equal(codes.kind, "id");
  assert.match(codes.why!, /start with a zero/);
  const long = readColumn(["4532015112830366", "4916338506082832"]);
  assert.equal(long.kind, "id");
  assert.match(long.why!, /too long/);

  // A column that is mostly numbers with a couple of stragglers says so.
  const messy = readColumn(["100", "200", "n/a", "300", "pending"]);
  assert.equal(messy.kind, "number");
  assert.equal(messy.fits, 3);
  assert.deepEqual(messy.strangers, ["n/a", "pending"]);

  assert.equal(readColumn(["", "  ", ""]).kind, "empty");
  assert.equal(readColumn(["Flow Services", "Benson Ltd"]).kind, "text");
});

test("the separator is worked out from the file, not assumed", () => {
  assert.equal(sniffDelimiter("a,b,c\n1,2,3\n4,5,6"), ",");
  assert.equal(sniffDelimiter("a;b;c\n1;2;3\n4;5;6"), ";");
  assert.equal(sniffDelimiter("a\tb\tc\n1\t2\t3"), "\t");
  assert.equal(sniffDelimiter("sep=|\na|b|c\n1|2|3"), "|");
  // A comma inside a quoted name does not make it a comma-separated file.
  assert.equal(
    sniffDelimiter('name;amount\n"Smith, John";100\n"Doe, Jane";200'),
    ";",
  );
});
