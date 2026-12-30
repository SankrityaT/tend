import { useState } from "react";
import { CAME_ALONG, leftBehind } from "../../server/came-along";
import { Modal } from "../Modal";

/** More than this and somebody is looking for one in particular. */
const MANY = 8;
/** A workbook can have thousands of the same trouble. Nobody reads them all. */
const AT_ONCE = 100;

/**
 * What a workbook brought in from Excel did not keep, in a sentence each.
 * It is told when the file arrives and stays in the workbook's own menu,
 * because the day it matters is usually a later one.
 */
export function CompatibilityNotes({
  source,
  notes,
  onClose,
}: {
  source: string;
  notes: string[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const left = leftBehind(notes);
  const shown = left.filter((note) =>
    note.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Modal title="What came along from Excel" onClose={onClose}>
      <p>
        {source} is kept exactly as you brought it, and can be downloaded again
        in Accounts &amp; files.
      </p>
      {left.length > MANY && (
        <label>
          Find one
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="A sheet, a cell or a word"
          />
        </label>
      )}
      {left.length > 0 && (
        <ul className="t-compatibility-list">
          {shown.slice(0, AT_ONCE).map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
      {shown.length > AT_ONCE && (
        <p>
          And {(shown.length - AT_ONCE).toLocaleString()} more. Search to find
          one.
        </p>
      )}
      {left.length > 0 && !shown.length && <p>Nothing here says that.</p>}
      <p className="tend-quiet">
        {left.length ? CAME_ALONG : `Nothing was left behind. ${CAME_ALONG}`}
      </p>
    </Modal>
  );
}
