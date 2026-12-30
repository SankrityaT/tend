import { z } from "zod";
import type { AgentTool } from "../agent-profiles.js";
import { cellRef, columnName, decode } from "../calculation.js";
import type { State } from "../domain.js";
import { parseCell } from "../evidence.js";
import { populated } from "../files.js";
import { tableOf } from "../sheet-tools.js";

/**
 * What an AI that is not Tend's can ask for.
 *
 * Each is named for what somebody wants and hands over to the tool Tend's own
 * agents use for it, so an answer here is the answer they would get. This file
 * only turns what was asked into that, and never works anything out itself.
 */

/** The books, opened for one request. */
export type Reach = {
  s: State;
  /** One of the agents' tools, run as they run it. */
  use: (tool: AgentTool, args: Record<string, unknown>) => Promise<unknown>;
  /** How many accounts bring payments in by themselves. */
  connected: () => Promise<number>;
  /** What is waiting, connected and allowed, for somebody new here. */
  around: () => Promise<Record<string, unknown>>;
  /** Puts work in front of a person. Nothing is changed by it. */
  suggest: (work: {
    tool: AgentTool;
    title: string;
    why: string;
    args: Record<string, unknown>;
    /** Cells and ranges it rests on, which are read first. */
    reads: string[];
  }) => Promise<Record<string, unknown>>;
  status: (id?: string) => Promise<Record<string, unknown>>;
  takeBack: (id: string) => Promise<Record<string, unknown>>;
};
/** How the answer is drawn where the chat can show Tend's card. */
export type Drawn = "table" | "findings" | "suggestion";
export type OutsideTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  /** It only looks. */
  looks: boolean;
  /** It can be asked again with nothing more coming of it. */
  again?: boolean;
  draws?: Drawn;
  run: (args: never, reach: Reach) => Promise<unknown>;
};
const tool = <I extends z.ZodObject>(
  one: Omit<OutsideTool, "input" | "run"> & {
    input: I;
    run: (args: z.infer<I>, reach: Reach) => Promise<unknown>;
  },
): OutsideTool => one as unknown as OutsideTool;

const MOST_CELLS = 400;
const workbook = z
  .string()
  .max(80)
  .optional()
  .describe(
    "Another of the person's saved workbooks, by name. Leave out for the one that is open.",
  );
const period = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .describe("The month, as YYYY-MM.");
const sheets = z.array(z.string().max(31)).max(8).optional();
const why = z
  .string()
  .min(3)
  .max(500)
  .describe(
    "Why, in one or two plain sentences. The person reads this before they decide.",
  );
const title = z
  .string()
  .min(1)
  .max(80)
  .describe("What it is, in a few words, such as “Add three December bills”.");

/** The name of a sheet that is there, however it was written. */
function sheetNamed(s: State, asked: string) {
  const m = decode(s.importedWorkbook ?? s.workbook);
  try {
    const names = m.getWorksheetsProperties().map((one) => one.name);
    const bare = asked
      .trim()
      .replace(/^'(.*)'$/, "$1")
      .replaceAll("''", "'");
    const found = names.find(
      (name) => name.toLowerCase() === bare.toLowerCase(),
    );
    if (!found)
      throw new Error(
        `There is no sheet called ${bare}. The sheets are: ${names.join(", ")}.`,
      );
    return found;
  } finally {
    m.free();
  }
}
/** “Sheet1!B2:D9”, or one cell, as the agents' tool wants it. */
export function areaOf(range: string) {
  const at = range.lastIndexOf("!");
  if (at < 1)
    throw new Error(
      `Say which sheet as well, such as Sheet1!${range || "A1:D20"}.`,
    );
  const sheet = range.slice(0, at),
    [from, to = from] = range
      .slice(at + 1)
      .replaceAll("$", "")
      .toUpperCase()
      .split(":");
  const a = parseCell(`x!${from}`),
    b = parseCell(`x!${to}`);
  if (!a || !b)
    throw new Error(`${range} is not a range. Write it as Sheet1!A1:D20.`);
  return {
    sheet,
    start_row: Math.min(a.row, b.row),
    end_row: Math.max(a.row, b.row),
    start_column: Math.min(a.col, b.col),
    end_column: Math.max(a.col, b.col),
  };
}
type Area = ReturnType<typeof areaOf>;
const cellsIn = (a: Area) =>
  (a.end_row - a.start_row + 1) * (a.end_column - a.start_column + 1);

