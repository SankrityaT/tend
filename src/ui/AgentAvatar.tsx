import type { CSSProperties } from "react";
import { AVATAR_COLORS } from "../../server/agent-defs";
import "./agent-avatar.css";

/**
 * Agent avatars: small paper things from a desk, drawn with a warm ink line
 * and a face in the middle. Fin is a spreadsheet cell with its fill handle,
 * Rey a torn receipt, Benji a hundred-dollar bill; an agent the owner
 * makes can be a sticky note, a
 * folder, a price tag or a stamp, in one of eight paper colours. The face
 * carries the state: blinking at rest, glancing at the work while busy,
 * looking up while waiting on you, happy when done.
 */
// Stored shape names stay stable; they draw the paper family below:
// blob is a stamp, pebble a sticky note, arch a folder, hex a price tag.
export type AvatarShape =
  "cell" | "receipt" | "blob" | "pebble" | "arch" | "hex" | "note";
export type AvatarState = "idle" | "working" | "waiting" | "done";
export type AgentKey = "fin" | "reconcile" | "team";

type Face = { x: number; y: number; gap: number };
const INK = "var(--t-agent-ink, #2b2724)";
const PAPER = "var(--t-surface, #fffefc)";

// Each object is drawn in a 32 by 32 box, turned a little as if set down
// on the desk; the face sits in its middle.
const BODIES: Record<AvatarShape, { body: string; face: Face; turn: number }> =
  {
    cell: {
      body: "M10 6h12a5 5 0 0 1 5 5v11a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5Z",
      face: { x: 16, y: 15, gap: 6 },
      turn: -5,
    },
    receipt: {
      body: "M12 4h8a5.5 5.5 0 0 1 5.5 5.5V27.5l-3.1-2.2-3.1 2.2-3.2-2.2-3.2 2.2-3.1-2.2-3.1 2.2V9.5A5.5 5.5 0 0 1 12 4Z",
      face: { x: 16, y: 13.5, gap: 5.6 },
      turn: 5,
    },
    blob: {
      body: "M7.5 5h17a1.5 1.5 0 0 1 1.5 1.5v19a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 6 25.5v-19A1.5 1.5 0 0 1 7.5 5Z",
      face: { x: 16, y: 15.5, gap: 6 },
      turn: 4,
    },
    pebble: {
      body: "M8 5.5h16a2.5 2.5 0 0 1 2.5 2.5v12.5l-6 6H8a2.5 2.5 0 0 1-2.5-2.5V8A2.5 2.5 0 0 1 8 5.5Z",
      face: { x: 15, y: 14.5, gap: 6 },
      turn: -4,
    },
    arch: {
      body: "M5.5 10a2.5 2.5 0 0 1 2.5-2.5h5.3l2.4 2.7H24a2.5 2.5 0 0 1 2.5 2.5v11.3a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5Z",
      face: { x: 16, y: 17.5, gap: 6 },
      turn: 3,
    },
    hex: {
      body: "M12 7h12.5a2.5 2.5 0 0 1 2.5 2.5v13a2.5 2.5 0 0 1-2.5 2.5H12l-6.2-7.9a1.8 1.8 0 0 1 0-2.2Z",
      face: { x: 18.6, y: 15.4, gap: 5.6 },
      turn: -8,
    },
    note: {
      body: "M5 8h22a2.2 2.2 0 0 1 2.2 2.2v11.6A2.2 2.2 0 0 1 27 24H5a2.2 2.2 0 0 1-2.2-2.2V10.2A2.2 2.2 0 0 1 5 8Z",
      face: { x: 16, y: 15, gap: 5.6 },
      turn: -7,
    },
  };

export const AGENT_LOOKS: Record<
  Exclude<AgentKey, "team">,
  { shape: AvatarShape; color: string }
> = {
  fin: { shape: "cell", color: "var(--t-agent-fin, #f2935f)" },
  reconcile: { shape: "receipt", color: "var(--t-agent-rey, #7eaaf5)" },
};

// A stable, small offset so a row of avatars never blinks in unison.
function delayFor(seed: string) {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return `${(Math.abs(hash) % 40) / 10}s`;
}

/** Ink-dot eyes with a glint, a small smile and a little blush. */
function FaceMarks({ face, state }: { face: Face; state: AvatarState }) {
  const half = face.gap / 2;
  const { x, y } = face;
  return (
    <g className="aa-look">
      {[-1, 1].map((side) => (
        <ellipse
          key={side}
          cx={x + side * (half + 2.1)}
          cy={y + 2.5}
          rx="1.5"
          ry="0.9"
          fill="#e5574c"
          opacity="0.3"
        />
      ))}
      <g className="aa-eyes">
        {[-half, half].map((dx) =>
          state === "done" ? (
            <path
              key={dx}
              d={`M${x + dx - 1.5} ${y + 0.7}q1.5-2.3 3 0`}
              fill="none"
              stroke={INK}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          ) : (
            <g key={dx}>
              <circle cx={x + dx} cy={y} r="1.75" fill={INK} />
              <circle cx={x + dx - 0.55} cy={y - 0.6} r="0.55" fill={PAPER} />
            </g>
          ),
        )}
      </g>
      <path
        d={`M${x - 1.4} ${y + 2.9}q1.4 ${state === "done" ? 1.9 : 1.2} 2.8 0`}
        fill="none"
        stroke={INK}
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </g>
  );
}

