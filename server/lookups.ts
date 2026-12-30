import { columnName, type Model } from "./calculation.js";
import { parseCell } from "./evidence.js";

/**
 * Why a lookup found nothing.
 *
 * #N/A is the most common thing a spreadsheet says and the least useful.
 * It means "not found", which the person already knows; what they need
 * is why, and the why is nearly always one of a small number of things
 * that are invisible on screen. A trailing space. A number that is
 * really text, or text that is really a number. A non-breaking space
 * pasted out of a web page. A range that did not move when the formula
 * was filled down. A column index counting from the wrong place.
 *
 * Every one of those is findable by looking, and none of them is
 * findable by staring. So this looks: it reads what was being searched
 * for, reads what was being searched, and tries the same search again
 * under each of the usual causes until one of them succeeds. The first
 * that does is the answer, and it comes with the cell to look at.
 *
 * Where nothing explains it, the value is genuinely not there, and
 * saying so plainly is also an answer. It offers the nearest things it
 * did find, because "did you mean this one" is usually the next thought.
 */

export type Why =
  /** It is not actually failing. */
  | "fine"
  /** The value is there, so something about the formula is wrong. */
  | "wrong-column"
  | "spaces"
  | "invisible"
  | "text-for-number"
  | "number-for-text"
  | "case"
  | "sorted"
  | "not-there"
  | "unreadable";

export type Lookup = {
  cell: string;
  formula: string;
  shows: string;
  /** What it was searching for, exactly as the cell holds it. */
  looking: string;
  lookingAt: string;
  /** Where it was searching. */
  among: string;
  why: Why;
  says: string;
  /** What to do about it, where there is something to do. */
  fix: string;
  /** Cells worth looking at. */
  evidence: string[];
  /** The nearest things it did find, when it found nothing. */
  nearest: { value: string; at: string }[];
};

/** Characters that are there and cannot be seen. Written as an
 *  alternation rather than a class because two of them join what is
 *  around them, which a character class is not allowed to imply. */
const INVISIBLE = /\u00a0|\u2007|\u202f|\u200b|\u200c|\u200d|\ufeff|\u2060/;
const clean = (text: string) =>
  text.replace(new RegExp(INVISIBLE.source, "g"), " ").trim();

/** The top-level arguments of a call, respecting quotes and nesting. */
export function argsOf(call: string): string[] {
  const open = call.indexOf("(");
  if (open < 0) return [];
  const out: string[] = [];
  let depth = 0,
    quoted = false,
    at = open + 1;
  for (let i = open + 1; i < call.length; i++) {
    const ch = call[i];
    if (quoted) {
      if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "(") depth++;
    else if (ch === ")") {
      if (!depth) {
        out.push(call.slice(at, i).trim());
        return out;
      }
      depth--;
    } else if (ch === "," && !depth) {
      out.push(call.slice(at, i).trim());
      at = i + 1;
    }
  }
  out.push(call.slice(at).trim());
  return out;
}

/** The first call to one of these functions inside a formula. */
function findCall(formula: string, names: string[]) {
  const upper = formula.toUpperCase();
  for (const name of names) {
    const at = upper.indexOf(name + "(");
    if (at >= 0) {
      // Not part of a longer name, such as XMATCH when looking for MATCH.
      const before = at ? upper[at - 1] : "";
      if (/[A-Z0-9_.]/.test(before)) continue;
      return { name, args: argsOf(formula.slice(at)) };
    }
  }
  return null;
}

type Span = {
  sheet: string;
  col: number;
  /** The far side of the table, which VLOOKUP does not search but the
   *  value is often sitting in. */
  toCol: number;
  from: number;
  to: number;
};

/** A one-column span out of a reference like 'Prices'!A2:A400. */
function spanOf(ref: string, here: string): Span | null {
  const text = ref.replace(/\$/g, "").trim();
  const [start, end] = text.split(":");
  if (!end) return null;
  // Only the start of a range carries the sheet name; the end takes it
  // from the start, not from the start's own column letter.
  const named = start.includes("!") ? start.slice(0, start.indexOf("!")) : here;
  const a = parseCell(start.includes("!") ? start : `${here}!${start}`);
  const b = parseCell(end.includes("!") ? end : `${named}!${end}`);
  if (!a || !b || a.sheet !== b.sheet) return null;
  return {
    sheet: a.sheet,
    col: Math.min(a.col, b.col),
    toCol: Math.max(a.col, b.col),
    from: Math.min(a.row, b.row),
    to: Math.max(a.row, b.row),
  };
}

const sheetIndex = (m: Model, name: string) =>
  m
    .getWorksheetsProperties()
    .findIndex((p) => p.name.toLowerCase() === name.toLowerCase());

