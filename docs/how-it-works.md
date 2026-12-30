# How Tend works

The long version, for whoever wants to change Tend or put it online. To set it up, the [README](../README.md) is enough.

## What is in it

| Place     | What it is for                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Home**  | The conversation, and where nearly everything happens. Ask in your own words, see the cells an answer read, say yes to a change, and put it back if you change your mind.                              |
| **Sheet** | The workbook, laid out like the spreadsheets people already know: File, Edit, View, Insert, Format and Data over the usual row of tools, tabs and totals along the bottom. An agent can sit beside it. |

There are no other pages to learn. The rest is asked for and arrives in the conversation as a card you use there, or comes from the **+** beside the message box. What has to be set up (an agent, accounts, settings, sharing) opens in a window over the sheet, because the conversation beside it is too narrow for a form:

| Say something like                           | And you get                                                                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| "sort out payments"                          | Money that came in and nobody has said what it was, one question at a time. Answers are written in the sheet and remembered. |
| "what changed"                               | Every version of the workbook, who made it, what it changed, and the way back.                                               |
| "show my accounts"                           | Stripe, Square, your bank, and every file you brought, exactly as it was.                                                    |
| "my agents", "what do you remember"          | Who works here and what they may do; what they know, and forgetting any of it.                                               |
| "settings", "dark mode", "print", "download" | That.                                                                                                                        |
| "close November"                             | Signing off a month, for whoever keeps books that way. It is never suggested.                                                |

| Also                     |                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------ |
| **Find or ask** (Ctrl+K) | Any sheet, page, dashboard, routine or command by name, or a question for the agent. |

Dashboards are drawn live from the workbook and print. A project with a budget, invoices and payments can be set up as a monthly cost report, with its own Overview and Monthly review.

## How money gets in, and who knows about it

1. **It arrives.** A connected account is asked on a clock, every hour unless you say otherwise. Where Tend can be reached from outside it can also be told: Stripe, Square and Plaid ring an address of their own when something happens (`server/doorbell.ts`). A ring is only that. Its signature is checked over the exact bytes, and then the account is asked in the usual way, so a ring that is forged, repeated, late or lost cannot put a wrong figure in the books.
2. **It is kept.** Every record goes into `tend_ledger` first, as it came, under the provider's own id (`server/ledger.ts`). What happens to a row in the sheet afterwards does not change what was received. It is in the export as `Payments received.csv`.
3. **It lands on the sheet.** Asking twice adds nothing twice, and a signed month is left alone (`server/sync.ts`). If somebody is typing when it lands, both are kept (`server/landed.ts`).
4. **The agents know.** Every run is told which accounts there are, how fresh each is, whether one has stopped, and what came in this week (`server/aware.ts`). With `what_came_in` an agent can search everything that ever arrived.
5. **It learns.** `server/knowledge/` puts together what your files show and what you say. Three files that agree, or one word from you, and it stops asking. It brings up at most five things a day, leaves a skipped one alone for three days, and drops it after a second skip. `engine.ts` knows nothing about payments, sheets or databases; a new subject is a `Topic` beside `payments.ts`.

**Connecting.** Stripe and Square are connected by signing in to them, once `COMPOSIO_API_KEY` is in `.env` (a project key, free at composio.dev; if it is a limited one it needs auth configs and connected accounts, read and write, and "Proxy execute (Legacy)", write). Composio has the approved apps those two ask for, keeps the sign-in alive and passes each request on (`server/sign-in.ts`). The sign-in asks only to read, and Tend will not pass on anything but a question. What the accounts answer goes through Composio, which logs it for up to a year unless your plan turns that off; read their terms before real books go through it. Without the key the same two are connected with a read-only key of your own. A bank is always a sign-in, on Plaid's page. None of this has been tried against a live Composio project yet: it is written to their v3.1 API as published in December 2026 and tested against answers in that shape.

**QuickBooks** is connected the same way (`server/feed-quickbooks.ts`) and is a different kind of account: it writes down money the till and the bank already have. So it gets a sheet of its own with columns of its own (What, Who, Total, Still owed, Due), and its rows, whose ids start with `qb:`, are passed over by everything that adds up or matches money. The first time it brings the last 90 days and whatever is still unpaid; after that it asks once an hour what changed and what was deleted, in one request, because QuickBooks counts every one. It has no permission that only looks, so Tend refuses to send anything but a question. A second company's books go on a sheet of their own. `node --import tsx scripts/check-quickbooks-ui.mjs <address>` walks through it with both services made up.

A copy on your own computer cannot be rung from outside and says so. To try it there, open a tunnel to the web server and put its address in `TEND_HOOK_ORIGIN`.

## Tend in the AI you already use

Ask about your sheet from Claude Code, Cursor, VS Code, Codex or anything else that speaks MCP. Say "use Tend in Claude", or open Settings, and copy the one line it gives you. The address is `/mcp` on the web origin.

