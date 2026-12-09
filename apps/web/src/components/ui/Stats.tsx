import { StatCard, type StatTone } from "@/components/dash/StatCard";
import { Figures } from "@/components/dash/Figures";

export interface StatItem { label: string; value: string; note?: string; tone?: "warn" | "ok" }

const toneFor = (tone?: StatItem["tone"]): StatTone => (tone === "warn" ? "amber" : "green");

/** A row of headline figures. */
export function Stats({ items, loading, lead }: { items: StatItem[]; loading?: boolean; /** Set the first figure large across the full width. */ lead?: boolean }) {
  if (loading) return <div className="skeleton h-28" aria-busy="true" />;
  return (
    <Figures lead={lead}>
      {items.map((s) => <StatCard key={s.label} label={s.label} value={s.value} note={s.note} tone={toneFor(s.tone)} emphasis={s.tone === "ok"} />)}
    </Figures>
  );
}
