import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import type pg from "pg";
import { agentName, agentsOf } from "./agents.js";
import type { State } from "./domain.js";
import type { DocumentText } from "./documents.js";
import { fileJobInTurn } from "./file-jobs.js";
import { knows } from "./knowledge/engine.js";
import { knowledgeOf } from "./knowledge/service.js";
import type { MemoryItem } from "./memory.js";

/**
 * Everything Tend keeps for somebody, in one file that is theirs.
 *
 * This is what sits beside the button that deletes it all, so what matters
 * is that nothing is quietly missing. Workbooks come out as ordinary Excel
 * files and words as ordinary text, because a file only Tend could open
 * would not be taking anything anywhere. Where one thing cannot be written,
 * the rest still comes, and the note at the top says what did not and why.
 */

type Db = Pick<pg.PoolClient, "query">;

/** A name that is safe on any computer, and not taken twice. */
export function nameIn(taken: Set<string>, folder: string, name: string) {
  const dot = name.lastIndexOf(".");
  const ending = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : "";
  const stem =
    (ending ? name.slice(0, dot) : name)
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 100) || "Untitled";
  for (let n = 1; ; n++) {
    const path = `${folder}${stem}${n > 1 ? ` (${n})` : ""}${ending}`;
    // Two names that differ only in case are one file on most computers.
    if (taken.has(path.toLowerCase())) continue;
    taken.add(path.toLowerCase());
    return path;
  }
}

/** A cell of a CSV that a spreadsheet will show and never run. */
const cell = (value: unknown) => {
  const text = String(value ?? "");
  const safe =
    typeof value !== "number" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};
const day = (at: string | Date) => new Date(at).toISOString().slice(0, 10);
const minute = (at: string | Date) =>
  new Date(at).toISOString().slice(0, 16).replace("T", " ");