- **The same tools.** What an AI outside calls runs through the function Tend's own agents run through (`openTools` in `server/agent-loop.ts`), with the same limits and refusals. `server/outside/tools.ts` only names them for what somebody wants and turns the question into the call. Tend needs no model of its own for any of it.
- **It looks and it suggests.** Nothing it does changes a workbook. A suggestion waits in the conversation in Tend under the name of the AI that made it, and a person says yes. It sees what that person may see, looked up each time it asks.
- **Cards.** Where a chat can show them (MCP Apps), answers come with a table and a suggestion with what is there now and what would be (`server/outside/card.html`, one file that fetches nothing). Only an AI that signed in and lives on its own servers gets the Yes button there. One that runs on somebody's computer can read its own key, and could press the button itself, so for those the yes is said in Tend.
- **Getting in.** A key, shown once and kept as a hash, or signing in with OAuth (`server/outside/sign-in.ts`, Better Auth's provider). Disconnecting works from the next request on.

Claude's website and app and ChatGPT reach out from their own computers, so for them Tend has to be online at an https address. A copy on your own computer says so and offers what works there.

`node scripts/check-outside-ui.mjs <address>` walks through it with the official client. `node --import tsx scripts/eval/outside.mjs <address> haiku` asks a real Claude Code ten questions whose answers were worked out by hand, and uses the allowance of whoever is signed in to it.

## Run

`npm start` does everything: it starts the database, builds the pages if the code has changed since they were last built, and starts the API (4317) and the web server (5173). For work on the code, `npm run db:up` once and then `npm run dev`.

It listens on this computer only. A workspace of your own needs an account, made on the first page and kept in this computer's database. "Explore a sample workbook" needs none. If the ports are taken, `TEND_UI_PORT`, `TEND_API_PORT` and `TEND_DB_PORT` move them.

### The database

Tend keeps your books in PostgreSQL 17. `npm run db:up`, which `npm start` runs, takes the first of these there is:

1. Whatever already answers as Tend's on 127.0.0.1:55439.
2. The copy in `.data/postgres`.
3. The Docker container `tend-postgres`, if Tend was started with it before.
4. A new copy in `.data/postgres`. The programs come once from npm (`@embedded-postgres`, 40 to 120 MB to fetch), and are opened only if they are byte for byte the ones this version of Tend was tried with (`scripts/postgres.mjs`).

If Tend has been used in this folder before and its books can't be found, it says so and stops instead of making an empty database. `npm run db:up -- --docker` makes a new one in Docker instead, and `npm run db:down` stops the one in `.data/postgres`, which otherwise goes on running after Tend is stopped. With `DATABASE_URL` set to another database, Tend leaves starting it to you.

### The front page

`src/app/welcome/` is the page at `/welcome` in every copy, and `site/` makes it into a website of its own: `npm run build:site` writes plain files to `site/out`, with no server and no database behind them, and `vercel.json` tells Vercel to serve those. `npm run site` shows it while you work on it. Everything pictured on it is a sample and says so at the foot.

### If starting is slow

`tsx`, which runs the server and the tests, keeps a cache in your temp folder (`tsx` or `tsx-<your name>`) and reads through all of it every time it runs. With a couple of hundred thousand files in there a one-line test takes minutes. Deleting that folder is safe; it is made again.

### A test workspace on its own ports

Two terminals, with the database running. No account, no model, and nothing shared with your own workspace:

```sh
PORT=4324 APP_ORIGIN=http://127.0.0.1:5177 TEND_WORKSPACE_ID=preview OPENAI_API_KEY= npm run server
TEND_UI_PORT=5177 TEND_API_PORT=4324 TEND_NEXT_DIST_DIR=.next-preview npm run dev:web
```

That is a Mac or Git Bash line. In PowerShell set each one first, `$env:PORT = "4324"`, and then run the command. Do not use this shortcut for confidential files.

Production rewrites are fixed when building, so use the same `TEND_API_PORT` to build and to run. Stop one Tend API before starting another on its port; it says so if you forget. `npm run prepare:assets` copies the pinned IronCalc WASM into the generated public folder. No business files go into that folder.

### Online

For when other people should reach your copy. Nobody has run Tend this way yet. This is what it needs:

- One computer that is always on, with a disk that is kept. Who is in a sheet and what is being typed live in the API's memory, and original files are on its disk, so it can't be split over several copies or run as short-lived functions.
- A PostgreSQL database with a password, reached over an encrypted connection.
- `RESEND_API_KEY`, so that somebody who forgets their password can get back in. It starts without one. Leave click and open tracking off for the domain at Resend: the privacy page says there is none.
- `TEND_PUBLIC=true`, `APP_ORIGIN` (its https address), `BETTER_AUTH_SECRET`, `DATABASE_URL`, `TEND_VISITOR_HEADER` and `TEND_CONTACT`. With `TEND_PUBLIC` on, the API won't start if any of the others but `DATABASE_URL` is missing. `.env.example` says what each one is.

`npm run build` and then `npm start`. The web server takes the host's `PORT` and is the only thing anybody can reach; the API stays on 127.0.0.1. `TEND_VISITOR_HEADER` has to be a header the host sets itself, over whatever the visitor sent, or people can pretend to be somebody else and try passwords without end.

The privacy page of a copy is `src/app/privacy/page.tsx`. It says where data goes today, so change it when that changes. A lawyer hasn't read it.

## How it is put together

Next.js 16.5.3 and Tailwind CSS 4.3.3 in front, an Express API and PostgreSQL behind, IronCalc for the arithmetic, Better Auth for accounts. Vite is used only by test harnesses.

The interface is built from bussin ui (`src/components`, `src/lib`), copied in and tracked by `src/components/bussin.json`; the spreadsheet, the charts and the agents' faces are Tend's own. Colours, type and shadows are tokens in `src/app/globals.css`, light and dark, and the authored stylesheets read them through `--t-*` names. Pages that are not a sheet share `src/pages.css`.

Agents do not assume what business a workbook is for. Each imported workbook is mapped and checked in its own terms (`server/workbook-map.ts`: totals that skip rows, formulas that break their column's pattern or the rate its header states, numbers typed over formulas, amounts in words no figure matches; `server/seen-before.ts`: document numbers already billed in the owner's other recent workbooks), and Fin and Rey carry the project-cost rules only when a workbook is set up as that review. Agents belong to the owner: each is a record with a name, avatar, title, what it is for, how it works in the owner's words, and what it may do (`server/agents.ts`); Fin, Rey and Benji are the starters. The owner's own workbook opens on one conversation (`src/chat/`): ask an agent in plain English, see what it read, open any cited cell from a chip or a live window onto the sheet, and approve what it proposes: one cell, a whole piece of work (formulas filled across ranges, new sheets, many cells, approved once), or next month's version as a new workbook (`server/next-period.ts` finds its period labels and entries by comparing with last month's, for rosters and ledgers alike; `scripts/eval/months.ts` stress-tests it on six businesses up to 300,000 cells). Attach a PDF to a message (an issued bill, a payment advice, a statement) and it is checked against the workbook (`server/documents.ts`): amounts and references in both or on one side only, lines paid or billed at another figure, scanner misreads, and mistakes the document repeats from the workbook. A scan that is only pictures is read by the model when the owner agrees (`server/transcribe.ts`). Any request can be saved as a routine (`server/routines.ts`) and run again with one click, from the chat or the sidebar, monthly ones marked due. Benji builds dashboards the owner describes (`src/dashboard/`), drawn live from the workbook. Imported workbooks keep their formatting and merged cells.