/** Reads a range the way an agent would, in as many goes as it takes. */
export async function readFirst(reach: Reach, range: string) {
  const a = { ...areaOf(range) };
  a.sheet = sheetNamed(reach.s, a.sheet);
  const wide = a.end_column - a.start_column + 1,
    rows = Math.max(1, Math.floor(MOST_CELLS / wide));
  if (cellsIn(a) > MOST_CELLS * 5)
    throw new Error(
      `${range} is more than a suggestion can rest on. Name the cells that matter.`,
    );
  for (let row = a.start_row; row <= a.end_row; row += rows)
    await reach.use("read_range", {
      ...a,
      workbook: "",
      start_row: row,
      end_row: Math.min(a.end_row, row + rows - 1),
    });
}
const inOneSpelling = (s: State, cell: string) => {
  const a = areaOf(cell);
  return cellRef(sheetNamed(s, a.sheet), a.start_row, a.start_column);
};

export const OUTSIDE_TOOLS: OutsideTool[] = [
  tool({
    name: "look_around",
    title: "Look around the books",
    description:
      "Start here. Says what is in Tend: the open workbook with its sheets, sizes and column headings, the person's other saved workbooks, connected accounts and how fresh they are, suggestions still waiting for a yes, and what you may do. Call it once before the others, so that you use real sheet and column names.",
    input: z.object({}),
    looks: true,
    run: (_args, reach) => reach.around(),
  }),
  tool({
    name: "read_cells",
    title: "Read cells",
    description:
      "Reads a range of the workbook: what each filled cell shows and, where there is one, its formula. Up to 400 cells at a time. For adding up or searching a long sheet use total_up instead of reading it.",
    input: z.object({
      range: z
        .string()
        .max(150)
        .describe("With its sheet, such as Sheet1!A1:F40."),
      workbook,
    }),
    looks: true,
    async run({ range, workbook }, reach) {
      const a = areaOf(range);
      return reach.use("read_range", {
        ...a,
        sheet: workbook ? a.sheet : sheetNamed(reach.s, a.sheet),
        workbook: workbook ?? "",
      });
    },
  }),
  tool({
    name: "find_cells",
    title: "Find in the workbook",
    description:
      "Finds the cells whose value or formula contains some text, across the workbook or on one sheet, and says where they are.",
    input: z.object({
      text: z.string().min(1).max(100),
      sheet: z.string().max(100).optional(),
      workbook,
      limit: z.number().int().min(1).max(30).default(20),
    }),
    looks: true,
    run: (a, reach) =>
      reach.use("find_cells", {
        text: a.text,
        sheet: a.sheet ?? "",
        workbook: a.workbook ?? "",
        limit: a.limit,
      }),
  }),
  tool({
    name: "total_up",
    title: "Filter, group and add up",
    description:
      "Works something out over a sheet of any length: keeps the rows that fit, groups them by a column, and adds up, counts or averages others; or lists the matching rows. Tend does the arithmetic, so give its numbers as they are and don't add them up again. Columns go by their heading. Dates written YYYY-MM-DD can be compared with >= and <=. If a sheet has a currency column, group by it or keep to one: amounts in two currencies can't be added.",
    input: z.object({
      sheet: z.string().max(100),
      header_row: z
        .number()
        .int()
        .min(1)
        .max(20000)
        .default(1)
        .describe("The row the headings are in."),
      where: z
        .array(
          z.object({
            column: z.string().max(100),
            op: z.enum([
              "=",
              "!=",
              ">",
              ">=",
              "<",
              "<=",
              "contains",
              "empty",
              "not_empty",
            ]),
            value: z.string().max(200).default(""),
          }),
        )
        .max(5)
        .default([]),
      group_by: z.string().max(100).optional(),
      measures: z
        .array(
          z.object({
            column: z.string().max(100),
            fn: z.enum(["sum", "count", "avg", "min", "max"]),
          }),
        )
        .max(5)
        .default([]),
      columns: z
        .array(z.string().max(100))
        .max(8)
        .default([])
        .describe("Which to show, when listing rows."),
      sort_by: z
        .string()
        .max(120)
        .optional()
        .describe("A column, or a measure such as “sum of Amount”."),
      descending: z.boolean().default(true),
      limit: z.number().int().min(1).max(50).default(20),
      workbook,
    }),
    looks: true,
    draws: "table",
    run: (a, reach) =>
      reach.use("query_table", {
        ...a,
        group_by: a.group_by ?? "",
        sort_by: a.sort_by ?? "",
        workbook: a.workbook ?? "",
      }),
  }),
  tool({
    name: "check_for_mistakes",
    title: "Check for mistakes",
    description:
      "Runs Tend's checks over the whole workbook: totals that leave rows out, formulas that break their column's pattern, numbers typed over formulas, numbers kept as text, and bills already counted in another workbook. Each finding says which cell and why. They are worth confirming, not proven mistakes.",
    input: z.object({}),
    looks: true,
    draws: "findings",
    run: (_args, reach) => reach.use("check_workbook", {}),
  }),
  tool({
    name: "explain_cell",
    title: "Explain a cell",
    description:
      "Says where a number comes from: the formula and every cell it is worked out from. For a cell showing #N/A it says why the lookup found nothing.",
    input: z.object({
      cell: z.string().max(150).describe("With its sheet, such as Sheet1!D12."),
    }),
    looks: true,
    async run({ cell }, reach) {
      const at = inOneSpelling(reach.s, cell);
      const m = decode(reach.s.importedWorkbook ?? reach.s.workbook);
      let shows: string;
      try {
        const p = parseCell(at)!;
        const sheet = m
          .getWorksheetsProperties()
          .findIndex((one) => one.name === p.sheet);
        shows = m.getFormattedCellValue(sheet, p.row, p.col);
      } finally {
        m.free();
      }
      return reach.use(
        shows.startsWith("#N/A") ? "why_not_found" : "trace_dependencies",
        { cell: at },
      );
    },
  }),
  tool({
    name: "search_payments",
    title: "Search payments",
    description:
      "Searches every payment the connected accounts ever brought in, whatever became of it in the sheet: by who paid or a reference, by day, by amount. Use it for “did they pay?” and “what came in this week?”. A sale at the till and the same money reaching the bank are two records of one payment, so never add accounts together.",
    input: z.object({
      text: z
        .string()
        .max(120)
        .optional()
        .describe("Words it must hold: a name, a reference."),
      from: z.iso.date().optional().describe("First day, as YYYY-MM-DD."),
      until: z.iso.date().optional().describe("Last day, as YYYY-MM-DD."),
      least: z.number().optional(),
      most: z.number().optional(),
      account: z
        .string()
        .max(40)
        .optional()
        .describe("An account's kind, as look_around gives it."),
    }),
    looks: true,
    draws: "table",
    async run(a, reach) {
      const said = (await reach.use("what_came_in", {
        text: a.text ?? "",
        from: a.from ?? "",
        until: a.until ?? "",
        least: a.least ?? null,
        most: a.most ?? null,
        account: a.account ?? "",
      })) as { found: number };
      // Nothing found and nowhere to look are different answers.
      return said.found || (await reach.connected())
        ? said
        : {
            ...said,
            note: "No account is connected, so there are no payments to search. This says nothing about whether anybody paid: look in the sheet.",
          };
    },
  }),
  tool({
    name: "month_in_numbers",
    title: "A month in numbers",
    description:
      "Adds up a month from sheets that a connected account or a bank statement filled: what was taken, what the card companies kept, and what the bank took in and paid out, with the largest few named. For a list somebody keeps by hand, such as orders or costs, use total_up with its date column instead. It is what the lines come to, not a profit or a tax figure; pass on the caveat it returns.",
    input: z.object({
      period,
      bank_sheets: sheets.describe("Only if it can't tell which is the bank."),
      other_sheets: sheets,
    }),
    looks: true,
    draws: "table",
    async run(a, reach) {
      const said = (await reach.use("what_a_month_came_to", {
        period: a.period,
        bank: (a.bank_sheets ?? []).slice(0, 4),
        from: a.other_sheets ?? [],
      })) as { bank: unknown; takings: { count: number } | null };
      return said.bank || said.takings?.count
        ? said
        : {
            ...said,
            note: "No sheet here was filled by an account or a bank statement for that month. That is not the same as nothing happening: use total_up on the sheets they keep by hand.",
          };
    },
  }),
  tool({
    name: "match_the_bank",
    title: "Match deposits to the bank",
    description:
      "Matches each deposit a till or card company sent with the bank entry that is it, and lists what doesn't match. Say how sure each match is, and never give a likely one as settled.",
    input: z.object({
      period: period.optional(),
      bank_sheets: sheets.describe("Only if it can't tell which is the bank."),
      other_sheets: sheets,
    }),
    looks: true,
    draws: "table",
    run: (a, reach) =>
      reach.use("tie_out", {
        period: a.period ?? "",
        bank: (a.bank_sheets ?? []).slice(0, 4),
        from: a.other_sheets ?? [],
      }),
  }),
  tool({
    name: "compare_workbooks",
    title: "Compare two workbooks",
    description:
      "Says what is different between the open workbook and another of the person's saved ones: lines added, taken out and changed. A difference is usually somebody's own correction, so never call it a mistake.",
    input: z.object({
      workbook: z.string().min(1).max(80).describe("The other one, by name."),
    }),
    looks: true,
    run: (a, reach) => reach.use("compare_workbooks", a),
  }),
  tool({
    name: "what_would_it_take",
    title: "Work backwards to a number",
    description:
      "Works out what one cell would have to hold for another cell's formula to come out at a given number, such as the price that covers the cost. Changes nothing.",
    input: z.object({
      result_cell: z.string().max(150).describe("The cell with the formula."),
      goal: z.number(),
      change_cell: z
        .string()
        .max(150)
        .describe("The cell to change, which must hold a typed number."),
    }),
    looks: true,
    run: (a, reach) =>
      reach.use("solve_for", {
        cell: inOneSpelling(reach.s, a.result_cell),
        goal: String(a.goal),
        by_changing: inOneSpelling(reach.s, a.change_cell),
      }),
  }),
  tool({
    name: "suggest_changes",
    title: "Suggest changes",
    description:
      "Suggests a piece of work on the open workbook as one change: cells to set (values or formulas), formulas filled down or across a range (write it for the first cell; the rest shift as in Excel), and new sheets. It is tried on a copy first and refused if it would leave errors. NOTHING CHANGES until the person says yes, so never say it is done: say it is waiting. Use formulas for anything worked out, and never put in a number the person or the workbook didn't give you.",
    input: z.object({
      title,
      why,
      changes: z
        .array(
          z.object({
            cell: z.string().max(150).describe("Such as Sheet1!B4."),
            content: z
              .string()
              .max(500)
              .describe("A value, or a formula starting with =."),
          }),
        )
        .max(200)
        .default([]),
      fills: z
        .array(
          z.object({
            range: z.string().max(150),
            formula: z.string().regex(/^=/).max(500),
          }),
        )
        .max(10)
        .default([]),
      new_sheets: z.array(z.string().min(1).max(31)).max(3).default([]),
      because_of: z
        .array(z.string().max(150))
        .max(10)
        .default([])
        .describe("Cells or ranges this rests on, shown to the person."),
    }),
    looks: false,
    draws: "suggestion",
    run(a, reach) {
      const made = new Set(a.new_sheets.map((name) => name.toLowerCase()));
      const isNew = (ref: string) =>
        made.has(
          areaOf(ref)
            .sheet.replace(/^'(.*)'$/, "$1")
            .toLowerCase(),
        );
      const touched = a.changes
        .map((one) => one.cell)
        .filter((cell) => !isNew(cell));
      return reach.suggest({
        tool: "propose_edits",
        title: a.title,
        why: a.why,
        args: {
          title: a.title,
          changes: a.changes,
          fills: a.fills,
          new_sheets: a.new_sheets,
        },
        reads: [...a.because_of, ...touched],
      });
    },
  }),
  tool({
    name: "suggest_rows",
    title: "Suggest new rows",
    description:
      "Suggests adding rows under a table, by its headings, such as three bills or an expense somebody just mentioned. Formulas in the rows above are carried down. NOTHING CHANGES until the person says yes, so say it is waiting and not that it is added. Never fill in an amount or a date you weren't given: leave it out and ask.",
    input: z.object({
      sheet: z.string().max(100),
      header_row: z.number().int().min(1).max(20000).default(1),
      rows: z
        .array(z.record(z.string().max(100), z.string().max(500)))
        .min(1)
        .max(50)
        .describe(
          "Each row as heading: value, such as {“Date”: “2026-12-28”, “Who”: “Hillside Dairy”, “Amount”: “264”}.",
        ),
      title,
      why,
    }),
    looks: false,
    draws: "suggestion",
    run(a, reach) {
      const { changes, reads } = rowsUnder(reach.s, a);
      return reach.suggest({
        tool: "propose_edits",
        title: a.title,
        why: a.why,
        args: { title: a.title, changes, fills: [], new_sheets: [] },
        reads,
      });
    },
  }),
  tool({
    name: "suggest_tidying",
    title: "Suggest tidying",
    description:
      "Suggests tidying cells that came from somewhere else: spaces (trim), numbers kept as text (numbers), capitals (upper, lower, title), one field cut in two (split), or blanks filled with the value above (fill_down). Formulas are never touched. NOTHING CHANGES until the person says yes.",
    input: z.object({
      title,
      why,
      steps: z
        .array(
          z.object({
            range: z.string().max(150),
            what: z.enum([
              "trim",
              "numbers",
              "upper",
              "lower",
              "title",
              "split",
              "fill_down",
            ]),
            separator: z.string().max(4).default(""),
            into: z
              .string()
              .max(3)
              .default("")
              .describe("For a split, the first column for the pieces."),
            parts: z.number().int().min(2).max(6).default(2),
          }),
        )
        .min(1)
        .max(6),
    }),
    looks: false,
    draws: "suggestion",
    run: (a, reach) =>
      reach.suggest({
        tool: "propose_cleanup",
        title: a.title,
        why: a.why,
        args: { title: a.title, steps: a.steps },
        // Some of it is enough: the tidying itself reads every cell.
        reads: a.steps.map((step) => firstOf(step.range)),
      }),
  }),
  tool({
    name: "suggestion_status",
    title: "See what became of a suggestion",
    description:
      "Says whether the person said yes or no to a suggestion you made, or whether it is still waiting. Leave out the id for all of yours.",
    input: z.object({ id: z.uuid().optional() }),
    looks: true,
    run: ({ id }, reach) => reach.status(id),
  }),
  tool({
    name: "take_back_suggestion",
    title: "Take back a suggestion",
    description:
      "Takes back a suggestion you made that is still waiting, for instance to put a better one in its place. Does nothing to the workbook.",
    input: z.object({ id: z.uuid() }),
    looks: false,
    again: true,
    run: ({ id }, reach) => reach.takeBack(id),
  }),
];

