import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import ExcelJS from "exceljs";
import { createWorkbook } from "../server/create-workbook.js";
import { Model, decode, encode, metrics } from "../server/calculation.js";
import { newState, sourceImportedAt, type State } from "../server/domain.js";
import { exportWorkbook, readWorkbook } from "../server/files.js";
import { requestScope } from "../server/context.js";
import {
  archiveWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";

const workspaceIds: string[] = [];
before(async () => {
  await migrate();
});
after(async () => {
  for (const id of workspaceIds)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

async function inWorkspace(run: (seed: State, id: string) => Promise<void>) {
  const id = `ws-create-workbook-test-${randomUUID()}`;
  workspaceIds.push(id);
  await requestScope.run(
    { id, userId: "fictional-create-workbook-owner", sample: false },
    async () => {
      await run(await getState(), id);
    },
  );
}
function projectState(state: State) {
  return structuredClone({
    workbook: state.workbook,
    workbookName: state.workbookName,
    workbookOriginalId: state.workbookOriginalId,
    workbookCompatibility: state.workbookCompatibility,
    period: state.period,
    projects: state.projects,
    rules: state.rules,
    records: state.records,
    pending: state.pending,
    exceptions: state.exceptions,
    reports: state.reports,
    binding: state.binding,
    lastSourceImportAt: state.lastSourceImportAt,
    paused: state.paused,
    dashboard: state.dashboard,
  });
}
function priorWorkbook() {
  const model = new Model("Prior fictional workbook", "en", "UTC", "en");
  try {
    model.renameSheet(0, "Prior notes");
    model.setUserInput(0, 1, 1, "Prior saved content");
    model.setUserInput(0, 3, 3, "=6*7");
    model.evaluate();
    return encode(model);
  } finally {
    model.free();
  }
}
async function archives(id: string) {
  return (
    await pool.query<{ id: string; state: State; size_bytes: string }>(
      "SELECT id,state,size_bytes FROM tend_workbook_archives WHERE workspace_id=$1 ORDER BY id",
      [id],
    )
  ).rows;
}

test("creating a workbook yields one genuinely blank Sheet1 without replacing or deleting fictional bootstrap data", async () => {
  await inWorkspace(async (seed, id) => {
    const beforeProject = projectState(seed),
      started = Date.now();
    const saved = await mutate(seed.revision, (state, db) =>
      createWorkbook(state, db, "  Operating plan  "),
    );
    assert.equal(saved.revision, 1);
    assert.equal(saved.importedName, "Operating plan");
    assert.equal(saved.importedOriginalId, null);
    assert.equal(saved.importedAt, null);
    assert.equal(saved.independentOrigin, "created");
    assert.equal(saved.importedFictional, false);
    assert.ok(saved.independentCreatedAt);
    assert.ok(
      Date.parse(saved.independentCreatedAt) >= started &&
        Date.parse(saved.independentCreatedAt) <= Date.now(),
    );
    assert.equal(saved.projectWorkbookHidden, true);
    assert.deepEqual(saved.compatibility, []);
    assert.deepEqual(projectState(saved), beforeProject);
    assert.equal((await archives(id)).length, 0);
    assert.equal(
      (
        await pool.query(
          "SELECT id FROM tend_originals WHERE workspace_id=$1",
          [id],
        )
      ).rowCount,
      0,
    );
    assert.equal(
      saved.activity[0].action,
      "Created independent workbook: Operating plan",
    );
    const model = decode(saved.importedWorkbook!);
    try {
      assert.equal(model.getName(), "Operating plan");
      assert.deepEqual(
        model.getWorksheetsProperties().map((sheet) => sheet.name),
        ["Sheet1"],
      );
      assert.equal(model.getSelectedSheet(), 0);
      assert.equal(model.getSelectedView().row, 1);
      assert.equal(model.getSelectedView().column, 1);
      for (const [row, column] of [
        [1, 1],
        [1, 2],
        [2, 1],
        [25, 8],
        [100, 26],
      ])
        assert.equal(model.getCellContent(0, row, column), "");
      for (let column = 1; column <= 30; column++)
        assert.deepEqual(Array.from(model.getRowsWithData(0, column)), []);
      assert.equal(model.canUndo(), false);
      const file = new ExcelJS.Workbook();
      await file.xlsx.load(new Uint8Array(await exportWorkbook(model)).buffer);
      assert.equal(file.worksheets.length, 1);
      assert.equal(file.worksheets[0].name, "Sheet1");
      assert.equal(file.worksheets[0].getCell("A1").value, null);
    } finally {
      model.free();
    }
  });
});

test("a created working copy supports deterministic editing, undo, save/reload and XLSX export", async () => {
  await inWorkspace(async (seed) => {
    const created = await mutate(seed.revision, (state, db) =>
      createWorkbook(state, db, "Formula scratchpad"),
    );
    const model = decode(created.importedWorkbook!);
    let edited: string;
    try {
      model.setUserInput(0, 1, 1, "12.5");
      model.setUserInput(0, 1, 2, "=A1*2");
      model.evaluate();
      assert.equal(model.getFormattedCellValue(0, 1, 2), "25");
      model.undo();
      assert.equal(model.getCellContent(0, 1, 2), "");
      model.redo();
      assert.equal(model.getFormattedCellValue(0, 1, 2), "25");
      edited = encode(model);
    } finally {
      model.free();
    }
    await mutate(created.revision, (state) => {
      state.importedWorkbook = edited;
    });
    const restored = await getState(),
      reopened = decode(restored.importedWorkbook!);
    try {
      assert.equal(reopened.getCellContent(0, 1, 1), "12.5");
      assert.equal(reopened.getCellContent(0, 1, 2), "=A1*2");
      assert.equal(reopened.getFormattedCellValue(0, 1, 2), "25");
      const file = new ExcelJS.Workbook(),
        exported = Buffer.from(await exportWorkbook(reopened));
      await file.xlsx.load(new Uint8Array(exported).buffer);
      assert.deepEqual(file.getWorksheet("Sheet1")!.getCell("B1").value, {
        formula: "A1*2",
      });
      // Existing exports intentionally omit cached formula results. Verify the
      // actual exported formula by reopening through the supported importer.
      const roundTrip = await readWorkbook(exported, "created-roundtrip.xlsx");
      try {
        assert.deepEqual(roundTrip.report.errors, []);
        assert.equal(roundTrip.model.getFormattedCellValue(0, 1, 2), "25");
      } finally {
        roundTrip.model.free();
      }
      assert.equal(restored.importedAt, null);
      assert.equal(restored.importedOriginalId, null);
      assert.equal(restored.independentCreatedAt, created.independentCreatedAt);
    } finally {
      reopened.free();
    }
  });
});

test("replacing an independent copy archives its content and context, retaining project reports, rules and original references", async () => {
  await inWorkspace(async (seed, id) => {
    const previousBytes = priorWorkbook(),
      projectOriginal = randomUUID(),
      independentOriginal = randomUUID();
    const seeded = await mutate(seed.revision, async (state, db) => {
      state.rules.confirmed = true;
      state.rules.owner = "Fictional accountable owner";
      state.rules.confirmedAt = "2026-01-31T12:00:00.000Z";
      state.workbookName = "Existing project.xlsx";
      state.workbookOriginalId = projectOriginal;
      state.workbookCompatibility = ["Preserved project warning"];
      state.lastSourceImportAt = "2026-01-30T12:00:00.000Z";
      state.importedWorkbook = previousBytes;
      state.importedName = "Prior independent.xlsx";
      state.importedOriginalId = independentOriginal;
      state.importedAt = "2026-02-01T12:00:00.000Z";
      state.importedFictional = true;
      state.independentOrigin = "imported";
      state.compatibility = ["Preserved independent warning"];
      state.questions = [
        {
          id: "project-question",
          text: "Project question",
          assignee: "Owner",
          status: "open",
          sources: ["AC!C5"],
          period: state.period,
          workbook: "project",
        },
        {
          id: "prior-question",
          text: "Prior workbook question",
          assignee: "Owner",
          status: "open",
          sources: ["'Prior notes'!A1"],
          period: state.period,
          workbook: "imported",
        },
      ];
      const projectModel = decode(state.workbook);
      try {
        state.reports = [
          {
            id: randomUUID(),
            period: state.period,
            at: "2026-01-31T12:00:00.000Z",
            owner: state.rules.owner,
            workbook: state.workbook,
            metrics: metrics(projectModel, state),
            exceptions: 0,
            recordIds: [],
            revision: 1,
            sourceRecords: [],
            excludedRecords: [],
            rules: structuredClone(state.rules),
            originalId: projectOriginal,
            lastImportAt: state.lastSourceImportAt,
          },
        ];
      } finally {
        projectModel.free();
      }
      // Test-only metadata for previously retained fictional uploads. Creation
      // must neither insert a new original reference nor alter these rows.
      for (const [originalId, name] of [
        [projectOriginal, "Project original.xlsx"],
        [independentOriginal, "Independent original.xlsx"],
      ])
        await db.query(
          "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,$3,$4,$5,$6)",
          [
            originalId,
            id,
            name,
            "a".repeat(64),
            `test-only/${id}/${originalId}.xlsx`,
            123,
          ],
        );
    });
    const beforeProject = projectState(seeded),
      originals = (
        await pool.query(
          "SELECT * FROM tend_originals WHERE workspace_id=$1 ORDER BY id",
          [id],
        )
      ).rows;
    const saved = await mutate(seeded.revision, (state, db) =>
      createWorkbook(state, db, "Fresh independent"),
    );
    const copies = await archives(id);
    assert.equal(copies.length, 1);
    assert.ok(Number(copies[0].size_bytes) > 0);
    const archived = copies[0].state;
    assert.equal(archived.archiveMode, "independent");
    assert.equal(archived.workbook, previousBytes);
    assert.equal(archived.archivedName, "Prior independent.xlsx");
    assert.equal(archived.workbookOriginalId, independentOriginal);
    assert.equal(archived.lastSourceImportAt, "2026-02-01T12:00:00.000Z");
    assert.deepEqual(archived.workbookCompatibility, [
      "Preserved independent warning",
    ]);
    assert.deepEqual(
      archived.questions?.map((question) => question.id),
      ["prior-question"],
    );
    assert.deepEqual(
      saved.questions?.map((question) => question.id),
      ["project-question"],
    );
    assert.deepEqual(projectState(saved), beforeProject);
    assert.deepEqual(
      (
        await pool.query(
          "SELECT * FROM tend_originals WHERE workspace_id=$1 ORDER BY id",
          [id],
        )
      ).rows,
      originals,
    );
    assert.equal(saved.projectWorkbookHidden, undefined);
    assert.equal(saved.importedOriginalId, null);
    assert.equal(saved.importedAt, null);
    assert.equal(saved.independentOrigin, "created");
    assert.deepEqual(saved.compatibility, []);
    const oldModel = decode(archived.workbook),
      newModel = decode(saved.importedWorkbook!);
    try {
      assert.equal(oldModel.getFormattedCellValue(0, 3, 3), "42");
      assert.equal(newModel.getCellContent(0, 3, 3), "");
    } finally {
      oldModel.free();
      newModel.free();
    }
  });
});

test("the hidden-bootstrap flag never hides modified, real, or previously saved project data", async () => {
  const noArchive = {
    query: async () => {
      throw new Error("No archive should be required.");
    },
  } as unknown as PoolClient;
  const cases: Array<(state: State) => void> = [
    (state) => {
      state.revision = 1;
    },
    (state) => {
      state.fictional = false;
    },
    (state) => {
      state.rules.confirmed = true;
    },
    (state) => {
      state.projects[0].name = "An existing user project";
    },
    (state) => {
      state.pending[0].amount = 12345;
    },
    (state) => {
      state.rules.owner = "An assigned owner";
    },
    (state) => {
      state.workbookOriginalId = randomUUID();
    },
    (state) => {
      state.records = [structuredClone(state.pending[0])];
    },
  ];
  for (const modify of cases) {
    const state = newState();
    modify(state);
    const beforeProject = projectState(state);
    await createWorkbook(state, noArchive, "A separate blank workbook");
    assert.notEqual(state.projectWorkbookHidden, true);
    assert.deepEqual(projectState(state), beforeProject);
  }
});

test("archiving a created workbook preserves its creation provenance without inventing an import or original", async () => {
  await inWorkspace(async (seed, id) => {
    const first = await mutate(seed.revision, (state, db) =>
      createWorkbook(state, db, "First created workbook"),
    );
    const second = await mutate(first.revision, (state, db) =>
      createWorkbook(state, db, "Second created workbook"),
    );
    const copies = await archives(id);
    assert.equal(copies.length, 1);
    const archived = copies[0].state;
    assert.equal(archived.archiveMode, "independent");
    assert.equal(archived.archivedName, "First created workbook");
    assert.equal(archived.workbook, first.importedWorkbook);
    assert.equal(archived.independentOrigin, "created");
    assert.equal(archived.independentCreatedAt, first.independentCreatedAt);
    assert.equal(archived.workbookOriginalId, null);
    assert.equal(archived.importedOriginalId, null);
    assert.equal(archived.importedAt, null);
    assert.equal(sourceImportedAt(archived), null);
    assert.equal(second.projectWorkbookHidden, true);
    assert.deepEqual(projectState(second), projectState(first));
    assert.equal(
      (
        await pool.query(
          "SELECT id FROM tend_originals WHERE workspace_id=$1",
          [id],
        )
      ).rowCount,
      0,
    );
  });
});

test("archive count capacity blocks creation atomically without replacing the current independent copy", async () => {
  await inWorkspace(async (seed, id) => {
    const saved = await mutate(seed.revision, async (state, db) => {
      state.importedWorkbook = priorWorkbook();
      state.importedName = "Preserve me";
      for (let index = 0; index < 30; index++)
        await archiveWorkspace(db, state, "independent");
    });
    const beforeArchives = await archives(id);
    await assert.rejects(
      mutate(saved.revision, (state, db) =>
        createWorkbook(state, db, "Must not replace"),
      ),
      /archive capacity/,
    );
    assert.deepEqual(await getState(), saved);
    assert.deepEqual(await archives(id), beforeArchives);
  });
});

test("tracked archive-byte capacity preserves the active copy and existing archives", async () => {
  await inWorkspace(async (seed, id) => {
    const saved = await mutate(seed.revision, async (state, db) => {
      state.importedWorkbook = priorWorkbook();
      state.importedName = "Byte-budget fixture";
      await archiveWorkspace(db, state, "independent");
    });
    await pool.query(
      "UPDATE tend_workbook_archives SET size_bytes=$2 WHERE workspace_id=$1",
      [id, 128 * 1024 * 1024],
    );
    const beforeArchives = await archives(id);
    await assert.rejects(
      mutate(saved.revision, (state, db) =>
        createWorkbook(state, db, "Must not replace"),
      ),
      /archive capacity/,
    );
    assert.deepEqual(await getState(), saved);
    assert.deepEqual(await archives(id), beforeArchives);
  });
});

test("a later transaction failure rolls back both the replacement and its newly inserted archive", async () => {
  await inWorkspace(async (seed, id) => {
    const saved = await mutate(seed.revision, (state) => {
      state.importedWorkbook = priorWorkbook();
      state.importedName = "Current saved copy";
    });
    await assert.rejects(
      mutate(saved.revision, async (state, db) => {
        await createWorkbook(state, db, "Rolled-back replacement");
        throw new Error("Intentional downstream transaction failure");
      }),
      /Intentional downstream/,
    );
    assert.deepEqual(await getState(), saved);
    assert.equal((await archives(id)).length, 0);
  });
});
