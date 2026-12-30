import type { Exception } from "../../server/domain";
import { month } from "../api";
import type { WorkspaceData } from "../types";
import { RecordDetails, type ReviewRow } from "../views/RecordDetails";
import { Drawer } from "./Drawer";

/** The selected source variant stays beside its workbook, not a detached
 * calculation. A new workspace revision invalidates this selection in root. */
export function WorkbookRecordPreview({
  data,
  row,
  busy,
  onClose,
  onInspect,
  onEdit,
  onConfirmMapping,
}: {
  data: WorkspaceData;
  row: ReviewRow;
  busy: boolean;
  onClose: () => void;
  onInspect: (address: string) => void;
  onEdit: (exception: Exception) => void;
  onConfirmMapping: (exception: Exception) => void;
}) {
  const previousRecord = data.records.find(
    (r) =>
      r.id === row.record.id &&
      r.project === row.record.project &&
      (r.revision !== row.record.revision || row.category !== "ready"),
  );
  return (
    <Drawer label={`Review ${row.record.id}`} onClose={onClose}>
      <div className="tend-review t-workbook-record-preview">
        <div className="t-record-preview-context">
          <span>
            {month(data.period)} <i>·</i> Draft version {data.revision}
          </span>
          <small>
            Accountable:{" "}
            {data.rules.confirmed ? data.rules.owner : "Not yet confirmed"}
          </small>
        </div>
        <RecordDetails
          row={row}
          previousRecord={previousRecord}
          busy={busy}
          readOnly={false}
          fictional={data.fictional !== false}
          onClose={onClose}
          onInspect={onInspect}
          onEdit={onEdit}
          onConfirmMapping={onConfirmMapping}
        />
      </div>
    </Drawer>
  );
}
