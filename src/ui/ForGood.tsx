import { Button } from "@/components/buttons/button";
import { Modal } from "../Modal";

/**
 * Asked before something goes for good.
 *
 * Nearly everything here can be taken back, so it is done at once and undone
 * if it was wrong. This is for what cannot be, and the button has to be held:
 * a dialog that is answered with a press is answered without being read.
 */
export function ForGood({
  what,
  says,
  onDelete,
  onClose,
}: {
  /** The thing itself, by its name. */
  what: string;
  /** What goes with it, and what stays. */
  says: string;
  /** Resolves false when it was refused. */
  onDelete: () => Promise<boolean>;
  onClose: () => void;
}) {
  return (
    <Modal title={`Delete ${what} for good?`} onClose={onClose}>
      <p>{says}</p>
      <div className="t-dialog-actions">
        <Button kind="plain" onPress={onClose}>
          Keep it
        </Button>
        <Button
          kind="main"
          icon="bin"
          hold
          says={{
            busy: "Deleting",
            done: "Deleted",
            hint: "Keep holding to delete",
          }}
          onPress={async () => {
            // Refused or done, there is nothing left to hold here: why it
            // was refused is said on the page behind.
            await onDelete();
            onClose();
          }}
        >
          Hold to delete
        </Button>
      </div>
    </Modal>
  );
}
