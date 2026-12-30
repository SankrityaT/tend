import type { CSSProperties } from "react";
import { TAG_COLORS } from "../../server/agent-defs";
import "./person-face.css";

const COLORS = Object.values(TAG_COLORS);
/** The same person is the same colour wherever they are drawn. By name,
 *  because the record of what somebody did keeps nothing else to show. */
export function colorOf(name: string) {
  let sum = 0;
  for (const ch of name) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[sum % COLORS.length];
}
export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter((_, i, all) => !i || i === all.length - 1)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase() || "?";

/** A person, as an agent has a face. Round, where an agent is a thing off a
 *  desk, so the two are told apart before either is read. */
export function PersonFace({
  name,
  size = 28,
}: {
  name: string;
  size?: number;
}) {
  return (
    <span
      className="person-face"
      style={
        { "--face": colorOf(name), "--size": `${size}px` } as CSSProperties
      }
      aria-hidden="true"
    >
      {size < 26 ? Array.from(initialsOf(name))[0] : initialsOf(name)}
    </span>
  );
}
