import { Component, type ReactNode } from "react";
import { FileWarning, RotateCcw } from "lucide-react";

/** Keep a calculation-display failure inside the sheet, not the whole workspace. */
export class SheetBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="tend-sheet tend-sheet-display-error" role="alert">
        <FileWarning size={26} strokeWidth={1.5} />
        <h3>The sheet couldn’t be displayed.</h3>
        <p>
          The rest of your workspace is still available. This display error has
          not replaced your saved workbook.
        </p>
        <button type="button" onClick={() => this.setState({ failed: false })}>
          <RotateCcw size={14} />
          Retry display
        </button>
        <small>
          If it happens again, reload the page. Your saved workbook is safe.
        </small>
      </div>
    );
  }
}
