import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { Sparkline } from "./charts";
import { AnimatedNumber } from "./motion";
import { cn } from "@/lib/cn";

export type StatTone = "green" | "blue" | "amber" | "violet" | "danger";

export interface StatCardProps {
  label: string;
  /** A number counts up; a string is shown as given. */
  value: number | string;
  format?: (n: number) => string;
  note?: string;
  tone?: StatTone;
  /** A small trend line along the bottom. */
  spark?: number[];
  /** A change, in percent. Positive is shown as growth. */
  delta?: number | null;
  emphasis?: boolean;
  className?: string;
}

const SPARK: Record<StatTone, string> = { green: "var(--hp-chart-1)", blue: "var(--hp-chart-2)", amber: "var(--hp-chart-3)", violet: "var(--hp-chart-4)", danger: "var(--hp-danger)" };

export function StatCard({ label, value, format, note, tone = "green", spark, delta, emphasis, className }: StatCardProps) {
  const hasDelta = typeof delta === "number" && Number.isFinite(delta);
  return (
    <div className={cn("hp-stat h-full", className)}>
      <div className="hp-stat-top">
        <div className="min-w-0">
          <p className="hp-stat-label">{label}</p>
          <p className={cn("hp-figure hp-stat-value", emphasis && "text-[var(--hp-accent)]")}>
            {typeof value === "number" ? <AnimatedNumber value={value} format={format} /> : value}
          </p>
        </div>
      </div>
      <div className="mt-1 flex items-end justify-between gap-3">
        <div className="min-w-0">
          {hasDelta && (
            <span className="hp-delta" data-down={delta < 0}>
              {delta < 0 ? <ArrowDownRight className="size-3" aria-hidden /> : <ArrowUpRight className="size-3" aria-hidden />}
              {Math.abs(Math.round(delta))}%
            </span>
          )}
          {note && <p className={cn("hp-stat-note break-words", hasDelta && "mt-1")}>{note}</p>}
        </div>
        {spark && spark.length > 1 && <Sparkline values={spark} color={SPARK[tone]} className="shrink-0" />}
      </div>
    </div>
  );
}
