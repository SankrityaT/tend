/** Development-only interaction fixture. This is not imported by the product bundle. */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import init, { Model } from "@ironcalc/wasm";
import wasmUrl from "@ironcalc/wasm/wasm_bg.wasm?url";
import Spreadsheet from "./Spreadsheet";
import { writeValidations } from "../../server/workbook-validation";

if (!import.meta.env.DEV)
  throw new Error("Spreadsheet test fixture is development-only.");
await init({ module_or_path: wasmUrl });
let fixture = new Model("Fictional project costs", "en", "UTC", "en");
const stored = sessionStorage.getItem("tend-sheet-test-bytes");
if (stored) {
  fixture.free();
  fixture = Model.from_bytes(
    Uint8Array.from(atob(stored), (c) => c.charCodeAt(0)),
    "en",
  );
} else {
  fixture.renameSheet(0, "Project costs");
  fixture.setUserInput(0, 1, 1, "Code");
  [
    "Work package",
    "Approved budget",
    "Committed",
    "Invoiced",
    "Paid",
    "To complete",
    "Forecast",
    "Budget remaining",
    "Unpaid invoices",
  ].forEach((value, column) => fixture.setUserInput(0, 1, column + 2, value));
  for (const [
    row,
    code,
    name,
    budget,
    commitment,
    invoiced,
    paid,
    remaining,
  ] of [
    [2, "100", "Groundwork", 120000, 100000, 20000, 5000, 10000],
    [3, "200", "Building shell", 380000, 350000, 60000, 20000, 20000],
    [4, "300", "Plumbing & services", 250000, 170000, 0, 0, 30000],
  ] as const) {
    [code, name, budget, commitment, invoiced, paid, remaining].forEach(
      (value, column) =>
        fixture.setUserInput(0, row, column + 1, String(value)),
    );
    fixture.setUserInput(0, row, 8, `=MAX(D${row},E${row})+G${row}`);
    fixture.setUserInput(0, row, 9, `=C${row}-H${row}`);
    fixture.setUserInput(0, row, 10, `=E${row}-F${row}`);
  }
  fixture.setUserInput(0, 6, 2, "PROJECT TOTAL");
  for (let column = 3; column <= 10; column++)
    fixture.setUserInput(
      0,
      6,
      column,
      `=SUM(${String.fromCharCode(64 + column)}2:${String.fromCharCode(64 + column)}4)`,
    );
  fixture.setColumnsWidth(0, 1, 1, 84);
  fixture.setColumnsWidth(0, 2, 2, 190);
  fixture.setColumnsWidth(0, 3, 10, 145);
  fixture.setFrozenRowsCount(0, 1);
  fixture.setFrozenColumnsCount(0, 2);
  fixture.updateRangeStyle(
    { sheet: 0, row: 1, column: 1, width: 10, height: 1 },
    "font.b",
    "true",
  );
  fixture.updateRangeStyle(
    { sheet: 0, row: 6, column: 1, width: 10, height: 1 },
    "font.b",
    "true",
  );
  fixture.updateRangeStyle(
    { sheet: 0, row: 2, column: 3, width: 8, height: 5 },
    "num_fmt",
    "#,##0.00",
  );
  fixture.newSheet();
  fixture.renameSheet(1, "Vendor notes");
  fixture.setUserInput(1, 1, 1, "Fictional supporting information");
  fixture.setSelectedSheet(0);
  fixture.setSelectedCell(2, 3);
  fixture.evaluate();
}
// A column that takes one of a few values, as a real cost sheet has.
if (new URLSearchParams(location.search).has("rules")) {
  fixture.setUserInput(0, 1, 11, "Status");
  ["Approved", "On hold", "Approved"].forEach((status, i) =>
    fixture.setUserInput(0, i + 2, 11, status),
  );
  writeValidations(fixture, 0, [
    {
      top: 2,
      left: 11,
      bottom: 4,
      right: 11,
      rule: { kind: "list", options: ["Approved", "On hold", "Rejected"] },
    },
  ]);
  fixture.evaluate();
}
if (new URLSearchParams(location.search).has("dense")) {
  fixture.pauseEvaluation();
  for (let row = 2; row <= 1000; row++) {
    for (let column = 1; column <= 50; column++) {
      fixture.setUserInput(
        0,
        row,
        column,
        column === 1
          ? `PKG-${row}`
          : column === 2
            ? `Fictional work package ${row}`
            : column === 50
              ? `=C${row}*2`
              : String(row * 100 + column),
      );
    }
  }
  fixture.setUserInput(0, 1, 50, "Stress-test formula");
  fixture.resumeEvaluation();
  fixture.evaluate();
}
declare global {
  interface Window {
    __tendSheetFixture: Model;
  }
}
window.__tendSheetFixture = fixture;
function Harness() {
  const [editable, setEditable] = useState(true),
    [changes, setChanges] = useState(0),
    [editing, setEditing] = useState(false),
    [selection, setSelection] = useState<{
      sheet: string;
      range: string;
    } | null>(null),
    [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null),
    [shown, setShown] = useState(true),
    [sheetRequest, setSheetRequest] = useState<{
      index: number;
      nonce: number;
    }>(),
    [sheetActivations, setSheetActivations] = useState(0),
    [saves, setSaves] = useState(0);
  function saveFixture() {
    let bytes = "";
    for (const byte of fixture.toBytes()) bytes += String.fromCharCode(byte);
    sessionStorage.setItem("tend-sheet-test-bytes", btoa(bytes));
    setSaves((value) => value + 1);
  }
  return (
    <div
      style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        margin: 0,
        fontFamily: "Inter, system-ui, sans-serif",
        background: "#fff",
      }}
    >
      <header
        data-testid="sheet-fixture-status"
        data-draft={String(editing)}
        data-saves={saves}
        data-changes={changes}
        data-selection-sheet={selection?.sheet}
        data-selection-range={selection?.range}
        data-sheet-activations={sheetActivations}
        style={{
          height: 70,
          padding: "0 20px",
          display: "flex",
          gap: 12,
          alignItems: "center",
          borderBottom: "1px solid #e8e9ed",
          flexShrink: 0,
        }}
      >
        <strong style={{ fontSize: 16 }}>Meadow Court</strong>
        <span style={{ color: "#7c818b", fontSize: 12 }}>
          Fictional spreadsheet interaction fixture
        </span>
        <span style={{ marginLeft: "auto", fontSize: 12 }}>
          {changes} changes
        </span>
        <button onClick={() => setEditable(!editable)}>
          {editable ? "Switch to read-only" : "Allow editing"}
        </button>
        <button onClick={saveFixture}>Save fixture</button>
        {new URLSearchParams(location.search).has("portal") && (
          <button onClick={() => setShown(!shown)}>
            {shown ? "Hide spreadsheet" : "Show spreadsheet"}
          </button>
        )}
        {new URLSearchParams(location.search).has("sheet-requests") && (
          <>
            <button
              onClick={() =>
                setSheetRequest((previous) => ({
                  index: 1,
                  nonce: (previous?.nonce ?? 0) + 1,
                }))
              }
            >
              Request second worksheet
            </button>
            <button
              onClick={() =>
                setSheetRequest((previous) => ({
                  index: 0,
                  nonce: (previous?.nonce ?? 0) + 1,
                }))
              }
            >
              Request first worksheet
            </button>
            <button
              onClick={() =>
                setSheetRequest((previous) =>
                  previous
                    ? { ...previous, index: previous.index === 0 ? 1 : 0 }
                    : previous,
                )
              }
            >
              Replay request nonce
            </button>
            <button
              onClick={() =>
                setSheetRequest((previous) => ({
                  index: 999,
                  nonce: (previous?.nonce ?? 0) + 1,
                }))
              }
            >
              Request invalid worksheet
            </button>
          </>
        )}
      </header>
      {new URLSearchParams(location.search).has("portal") && (
        <div
          ref={setToolbarTarget}
          data-testid="sheet-toolbar-host"
          className="tend-sheet t-workbench-toolbar-host"
          style={{ height: "auto", minHeight: 0, flex: "none", zIndex: 30 }}
        />
      )}
      <div
        data-testid="sheet-fixture-container"
        style={
          new URLSearchParams(location.search).has("bounded")
            ? { height: 320, flex: "none", minHeight: 0 }
            : { flex: 1, minHeight: 0 }
        }
      >
        {shown && (
          <Spreadsheet
            model={fixture}
            canEdit={editable}
            toolbarTarget={toolbarTarget}
            onSelectionChange={setSelection}
            sheetRequest={sheetRequest}
            onSheetChange={() => setSheetActivations((value) => value + 1)}
            readOnlyReason="Review in progress. Stop Fin to make changes."
            presence={(() => {
              const params = new URLSearchParams(location.search);
              const raw = params.get("presence");
              if (!raw) return undefined;
              return raw.split(";").map((entry, index) => {
                const [agent, ...rest] = entry.split(":");
                return {
                  agent: agent === "reconcile" ? "reconcile" : "fin",
                  name: agent === "reconcile" ? "Rey" : "Fin",
                  verb: index % 2 ? "traced" : "read",
                  cells: rest.join(":").split(","),
                  at: new Date(Date.now() - index * 1000).toISOString(),
                  live: params.has("live"),
                } as const;
              });
            })()}
            protectedCells={
              new URLSearchParams(location.search).has("protected")
                ? {
                    "'Project costs'!D2":
                      "Source-driven value. Correct its record in Monthly review.",
                    "'Project costs'!E2":
                      "Source-driven value. Correct its record in Monthly review.",
                    "'Project costs'!F2":
                      "Source-driven value. Correct its record in Monthly review.",
                  }
                : undefined
            }
            onChange={() => setChanges((n) => n + 1)}
            onSaveRequest={saveFixture}
            onEditingChange={setEditing}
          />
        )}
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
