import { AreaChart, Legend } from "@/components/dash/charts";
import { compact } from "@/components/dash/charts";
import { formatKes } from "@/lib/format";

export interface TrendPoint {
  label: string;
  bookings: number;
  revenue: number;
}

/** Bookings (right axis) next to revenue in KES (left axis), as one smooth animated chart. */
export function DashboardTrend({ data, title = "Bookings and revenue", range = "Last 6 months", height = 252, bare }: { data: TrendPoint[]; title?: string; range?: string; variant?: "default" | "landlord"; height?: number; /** Leave out the heading when the page already has one. */ bare?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        {!bare && (
          <div>
            <p className="hp-eyebrow">{range}</p>
            <h2 className="mt-0.5 text-lg">{title}</h2>
          </div>
        )}
        <Legend items={[{ label: "Revenue (KES)", color: "var(--hp-chart-1)" }, { label: "Bookings", color: "var(--hp-chart-2)" }]} />
      </div>
      <AreaChart
        height={height}
        ariaLabel={`${title}: monthly bookings and revenue`}
        labels={data.map((item) => item.label)}
        series={[
          { name: "Revenue", values: data.map((item) => item.revenue), color: "var(--hp-chart-1)", axis: "left", format: (n) => formatKes(n) },
          { name: "Bookings", values: data.map((item) => item.bookings), color: "var(--hp-chart-2)", axis: "right", area: false, format: (n) => compact(n) },
        ]}
      />
    </div>
  );
}