Signed-out visitors get dedicated account pages at their own addresses: `/sign-up` (a first visit), `/sign-in` (once this browser has signed in before), `/forgot-password` and `/reset-password`. Each is a form beside a labelled illustration of the fictional sample; "Explore a sample workbook" opens the sample without an account. A new account always opens straight into a genuinely empty, editable Sheet1 with Fin's first-run choices (describe it, pick a starter, or bring a file); signing in returns to the owner's own workbook and never creates one. `node scripts/check-auth-ui.mjs` walks the whole journey on a real-auth server. New workbooks support the same editing, deterministic formulas, Save, Undo, reload and export path. Replacing a saved working copy archives it first. A fresh blank workbook does not show the untouched fictional project in its sidebar.

## Walkthrough

1. Try a sample workspace. Confirm the workbook definitions and accountable owner.
2. Review January's proposed records. Alder Court has $750,000 budget, $620,000 commitments, $80,000 invoiced, $25,000 paid, and $680,000 forecast. Approve January.
3. Choose **Add records**, then **February 2026**. Confirm the Frame and Company vendor mapping. The draft shows $160,000 invoiced, $30,000 paid, and $705,000 forecast. Duplicates are ignored; missing or unapproved records stay excluded.
4. Acknowledge exclusions before approving an incomplete report. Load March. The mapping is remembered, unresolved work carries forward, and current invoiced cost becomes $205,000 without rewriting January.
5. Open History to inspect preserved reports, sources, and decisions. Export XLSX or print the review.

All sample companies and records are fictional. Evidence filenames are references, not actual verified attachments.

## Your own supported workbook

Create a private account and start a workbook inside Tend, or import an XLSX. Imported originals stay downloadable. A created workbook has creation provenance, not a fabricated import or original. Review import compatibility warnings when applicable, then choose **Confirm workbook meanings** when ready to bind it to the supported recurring project-cost workflow.

Confirm the sheet, header/total rows, project ID, baseline month, and ten business columns. Layouts can be reordered and use non-fixture cost codes. Tend preserves forecast formulas, establishes the existing amounts as a baseline, and only adds later records. Blank variance, unpaid, and total cells receive disclosed formulas after confirmation. Existing meaningful formulas are not silently replaced.

The recurring workflow supports one USD project. Cost-code rows must be unique. Structural row/sheet changes require reconfirmation. Source-derived commitment/invoiced/paid cells cannot be silently overwritten; correct source records instead. Budget, remaining-cost, and formula edits are explicit human overrides.

