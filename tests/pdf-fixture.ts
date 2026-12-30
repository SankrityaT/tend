/**
 * Tiny real PDFs for tests: text lines placed on pages, some turned
 * sideways the way a scanner leaves a landscape annexure. Written by hand
 * (catalog, pages, one font, content streams, cross-reference table), so
 * tests need no PDF library of their own.
 */
export function makePdf(
  pages: { lines: string[]; sideways?: boolean }[],
): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const catalog = add(""); // filled in below
  const tree = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (const page of pages) {
    const escape = (text: string) => text.replace(/[\\()]/g, (c) => `\\${c}`);
    const ops = page.lines
      .map((line, i) =>
        page.sideways
          ? // Turned a quarter: text runs up the page, lines step right.
            `0 1 -1 0 ${60 + i * 16} 80 Tm (${escape(line)}) Tj`
          : `1 0 0 1 50 ${740 - i * 16} Tm (${escape(line)}) Tj`,
      )
      .join("\n");
    const stream = `BT /F1 10 Tf\n${ops}\nET`;
    const content = add(
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