/** The top of a range, as much of it as can be read in one go. */
function firstOf(range: string) {
  const a = areaOf(range),
    wide = a.end_column - a.start_column + 1,
    last = Math.min(
      a.end_row,
      a.start_row + Math.max(1, Math.floor(MOST_CELLS / wide)) - 1,
    );
  return `${a.sheet}!${columnName(a.start_column)}${a.start_row}:${columnName(a.end_column)}${last}`;
}

/** Where rows go under a table, and what the ones above them carry down. */
export function rowsUnder(
  s: State,
  asked: {
    sheet: string;
    header_row: number;
    rows: Record<string, string>[];
  },
) {
  if (!s.importedWorkbook)
    throw new Error("There is no workbook of theirs open to add rows to.");
  const name = sheetNamed(s, asked.sheet),
    m = decode(s.importedWorkbook);
  try {
    const sh = m
      .getWorksheetsProperties()
      .findIndex((one) => one.name === name);
    const table = tableOf(m, sh, asked.header_row);
    if (!table.columns.length)
      throw new Error(
        `Row ${asked.header_row} of ${name} has no headings. Give the row they are in as header_row.`,
      );
    const same = (text: string) =>
      text.replace(/\s+/g, " ").trim().toLowerCase();
    const at = (heading: string) => {
      const fits = table.columns.filter(
        (one) => same(one.name) === same(heading),
      );
      if (fits.length === 1) return fits[0];
      throw new Error(
        fits.length
          ? `${name} has more than one column called ${heading}. Use suggest_changes and name the cells.`
          : `${name} has no column called ${heading}. Its columns are: ${table.columns.map((one) => one.name).join(", ")}.`,
      );
    };
    const last = table.last;
    // A total under the table would be written past, and not count them.
    const under = populated(m, sh).filter((one) => one.row === last);
    if (
      last > asked.header_row &&
      under.some(
        (one) =>
          /\b(SUM|SUBTOTAL|AVERAGE|COUNTA?)\(/i.test(one.content) ||
          /^\s*(grand |sub)?total\b/i.test(one.content),
      )
    )
      throw new Error(
        `Row ${last} of ${name} looks like a total, so rows can't simply go under it. Ask the person to make room above it, or use suggest_changes with the exact cells.`,
      );
    const changes: { cell: string; content: string }[] = [];
    asked.rows.forEach((row, i) => {
      const given = Object.entries(row).filter(([, value]) => value.trim());
      if (!given.length) throw new Error(`Row ${i + 1} has nothing in it.`);
      for (const [heading, value] of given)
        changes.push({
          cell: cellRef(name, last + 1 + i, at(heading).column),
          content: value,
        });
    });
    // What the row above works out, these work out too.
    const taken = new Set(changes.map((one) => one.cell));
    if (last > asked.header_row)
      for (const { column } of table.columns) {
        if (!m.getCellContent(sh, last, column).startsWith("=")) continue;
        m.autoFillRows(
          { sheet: sh, row: last, column, width: 1, height: 1 },
          last + asked.rows.length,
        );
        for (let i = 0; i < asked.rows.length; i++) {
          const cell = cellRef(name, last + 1 + i, column);
          if (!taken.has(cell))
            changes.push({
              cell,
              content: m.getCellContent(sh, last + 1 + i, column),
            });
        }
      }
    const right = Math.max(...table.columns.map((one) => one.column)),
      sheet = cellRef(name, 1, 1).split("!")[0];
    return {
      changes,
      reads: [
        `${sheet}!A${asked.header_row}:${columnName(right)}${asked.header_row}`,
        ...(last > asked.header_row
          ? [
              `${sheet}!A${Math.max(asked.header_row + 1, last - 2)}:${columnName(right)}${last}`,
            ]
          : []),
      ],
    };
  } finally {
    m.free();
  }
}