function Body({
  shape,
  color,
  state,
  handle,
}: {
  shape: AvatarShape;
  color: string;
  state: AvatarState;
  handle: boolean;
}) {
  const look = BODIES[shape] ?? BODIES.cell;
  return (
    <g className="aa-body">
      <g transform={`rotate(${look.turn} 16 16)`}>
        <path
          className="aa-shape"
          d={look.body}
          fill={color}
          stroke={INK}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {shape === "cell" && handle && (
          // The spreadsheet's fill handle, at the cell's bottom-right corner.
          <rect
            x="22.6"
            y="22.6"
            width="5.2"
            height="5.2"
            rx="1.2"
            fill={INK}
          />
        )}
        {shape === "receipt" && handle && (
          // Two printed lines, so the receipt reads as one.
          <path
            d="M12.2 20.2h7.6M12.2 22.6h5"
            stroke={INK}
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.4"
          />
        )}
        {shape === "pebble" && (
          // The sticky note's folded corner.
          <path
            d="M20.5 26.5v-3.5a2.5 2.5 0 0 1 2.5-2.5h3.5Z"
            fill="#1f1d1a"
            fillOpacity="0.14"
            stroke={INK}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        )}
        {shape === "note" && handle && (
          // The bill's printed frame and its corner seals.
          <g stroke={INK} fill="none" opacity="0.4">
            <rect
              x="5.2"
              y="10.2"
              width="21.6"
              height="11.6"
              rx="1.1"
              strokeWidth="0.9"
            />
            <circle cx="8" cy="13" r="1.1" strokeWidth="0.9" />
            <circle cx="24" cy="19" r="1.1" strokeWidth="0.9" />
          </g>
        )}
        {shape === "hex" && (
          // The price tag's hole.
          <circle
            cx="10.9"
            cy="16"
            r="1.6"
            fill={PAPER}
            stroke={INK}
            strokeWidth="1.4"
          />
        )}
        {shape === "blob" && (
          // The stamp's perforated edge: the paper shows through the line.
          <path
            d={look.body}
            fill="none"
            stroke={PAPER}
            strokeWidth="1.9"
            strokeDasharray="1.3 2.1"
          />
        )}
        <FaceMarks face={look.face} state={state} />
      </g>
    </g>
  );
}

export function Avatar({
  shape,
  color,
  size = 20,
  state = "idle",
  label,
  seed = shape,
  className = "",
}: {
  shape: AvatarShape;
  color: string;
  size?: number;
  state?: AvatarState;
  /** Name for assistive technology; decorative when omitted. */
  label?: string;
  seed?: string;
  className?: string;
}) {
  return (
    <svg
      className={`agent-avatar is-${state} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ "--aa-delay": delayFor(seed) } as CSSProperties}
    >
      <Body shape={shape} color={color} state={state} handle={size >= 22} />
    </svg>
  );
}

type Look = { shape: AvatarShape; color: string };

/** Two agents sharing one frame: the first a step behind the second. */
function Pair({
  back,
  front,
  size,
  state,
  label,
  className,
}: {
  back: Look;
  front: Look;
  size: number;
  state: AvatarState;
  label?: string;
  className: string;
}) {
  return (
    <svg
      className={`agent-avatar is-team is-${state} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ "--aa-delay": delayFor("team") } as CSSProperties}
    >
      <g transform="translate(-2.5 -0.5) scale(0.72)">
        <Body
          shape={back.shape}
          color={back.color}
          state={state}
          handle={false}
        />
      </g>
      <g transform="translate(10 9.5) scale(0.72)">
        <Body
          shape={front.shape}
          color={front.color}
          state={state}
          handle={false}
        />
      </g>
    </svg>
  );
}

type Defined = {
  id: string;
  avatar: { shape: AvatarShape; color: keyof typeof AVATAR_COLORS };
};
const lookOf = (def: Defined): Look => ({
  shape: def.avatar.shape,
  color: AVATAR_COLORS[def.avatar.color] ?? AVATAR_COLORS.orange,
});

/** Any agent from its record, or a pair for Together. */
export function AgentFace({
  def,
  pair,
  size = 20,
  state = "idle",
  label,
  className = "",
}: {
  def?: Defined;
  pair?: [Defined, Defined];
  size?: number;
  state?: AvatarState;
  label?: string;
  className?: string;
}) {
  if (pair)
    return (
      <Pair
        back={lookOf(pair[0])}
        front={lookOf(pair[1])}
        size={size}
        state={state}
        label={label}
        className={className}
      />
    );
  if (!def) return null;
  return (
    <Avatar
      {...lookOf(def)}
      size={size}
      state={state}
      label={label}
      seed={def.id}
      className={className}
    />
  );
}

/** Fin, Rey, or the two of them together, as shipped. */
export function AgentAvatar({
  agent,
  size = 20,
  state = "idle",
  label,
  className = "",
}: {
  agent: AgentKey;
  size?: number;
  state?: AvatarState;
  label?: string;
  className?: string;
}) {
  if (agent !== "team")
    return (
      <Avatar
        {...AGENT_LOOKS[agent]}
        size={size}
        state={state}
        label={label}
        seed={agent}
        className={className}
      />
    );
  // Together: Rey a step behind, Fin in front, sharing one frame.
  return (
    <svg
      className={`agent-avatar is-team is-${state} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ "--aa-delay": delayFor("team") } as CSSProperties}
    >
      <g transform="translate(-2.5 -0.5) scale(0.72)">
        <Body
          shape={AGENT_LOOKS.reconcile.shape}
          color={AGENT_LOOKS.reconcile.color}
          state={state}
          handle={false}
        />
      </g>
      <g transform="translate(10 9.5) scale(0.72)">
        <Body
          shape={AGENT_LOOKS.fin.shape}
          color={AGENT_LOOKS.fin.color}
          state={state}
          handle={false}
        />
      </g>
    </svg>
  );
}