const refOf = (sheet: string, row: number, col: number) =>
  `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : `'${sheet}'`}!${columnName(col)}${row}`;

/**
 * Why the lookup in this cell found nothing. The cell is named the way
 * everything else here names cells: Sheet!A1.
 */
export function whyNotFound(m: Model, address: string): Lookup {
  const at = parseCell(address);
  const nothing = (why: Why, says: string, fix = ""): Lookup => ({
    cell: address,
    formula: "",
    shows: "",
    looking: "",
    lookingAt: "",
    among: "",
    why,
    says,
    fix,
    evidence: [],
    nearest: [],
  });
  if (!at) return nothing("unreadable", `${address} is not a cell.`);
  const sheet = sheetIndex(m, at.sheet);
  if (sheet < 0) return nothing("unreadable", `There is no sheet ${at.sheet}.`);

  const formula = m.getCellContent(sheet, at.row, at.col);
  const shows = m.getFormattedCellValue(sheet, at.row, at.col);
  const base = { cell: address, formula, shows };
  if (!formula.startsWith("="))
    return {
      ...nothing("unreadable", `${address} holds no formula.`),
      ...base,
    };
  if (!/#N\/A/i.test(shows))
    return {
      ...nothing(
        "fine",
        `${address} is not saying it could not find anything; it shows ${shows || "nothing"}.`,
      ),
      ...base,
    };

  const call =
    findCall(formula, ["VLOOKUP"]) ??
    findCall(formula, ["XLOOKUP"]) ??
    findCall(formula, ["MATCH"]) ??
    findCall(formula, ["HLOOKUP"]);
  if (!call || call.args.length < 2)
    return {
      ...nothing(
        "unreadable",
        `${address} says it could not find something, but it is not a lookup this can take apart: ${formula.slice(0, 120)}`,
      ),
      ...base,
    };

  // What it is looking for.
  const wantedRef = call.args[0];
  let looking = "";
  let lookingAt = "";
  const literal = /^"(.*)"$/.exec(wantedRef);
  if (literal) looking = literal[1];
  else {
    const cell = parseCell(
      wantedRef.includes("!")
        ? wantedRef.replace(/\$/g, "")
        : `${at.sheet}!${wantedRef.replace(/\$/g, "")}`,
    );
    if (cell) {
      const other = sheetIndex(m, cell.sheet);
      if (other >= 0) {
        looking = m.getFormattedCellValue(other, cell.row, cell.col);
        lookingAt = refOf(cell.sheet, cell.row, cell.col);
      }
    } else looking = wantedRef;
  }

  // Where it is looking. VLOOKUP searches the first column of its table;
  // XLOOKUP and MATCH search the range they are given.
  const tableRef = call.args[1];
  const span = spanOf(tableRef, at.sheet);
  if (!span)
    return {
      ...nothing(
        "unreadable",
        `${address} looks in ${tableRef}, which this cannot read as a range.`,
      ),
      ...base,
      looking,
      lookingAt,
    };
  const inSheet = sheetIndex(m, span.sheet);
  const among = `${refOf(span.sheet, span.from, span.col)}:${columnName(span.col)}${span.to}`;

  // Read with the type as well as the text. Two cells can show exactly
  // the same thing and still not match, because one is a number and the
  // other is the text of a number, and that difference is invisible on
  // screen apart from which side of the cell the value sits on. It is
  // the single most common reason a lookup that "obviously should work"
  // does not.
  const values: { raw: string; row: number; kind: number }[] = [];
  for (let row = span.from; row <= span.to; row++)
    values.push({
      raw: m.getFormattedCellValue(inSheet, row, span.col),
      kind: m.getCellType(inSheet, row, span.col),
      row,
    });
  const wantKind = literal
    ? 2
    : lookingAt
      ? (() => {
          const cell = parseCell(lookingAt);
          const where = cell ? sheetIndex(m, cell.sheet) : -1;
          return cell && where >= 0
            ? m.getCellType(where, cell.row, cell.col)
            : 2;
        })()
      : 2;

  const ref = (row: number) => refOf(span.sheet, row, span.col);
  const made = (
    why: Why,
    says: string,
    fix: string,
    rows: number[],
  ): Lookup => ({
    ...base,
    looking,
    lookingAt,
    among,
    why,
    says,
    fix,
    evidence: [...(lookingAt ? [lookingAt] : []), ...rows.map(ref)].slice(0, 6),
    nearest: [],
  });

  // Each of the usual causes, tried in the order a person would.
  const exact = values.filter(
    (one) => one.raw === looking && one.kind === wantKind,
  );
  if (exact.length)
    return made(
      "wrong-column",
      `${looking} is in ${among}, at ${ref(exact[0].row)}, and matches it exactly. So it is being found and something else about the formula is wrong: most often the range does not reach the row it is on, or the column it is asked to bring back is counted from the wrong place.`,
      "Check the range covers every row, and which column of it the formula is asked for.",
      [exact[0].row],
    );

  // The same thing written the other way round.
  const sameText = values.filter((one) => one.raw === looking);
  if (sameText.length) {
    const listIsText = sameText[0].kind !== 1;
    return made(
      listIsText ? "number-for-text" : "text-for-number",
      `${ref(sameText[0].row)} shows exactly the same thing, but one of them is a number and the other is the text of a number, and a lookup will not match those. On screen the only difference is which side of the cell the value sits on.`,
      "Make the two the same kind: either both numbers, or both text.",
      [sameText[0].row],
    );
  }

  // Something invisible, or something on the ends.
  const tidied = values.filter((one) => clean(one.raw) === clean(looking));
  if (tidied.length) {
    const invisible = INVISIBLE.test(tidied[0].raw) || INVISIBLE.test(looking);
    return made(
      invisible ? "invisible" : "spaces",
      invisible
        ? `${ref(tidied[0].row)} holds the same text with an invisible character in it. It is usually a non-breaking space, and it comes from pasting out of a web page or a PDF; on screen the two look identical.`
        : `${ref(tidied[0].row)} holds the same text with a space around it: ${JSON.stringify(tidied[0].raw)} against ${JSON.stringify(looking)}.`,
      "Tidy the column, or compare on TRIM of both sides.",
      [tidied[0].row],
    );
  }

  const cased = values.filter(
    (one) => clean(one.raw).toLowerCase() === clean(looking).toLowerCase(),
  );
  if (cased.length)
    return made(
      "case",
      `${ref(cased[0].row)} holds the same text differently written: ${JSON.stringify(cased[0].raw)} against ${JSON.stringify(looking)}.`,
      "Compare on the same spelling, or tidy the column.",
      [cased[0].row],
    );

  // Sitting in the table, but not in the column a lookup searches. This
  // is the one people stare at longest, because they can see the value
  // on the screen in the range they named.
  if (call.name === "VLOOKUP" && span.toCol > span.col)
    for (let col = span.col + 1; col <= span.toCol; col++)
      for (let row = span.from; row <= span.to; row++)
        if (
          m.getFormattedCellValue(inSheet, row, col).trim() === looking.trim()
        )
          return {
            ...made(
              "wrong-column",
              `${looking} is in the range, at ${refOf(span.sheet, row, col)}, but in column ${columnName(col)}. VLOOKUP only ever searches the first column of the table it is given, which here is ${columnName(span.col)}. It cannot see the rest.`,
              `Start the range at column ${columnName(col)}, or use INDEX and MATCH, which can search any column.`,
              [],
            ),
            evidence: [
              ...(lookingAt ? [lookingAt] : []),
              refOf(span.sheet, row, col),
            ],
          };

  // An approximate match on unsorted data: the fourth argument of
  // VLOOKUP left out or set TRUE, which stops at the first thing larger.
  const flag = call.name === "VLOOKUP" ? call.args[3] : undefined;
  const approximate =
    call.name === "VLOOKUP" &&
    (flag === undefined || /^TRUE$|^1$/i.test(flag.trim()));
  if (approximate) {
    const sorted = values.every(
      (one, i) => !i || values[i - 1].raw.localeCompare(one.raw) <= 0,
    );
    if (!sorted)
      return made(
        "sorted",
        `This is an approximate lookup, which is what VLOOKUP does when its last argument is left out or TRUE, and ${among} is not in order. An approximate lookup down unsorted values stops at the wrong place and can as easily return the wrong answer as none.`,
        "Add FALSE as the last argument, which asks for an exact match.",
        [],
      );
  }

  // Genuinely not there. The nearest things, because that is the next
  // question anybody asks.
  const target = clean(looking).toLowerCase();
  const near = values
    .filter((one) => one.raw.trim())
    .map((one) => {
      const text = clean(one.raw).toLowerCase();
      const score = text.startsWith(target.slice(0, 3))
        ? 2
        : text.includes(target.slice(0, 4)) || target.includes(text.slice(0, 4))
          ? 1
          : 0;
      return { one, score };
    })
    .filter((found) => found.score > 0 && target.length > 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  return {
    ...made(
      "not-there",
      `${JSON.stringify(looking)} is not in ${among}, in any spelling this could find. It is not a space, not a number written as text, and not a difference of case.`,
      near.length
        ? "Check whether it is spelled differently at source, or whether the range needs to reach further."
        : "Check the range is the one you meant, and that it reaches every row.",
      [],
    ),
    nearest: near.map((found) => ({
      value: found.one.raw,
      at: ref(found.one.row),
    })),
  };
}