export async function takeout(
  db: Db,
  workspace: string,
  s: State,
  you: MemoryItem[],
  /** The project's cost report as it stands, worked out from its records. */
  draftOf: (s: State) => string,
  now = new Date(),
): Promise<{ zip: JSZip; missed: string[]; files: string[] }> {
  const zip = new JSZip();
  const taken = new Set<string>();
  const missed: string[] = [];
  const files: string[] = [];
  const add = (
    folder: string,
    name: string,
    data: string | Uint8Array,
    packed = false,
  ) => {
    const path = nameIn(taken, folder, name);
    // An .xlsx is a zip already. Packing it again takes time and saves none.
    zip.file(path, data, { compression: packed ? "STORE" : "DEFLATE" });
    files.push(path);
  };
  const workbook = async (folder: string, name: string, bytes: string) => {
    const title = name.replace(/\.(xlsx|csv|ofx|qfx|qbo)$/i, "");
    try {
      const made = await fileJobInTurn<Uint8Array>({
        kind: "export",
        bytes,
        asItIs: true,
      });
      add(folder, `${title}.xlsx`, new Uint8Array(made), true);
    } catch (e) {
      missed.push(`${folder}${title}: ${(e as Error).message}`);
    }
  };

  if (s.importedWorkbook)
    await workbook(
      "Workbooks/",
      s.importedName ?? "Workbook",
      s.importedWorkbook,
    );
  if (!s.projectWorkbookHidden)
    try {
      await workbook(
        "Workbooks/",
        `${s.workbookName ?? "Cost report"} ${s.period} draft`,
        draftOf(s),
      );
    } catch (e) {
      missed.push(`The ${s.period} cost report: ${(e as Error).message}`);
    }
  for (const report of s.reports)
    await workbook(
      "Approved reports/",
      `${report.period} approved ${day(report.at)}`,
      report.workbook,
    );

  // One at a time: thirty of these at once would hold every one in memory.
  const put = await db.query(
    "SELECT id,created_at FROM tend_workbook_archives WHERE workspace_id=$1 ORDER BY created_at",
    [workspace],
  );
  for (const row of put.rows) {
    const { rows } = await db.query(
      "SELECT state FROM tend_workbook_archives WHERE workspace_id=$1 AND id=$2",
      [workspace, row.id],
    );
    const kept = rows[0]?.state as State | undefined;
    if (!kept) continue;
    const name = (
      kept.archivedName ??
      kept.projects?.[0]?.name ??
      kept.workbookName ??
      "Workbook"
    ).replace(/\.(xlsx|csv)$/i, "");
    // Its approved months are kept nowhere but in it.
    for (const report of kept.reports ?? [])
      await workbook(
        "Approved reports/",
        `${name} ${report.period} approved ${day(report.at)}`,
        report.workbook,
      );
    const title = `${name}, put away ${day(row.created_at)}`;
    try {
      await workbook(
        "Earlier workbooks/",
        title,
        kept.archiveMode === "independent" ? kept.workbook : draftOf(kept),
      );
    } catch (e) {
      missed.push(`Earlier workbooks/${title}: ${(e as Error).message}`);
    }
  }

  const originals = await db.query(
    "SELECT name,path FROM tend_originals WHERE workspace_id=$1 ORDER BY created_at",
    [workspace],
  );
  for (const row of originals.rows)
    try {
      add(
        "Files you brought in/",
        String(row.name),
        await readFile(String(row.path)),
        true,
      );
    } catch {
      missed.push(
        `Files you brought in/${row.name}: the file could not be read from disk.`,
      );
    }

  // The text that was read from them, which is all that is kept of one.
  const documents = await db.query(
    "SELECT name,content FROM tend_documents WHERE workspace_id=$1 ORDER BY created_at",
    [workspace],
  );
  for (const row of documents.rows)
    add(
      "Documents you attached/",
      `${String(row.name).replace(/\.[a-z0-9]{1,5}$/i, "")}.txt`,
      (row.content as DocumentText).pages
        .map((page) => [`Page ${page.number}`, ...page.lines].join("\r\n"))
        .join("\r\n\r\n") + "\r\n",
    );

  const runs = await db.query(
    "SELECT agent_id,target,question,status,created_at,output->'answer'->>'summary' AS answer FROM tend_runs WHERE workspace_id=$1 AND (NOT private OR asked_by IS NULL) ORDER BY created_at",
    // What somebody else asked in private is not the owner's to take out.
    [workspace],
  );
  if (runs.rows.length)
    add(
      "",
      "Conversations.md",
      "# Conversations\n\n" +
        runs.rows
          .map(
            (run) =>
              `## ${minute(run.created_at)}, ${agentName(s, run.agent_id)}\n\n${run.question ? `**Asked:** ${run.question}\n\n` : ""}${run.answer ?? `No answer (${run.status}).`}\n`,
          )
          .join("\n"),
    );

  const remembered = [
    ...you.map((one) => ({ ...one, about: "you" })),
    ...(s.memory ?? []).map((one) => ({ ...one, about: "this workbook" })),
  ];
  const learned = knows(await knowledgeOf(db, workspace));
  if (remembered.length || learned.length)
    add(
      "",
      "What the agents remember.md",
      "# What the agents remember\n\n" +
        remembered
          .map((one) => `- ${one.text} (about ${one.about})`)
          .concat(
            learned.map(
              (one) =>
                `- Money from ${one.subject} is ${one.value} (${one.why})`,
            ),
          )
          .join("\n") +
        "\n",
    );
  // Everything the connected accounts brought, whatever became of its row.
  const received = await db.query(
    "SELECT feed,day,amount,currency,line,withdrawn_at FROM tend_ledger WHERE workspace_id=$1 ORDER BY day,first_at,line_id",
    [workspace],
  );
  // What came out of the owner's books is a list of its own, as on the sheet.
  const books = received.rows.filter((row) => row.line.as && !row.withdrawn_at),
    payments = received.rows.filter((row) => !row.line.as);
  if (books.length)
    add(
      "",
      "Records from QuickBooks.csv",
      "\ufeff" +
        [
          (books[0].line.as as [string, unknown][]).map(([heading]) => heading),
          ...books.map((row) =>
            (row.line.as as [string, unknown][]).map(([, value]) => value),
          ),
        ]
          .map((row) => row.map(cell).join(","))
          .join("\r\n") +
        "\r\n",
    );
  if (payments.length)
    add(
      "",
      "Payments received.csv",
      "\ufeff" +
        [
          [
            "Date",
            "Account",
            "Who",
            "Description",
            "Reference",
            "Amount",
            "Currency",
            "Status",
          ],
          ...payments.map((row) => [
            row.day,
            row.feed,
            row.line.party,
            row.line.description,
            row.line.reference,
            row.amount === null ? "" : Number(row.amount),
            row.currency,
            row.withdrawn_at ? "taken back" : row.line.status,
          ]),
        ]
          .map((row) => row.map(cell).join(","))
          .join("\r\n") +
        "\r\n",
    );
  if (s.activity.length)
    add(
      "",
      "Work record.csv",
      "\ufeff" +
        [
          ["When (UTC)", "Who", "What", "Where"],
          ...s.activity.map((one) => [
            minute(one.at),
            one.actor,
            one.action,
            one.sources.join(" "),
          ]),
        ]
          .map((row) => row.map(cell).join(","))
          .join("\r\n") +
        "\r\n",
    );
  add(
    "",
    "Setup.json",
    JSON.stringify(
      {
        agents: agentsOf(s).filter((one) => !one.removed),
        dashboards: s.dashboards ?? [],
        routines: s.routines ?? [],
        closedMonths: s.closes ?? [],
        rules: s.rules,
        questions: s.questions ?? [],
      },
      null,
      2,
    ),
  );

  add(
    "",
    "Read me first.txt",
    [
      `Everything Tend keeps for you, as it was on ${day(now)}.`,
      "",
      "Workbooks                  what you are working in now",
      "Approved reports           each month as it was approved",
      "Earlier workbooks          the ones you put away",
      "Files you brought in       exact copies, unchanged",
      "Documents you attached     the text that was read from each",
      "Conversations.md           what you asked, and what was answered",
      "What the agents remember.md",
      "Payments received.csv      what your connected accounts brought in",
      "Work record.csv            who did what, and when",
      "Setup.json                 agents, dashboards, routines, closed months",
      "",
      "Not here: older versions of a workbook, and the keys to accounts you",
      "connected. The keys are never shown to anyone, you included.",
      ...(missed.length
        ? [
            "",
            "These could not be written:",
            ...missed.map((one) => `- ${one}`),
          ]
        : []),
      "",
    ].join("\r\n"),
  );
  return { zip, missed, files };
}
