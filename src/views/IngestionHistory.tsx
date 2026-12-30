import { placed } from "../place";
import { Icon } from "../ui/Icon";
import type { IngestionReceipt } from "../types";

const when = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** Every file somebody carried in, and how it went. A file that did not make
 *  it matters more than ten that did, so it says why in the same place. */
export function IngestionHistory({
  receipts,
  onRefresh,
  live = false,
}: {
  receipts: IngestionReceipt[];
  onRefresh?: () => void;
  /** Whether anything is feeding this workbook on its own. What follows
   *  here is only the files someone carried in by hand, and saying so
   *  would be untrue once an account is connected above. */
  live?: boolean;
}) {
  return (
    <section className="tend-part" aria-label="Import history">
      <header className="tend-part-head">
        <div>
          <h2>Import history</h2>
          <p>
            Files brought in by hand, and how each one went.
            {live ? " What connected accounts bring is above." : ""}
          </p>
        </div>
        {onRefresh && (
          <button
            type="button"
            className="t-button t-button-ghost t-button-small"
            onClick={onRefresh}
          >
            <Icon name="again" size={14} />
            Refresh status
          </button>
        )}
      </header>
      <ul className="tend-rows">
        {!receipts.length && (
          <li>
            <p>Nothing has been brought in by hand yet.</p>
          </li>
        )}
        {receipts.map((receipt) => {
          const failed =
            receipt.status === "failed" || receipt.status === "interrupted";
          return (
            <li key={receipt.id}>
              <div className="tend-row">
                <span className="tend-row-mark" aria-hidden="true">
                  {receipt.status === "processing" ? (
                    <i className="t-now" />
                  ) : (
                    <Icon name={failed ? "trouble" : "done"} size={16} />
                  )}
                </span>
                <span className="tend-row-text">
                  <b>{receipt.name}</b>
                  <small>
                    {receipt.type === "records"
                      ? `Records for ${receipt.period}`
                      : "Workbook"}
                    ,{" "}
                    <time dateTime={receipt.startedAt}>
                      {when.format(new Date(receipt.startedAt))}
                    </time>
                    {receipt.appliedRevision != null
                      ? ` · Saved version ${receipt.appliedRevision}`
                      : ""}
                  </small>
                  {failed && (
                    <small className="is-wrong">
                      {receipt.error ?? "The import did not complete."} Check
                      the file before submitting a new attempt.
                    </small>
                  )}
                  {receipt.status === "processing" && (
                    <small>Not in the workbook yet.</small>
                  )}
                </span>
                <span className="tend-row-end">
                  <span className={`t-badge${failed ? " t-badge-danger" : ""}`}>
                    {receipt.status === "succeeded"
                      ? "Imported"
                      : receipt.status === "processing"
                        ? "Processing"
                        : receipt.status === "interrupted"
                          ? "Interrupted"
                          : "Failed"}
                  </span>
                  {receipt.originalId && (
                    <a
                      className="t-button t-button-ghost t-button-small"
                      href={placed(
                        `/api/originals/${encodeURIComponent(receipt.originalId)}`,
                      )}
                    >
                      Original file
                    </a>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
