import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { SessionGate } from "./SessionGate";
import "./app/globals.css";
import "./style.css";
const Workspace = lazy(() => import("./Workspace"));
createRoot(document.getElementById("root")!).render(
  <SessionGate>
    <Suspense
      fallback={
        <main className="loading">
          <h1>Tend</h1>
          <p>Opening the spreadsheet workspace…</p>
        </main>
      }
    >
      <Workspace />
    </Suspense>
  </SessionGate>,
);
