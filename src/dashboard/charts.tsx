import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { DashboardChart } from "../../server/dashboard-spec";
import { formatter, type ChartData } from "./data";
import { scaleOf, sizesOf } from "./scale";

/**
 * Charts with depth and a closer look. Columns stand as blocks with a lit top
 * and a shaded side, the donut is a ring set on the page at an angle, lines
 * glow over a soft fill. Pointing at any of them (or tabbing to it, or
 * tapping) lifts what is under the pointer, dims the rest and shows its
 * figures. All SVG and HTML, drawn from live cells at the pixel size shown.
 */
type Props = {
  chart: DashboardChart;
  data: ChartData;
  colors: string[];
  deep: string;
};

const mix = (a: string, b: string, t: number) => {
  const p = (h: string) =>
    [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** "2026-03" reads as "Mar 26"; anything else as it is. */
export const nice = (label: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(label);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1].slice(2)}` : label;
};
const clip = (text: string, n: number) =>
  text.length > n ? `${text.slice(0, n - 1)}…` : text;
const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);

/** Drawn at the pixel width it is shown at, so text is always its true size:
 *  a phone gets a narrower drawing, not a shrunken one. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth) || fallback);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}
const frame = (chart: DashboardChart, width: number) => ({
  W: Math.max(260, width),
  H: chart.width === "full" && width > 720 ? 320 : width < 420 ? 240 : 280,
});

function describe(chart: DashboardChart, data: ChartData) {
  const f = formatter(chart);
  return `${chart.title}. ${data.labels
    .slice(0, 12)
    .map(
      (label, i) =>
        `${nice(label)}: ${data.series.map((s) => f.full(s.values[i] ?? 0)).join(", ")}`,
    )
    .join("; ")}`;
}

/** The figures under the pointer, beside it. */
function Tip({
  x,
  y,
  title,
  rows,
  below = false,
}: {
  x: number;
  y: number;
  title: string;
  rows: { color?: string; name: string; value: string; strong?: boolean }[];
  below?: boolean;
}) {
  return (
    <div
      className={`dash-tip${below ? " is-below" : ""}`}
      style={{ left: x, top: y }}
      role="presentation"
    >
      <strong>{title}</strong>
      {rows.map((row, i) => (
        <span key={i} className={row.strong ? "is-strong" : undefined}>
          {row.color ? (
            <i style={{ background: row.color }} />
          ) : (
            <i className="is-blank" />
          )}
          <em>{row.name}</em>
          <b>{row.value}</b>
        </span>
      ))}
    </div>
  );
}

/** Names and colours of several series. */
function Legend({ names, colors }: { names: string[]; colors: string[] }) {
  if (names.length < 2) return null;
  return (
    <ul className="dash-series-legend">
      {names.map((name, j) => (
        <li key={name}>
          <i style={{ background: colors[j % colors.length] }} />
          {nice(name)}
        </li>
      ))}
    </ul>
  );
}

/** The one to call out, if the design names one: the rest step back. */
const tone = (
  chart: DashboardChart,
  label: string,
  color: string,
  single: boolean,
) =>
  single &&
  chart.highlight &&
  chart.highlight.toLowerCase() !== label.toLowerCase()
    ? mix(color, "#ffffff", 0.45)
    : color;

export function Kpi({ chart, data, colors }: Props) {
  const f = formatter(chart);
  const values = data.series[0]?.values ?? [];
  const total = sum(values);
  const compare = data.series[1] ? sum(data.series[1].values) : undefined;
  const change =
    compare !== undefined && compare !== 0
      ? (total - compare) / Math.abs(compare)
      : null;
  const id = useId().replace(/:/g, "");
  const spark = values.length > 2 ? values : null;
  const max = spark ? spark.reduce((a, b) => (b > a ? b : a)) : 0,
    min = spark ? spark.reduce((a, b) => (b < a ? b : a)) : 0;
  const points = spark?.map(
    (v, i) =>
      [
        (i / (spark.length - 1)) * 100,
        28 - ((v - min) / (max - min || 1)) * 24,
      ] as const,
  );
  return (
    <div className="dash-kpi">
      <strong className="dash-kpi-value">{f.full(total)}</strong>
      {change !== null && (
        <span
          className={`dash-kpi-change ${change >= 0 ? "is-up" : "is-down"}`}
        >
          {change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(1)}%
          {data.series[1]?.name ? ` vs ${data.series[1].name}` : ""}
        </span>
      )}
      {points && (
        <svg
          className="dash-spark"
          viewBox="0 0 100 32"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`k${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={colors[0]} stopOpacity="0.28" />
              <stop offset="1" stopColor={colors[0]} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d={`M${points.map((p) => p.join(" ")).join(" L")} L100 32 L0 32Z`}
            fill={`url(#k${id})`}
          />
          <path
            d={`M${points.map((p) => p.join(" ")).join(" L")}`}
            fill="none"
            stroke={colors[0]}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}

/** A figure with what makes it up, largest first, each with its share. */
export function Ranked({ chart, data, colors }: Props) {
  const f = formatter(chart);
  const values = data.series[0]?.values ?? [];
  const total = sum(values);
  const sizes = sizesOf(values);
  const rows = data.labels
    .map((label, i) => ({ label, value: values[i] ?? 0, size: sizes[i] ?? 0 }))
    .sort((a, b) => b.size - a.size || b.value - a.value)
    .slice(0, 6);
  const top = rows[0]?.size || 1;
  return (
    <div className="dash-ranked">
      <strong className="dash-kpi-value">{f.full(total)}</strong>
      <ol aria-label={`${chart.title}, largest first`}>
        {rows.map((row, i) => (
          <li
            key={row.label}
            className={
              chart.highlight
                ? chart.highlight.toLowerCase() === row.label.toLowerCase()
                  ? "is-highlight"
                  : undefined
                : i === 0
                  ? "is-highlight"
                  : undefined
            }
          >
            <span className="dash-ranked-name">{nice(row.label)}</span>
            <span className="dash-ranked-value">{f.full(row.value)}</span>
            <span className="dash-ranked-bar" aria-hidden="true">
              <span
                style={
                  {
                    width: `${(row.size / top) * 100}%`,
                    background: `linear-gradient(90deg, ${mix(colors[0], "#ffffff", 0.3)}, ${colors[0]})`,
                    animationDelay: `${i * 60}ms`,
                  } as CSSProperties
                }
              />
            </span>
            <span className="dash-ranked-share">
              {total ? `${((row.value / total) * 100).toFixed(0)}%` : ""}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A share on a dial: the called-out part of the whole, or the first series
 *  against the second (collected against billed). */
export function Gauge({ chart, data, colors }: Props) {
  const f = formatter(chart);
  const id = useId().replace(/:/g, "");
  const first = data.series[0]?.values ?? [];
  const part =
    data.series.length > 1
      ? sum(first)
      : chart.highlight
        ? (first[
            data.labels.findIndex(
              (l) => l.toLowerCase() === chart.highlight!.toLowerCase(),
            )
          ] ?? 0)
        : (first[0] ?? 0);
  const whole =
    data.series.length > 1 ? sum(data.series[1].values) : sum(first);
  const share = whole ? Math.max(0, Math.min(1, part / whole)) : 0;
  const label =
    data.series.length > 1
      ? `${data.series[0].name} of ${data.series[1].name}`
      : chart.title;
  const R = 84,
    cx = 110,
    cy = 104,
    sweep = (240 * Math.PI) / 180,
    start = Math.PI / 2 + (Math.PI * 2 - sweep) / 2;
  const at = (t: number, r = R) => [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  const arc = (to: number) => {
    const [x1, y1] = at(start),
      [x2, y2] = at(start + to);
    return `M${x1} ${y1} A${R} ${R} 0 ${to > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
  };
  return (
    <div
      className="dash-gauge"
      role="img"
      aria-label={`${chart.title}: ${(share * 100).toFixed(1)}%, ${label}`}
    >
      <svg viewBox="0 0 220 190" aria-hidden="true">
        <defs>
          <linearGradient id={`gg${id}`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={mix(colors[0], "#ffffff", 0.35)} />
            <stop offset="1" stopColor={colors[0]} />
          </linearGradient>
          <filter id={`gs${id}`} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow
              dx="0"
              dy="4"
              stdDeviation="4"
              floodColor={colors[0]}
              floodOpacity="0.35"
            />
          </filter>
        </defs>
        {Array.from({ length: 25 }, (_, i) => {
          const t = start + (sweep * i) / 24;
          const [x1, y1] = at(t, R + 12),
            [x2, y2] = at(t, R + (i % 6 === 0 ? 18 : 15));
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              className="dash-gauge-tick"
            />
          );
        })}
        <path d={arc(sweep)} className="dash-gauge-track" />
        <path
          d={arc(Math.max(0.001, sweep * share))}
          stroke={`url(#gg${id})`}
          className="dash-gauge-fill"
          filter={`url(#gs${id})`}
          pathLength={1}
        />
        <text
          x={cx}
          y={cy + 6}
          textAnchor="middle"
          className="dash-gauge-value"
        >
          {(share * 100).toFixed(share >= 0.1 ? 0 : 1)}%
        </text>
        <text x={cx} y={cy + 28} textAnchor="middle" className="dash-axis">
          {clip(label, 30)}
        </text>
      </svg>
      <p className="dash-gauge-foot">
        {f.full(part)} <span>of {f.full(whole)}</span>
      </p>
    </div>
  );
}

/** Columns side by side (several series) or stacked, in 3D. */
function ColumnsBase({
  chart,
  data,
  colors,
  deep,
  stacked,
}: Props & { stacked: boolean }) {
  const f = formatter(chart);
  const id = useId().replace(/:/g, "");
  const [box, width] = useWidth(600);
  const [hover, setHover] = useState<number | null>(null);
  const { W, H } = frame(chart, width);
  const left = 58,
    right = 16,
    top = 30,
    bottom = 46;
  const n = Math.max(1, data.labels.length);
  const k = data.series.length;
  const totals = data.labels.map((_, i) =>
    sum(data.series.map((s) => s.values[i] ?? 0)),
  );
  // Stacked, what is above zero piles up and what is below it hangs down.
  const part = (i: number, sign: 1 | -1) =>
    sum(data.series.map((s) => sign * Math.max(0, sign * (s.values[i] ?? 0))));
  const {
    top: max,
    bottom: min,
    ticks,
  } = scaleOf(
    stacked
      ? data.labels.flatMap((_, i) => [part(i, 1), part(i, -1)])
      : data.series.flatMap((s) => s.values),
  );
  const step = f.axis(ticks);
  const plotW = W - left - right,
    plotH = H - top - bottom;
  const group = plotW / n;
  const lanes = stacked ? 1 : k;
  const bar = Math.min(stacked ? 56 : 46, (group * 0.62) / lanes);
  const depth = Math.min(10, bar * 0.34);
  const chars = Math.max(3, Math.floor(group / 7.4));
  const values = (k === 1 || stacked) && group >= 46;
  const y = (v: number) => top + ((max - v) / (max - min)) * plotH;
  const zero = y(0);
  const block = (
    x: number,
    yt: number,
    h: number,
    c: string,
    fill: string,
    lid: boolean,
  ) => (
    <>
      <path
        d={`M${x + bar} ${yt} l${depth} ${-depth} v${h} l${-depth} ${depth}Z`}
        fill={mix(c, deep, 0.42)}
      />
      <rect x={x} y={yt} width={bar} height={h} fill={fill} />
      {lid && (
        <path
          d={`M${x} ${yt} l${depth} ${-depth} h${bar} l${-depth} ${depth}Z`}
          fill={mix(c, "#ffffff", 0.38)}
        />
      )}
    </>
  );
  const tip =
    hover === null
      ? null
      : (() => {
          const i = hover;
          const cx = left + group * i + group / 2;
          const peakY = stacked
            ? y(part(i, 1))
            : y(Math.max(0, ...data.series.map((s) => s.values[i] ?? 0)));
          return (
            <Tip
              x={Math.min(Math.max(cx, 90), W - 90)}
              y={peakY - depth - 6}
              title={nice(data.labels[i])}
              rows={[
                ...data.series.map((s, j) => ({
                  color: colors[j % colors.length],
                  name: k > 1 ? nice(s.name) : chart.title,
                  value: f.full(s.values[i] ?? 0),
                })),
                // Side by side they are different things, such as takings and
                // profit, and adding them up says nothing.
                ...(k > 1
                  ? stacked
                    ? [
                        {
                          name: "Total",
                          value: f.full(totals[i]),
                          strong: true,
                        },
                      ]
                    : []
                  : [
                      {
                        name: "Share",
                        value: `${((totals[i] / (sum(totals) || 1)) * 100).toFixed(1)}%`,
                      },
                    ]),
              ]}
            />
          );
        })();
  return (
    <div
      ref={box}
      className={`dash-measure${hover !== null ? " is-hovering" : ""}`}
      onPointerLeave={() => setHover(null)}
    >
      <svg
        className="dash-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={describe(chart, data)}
      >
        <defs>
          {colors.slice(0, Math.max(1, k)).map((c, j) => (
            <linearGradient
              key={j}
              id={`c${id}${j}`}
              x1="0"
              x2="0"
              y1="0"
              y2="1"
            >
              <stop offset="0" stopColor={mix(c, "#ffffff", 0.18)} />
              <stop offset="1" stopColor={c} />
            </linearGradient>
          ))}
          <radialGradient id={`g${id}`} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#1f1d1a" stopOpacity="0.18" />
            <stop offset="1" stopColor="#1f1d1a" stopOpacity="0" />
          </radialGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={left}
              x2={W - right}
              y1={y(t)}
              y2={y(t)}
              className="dash-grid-line"
            />
            <text
              x={left - 10}
              y={y(t) + 4}
              textAnchor="end"
              className="dash-axis"
            >
              {step(t)}
            </text>
          </g>
        ))}
        {data.labels.map((label, i) => {
          const gx =
            left + group * i + (group - bar * lanes - (lanes - 1) * 6) / 2;
          let base = zero,
            under = zero;
          return (
            <g
              key={i}
              className={`dash-col${hover === i ? " is-hover" : ""}`}
              tabIndex={0}
              role="button"
              aria-label={`${nice(label)}: ${data.series.map((s) => `${k > 1 ? `${s.name} ` : ""}${f.full(s.values[i] ?? 0)}`).join(", ")}`}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            >
              <rect
                x={left + group * i}
                y={top}
                width={group}
                height={plotH + 30}
                fill="transparent"
              />
              {/* They stand on something only where nothing hangs. */}
              {min === 0 && (
                <ellipse
                  cx={left + group * i + group / 2}
                  cy={top + plotH + 3}
                  rx={(bar * lanes) / 1.4}
                  ry="5"
                  fill={`url(#g${id})`}
                />
              )}
              <g
                className="dash-rise"
                style={{ animationDelay: `${i * 45}ms` } as CSSProperties}
              >
                {data.series.map((s, j) => {
                  const v = s.values[i] ?? 0;
                  const c = tone(
                    chart,
                    label,
                    colors[j % colors.length],
                    k === 1,
                  );
                  if (stacked) {
                    const h = Math.abs(zero - y(v));
                    if (v < 0) {
                      const from = under;
                      under += h;
                      return (
                        <g key={j}>
                          {block(
                            gx,
                            from,
                            h,
                            c,
                            c,
                            from === zero && base === zero,
                          )}
                        </g>
                      );
                    }
                    base -= h;
                    const last =
                      j === k - 1 ||
                      data.series.slice(j + 1).every((t) => !(t.values[i] > 0));
                    return (
                      <g key={j}>{h > 0 && block(gx, base, h, c, c, last)}</g>
                    );
                  }
                  const x = gx + j * (bar + 6),
                    yt = Math.min(zero, y(v));
                  return (
                    <g key={j}>
                      {block(
                        x,
                        yt,
                        Math.abs(zero - y(v)),
                        c,
                        `url(#c${id}${j})`,
                        true,
                      )}
                    </g>
                  );
                })}
                {values && (
                  <text
                    x={gx + (bar * lanes + (lanes - 1) * 6) / 2 + depth / 2}
                    y={
                      (stacked ? totals[i] : (data.series[0].values[i] ?? 0)) <
                      0
                        ? y(stacked ? part(i, -1) : data.series[0].values[i]) +
                          16
                        : y(
                            stacked
                              ? part(i, 1)
                              : (data.series[0].values[i] ?? 0),
                          ) -
                          depth -
                          7
                    }
                    textAnchor="middle"
                    className="dash-value"
                  >
                    {f.short(
                      stacked ? totals[i] : (data.series[0].values[i] ?? 0),
                    )}
                  </text>
                )}
              </g>
              <text
                x={left + group * i + group / 2}
                y={H - bottom + 24}
                textAnchor="middle"
                className="dash-label"
              >
                {clip(nice(label), chars)}
              </text>
            </g>
          );
        })}
      </svg>
      {tip}
      <Legend names={data.series.map((s) => s.name)} colors={colors} />
    </div>
  );
}
export const Columns = (props: Props) => (
  <ColumnsBase {...props} stacked={false} />
);
export const Stacked = (props: Props) => <ColumnsBase {...props} stacked />;

export function Bars({ chart, data, colors }: Props) {
  const f = formatter(chart);
  const values = data.series[0]?.values ?? [];
  const max = values.reduce((a, b) => Math.max(a, Math.abs(b)), 0) || 1;
  const total = sum(values.map(Math.abs)) || 1;
  // Among gains and costs together, the costs are the paler ones.
  const mixed = values.some((v) => v > 0) && values.some((v) => v < 0);
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div
      className={`dash-bars${hover !== null ? " is-hovering" : ""}`}
      role="img"
      aria-label={describe(chart, data)}
      onPointerLeave={() => setHover(null)}
    >
      {data.labels.map((label, i) => {
        const lead = tone(chart, label, colors[0], true);
        const c =
          mixed && (values[i] ?? 0) < 0 ? mix(lead, "#ffffff", 0.45) : lead;
        return (
          <div
            key={i}
            className={`dash-bar-row${hover === i ? " is-hover" : ""}`}
            onPointerEnter={() => setHover(i)}
          >
            <span className="dash-bar-label" title={label}>
              {nice(label)}
            </span>
            <span className="dash-bar-track">
              <span
                className="dash-bar-fill"
                style={
                  {
                    width: `${(Math.abs(values[i] ?? 0) / max) * 100}%`,
                    "--dash-a": mix(c, "#ffffff", 0.22),
                    "--dash-b": c,
                    animationDelay: `${i * 40}ms`,
                  } as CSSProperties
                }
              />
            </span>
            <span className="dash-bar-value">
              {f.short(values[i] ?? 0)}
              <small>
                {((Math.abs(values[i] ?? 0) / total) * 100).toFixed(0)}%
              </small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A curve through the points that never overshoots them. */
function smooth(points: [number, number][]) {
  if (points.length < 3) return `M${points.map((p) => p.join(" ")).join(" L")}`;
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[Math.max(0, i - 1)];
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const [x3, y3] = points[Math.min(points.length - 1, i + 2)];
    const c1 = [x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6];
    const c2 = [x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6];
    const clampY = (v: number) =>
      Math.min(Math.max(v, Math.min(y1, y2)), Math.max(y1, y2));
    d += ` C${c1[0]} ${clampY(c1[1])} ${c2[0]} ${clampY(c2[1])} ${x2} ${y2}`;
  }
  return d;
}

export function Lines({
  chart,
  data,
  colors,
  area,
}: Props & { area: boolean }) {
  const f = formatter(chart);
  const id = useId().replace(/:/g, "");
  const [box, width] = useWidth(600);
  const [hover, setHover] = useState<number | null>(null);
  const { W, H } = frame(chart, width);
  const left = 58,
    right = 20,
    top = 24,
    bottom = 44;
  const {
    top: max,
    bottom: min,
    ticks,
  } = scaleOf(data.series.flatMap((s) => s.values));
  const step = f.axis(ticks);
  const plotW = W - left - right,
    plotH = H - top - bottom;
  const n = Math.max(2, data.labels.length);
  const x = (i: number) => left + (i / (n - 1)) * plotW;
  const y = (v: number) => top + ((max - v) / (max - min)) * plotH;
  const zero = y(0);
  const every = Math.ceil(data.labels.length / Math.max(2, Math.floor(W / 96)));
  const nearest = (clientX: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    return Math.max(
      0,
      Math.min(
        data.labels.length - 1,
        Math.round(((px - left) / plotW) * (n - 1)),
      ),
    );
  };
  return (
    <div
      ref={box}
      className="dash-measure"
      onPointerLeave={() => setHover(null)}
    >
      <svg
        className="dash-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={describe(chart, data)}
        tabIndex={0}
        onPointerMove={(e) => setHover(nearest(e.clientX, e.currentTarget))}
        onPointerDown={(e) => setHover(nearest(e.clientX, e.currentTarget))}
        onFocus={() => setHover(data.labels.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? 0) - 1));
          else if (e.key === "ArrowRight")
            setHover((h) => Math.min(data.labels.length - 1, (h ?? 0) + 1));
          else return;
          e.preventDefault();
        }}
      >
        <defs>
          {/* Strongest along the line and gone at nought, whichever side of
              nought the line runs on. */}
          {data.series.map((s, j) => (
            <linearGradient
              key={j}
              id={`a${id}${j}`}
              x1="0"
              x2="0"
              y1={s.values.every((v) => v <= 0) ? "1" : "0"}
              y2={s.values.every((v) => v <= 0) ? "0" : "1"}
            >
              <stop
                offset="0"
                stopColor={colors[j % colors.length]}
                stopOpacity={area ? 0.34 : 0.14}
              />
              <stop
                offset="1"
                stopColor={colors[j % colors.length]}
                stopOpacity="0"
              />
            </linearGradient>
          ))}
          <filter id={`s${id}`} x="-10%" y="-30%" width="120%" height="160%">
            <feDropShadow dx="0" dy="6" stdDeviation="5" floodOpacity="0.22" />
          </filter>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={left}
              x2={W - right}
              y1={y(t)}
              y2={y(t)}
              className="dash-grid-line"
            />
            <text
              x={left - 10}
              y={y(t) + 4}
              textAnchor="end"
              className="dash-axis"
            >
              {step(t)}
            </text>
          </g>
        ))}
        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={top - 6}
            y2={top + plotH}
            className="dash-crosshair"
          />
        )}
        {data.series.map((s, j) => {
          const pts = s.values.map((v, i) => [x(i), y(v)] as [number, number]);
          if (!pts.length) return null;
          const path = smooth(pts);
          const c = colors[j % colors.length];
          return (
            <g key={j}>
              <path
                d={`${path} L${pts[pts.length - 1][0]} ${zero} L${pts[0][0]} ${zero}Z`}
                fill={`url(#a${id}${j})`}
              />
              <path
                className="dash-draw"
                d={path}
                fill="none"
                stroke={c}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                filter={`url(#s${id})`}
                pathLength={1}
              />
              {pts.map(([px, py], i) => (
                <circle
                  key={i}
                  cx={px}
                  cy={py}
                  r={
                    hover === i
                      ? 6.5
                      : i === pts.length - 1 && hover === null
                        ? 5.5
                        : 3.5
                  }
                  fill="var(--t-card)"
                  stroke={c}
                  strokeWidth="2.5"
                  className="dash-dot"
                />
              ))}
              {hover === null && (
                <circle
                  cx={pts[pts.length - 1][0]}
                  cy={pts[pts.length - 1][1]}
                  r="11"
                  fill={c}
                  opacity="0.14"
                />
              )}
              {hover !== null && pts[hover] && (
                <circle
                  cx={pts[hover][0]}
                  cy={pts[hover][1]}
                  r="14"
                  fill={c}
                  opacity="0.16"
                  className="dash-halo"
                />
              )}
            </g>
          );
        })}
        {data.labels.map((label, i) =>
          i % every === 0 || i === data.labels.length - 1 ? (
            <text
              key={i}
              x={x(i)}
              y={H - bottom + 24}
              textAnchor="middle"
              className="dash-label"
            >
              {clip(nice(label), 10)}
            </text>
          ) : null,
        )}
      </svg>
      {hover !== null && (
        <Tip
          x={Math.min(Math.max(x(hover), 90), W - 90)}
          y={Math.min(...data.series.map((s) => y(s.values[hover] ?? 0))) - 14}
          title={nice(data.labels[hover])}
          rows={data.series.map((s, j) => ({
            color: colors[j % colors.length],
            name: data.series.length > 1 ? nice(s.name) : chart.title,
            value: f.full(s.values[hover] ?? 0),
          }))}
        />
      )}
      <Legend names={data.series.map((s) => s.name)} colors={colors} />
    </div>
  );
}

export function Donut({ chart, data, colors, deep }: Props) {
  const f = formatter(chart);
  const [hover, setHover] = useState<number | null>(null);
  const raw = data.series[0]?.values ?? [];
  const values = sizesOf(raw);
  const total = sum(values) || 1;
  // Costs keep their minus where a figure is written out.
  const sign = raw.some((v) => v < 0) && !raw.some((v) => v > 0) ? -1 : 1;
  const W = 300,
    H = 230,
    cx = 150,
    cy = 100,
    rx = 128,
    ry = 78,
    hole = 0.56,
    depth = 20;
  const at = (t: number, r = 1, dy = 0) =>
    [cx + rx * r * Math.cos(t), cy + ry * r * Math.sin(t) + dy] as const;
  let start = -Math.PI / 2;
  const slices = values.map((v, i) => {
    const a1 = start,
      a2 = start + (v / total) * Math.PI * 2;
    start = a2;
    const mid = (a1 + a2) / 2;
    return {
      a1,
      a2,
      v,
      i,
      c: tone(chart, data.labels[i] ?? "", colors[i % colors.length], true),
      // Where a slice moves when it is pulled out.
      lift: `translate(${(Math.cos(mid) * 12).toFixed(1)} ${(Math.sin(mid) * 8 - 4).toFixed(1)})`,
    };
  });
  /** Runs of angles in a slice where a wall faces the viewer. */
  const runs = (a1: number, a2: number, front: boolean) => {
    const out: number[][] = [];
    let run: number[] = [];
    for (let t = a1; t <= a2 + 1e-6; t += 0.02) {
      const tt = Math.min(t, a2);
      if (Math.sin(tt) > 0 === front) run.push(tt);
      else if (run.length) {
        out.push(run);
        run = [];
      }
    }
    if (run.length) out.push(run);
    return out.filter((r) => r.length > 1);
  };
  const wall = (ts: number[], r: number) =>
    `M${ts.map((t) => at(t, r).join(" ")).join(" L")} L${[...ts]
      .reverse()
      .map((t) => at(t, r, depth).join(" "))
      .join(" L")}Z`;
  const top = (a1: number, a2: number) => {
    const large = a2 - a1 > Math.PI ? 1 : 0;
    const [x1, y1] = at(a1),
      [x2, y2] = at(a2),
      [x3, y3] = at(a2, hole),
      [x4, y4] = at(a1, hole);
    return `M${x1} ${y1} A${rx} ${ry} 0 ${large} 1 ${x2} ${y2} L${x3} ${y3} A${rx * hole} ${ry * hole} 0 ${large} 0 ${x4} ${y4}Z`;
  };
  const moved = (i: number) => (hover === i ? slices[i].lift : undefined);
  const shown = hover !== null ? slices[hover] : null;
  return (
    <div
      className={`dash-donut${hover !== null ? " is-hovering" : ""}`}
      role="img"
      aria-label={describe(chart, data)}
      onPointerLeave={() => setHover(null)}
    >
      <svg className="dash-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <ellipse
          cx={cx}
          cy={cy + depth + 12}
          rx={rx * 0.92}
          ry={ry * 0.5}
          fill="#1f1d1a"
          opacity="0.07"
        />
        {slices.map((s) =>
          runs(s.a1, s.a2, true).map((r, k) => (
            <path
              key={`o${s.i}${k}`}
              d={wall(r, 1)}
              fill={mix(s.c, deep, 0.45)}
              transform={moved(s.i)}
              className="dash-slice"
            />
          )),
        )}
        {slices.map((s) =>
          runs(s.a1, s.a2, false).map((r, k) => (
            <path
              key={`i${s.i}${k}`}
              d={wall(r, hole)}
              fill={mix(s.c, deep, 0.6)}
              transform={moved(s.i)}
              className="dash-slice"
            />
          )),
        )}
        {slices.map((s) =>
          s.a2 - s.a1 >= Math.PI * 2 - 1e-6 ? (
            <path
              key={s.i}
              d={`${top(s.a1, s.a1 + Math.PI)} ${top(s.a1 + Math.PI, s.a2)}`}
              fill={mix(s.c, "#ffffff", 0.1)}
            />
          ) : (
            <path
              key={s.i}
              d={top(s.a1, s.a2)}
              fill={mix(s.c, "#ffffff", hover === s.i ? 0.2 : 0.1)}
              stroke="var(--t-card)"
              strokeWidth="1.2"
              transform={moved(s.i)}
              className={`dash-slice${hover !== null && hover !== s.i ? " is-dim" : ""}`}
              onPointerEnter={() => setHover(s.i)}
              onPointerDown={() => setHover(s.i)}
            />
          ),
        )}
        <text
          x={cx}
          y={cy + 12}
          textAnchor="middle"
          className="dash-donut-total"
        >
          {shown
            ? `${((shown.v / total) * 100).toFixed(0)}%`
            : f.short(sign * total)}
        </text>
        <text x={cx} y={cy + 29} textAnchor="middle" className="dash-axis">
          {shown ? clip(nice(data.labels[shown.i] ?? ""), 16) : "Total"}
        </text>
      </svg>
      <ul className="dash-legend">
        {slices.map((s) => (
          <li
            key={s.i}
            className={
              hover === s.i ? "is-hover" : hover !== null ? "is-dim" : undefined
            }
            onPointerEnter={() => setHover(s.i)}
            tabIndex={0}
            onFocus={() => setHover(s.i)}
            onBlur={() => setHover(null)}
          >
            <span className="dash-swatch" style={{ background: s.c }} />
            <span className="dash-legend-label">
              {nice(data.labels[s.i] ?? "")}
            </span>
            <span className="dash-legend-value">{f.short(sign * s.v)}</span>
            <span className="dash-legend-share">
              {((s.v / total) * 100).toFixed(0)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Groups down the side, the split across the top, each cell shaded by its
 *  figure: where the weight sits at a glance. */
export function Heatmap({ chart, data, colors, deep }: Props) {
  const f = formatter(chart);
  const [hover, setHover] = useState<{ i: number; j: number } | null>(null);
  const peak =
    data.series.flatMap((s) => s.values).reduce((a, b) => (b > a ? b : a), 0) ||
    1;
  const cells: ReactNode[] = [];
  data.labels.forEach((label, i) => {
    cells.push(
      <span key={`r${i}`} className="dash-heat-row" title={label}>
        {clip(nice(label), 16)}
      </span>,
    );
    data.series.forEach((s, j) => {
      const v = s.values[i] ?? 0;
      const t = Math.max(0, v) / peak;
      const on = hover?.i === i && hover?.j === j;
      cells.push(
        <span
          key={`c${i}-${j}`}
          className={`dash-heat-cell${on ? " is-hover" : ""}`}
          style={{
            background:
              t < 0.5
                ? mix("#f4f1ec", colors[0], t * 1.4)
                : mix(colors[0], deep, (t - 0.5) * 0.9),
            color: t > 0.55 ? "#fffefc" : "var(--t-ink-soft)",
          }}
          onPointerEnter={() => setHover({ i, j })}
          tabIndex={0}
          onFocus={() => setHover({ i, j })}
          aria-label={`${nice(label)}, ${nice(s.name)}: ${f.full(v)}`}
        >
          {f.short(v)}
          {on && (
            <span className="dash-heat-tip" role="presentation">
              <strong>
                {nice(label)} · {nice(s.name)}
              </strong>
              {f.full(v)}
            </span>
          )}
        </span>,
      );
    });
  });
  return (
    <div className="dash-heat-wrap" onPointerLeave={() => setHover(null)}>
      <div
        className="dash-heat"
        role="table"
        aria-label={chart.title}
        style={{
          gridTemplateColumns: `minmax(70px, max-content) repeat(${data.series.length}, minmax(44px, 1fr))`,
        }}
      >
        <span />
        {data.series.map((s) => (
          <span key={s.name} className="dash-heat-head">
            {clip(nice(s.name), 10)}
          </span>
        ))}
        {cells}
      </div>
    </div>
  );
}

export function Table({ chart, data }: Props) {
  const f = formatter(chart);
  const totals = data.series.map((s) => sum(s.values));
  return (
    <div className="dash-table-wrap">
      <table className="dash-table">
        <thead>
          <tr>
            <th scope="col" />
            {data.series.map((s, j) => (
              <th key={j} scope="col">
                {nice(s.name)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.labels.map((label, i) => (
            <tr key={i}>
              <th scope="row">{nice(label)}</th>
              {data.series.map((s, j) => (
                <td key={j}>{f.full(s.values[i] ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {data.labels.length > 1 && chart.format !== "percent" && (
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              {totals.map((t, j) => (
                <td key={j}>{f.full(t)}</td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
