import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { IconButton } from "./ui/Button";
import { giveBackFocus } from "./ui/focus";
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    close = useRef(onClose),
    id = useId();
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement;
    dialog.showModal();
    // Where there is something to write, writing can start; anywhere else the
    // dialog itself is what has been opened, and not the button that shuts it.
    // On a phone the keyboard would cover what the dialog says.
    const field = window.matchMedia("(pointer: fine)").matches
      ? dialog.querySelector<HTMLElement>(
          ".t-dialog-body :is(input:not([type='file'], [type='checkbox'], [type='radio'], [type='hidden']), textarea):not(:disabled, [readonly])",
        )
      : null;
    (field ?? dialog).focus();
    return () => {
      dialog.close();
      giveBackFocus(previous);
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      tabIndex={-1}
      className={"t-dialog modal " + (wide ? "t-dialog-wide" : "")}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (busy) return;
        close.current();
      }}
      onClick={(e) => {
        if (busy) return;
        if (e.target === e.currentTarget) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close.current();
        }
      }}
    >
      <header className="t-dialog-header modal-header">
        <h2 id={id}>{title}</h2>
        <IconButton label={"Close " + title} onClick={onClose} disabled={busy}>
          <X size={17} />
        </IconButton>
      </header>
      <div className="t-dialog-body">{children}</div>
    </dialog>,
    document.body,
  );
}
