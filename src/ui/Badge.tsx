import type { ReactNode } from "react";
export function Badge({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger";
  dot?: boolean;
}) {
  return (
    <span className={`t-badge t-badge-${tone}`}>
      {dot && <i />}
      {children}
    </span>
  );
}
