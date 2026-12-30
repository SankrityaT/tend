import type { ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";
import { AgentFace } from "../ui/AgentAvatar";
import { useAgents } from "../AgentsContext";

/**
 * An empty workbook, and the ways out of being empty: say what it is for,
 * start from one of these, bring the file you already use, or connect what
 * already keeps track of it.
 *
 * The same thing in two places. On Home it is the page, in the shape the
 * conversation will have once there is one; beside the sheet it is the
 * panel. A starter is shown before it is written, because nothing here goes
 * into a workbook that its owner has not seen.
 */
export type StartProps = {
  starters: { id: string; label: string; description: string }[];
  preview: {
    id: string;
    label: string;
    sheet: string;
    headers: string[];
    rows: string[][];
  } | null;
  onPreview: (id: string) => void;
  onWrite: () => void;
  onDismissPreview: () => void;
  onImport: () => void;
  /** For whoever may connect one. */
  onConnect?: () => void;
};

const DRAWN: Record<string, IconName> = {
  "project-costs": "folder",
  "rental-properties": "place",
  "product-margins": "tiles",
  "weekly-operations": "calendar",
};

export function StartWorkbook({
  starters,
  preview,
  onPreview,
  onWrite,
  onDismissPreview,
  onImport,
  onConnect,
  busy,
  composer,
}: StartProps & {
  busy: boolean;
  /** Where to say it, on the page. Beside the sheet it is docked below. */
  composer?: ReactNode;
}) {
  const agents = useAgents();
  const fin = agents.find((one) => one.id === "fin");
  const rey = agents.find((one) => one.id === "reconcile");
  return (
    <section
      className={composer ? "start is-page" : "start"}
      aria-label="Start this workbook"
    >
      {composer && (
        <div className="chat-hero" aria-hidden="true">
          <span className="chat-hero-back">
            <AgentFace def={rey} size={76} />
          </span>
          <span className="chat-hero-front">
            <AgentFace def={fin} size={96} />
          </span>
        </div>
      )}
      <header>
        <h2>What should this sheet keep track of?</h2>
        <p>
          Say it in a sentence, start from one of these, or bring the file you
          already use. Nothing is written until you say yes.
        </p>
      </header>
      {composer && <div className="start-composer">{composer}</div>}
      {preview ? (
        <div
          className="start-preview"
          role="group"
          aria-label={`Preview: ${preview.label}`}
        >
          <div className="start-preview-head">
            <strong>{preview.label}</strong>
            <span>
              A sheet called {preview.sheet}, with example values to replace
              with your own
            </span>
          </div>
          <div className="start-table">
            <table>
              <thead>
                <tr>
                  {preview.headers.map((header) => (
                    <th key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row, index) => (
                  <tr key={index}>
                    {preview.headers.map((_header, column) => (
                      <td key={column}>{row[column] ?? "…"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="start-actions">
            <button
              type="button"
              className="t-button t-button-primary"
              onClick={onWrite}
              disabled={busy}
            >
              Write to sheet
            </button>
            <button
              type="button"
              className="t-button t-button-ghost"
              onClick={onDismissPreview}
              disabled={busy}
            >
              Not now
            </button>
          </div>
        </div>
      ) : (
        <ul className="start-ways" aria-label="Starter structures">
          <li>
            <button type="button" onClick={onImport} disabled={busy}>
              <Icon name="upload" size={16} />
              <span>
                <strong>Bring a file</strong>
                <small>Excel, CSV or a bank statement. Yours is kept.</small>
              </span>
            </button>
          </li>
          {onConnect && (
            <li>
              <button type="button" onClick={onConnect} disabled={busy}>
                <Icon name="link" size={16} />
                <span>
                  <strong>Connect an account</strong>
                  <small>
                    Square, Stripe, QuickBooks or your bank. It fills in by
                    itself.
                  </small>
                </span>
              </button>
            </li>
          )}
          {starters.map((starter) => (
            <li key={starter.id}>
              <button
                type="button"
                onClick={() => onPreview(starter.id)}
                disabled={busy}
              >
                <Icon name={DRAWN[starter.id] ?? "sheet"} size={16} />
                <span>
                  <strong>{starter.label}</strong>
                  <small>{starter.description}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
