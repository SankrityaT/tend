/**
 * Content an agent may never put in the owner's workbook, however the
 * request was worded: formulas that reach other files, the network, or
 * other programs. A workbook that is exported and sent on must carry none
 * of them. Checked for every agent change, before and at approval.
 */
const OUTSIDE =
  /\b(WEBSERVICE|FILTERXML|HYPERLINK|IMPORTDATA|IMPORTXML|IMPORTHTML|IMPORTFEED|IMPORTRANGE|RTD|CALL|REGISTER(?:\.ID)?|EXEC|DDE)\s*\(/i;

export function assertSafeContent(text: string) {
  const content = text.trim();
  if (!/^[=+@-]/.test(content)) return;
  // Strings inside the formula cannot call anything; look at the rest.
  const code = content.replace(/"(?:[^"]|"")*"/g, '""');
  if (/[[\]]/.test(code))
    throw new Error("Formulas that reach other files are not supported.");
  if (OUTSIDE.test(code))
    throw new Error(
      "Formulas that reach outside the workbook are not supported.",
    );
  if (/\w\s*\|/.test(code))
    throw new Error("Formulas that call other programs are not supported.");
}