Import subsequent records using the CSV header template available in the app. Confirm amount/period conventions before staging. Amounts are USD decimals; blank is missing, not zero. Payments reference an invoice in the same project and do not add expense. Unknown vendors require confirmation.

An unbound imported workbook remains editable/exportable, but its business dashboard is unavailable until mappings are confirmed. Replacing an independent working copy archives its saved edits. Switching a bound project archives prior context, including saved work before responsibility confirmation. Archives support inspection, export, and opening an independent editable copy without replacing current project history. Originals remain unchanged.

## Spreadsheet and views

Tend now has an authored, virtualized React spreadsheet surface, including its grid, toolbar, formula bar, worksheet tabs, menus, selection, column resizing, copy/paste, and keyboard editing. IronCalc supplies deterministic calculations and the underlying workbook/undo model. The earlier stock IronCalc workbook UI is no longer rendered.

A workbook of your own is kept as you type, alone or with others in it: there is nothing to save, and undo goes on working. Every sitting is a version you can go back to, and how it was before somebody else began on it is one of its own. The cost report is worked out again from its records, so that one is still saved by hand. Changed, unapplied cell drafts are shown as **Editing**, committed or rejected before navigation, and protected during browser Back and page-close. Invalid inputs stay available to correct or cancel. Conflicting context switches, exports, and agent analysis require saved state. Sorting/filtering is a presentation view, not a destructive rearrangement of source rows or formulas.

Home is one conversation, with what waits for a yes, the one thing in the books most worth doing next, and your routines above the box you write in; a confirmed project starts Fin's local check on open and after imports. A change an agent made with your yes can be put back from where it is told, and every version is in History (`server/versions.ts`). Agent memory (`server/memory.ts`) saves the owner's decisions and notes as confirmed and the agents' inferences as suggestions the owner keeps, improves or dismisses. Agents read only confirmed memory; suggestions must cite evidence and may not read as instructions. "About you" memory lives in `tend_user_memory` and follows the owner into every workbook; "about this workbook" memory moves with the workbook like its questions. Standing requests (forecast over budget by a percentage, unpaid invoices above an amount, a vendor expected monthly) are applied by Fin's check. The memory page (`#memory`) has search, history, scope moves and an off switch. Spreadsheet, Overview, Monthly review, and Exceptions use the same deterministic model. Numbers link to formulas, records, snapshot revision, freshness, and responsibility. Layout proposals select existing metrics; they cannot introduce arbitrary application code.

The mobile path prioritizes Overview, Review, history, and evidence, with native navigation/context drawers. The bounded grid remains navigable on small screens, but sustained spreadsheet editing is best on desktop. Fin activity comes from actual recorded events, not random animated cursors. Concurrent product agents are not implemented.

## Agents and OpenAI

Choose an agent in the context panel:

- **Fin:** workbook interpretation, approved context, and proposed formula or mapping changes.
- **Rey:** source reconciliation, duplicate/missing evidence review, vendor mappings and invoice/payment matches. Its server-side allowlist rejects formula patches, dashboards and workbook-interpretation mappings.
- **Benji:** dashboards the owner describes: KPIs, ranked KPIs (the figure and what makes it up), gauges, 3D columns (grouped or stacked), bars, lines, areas, 3D donuts, heatmaps and tables, each read live from ranges or from raw rows grouped on the page, split by a second column when asked (`server/chart-query.ts`). Every chart answers a pointer, a tap or the keyboard with its figures. Dashboards are listed in the chat, the files rail and the sidebar under their workbook. Reads only; changes nothing.
- **Your own agents:** a name, a dealt look, what it is for, how it works in your words, and what it may do (suggest changes, check sources, build dashboards).
- **Together:** Rey runs first, then Fin reviews the same immutable snapshot with a bounded, explicitly untrusted handoff. Both original findings, actual tool events and proposal authors remain visible. This is sequential coordination, not simultaneous editing or an autonomous agent swarm.

Use the context menu's **Agent run history** to reopen recorded requests. Choosing an agent preserves its current prompt draft while switching roles. Pausing applies to all workspace agents. Identical team proposals are deduplicated; incompatible proposals for the same target are marked as conflicts. Reject alternatives and obtain a fresh review before approval. No silent rebasing or agent-owned approval is allowed.

Each job gets the smallest model that does it well (`server/models.ts`): GPT-5.6 Luna explains results the server already worked out, GPT-5.6 Terra reads and checks a workbook with tools, and GPT-5.6 Sol builds something new, such as next month's bill. GPT-6 Astra is never used by default; it costs 2.5 times Sol without measuring better on this work. Override a job with `TEND_MODEL_LIGHT`, `TEND_MODEL_WORK` or `TEND_MODEL_DEEP`. Configure `OPENAI_API_KEY` only in local `.env` or server environment, then restart. Do not put secrets in chat, source, or logs. Project `.env` settings override inherited shell settings; isolated tests use explicit environments.

