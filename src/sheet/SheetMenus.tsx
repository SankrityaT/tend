import { Menu, type MenuItem } from "../ui/Menu";
import { PAINT } from "./CellLookMenu";

/**
 * File, Edit, View, Insert, Format, Data: where they are in every other
 * spreadsheet, holding what they hold there. Everybody's hands already know
 * this row, so there is nothing clever about it.
 */
export type SheetMenu = { name: string; items: MenuItem[] };

export function MenuBar({ menus }: { menus: SheetMenu[] }) {
  return (
    <div className="tend-sheet-menubar" role="group" aria-label="Sheet menus">
      {menus
        .filter((menu) => menu.items.length)
        .map((menu) => (
          <Menu
            key={menu.name}
            label={menu.name}
            align="start"
            className="tend-sheet-menubar-one"
            trigger={menu.name}
            items={menu.items}
          />
        ))}
    </div>
  );
}

/** The colours of the text or of the cell behind it. They are the ones the
 *  agents use, so a sheet marked by either looks like one workbook. */
export function ColourMenu({
  of,
  onApply,
}: {
  of: "text" | "fill";
  onApply: (path: string, value: string) => void;
}) {
  const text = of === "text";
  return (
    <div
      className="tend-sheet-menu tend-sheet-look-menu"
      role="menu"
      aria-label={text ? "Text colour" : "Fill colour"}
    >
      <div className="tend-sheet-swatches">
        {Object.entries(PAINT).map(([name, paint]) => (
          <button
            type="button"
            role="menuitem"
            key={name}
            aria-label={`${paint.label} ${text ? "text" : "background"}`}
            title={paint.label}
            style={text ? { color: paint.font } : { background: paint.fill }}
            onClick={() =>
              onApply(
                text ? "font.color" : "fill.color",
                text ? paint.font : paint.fill,
              )
            }
          >
            {text ? "A" : ""}
          </button>
        ))}
        <button
          type="button"
          role="menuitem"
          className={
            text ? "tend-sheet-swatch-plain" : "tend-sheet-swatch-none"
          }
          aria-label={text ? "Ordinary text" : "No background"}
          title={text ? "Ordinary text" : "No background"}
          onClick={() =>
            onApply(
              text ? "font.color" : "fill.color",
              text ? "#000000" : "#FFFFFF",
            )
          }
        >
          {text ? "A" : ""}
        </button>
      </div>
    </div>
  );
}

/** One more or one fewer figure after the point, of whatever format it has. */
export function decimals(format: string, by: 1 | -1): string {
  const base = !format || format.toLowerCase() === "general" ? "#,##0" : format;
  if (!/0/.test(base)) return base;
  return base
    .split(";")
    .map((part) => {
      const point = /0\.(0+)/.exec(part);
      if (point) {
        const n = point[1].length + by;
        return part.replace(point[0], n > 0 ? `0.${"0".repeat(n)}` : "0");
      }
      // The last whole-number place, and not a nought in quotes.
      return by > 0 ? part.replace(/0(?!.*0)/, "0.0") : part;
    })
    .join(";");
}
