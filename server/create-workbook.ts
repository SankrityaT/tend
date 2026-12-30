import type { PoolClient } from "pg";
import { isDeepStrictEqual } from "node:util";
import { Model, encode } from "./calculation.js";
import { event, newState, type State } from "./domain.js";
import { archiveWorkspace } from "./store.js";
import { fillingNow } from "./connections.js";

function untouchedFictionalBootstrap(state: State): boolean {
  if (
    state.revision !== 0 ||
    state.fictional === false ||
    state.rules.confirmed ||
    state.binding ||
    state.importedWorkbook ||
    state.reports.length ||
    state.records.length ||
    state.exceptions.length ||
    state.activity.length ||
    state.questions?.length ||
    state.workbookOriginalId
  )
    return false;

  const bootstrap = newState();
  // Authenticated bootstrap workspaces contain only the first fictional project.
  // Compare values, not JSON key order: persisted JSONB reorders object keys.
  return (
    state.period === bootstrap.period &&
    state.projects.length > 0 &&
    state.projects.every((project) =>
      isDeepStrictEqual(
        project,
        bootstrap.projects.find((candidate) => candidate.id === project.id),
      ),
    ) &&
    isDeepStrictEqual(state.rules, bootstrap.rules) &&
    isDeepStrictEqual(
      state.pending,
      bootstrap.pending.filter((record) =>
        state.projects.some((project) => project.id === record.project),
      ),
    )
  );
}

/**
 * Create an internal editable working copy inside an existing request-scoped
 * mutate transaction. The caller validates name limits and owns commit/rollback.
 * No original file is created, and the project workbook is never replaced.
 */
export async function createWorkbook(
  state: State,
  db: PoolClient,
  name: string,
): Promise<void> {
  const title = name.trim();
  if (!title) throw new Error("A workbook name is required.");
  const hideBootstrap = untouchedFictionalBootstrap(state);
  const model = new Model(title, "en", "UTC", "en");
  let bytes: string;
  try {
    if (model.getWorksheetsProperties()[0]?.name !== "Sheet1")
      model.renameSheet(0, "Sheet1");
    model.setSelectedSheet(0);
    model.setSelectedCell(1, 1);
    model.evaluate();
    bytes = encode(model);
  } finally {
    model.free();
  }

  // Archive capacity checks and the insertion share the caller's transaction.
  // Do not modify the current copy until its archive has been accepted.
  if (state.importedWorkbook) {
    await archiveWorkspace(db, state, "independent");
    // Connections belong to the workspace rather than to a workbook, so
    // they carry on into this one. Said here so somebody whose takings
    // turn up in a workbook they made for something else can find out
    // why, and go and point them somewhere.
    const filling = await fillingNow().catch(() => []);
    if (filling.length)
      event(
        state,
        `${filling.join(", ")} ${filling.length === 1 ? "was" : "were"} filling the workbook just archived, and will fill this one from where ${filling.length === 1 ? "it has" : "they have"} got to`,
      );
  }

  state.importedWorkbook = bytes;
  state.importedName = title;
  state.importedOriginalId = null;
  state.importedAt = null;
  state.importedFictional = false;
  state.independentOrigin = "created";
  state.independentCreatedAt = new Date().toISOString();
  state.compatibility = [];
  state.memory = (state.memory ?? []).filter(
    (item) => (item.workbook ?? "project") !== "imported",
  );
  state.questions = (state.questions ?? []).filter(
    (question) => question.workbook !== "imported",
  );
  if (hideBootstrap) state.projectWorkbookHidden = true;
  event(state, `Created independent workbook: ${title}`);
}