An empty key enables explicitly labeled deterministic Fin checks only. Rey and Together require a model provider and never simulate offline agents.

Big sheets are answered on the server: `query_table` filters, groups and totals thousands of rows and returns only the result and the ranges to cite, and `find_cells` locates a label or value, so a 12,000-row ledger costs a few hundred tokens instead of a context full of cells (`server/sheet-tools.ts`). Each role uses Responses with structured outputs, `store:false`, no retries, a 45-second call timeout, four model turns on the owner's workbook (six when building something new; the last must answer), six tool calls per run (ten when building; calls past the budget are refused with a request to answer, not a failed run), reads of up to 400 cells that return only filled cells, a bounded context, and at most 3,072 output tokens per call. Agents write plain sentences; a clean-up pass removes em dashes. Individual requests have a 95-second cancellation deadline; a coordinated request has a shared 190-second deadline and at most six model turns across both roles. Tools inspect authorized cells/records or propose allowed changes. They cannot execute shell/code, access arbitrary URLs, move money, send messages, or commit business changes. Function schemas constrain structure, not truth or authority; application validation and role allowlists enforce those boundaries. See the [official function-calling guide](https://developers.openai.com/api/docs/guides/function-calling).

Runs and proposals persist in PostgreSQL, with their workbook target. Independent workbook interpretation cannot inherit the project's previous reports, mappings, or questions. Completion and approval check the base revision. Cancellation or stale results cannot overwrite current work. Pause requests cancellation of active work and blocks new runs until resumed. Retrying a request ID does not duplicate a run. Provider errors are sanitized.

Limits: one active request per workspace and three per installation. Daily limits are three agent units per sample, twenty per private workspace, and twenty installation-wide by default. An individual request costs one unit; Together costs two. `TEND_DAILY_RUN_LIMIT` can be set from 1 to 100. Failed and cancelled runs count. A content-free weighted budget ledger survives workspace deletion. This is a request envelope, not dollar-exact billing or a substitute for funded provider limits.

## Supported file subset and resource boundaries

Supported: cell values, text identifiers, booleans, supported formulas, sheet names/coordinates, number formats, column widths, and supported freeze panes. Calculations are recomputed, not trusted from cached XLSX results.

Enforced envelope:

- 25 MB per upload, 160 MB declared expanded XLSX size, 1,500 ZIP parts.
- 60 sheets, 20,000 rows and 60 columns per sheet, 300,000 populated cells, 4,000 characters per cell. Measured: a 12,000-row, 144,000-cell ledger imports in under a second, is checked in a quarter of a second and saves at 1.4 MB.
- 5,000 new records per import, 10,000 pending and 25,000 accepted records.
- 120 reporting periods, subject to a 16 MB serialized model/history limit.
- 40 originals and 64 MB uploaded originals per workspace.
- 30 saved workbook archives and 128 MB archived state per workspace.
- Two simultaneous file workers, each with a 20-second deadline and 256 MB JavaScript heap limit.

These limits are boundaries, not maximum-capacity promises. A measured 30,000-cell/1,000-formula real-browser workload and an earlier 10,000-cell/5,000-formula parser check both passed. Report listings contain summaries; exact selected snapshots load separately. The underlying saved state still has an explicit 16 MB evaluation limit, not an unlimited-data claim.

