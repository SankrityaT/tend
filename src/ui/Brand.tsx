export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path d="M6 5h7v7H6z" fill="currentColor" opacity=".22" />
      <path d="M13 12h6v7h-6z" fill="currentColor" opacity=".55" />
      <path d="M6 12h7v7H9a3 3 0 0 1-3-3v-4Z" fill="currentColor" />
      <path
        d="M13 5h3a3 3 0 0 1 3 3v4h-6V5Z"
        fill="currentColor"
        opacity=".8"
      />
    </svg>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="t-brand">
      <BrandMark />
      {!compact && <span>Tend</span>}
    </span>
  );
}
