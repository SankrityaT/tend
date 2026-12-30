import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import type { Here, OthersSource } from "../live";
import type { FromOthers, Landed } from "../useLiveBook";
import { cellLabel } from "./grid-core";
import { colorOf, initialsOf } from "../ui/PersonFace";
import { boxIn, strips, type Box, type SheetPlan } from "./others-plan";
import "./others.css";

/**
 * Everybody else's selection, over the cells and under one's own.
 *
 * It listens for itself, so that somebody moving about draws a few boxes
 * again and not the whole grid.
 */
export function Others({
  source,
  book,
  sheet,
  head,
  plan,
}: {
  source: OthersSource;
  book: string;
  sheet: string;
  /** The frozen rows, or everything under them. */
  head: boolean;
  plan: SheetPlan;
}) {
  const here = useSyncExternalStore(
    source.subscribe,
    source.others,
    source.others,
  ).filter((one) => one.at?.book === book && one.at.sheet === sheet);
  if (!here.length) return null;
  return [false, true].map((frozen) => (
    <div
      key={String(frozen)}
      className={`others${frozen ? " is-frozen" : ""}`}
      aria-hidden="true"
    >
      {here.map((one, i) => (
        <Selection
          key={one.id}
          one={one}
          box={boxIn(plan, one.at!.range, { head, frozen })}
          nth={
            here.slice(0, i).filter((other) => startOf(other) === startOf(one))
              .length
          }
        />
      ))}
    </div>
  ));
}
/** Long enough to see where it is and read whose it is. */
const SEEN = 3600,
  MOST_BOXES = 24;
const sizeOf = (one: Landed["areas"][number]) =>
  (one.bottom - one.top + 1) * (one.right - one.left + 1);
/**
 * Cells that were just written by nobody who can be seen writing: a payment
 * that came in, or an agent's work somebody said yes to. For a moment they
 * say so, and then they are cells like any other.
 */
export function JustLanded({
  source,
  sheet,
  head,
  plan,
}: {
  source: FromOthers;
  /** Which sheet, counted from the first. */
  sheet: number;
  head: boolean;
  plan: SheetPlan;
}) {
  const [landed, setLanded] = useState<Landed[]>([]);
  useEffect(() => {
    const going = new Set<ReturnType<typeof setTimeout>>();
    const off = source.subscribe((shifts, one) => {
      // Those that are still up are not where they were any more.
      if (shifts.length) setLanded([]);
      if (!one) return;
      setLanded((now) => [...now.slice(-3), one]);
      const timer = setTimeout(() => {
        going.delete(timer);
        setLanded((now) => now.filter((other) => other.id !== one.id));
      }, SEEN);
      going.add(timer);
    });
    return () => {
      off();
      going.forEach(clearTimeout);
    };
  }, [source]);
  const here = landed
    .map((one) => ({
      ...one,
      // The largest first, because that is where the name goes.
      areas: strips(one.areas.filter((area) => area.sheet === sheet))
        .sort((a, b) => sizeOf(b) - sizeOf(a))
        .slice(0, MOST_BOXES),
    }))
    .filter((one) => one.areas.length);
  if (!here.length) return null;
  return [false, true].map((frozen) => (
    <div
      key={String(frozen)}
      className={`others${frozen ? " is-frozen" : ""}`}
      aria-hidden="true"
    >
      {here.flatMap((one) =>
        one.areas.map((area, i) => {
          const box = boxIn(
            plan,
            `${cellLabel({ row: area.top, column: area.left })}:${cellLabel({ row: area.bottom, column: area.right })}`,
            { head, frozen },
          );
          return (
            box && (
              <div
                key={`${one.id} ${i}`}
                className="landed-box"
                data-landed={one.name}
                style={
                  {
                    "--nth": 0,
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  } as CSSProperties
                }
              >
                {!i && box.named && (
                  <span
                    className={`others-name is-typing${box.below ? " is-below" : ""}`}
                  >
                    <b>{one.name}</b>
                  </span>
                )}
              </div>
            )
          );
        }),
      )}
    </div>
  ));
}
const startOf = (one: Here) => one.at!.range.split(":")[0];

function Selection({
  one,
  box,
  nth,
}: {
  one: Here;
  box: Box | null;
  /** How many are on the same cell before them. */
  nth: number;
}) {
  if (!box) return null;
  const { edges } = box,
    at = one.at!;
  return (
    <div
      className="others-box"
      data-person={one.name}
      style={
        {
          "--other": colorOf(one.name),
          "--nth": nth,
          left: box.x,
          top: box.y,
          width: box.width,
          height: box.height,
          borderWidth: (["top", "right", "bottom", "left"] as const)
            .map((side) => (edges[side] ? "2px" : "0"))
            .join(" "),
        } as CSSProperties
      }
    >
      {box.named && (
        // A new one each time they move, so the name shows again.
        <span
          key={`${at.range} ${at.typing}`}
          className={`others-name${box.below ? " is-below" : ""}${at.typing ? " is-typing" : ""}`}
        >
          <i>{Array.from(initialsOf(one.name))[0]}</i>
          <b>
            {one.name}
            {at.typing && " is typing"}
          </b>
        </span>
      )}
    </div>
  );
}