Macros, external-link packages, ActiveX, embedded objects, and unsupported extensions are rejected. Unsupported formulas remain errors and block dependent exports. Formatting round-trips: bold, italic, underline, font size and colour, fills, borders, alignment and wrap, merged cells (kept as sheet-scoped names the grid draws and moves with row and column edits), row heights, frozen rows and typefaces (the workbook's main font kept once, cells in another font on their own). Conditional formatting and entry rules are kept as far as the engine can hold them. Charts, drawings, pivots, table metadata, comments and named ranges do not round-trip; what stayed behind is said when a file arrives and stays in the workbook's own menu. CSV is values-only and formula-looking literals do not execute. Dates imported as ISO text are disclosed. No lossless Excel-parity claim.

Exports have been reopened through ExcelJS and IronCalc. Independent Microsoft Excel/LibreOffice verification is outstanding.

## Integration and data-pipeline status

| Capability                                                                            | Current state                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| XLSX/CSV ingestion and unchanged original storage                                     | Implemented and tested within the supported subset                                                                                                                                                                                                                                                                                                                                                                 |
| Confirmed mappings, duplicate/correction handling, reconciliation, lineage            | Implemented and tested with fictional reporting periods                                                                                                                                                                                                                                                                                                                                                            |
| Deterministic calculations, versioned proposals, human approval and preserved reports | Implemented and tested                                                                                                                                                                                                                                                                                                                                                                                             |
| Retry-safe file-import receipts and visible failed/interrupted attempts               | Implemented; saved in PostgreSQL                                                                                                                                                                                                                                                                                                                                                                                   |
| Bank statement files (.ofx, .qfx, .qbo), typed on the way in                          | Implemented and tested, including a file carrying several accounts, each kept in the currency its own part of the file states                                                                                                                                                                                                                                                                                      |
| A statement or bank CSV brought in as a file taking part in the books                 | Implemented and tested. A sheet is read as a ledger when it has a day, an amount and a column telling one line from another, whatever that column is called, so a sheet somebody typed themselves reconciles too                                                                                                                                                                                                   |
| Live read-only connectors: Stripe, Square sales, Square deposits, bank via Plaid      | Implemented; mapping, paging, cursors and signs tested against recorded provider responses, not against live accounts                                                                                                                                                                                                                                                                                              |
| Scheduled sync, credential storage, cursors/checkpoints, provider retry/backoff       | Implemented and tested; credentials are sealed before storage and never returned. The clock runs across every workspace on the server, oldest turn first and a capped number per turn. A run that keeps failing waits longer each time, up to a day, and a run the process died in the middle of comes back on its own rather than ending that feed for good                                                       |
| Telling the owner a feed has stopped                                                  | Implemented and tested. A feed that broke is the one kind of trouble nobody can see for themselves, because a missing sale looks like a quiet week. Two failed runs in a row, not one, because a warning that fires easily teaches people to stop reading warnings                                                                                                                                                 |
| Connecting a bank end to end                                                          | Implemented. The owner is sent to a page Plaid hosts rather than Plaid's script being loaded into this one, because nothing here loads code from anywhere else and a bank is not the place to start. With no window inside the app to hand the answer back, the app asks instead, every few seconds, and says which of the three things happened. Walked end to end against a stand-in; not yet against live Plaid |
| Every figure carrying the money it is in, and no figure adding across currencies      | Implemented and tested. Each currency is totalled on its own and to the same depth; nothing is converted, because a rate is a date, a source and a policy, and all three are judgments. A month holding two currencies says so before anybody signs it                                                                                                                                                             |
| A sale counted on the day the shop was open rather than the day in Greenwich          | Implemented and tested. Providers stamp in UTC and each is asked where the business is: Square for the timezone of the location a sale was taken at, Stripe for the one the account keeps. A provider that will not say costs the days, not the run, and says so                                                                                                                                                   |
| Reconciling deposits to the bank, and recording the owner's decisions                 | Implemented and tested                                                                                                                                                                                                                                                                                                                                                                                             |
| Closing a month: readiness, a filed reconciliation, signature, reopening              | Implemented and tested                                                                                                                                                                                                                                                                                                                                                                                             |
| Period locking against unattended writes, with refused lines kept and replayed        | Implemented and tested                                                                                                                                                                                                                                                                                                                                                                                             |
| Observations about the tax in a period                                                | Implemented and tested. Observations about the figures only; it does not compute a return, classify supplies or give advice                                                                                                                                                                                                                                                                                        |
| QuickBooks, read only                                                                 | Implemented against a made-up company answering as Intuit's published schema says; not yet against QuickBooks or Composio. Connected by signing in through Composio, because there is no key to paste. Invoices, bills, expenses and payments go on a sheet of their own, and nothing there is ever added to the till, the card processor or the bank: it is a record of the same money                            |
| Toast and other connectors behind partner approval                                    | Not implemented; each needs an agreement or app review a single business cannot self-serve                                                                                                                                                                                                                                                                                                                         |
| Automatic recovery from changing source schemas or business meanings                  | Not implemented; business-rule changes must require approval                                                                                                                                                                                                                                                                                                                                                       |

The end-to-end test walks a month from the takings arriving through to the month being signed and then changed under signature (`tests/journey.test.ts`).

What that does not establish: no connector has been run against a real account with real credentials. Mapping, paging, cursors and signs are tested against responses recorded from each provider's own documentation, and the scheduler has been seen calling Square and Plaid for real and being refused, which exercises the network path and the error handling but not a successful pull. The bank sign-in is the same: its shape comes from Plaid's published API and it has been walked start to finish against a stand-in, which proves the plumbing and not the field names. The first live key will be the first live test.

The browser gives each upload an idempotency key. Replaying a successful request returns current saved state without applying it twice or adding another original. Reusing that key for different bytes, type, period, filename or base version is rejected. Receipt success commits in the same transaction as the model update and original registration. Failed keys do not silently rerun. Renewable 120-second leases fence interrupted work from committing late; this does not implement provider retry/backoff or crash-proof filesystem recovery.

Accounts & files shows the latest 20 import attempts. A workspace keeps 100 receipts; when it is full, finished ones older than 30 days make room, never the newest 20 and never one still going on. Failed/current imports warn that views still use the last saved data; approved snapshots remain separate. Agents receive bounded relevant import status, not raw failed files or credentials. The existing original-file storage/deletion limitations still apply.

## Privacy, storage, and authority

Better Auth provides session cookies and email/password accounts. Each user has a request-scoped PostgreSQL workspace; sample visitors get separate workspaces. Real-session tests check cross-account reads and writes for originals, reports, exports, runs, and proposals. The old unmetered agent endpoint is disabled outside isolated tests.

Provider credentials remain server-side. Uploaded originals are outside the web root, in restricted local files. Fin transmits selected workbook context to OpenAI when requested. Provider retention policies apply; `store:false` is not Zero Data Retention.

The default application and development database bind to loopback. PostgreSQL uses local-development trust authentication. A forgotten password is reset with an emailed link (`server/mail.ts`, through Resend, with `RESEND_API_KEY`; valid 30 minutes, signs out every other session). Without a key the link is printed in the API terminal on this computer, and online there is no reset. There is no verified public deployment, production operations, or confidential-customer-data readiness claim. Do not expose this installation through a tunnel. A public environment requires HTTPS, proper database/storage security, configured auth secrets and recovery, monitored costs, retention, and a separate deployment review.

**Working with other people.** Share makes a link that lets one person in, once, within a week, as somebody who can edit, ask or only look. Tend sends nothing: you copy it and send it yourself. Every route says the least somebody has to be to use it (`server/rights.ts`), one that says nothing is the owner's only, and an agent never does or sees more than whoever asked it. What people change carries their name. The connected accounts are the owner's, and an editor's only if the owner ticks it. Whoever is let in also reads the conversation so far, which the card says first. `node scripts/check-sharing-ui.mjs <address>` walks two made-up people through all of it on a real-auth server.

**Seeing each other.** Everybody who has the same workbook open sees the others' cells in their colour, with a name, and whether they are typing. Their faces are beside Share, and pressing one goes to where they are. An agent working for somebody else shows there too, on the cells it reads. The page holds one stream open for this (`GET /api/live`, `server/live.ts`), only where somebody else has been let in and only while the tab is in view. Who is here is kept in the memory of the one API process, so two of them would each see their own people. `node scripts/check-live-ui.mjs <address>` checks it with two made-up people.

**Typing together.** In a workbook made in Tend or brought in, everybody it is shared with types at once and nobody presses Save. Different cells never get in each other's way; in the same cell the later one stands. Undo takes back only one's own, and stops, saying who, where somebody else has written since. Rows and columns that somebody puts in above move what others are typing along with its row. Without a connection the page goes on, says so, and sends everything when it is back. What can't be kept is said, never dropped quietly. `server/live-books.ts` puts the changes in one order, writes each to `tend_edits` before anybody else hears of it, and puts them in the workspace a few seconds later and before anything else reads or changes it, so agents, exports, account feeds and earlier versions always have all of it. Working alone keeps Save as it is, and the older project workbooks still take turns.

**What arrives.** A payment, a statement that is brought in, or an agent's work somebody said yes to lands in everybody's sheet as one more change in the same order as their typing (`server/follow.ts`). Nobody is given another copy, so undo, the place they were at and a cell they have open all stay, and for a few seconds the new cells are marked with whose they are. Before it is sent it is tried on a copy and has to come out the same as what was saved; if it doesn't, everybody gets the whole workbook instead. That also happens for a very large change, a colour rule with a new look, and going back to an earlier version, and then undo starts again. Typing where a payment has just gone doesn't go over it, and whoever typed is told. A total an agent suggested before a payment came in on a sheet it reads can't be said yes to after it. `node scripts/check-arrivals-ui.mjs <address>` checks it with two made-up people and a made-up till.

**Whose agents.** Fin, Rey, Benji and any the owner makes belong to the workspace. Anybody can also make agents of their own: they come along into every workspace that person is in, nobody else knows of them, and in each workspace their person can let the others there ask them (`server/own-agents.ts`). Asked by somebody else, an agent does and sees no more than both people may, and how it was told to work is not shown. Typing `@` and a name calls one for that question. Where others read along, "Only me" asks for oneself: the question, the answer, what it suggests and that anything was asked at all stay with whoever asked, not even the owner sees them, and they go when that person leaves. A file that is attached is still in the workspace for everybody, and the box says so. Each person has one agent at work at a time, and a workspace four. `node scripts/check-agents-ui.mjs <address>` checks it with two made-up people.

**Settings** takes everything out as one file before it offers to delete anything (`server/takeout.ts`): workbooks as Excel, files as they were brought, conversations, memory and the work record. Keys to connected accounts are never in it. Emptying the workspace removes active model/history, originals, runs, and proposals, and the login remains. Deleting the account asks for the password and removes the login too; if anything of theirs could not be removed the account stays, so nobody is told it is gone while it is not. One saved copy or one file can be deleted for good from Accounts & files and History (`server/let-go.ts`), except while something still depends on it. A durable cleanup record prevents failed disk deletion from being reported as complete; retrying resumes cleanup. Content-free run-budget counts and existing operator backups are retained. Downloaded exports are outside Tend's control.

## Verification and recovery

```sh
npm run typecheck
npm run lint
npm test                          # or: npm test -- tests/store.test.ts
npm run test:e2e
npm run build
npm audit
node --import tsx scripts/benchmark.ts
npm run backup
npm run backup:check -- .data/backups/<timestamp>
TEND_QA_ORIGIN=http://127.0.0.1:5173 node scripts/capture-current.mjs
TEND_QA_ORIGIN=http://127.0.0.1:5173 node scripts/qa-next-entry.mjs
TEND_QA_ORIGIN=http://127.0.0.1:5173 node scripts/check-production.mjs
node --import tsx scripts/soak.mjs 20 60
```

Two unit test files and the browser suite open real pages in Playwright's own browser (`npx playwright install chromium`). `TEND_TEST_BROWSER=chrome`, or `msedge`, uses the one already installed instead.

Additional legacy component harness checks, with an isolated Vite test preview running (these do not verify the Next application or Tailwind cascade):

```sh
node --import tsx src/views/workbook-updates.qa.mjs
```

The browser suite uses Next with isolated API/UI ports 4318/5174 and the `e2e` workspace. Real-session unit tests start a separate API on 4322 with fictional private accounts. `qa-next-entry.mjs` uses real cookie authentication through Next, blocks model POSTs and cleans its generated workspaces. Optional `TEND_QA_DATABASE_URL` permits deletion of only its verified generated account identities; without it, login records remain. Custom-sheet lifecycle tests and the optional soak script still use frozen Vite harnesses on free local ports and unique disposable workspaces, not the deployed Next runtime. Model tools use an explicit test transport or deterministic mode, never a paid call. Tests remove only their own temporary data. The soak command runs up to twenty fictional months, with repeated imports, corrections, approval, and reload, one cycle per minute.

Backups live in `.data/backups` and contain business data, password hashes, and session material. Keep them private. Environment/API keys and the auth signing secret are not included. `npm run backup:check` opens a copy of one to see that it works, and the README inside each says how to put it back. The legacy `npm run data:delete -- --confirm-local-data` command targets only the old local workspace, not current accounts.

## Code map

- `src/app/`, `src/proxy.ts`, `next.config.ts`: Next entry, client workbook boundary, nonce-based page policy and API proxy.
- `src/SessionGate.tsx`, `BindingWizard.tsx`, `src/onboarding/`: welcome, private accounts, confirmed meanings, and responsibility.
- `src/Workspace.tsx`, `src/ui/`, `src/fin/`: application shell, contextual assistant/evidence, shared authored controls, and API orchestration.
- `src/sheet/`: custom virtualized spreadsheet surface over the IronCalc model.
- `src/views/`: what stands in the cards (versions, accounts & files, settings, agents, memory, signing off a month); Overview, Review, archived context and source evidence for a cost report.
- `src/chat/wants.ts`: which sentences ask for a card. `src/chat/useCards.ts` and `Thing.tsx`: the cards.
- `server/knowledge/`, `server/ledger.ts`, `server/doorbell.ts`: what is learned, what was received, and who may ring.
- `src/chat/`, `src/dashboard/`: the conversation and what can be approved in it, and the charts.
- `src/components/`, `src/lib/`: bussin ui, copied in. `src/pages.css`: what every page that is not a sheet stands on.
- `server/domain.ts`, `calculation.ts`, `bindings.ts`, `evidence.ts`: reconciliation, deterministic calculations, mappings, lineage.
- `server/auth.ts`, `context.ts`, `store.ts`: access boundaries, transactions, deletion.
- `server/agent-loop.ts`, `runs.ts`: bounded Fin tools, persistence, approvals and budgets.
- `server/files.ts`, `file-jobs.ts`, `intake.ts`, `statements.ts`: guarded imports/exports, and bank statement files typed on the way in.
- `server/feeds.ts`, `feed-stripe.ts`, `feed-square.ts`, `feed-plaid.ts`: what a feed is, and one module per provider. Minor units, signs and which day a sale belongs to are settled here, once, per provider convention.
- `server/connections.ts`, `sync.ts`, `sync-run.ts`, `held.ts`: sealed credentials, cursors, the clock that runs across every workspace, landing lines on a sheet without disturbing it, and keeping what a signed month refused until it may go in.
- `server/reconcile.ts`, `closing.ts`, `tie-out.ts`, `month.ts`, `tax-checks.ts`, `books.ts`: tying deposits to the bank, whether a month can be signed, the filed reconciliation, what a month came to, observations about its tax, and the one thing most worth doing next.
- `server/versions.ts`, `let-go.ts`, `takeout.ts`: every version of a workbook and the way back to it, deleting one saved copy or file, and everything in one file to take away.
- `server/limits.ts`, `came-along.ts`: the limits the app enforces and the ones it tells people, from one place, and what a file from Excel did and did not keep.
- `server/create-workbook.ts`: blank in-Tend workbooks, creation provenance and transactional replacement archival.
- `tests/`: independent expected amounts, state/race, agent, access, and browser checks.

[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) lists the licences of what Tend is built on.
