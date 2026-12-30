/**
 * The work record, read out. It is written down the way a log is, starting
 * with a capital and with months as a file would name them, and it is read
 * after somebody's name: "You closed October 2026."
 */
const monthName = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function told(action: string): string {
  const plain = action
    .replace(/^Imported independent workbook: /, "brought in ")
    .replace(/^Imported independent workbook/, "brought in a workbook")
    .replace(/^Created independent workbook: /, "started ")
    .replace(/^Created independent workbook/, "started an empty workbook")
    .replace(/^Saved independent workbook edits/, "edited the workbook by hand")
    .replace(/\b(\d{4})-(0[1-9]|1[0-2])\b(?!-\d)/g, (_, year, month) =>
      monthName.format(new Date(Date.UTC(+year, +month - 1, 1))),
    );
  // A name keeps its capital: only the first word of the sentence is one.
  return /^[A-Z][a-z]+ /.test(plain)
    ? plain[0].toLowerCase() + plain.slice(1)
    : plain;
}
