import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { giveBackFocus } from "./focus";
export function Drawer({
  label,
  side = "right",
  children,
  onClose,
}: {
  label: string;
  side?: "left" | "right";
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!,
      previous = document.activeElement as HTMLElement;
    dialog.showModal();
    return () => {
      dialog.close();
      giveBackFocus(previous);
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className={"t-drawer t-drawer-" + side}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close.current();
        }
      }}
    >
      {children}
    </dialog>,
    document.body,
  );
}
