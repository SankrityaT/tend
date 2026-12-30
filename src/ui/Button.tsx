import { forwardRef, type ButtonHTMLAttributes } from "react";
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "small" | "medium";
  loading?: boolean;
};
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "medium",
      loading = false,
      className = "",
      children,
      disabled,
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type="button"
        {...props}
        disabled={disabled || loading}
        className={`t-button t-button-${variant} t-button-${size} ${className}`}
      >
        {loading && <i className="t-now" aria-hidden="true" />}
        {children}
      </button>
    );
  },
);
export function IconButton({
  label,
  children,
  ...props
}: ButtonProps & { label: string }) {
  return (
    <Button
      {...props}
      variant={props.variant ?? "ghost"}
      className={`t-icon-button ${props.className ?? ""}`}
      aria-label={label}
      title={label}
    >
      {children}
    </Button>
  );
}
