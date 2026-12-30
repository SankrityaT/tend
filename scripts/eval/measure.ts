// How heavy workbooks behave: import, save size, checks, a server query.
import { all } from "./fixtures.js";
import { readWorkbook } from "../../server/files.js";
import { encode } from "../../server/calculation.js";
import { auditWorkbook, mapWorkbook } from "../../server/workbook-map.js";
import { queryTable } from "../../server/sheet-tools.js";

for (const f of await all()) {
  const t0 = performance.now();
  const { model: m, report } = await readWorkbook(f.buffer, f.name);
  const t1 = performance.now();
  const bytes = encode(m);
  const t2 = performance.now();
  const map = mapWorkbook(m);
  const t3 = performance.now();
  const findings = auditWorkbook(m);
  const t4 = performance.now();
  const sheet = m.getWorksheetsProperties()[0].name;
  const q = queryTable(m, { sheet, header_row: 1, columns: [], where: [], group_by: "", measures: [], sort_by: "", descending: false, limit: 5 });
  const t5 = performance.now();
  console.log(
    `${f.name}: ${report.cells} cells, file ${(f.buffer.length / 1024).toFixed(0)} KB, saved ${(bytes.length / 1024).toFixed(0)} KB | import ${Math.round(t1 - t0)}ms encode ${Math.round(t2 - t1)}ms map ${Math.round(t3 - t2)}ms (${JSON.stringify(map).length} chars) checks ${Math.round(t4 - t3)}ms (${findings.length} findings: ${findings.map((x) => x.kind).join(",")}) query ${Math.round(t5 - t4)}ms rows ${q.output.rows_scanned} | errors ${report.errors.length}`,
  );
  m.free();
}
