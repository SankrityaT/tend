import { Check } from "lucide-react";

export const CELL_FORMATS = [
  { label: "Automatic", value: "general", preview: "1234.5" },
  { label: "Number", value: "#,##0.00", preview: "1,234.50" },
  { label: "Currency", value: '"$"#,##0.00', preview: "$1,234.50" },
  { label: "Whole number", value: "#,##0", preview: "1,235" },
  { label: "Percentage", value: "0.00%", preview: "12.50%" },
  { label: "Date", value: "mmm d, yyyy", preview: "Jan 1, 2026" },
  { label: "Plain text", value: "@", preview: "Abc" },
];

/** Number-format menu. The owner applies every change through IronCalc. */
export function CellFormatMenu({
  currentFormat,
  onApply,
}: {
  currentFormat: string;
  cellAddress: string;
  bold: boolean;
  italic: boolean;
  alignment?: string;
  onApply: (path: string, value: string) => void;
}) {
  return (
    <div
      className="tend-sheet-menu tend-sheet-format-menu"
      role="menu"
      aria-label="Number format"
    >
      <div className="tend-sheet-menu-heading">Format selected cells</div>
      {CELL_FORMATS.map((format) => (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={currentFormat === format.label}
          key={format.value}
          onClick={() => onApply("num_fmt", format.value)}
        >
          <span>{format.label}</span>
          <small>{format.preview}</small>
          {currentFormat === format.label ? (
            <Check size={13} />
          ) : (
            <span className="tend-sheet-check-space" />
          )}
        </button>
      ))}
    </div>
  );
}
