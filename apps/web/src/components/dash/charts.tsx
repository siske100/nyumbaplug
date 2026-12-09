import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { EASE } from "./motion";

/* ------------------------------------------------------------------ helpers */

/** Width of an element, kept up to date. Charts draw at real pixel size so text stays crisp. */
export function useElementWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.max(1, Math.round(el.getBoundingClientRect().width)) || fallback);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next && next > 0) setWidth(Math.round(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

/** Round a maximum up to a tidy 1 / 2 / 2.5 / 5 / 10 step so axis labels read cleanly. */
export function niceMax(max: number, steps = 4) {
  if (!Number.isFinite(max) || max <= 0) return steps;
  const rough = max / steps;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const nice = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 2.5 ? 2.5 : normalised <= 5 ? 5 : 10;
  return nice * magnitude * steps;
}

export function compact(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `${+(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(value * 10) / 10);
}

type Pt = readonly [number, number];

/** A smooth curve through the points that never overshoots (monotone cubic). */
export function smoothPath(points: Pt[]) {
  const n = points.length;
  if (n === 0) return "";
  const first = points[0]!;
  if (n === 1) return `M${first[0]},${first[1]}`;
  const dx: number[] = [], slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = points[i]!, b = points[i + 1]!;
    dx.push(b[0] - a[0]);
    slope.push(dx[i]! === 0 ? 0 : (b[1] - a[1]) / dx[i]!);
  }
  const tangent: number[] = [slope[0]!];
  for (let i = 1; i < n - 1; i++) {
    const s0 = slope[i - 1]!, s1 = slope[i]!;
    tangent.push(s0 * s1 <= 0 ? 0 : (s0 + s1) / 2);
  }
  tangent.push(slope[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    const s = slope[i]!;
    if (s === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue; }
    const a = tangent[i]! / s, b = tangent[i + 1]! / s, h = Math.hypot(a, b);
    if (h > 3) { const t = 3 / h; tangent[i] = t * a * s; tangent[i + 1] = t * b * s; }
  }
  let d = `M${first[0]},${first[1]}`;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i]!, b = points[i + 1]!, w = dx[i]! / 3;
    d += ` C${a[0] + w},${a[1] + tangent[i]! * w} ${b[0] - w},${b[1] - tangent[i + 1]! * w} ${b[0]},${b[1]}`;
  }
  return d;
}

/* ---------------------------------------------------------------- AreaChart */

export interface ChartSeries {
  name: string;
  values: number[];
  /** Any CSS colour. Defaults to the theme's chart colours. */
  color?: string;
  /** Draw against the right-hand axis (for a second unit, such as bookings next to KES). */
  axis?: "left" | "right";
  format?: (value: number) => string;
  /** Fill under the line. Defaults to true. */
  area?: boolean;
}

const SERIES_COLORS = ["var(--hp-chart-1)", "var(--hp-chart-2)", "var(--hp-chart-3)", "var(--hp-chart-4)"];

export function AreaChart({ labels, series, height = 248, className, ariaLabel, emptyLabel = "No activity yet" }: {
  labels: string[]; series: ChartSeries[]; height?: number; className?: string; ariaLabel: string; emptyLabel?: string;
}) {
  const reduce = useReducedMotion();
  const uid = useId().replace(/:/g, "");
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const hasRight = series.some((s) => s.axis === "right");
  const pad = { top: 16, right: hasRight ? 42 : 14, bottom: 30, left: 46 };
  const innerW = Math.max(10, width - pad.left - pad.right);
  const innerH = Math.max(10, height - pad.top - pad.bottom);
  const count = labels.length;

  const maxFor = (axis: "left" | "right") => niceMax(Math.max(0, ...series.filter((s) => (s.axis ?? "left") === axis).flatMap((s) => s.values)));
  const maxes = { left: maxFor("left"), right: maxFor("right") };
  const xAt = (i: number) => pad.left + (count <= 1 ? innerW / 2 : (innerW * i) / (count - 1));
  const yAt = (v: number, axis: "left" | "right") => pad.top + innerH - (Math.max(0, v) / (maxes[axis] || 1)) * innerH;
  const isEmpty = series.every((s) => s.values.every((v) => !v));

  const built = useMemo(() => series.map((s, index) => {
    const axis = s.axis ?? "left";
    const pts: Pt[] = s.values.map((v, i) => [xAt(i), yAt(v, axis)] as const);
    const line = smoothPath(pts);
    const last = pts[pts.length - 1], first = pts[0];
    const baseline = pad.top + innerH;
    const area = last && first ? `${line} L${last[0]},${baseline} L${first[0]},${baseline} Z` : "";
    return { ...s, axis, color: s.color ?? SERIES_COLORS[index % SERIES_COLORS.length]!, pts, line, areaPath: area, showArea: s.area !== false };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [series, width, height, count]);

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (count === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const ratio = (x - pad.left) / innerW;
    setActive(Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1)))));
  };

  const tickIdx = count <= 7 ? labels.map((_, i) => i) : Array.from({ length: 6 }, (_, i) => Math.round(((count - 1) * i) / 5));
  const tooltipLeft = active === null ? 0 : Math.min(Math.max(xAt(active), 80), width - 80);

  return (
    <div ref={wrapRef} className={cn("hp-chart relative min-w-0", className)}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setActive(null)} style={{ touchAction: "pan-y" }}>
        <defs>
          {built.map((s, i) => (
            <linearGradient key={i} id={`${uid}-g${i}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.32" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>

        {[0, 1, 2, 3, 4].map((g) => {
          const y = pad.top + (innerH * g) / 4;
          const leftValue = maxes.left * (1 - g / 4);
          const rightValue = maxes.right * (1 - g / 4);
          return (
            <g key={g}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="hp-chart-grid" strokeDasharray={g === 4 ? undefined : "3 6"} />
              <text x={pad.left - 8} y={y + 3.5} textAnchor="end" className="hp-chart-tick">{compact(leftValue)}</text>
              {hasRight && <text x={width - pad.right + 8} y={y + 3.5} className="hp-chart-tick">{compact(rightValue)}</text>}
            </g>
          );
        })}

        {tickIdx.map((i) => <text key={i} x={xAt(i)} y={height - 8} textAnchor="middle" className="hp-chart-tick">{labels[i]}</text>)}

        {active !== null && <line x1={xAt(active)} x2={xAt(active)} y1={pad.top} y2={pad.top + innerH} className="hp-chart-cursor" />}

        {built.map((s, i) => (
          <g key={s.name}>
            {s.areaPath !== "" && s.showArea && (
              <motion.path d={s.areaPath} fill={`url(#${uid}-g${i})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.9, delay: 0.35, ease: EASE }} />
            )}
            <motion.path d={s.line} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, delay: i * 0.12, ease: EASE }} />
            {s.pts.map(([x, y], pi) => (
              <motion.circle key={pi} cx={x} cy={y} r={active === pi ? 5 : 3} fill="var(--hp-surface-solid)" stroke={s.color} strokeWidth={2} initial={reduce ? false : { opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3, delay: 0.7 + pi * 0.05 }} style={{ transformBox: "fill-box", transformOrigin: "center" }} />
            ))}
          </g>
        ))}
      </svg>

      {active !== null && (
        <div className="hp-chart-tooltip" style={{ left: tooltipLeft, top: 8 }} role="status">
          <p className="hp-chart-tooltip-title">{labels[active]}</p>
          {built.map((s) => (
            <p key={s.name} className="hp-chart-tooltip-row"><i style={{ background: s.color }} />{s.name}<b>{(s.format ?? compact)(s.values[active] ?? 0)}</b></p>
          ))}
        </div>
      )}

      {isEmpty && <p className="hp-chart-empty">{emptyLabel}</p>}
      <p className="sr-only">{labels.map((label, i) => `${label}: ${series.map((s) => `${s.name} ${(s.format ?? compact)(s.values[i] ?? 0)}`).join(", ")}`).join(". ")}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- BarChart */

export function BarChart({ labels, series, height = 220, className, ariaLabel, emptyLabel = "No activity yet" }: {
  labels: string[]; series: ChartSeries[]; height?: number; className?: string; ariaLabel: string; emptyLabel?: string;
}) {
  const reduce = useReducedMotion();
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const pad = { top: 14, right: 10, bottom: 30, left: 46 };
  const innerW = Math.max(10, width - pad.left - pad.right);
  const innerH = Math.max(10, height - pad.top - pad.bottom);
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const count = Math.max(1, labels.length);
  const band = innerW / count;
  const groupW = Math.min(band * 0.66, 56);
  const barW = Math.max(4, (groupW - (series.length - 1) * 3) / Math.max(1, series.length));
  const isEmpty = series.every((s) => s.values.every((v) => !v));
  const tickIdx = labels.length <= 8 ? labels.map((_, i) => i) : labels.map((_, i) => i).filter((i) => i % Math.ceil(labels.length / 7) === 0);

  return (
    <div ref={wrapRef} className={cn("hp-chart relative min-w-0", className)}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} onPointerLeave={() => setActive(null)}>
        {[0, 1, 2, 3, 4].map((g) => {
          const y = pad.top + (innerH * g) / 4;
          return (
            <g key={g}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="hp-chart-grid" strokeDasharray={g === 4 ? undefined : "3 6"} />
              <text x={pad.left - 8} y={y + 3.5} textAnchor="end" className="hp-chart-tick">{compact(max * (1 - g / 4))}</text>
            </g>
          );
        })}
        {labels.map((label, i) => {
          const cx = pad.left + band * i + band / 2;
          return (
            <g key={`${label}-${i}`} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
              <rect x={pad.left + band * i} y={pad.top} width={band} height={innerH} fill="transparent" />
              {active === i && <rect x={pad.left + band * i + 2} y={pad.top} width={band - 4} height={innerH} rx={8} className="hp-chart-band" />}
              {series.map((s, si) => {
                const v = Math.max(0, s.values[i] ?? 0);
                const h = (v / max) * innerH;
                const x = cx - groupW / 2 + si * (barW + 3);
                const color = s.color ?? SERIES_COLORS[si % SERIES_COLORS.length]!;
                return (
                  <motion.rect key={s.name} x={x} width={barW} rx={Math.min(6, barW / 2)} fill={color}
                    initial={reduce ? false : { y: pad.top + innerH, height: 0 }}
                    animate={{ y: pad.top + innerH - h, height: h }}
                    transition={{ duration: 0.7, delay: 0.05 * i + 0.08 * si, ease: EASE }} />
                );
              })}
              {tickIdx.includes(i) && <text x={cx} y={height - 8} textAnchor="middle" className="hp-chart-tick">{label}</text>}
            </g>
          );
        })}
      </svg>
      {active !== null && (
        <div className="hp-chart-tooltip" style={{ left: Math.min(Math.max(pad.left + band * active + band / 2, 80), width - 80), top: 4 }} role="status">
          <p className="hp-chart-tooltip-title">{labels[active]}</p>
          {series.map((s, si) => <p key={s.name} className="hp-chart-tooltip-row"><i style={{ background: s.color ?? SERIES_COLORS[si % SERIES_COLORS.length] }} />{s.name}<b>{(s.format ?? compact)(s.values[active] ?? 0)}</b></p>)}
        </div>
      )}
      {isEmpty && <p className="hp-chart-empty">{emptyLabel}</p>}
      <p className="sr-only">{labels.map((label, i) => `${label}: ${series.map((s) => `${s.name} ${(s.format ?? compact)(s.values[i] ?? 0)}`).join(", ")}`).join(". ")}</p>
    </div>
  );
}

/* ------------------------------------------------------------------- Donut */

export interface DonutSegment { label: string; value: number; color?: string }

export function Donut({ segments, size = 168, thickness = 16, center, ariaLabel, className }: {
  segments: DonutSegment[]; size?: number; thickness?: number; center?: ReactNode; ariaLabel: string; className?: string;
}) {
  const reduce = useReducedMotion();
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const r = (size - thickness) / 2;
  const c = size / 2;
  const gap = total > 0 && segments.filter((s) => s.value > 0).length > 1 ? 0.012 : 0;
  let cursor = 0;
  return (
    <div className={cn("relative grid place-items-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
        <circle cx={c} cy={c} r={r} fill="none" className="hp-donut-track" strokeWidth={thickness} />
        {total > 0 && segments.map((s, i) => {
          const fraction = Math.max(0, s.value) / total;
          const start = cursor;
          cursor += fraction;
          if (fraction === 0) return null;
          return (
            <g key={s.label} transform={`rotate(${start * 360 - 90} ${c} ${c})`}>
              <motion.circle cx={c} cy={c} r={r} fill="none" stroke={s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]} strokeWidth={thickness} strokeLinecap="round"
                initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: Math.max(0.001, fraction - gap) }} transition={{ duration: 0.9, delay: 0.1 + i * 0.12, ease: EASE }} />
            </g>
          );
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{center}</div>
      <p className="sr-only">{segments.map((s) => `${s.label}: ${s.value}`).join(", ")}</p>
    </div>
  );
}

export function Legend({ items, className }: { items: { label: string; color?: string; value?: ReactNode }[]; className?: string }) {
  return (
    <ul className={cn("hp-legend", className)}>
      {items.map((item, i) => (
        <li key={item.label}><i style={{ background: item.color ?? SERIES_COLORS[i % SERIES_COLORS.length] }} /><span>{item.label}</span>{item.value !== undefined && <b>{item.value}</b>}</li>
      ))}
    </ul>
  );
}

/* --------------------------------------------------------------- Sparkline */

export function Sparkline({ values, color = "var(--hp-chart-1)", width = 96, height = 34, className }: { values: number[]; color?: string; width?: number; height?: number; className?: string }) {
  const reduce = useReducedMotion();
  const uid = useId().replace(/:/g, "");
  const max = Math.max(1, ...values), min = Math.min(0, ...values);
  const span = max - min || 1;
  const pts: Pt[] = values.map((v, i) => [values.length <= 1 ? width / 2 : (width * i) / (values.length - 1), height - 3 - ((v - min) / span) * (height - 8)] as const);
  const line = smoothPath(pts);
  const last = pts[pts.length - 1], first = pts[0];
  if (!last || !first) return null;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className={className}>
      <defs><linearGradient id={uid} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.28" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L${last[0]},${height} L${first[0]},${height} Z`} fill={`url(#${uid})`} />
      <motion.path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: EASE }} />
    </svg>
  );
}

/* ------------------------------------------------------------ ProgressRing */

/** A single-value ring, 0 to 1. */
export function ProgressRing({ value, size = 120, thickness = 10, color = "var(--hp-accent)", children, ariaLabel }: { value: number; size?: number; thickness?: number; color?: string; children?: ReactNode; ariaLabel: string }) {
  const reduce = useReducedMotion();
  const v = Math.min(1, Math.max(0, value));
  const r = (size - thickness) / 2, c = size / 2;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
        <circle cx={c} cy={c} r={r} fill="none" className="hp-donut-track" strokeWidth={thickness} />
        <g transform={`rotate(-90 ${c} ${c})`}>
          <motion.circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth={thickness} strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: Math.max(0.001, v) }} transition={{ duration: 1, ease: EASE }} />
        </g>
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** A thin animated bar, 0 to 1. */
export function Meter({ value, color = "var(--hp-accent)", className }: { value: number; color?: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <div className={cn("hp-meter", className)} role="presentation">
      <motion.span style={{ background: color }} initial={reduce ? false : { width: 0 }} animate={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} transition={{ duration: 0.9, ease: EASE }} />
    </div>
  );
}
