import { AgentAvatar } from "../ui/AgentAvatar";

/**
 * The quiet half of the sign-in page: a slice of the fictional Alder Court
 * sample with Fin's check beside it, drawn the way the real grid draws agent
 * presence. Decorative, so it is hidden from assistive technology; the
 * caption says it is an illustration with fictional numbers.
 */
const ROWS: [string, string, string][] = [
  ["Site works", "150,000", "30,000"],
  ["Structure", "450,000", "20,000"],
  ["Services", "150,000", "10,000"],
];

export function AuthShowcase() {
  return (
    <aside className="tend-sign-showcase" aria-hidden="true">
      <div className="tend-sign-showcase-copy">
        <div className="tend-sign-team">
          <AgentAvatar agent="fin" size={44} />
          <AgentAvatar agent="reconcile" size={38} />
        </div>
        <p className="tend-sign-showcase-title">
          Your spreadsheet, with a team that checks it.
        </p>
        <p className="tend-sign-showcase-lede">
          Fin checks the numbers. Rey matches them to your files. You approve
          every change.
        </p>
      </div>

      <div className="tend-sign-stage">
        <div className="tend-sign-sheet">
          <div className="tend-sign-sheet-bar">
            <span className="tend-sign-sheet-name">Alder Court</span>
            <span className="tend-sign-sheet-tab">Budget</span>
          </div>
          <div className="tend-sign-grid" role="presentation">
            <span className="tend-sign-grid-corner" />
            <span className="tend-sign-grid-col">A</span>
            <span className="tend-sign-grid-col">B</span>
            <span className="tend-sign-grid-col">C</span>

            <span className="tend-sign-grid-row">1</span>
            <span className="tend-sign-cell tend-sign-cell-head">
              Cost line
            </span>
            <span className="tend-sign-cell tend-sign-cell-head tend-sign-num">
              Budget
            </span>
            <span className="tend-sign-cell tend-sign-cell-head tend-sign-num">
              Remaining
            </span>

            {ROWS.map(([line, budget, remaining], index) => (
              <Row
                key={line}
                n={index + 2}
                line={line}
                budget={budget}
                remaining={remaining}
                watched={index === 2}
              />
            ))}

            <span className="tend-sign-grid-row">5</span>
            <span className="tend-sign-cell tend-sign-cell-total">Total</span>
            <span className="tend-sign-cell tend-sign-cell-total tend-sign-num">
              750,000
            </span>
            <span className="tend-sign-cell tend-sign-cell-total tend-sign-num">
              60,000
            </span>

            {[6, 7].map((n) => (
              <Blank key={n} n={n} />
            ))}
          </div>
        </div>

        <div className="tend-sign-note">
          <div className="tend-sign-note-head">
            <span className="tend-sign-note-avatar">
              <AgentAvatar agent="fin" size={24} state="done" />
            </span>
            <span className="tend-sign-note-name">Fin</span>
            <span className="tend-sign-note-meta">checked 12 cells</span>
          </div>
          <p>
            Totals match the budget. Services is down to $10,000, so I'll flag
            any invoice that would take it past zero.
          </p>
          <div className="tend-sign-note-actions">
            <span className="tend-sign-chip tend-sign-chip-strong">
              Keep watching
            </span>
            <span className="tend-sign-chip">Show the cells</span>
          </div>
        </div>
      </div>

      <p className="tend-sign-showcase-caption">
        A picture of it, with made-up numbers
      </p>
    </aside>
  );
}

function Row({
  n,
  line,
  budget,
  remaining,
  watched,
}: {
  n: number;
  line: string;
  budget: string;
  remaining: string;
  watched: boolean;
}) {
  return (
    <>
      <span className="tend-sign-grid-row">{n}</span>
      <span className="tend-sign-cell">{line}</span>
      <span className="tend-sign-cell tend-sign-num">{budget}</span>
      <span
        className={
          "tend-sign-cell tend-sign-num" + (watched ? " tend-sign-watched" : "")
        }
      >
        {remaining}
        {watched && <span className="tend-sign-presence">Fin</span>}
      </span>
    </>
  );
}

function Blank({ n }: { n: number }) {
  return (
    <>
      <span className="tend-sign-grid-row tend-sign-grid-row-blank">{n}</span>
      <span className="tend-sign-cell tend-sign-cell-blank" />
      <span className="tend-sign-cell tend-sign-cell-blank" />
      <span className="tend-sign-cell tend-sign-cell-blank" />
    </>
  );
}
