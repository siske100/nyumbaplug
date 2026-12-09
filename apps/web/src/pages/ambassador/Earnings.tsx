import { api } from "@/api";
import { BarChart } from "@/components/dash/charts";
import { Item, ItemLi, Stagger, StaggerList } from "@/components/dash/motion";
import { Empty, Section } from "@/components/dash/Section";
import { Figures } from "@/components/dash/Figures";
import { StatCard } from "@/components/dash/StatCard";
import { Chip } from "@/components/ui/Chip";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { useLive } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";
import { bucketByMonth, lastMonths, monthDelta } from "@/lib/months";
import { pct } from "./format";

const monthLabel = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-KE", { month: "long", year: "numeric" });

export default function Earnings() {
  const sum = useLive("ambassador", "summary", () => api.ambassador.summary());
  const st = useLive("ambassador", "statements", () => api.ambassador.statements());
  const co = useLive("ambassador", "commissions", () => api.ambassador.commissions());
  const s = sum.data;
  const months = lastMonths(6);
  const earned = bucketByMonth(months, (co.data ?? []).filter((c) => c.status !== "cancelled"), (c) => `${c.month}T00:00:00`, (c) => c.amount);
  const paid = bucketByMonth(months, (st.data ?? []).filter((x) => x.status === "paid"), (x) => `${x.month}T00:00:00`, (x) => x.amount);
  return (
    <Stagger className="grid gap-4" gap={0.07}>
      <PageHead eyebrow="Ambassador" title="Earnings" sub="Commission is worked out automatically from cleared plan payments and paid by M-Pesa after each month ends." />
      <ErrorNote error={sum.error ?? st.error ?? co.error} />
      <Item>
        {sum.isPending ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-28" />)}</div> : (
          <Figures lead>
            <StatCard label="This month" value={s?.thisMonthKes ?? 0} format={(n) => formatKes(n)} spark={earned} delta={monthDelta(earned)} />
            <StatCard label="Waiting for a statement" value={s?.accruedKes ?? 0} format={(n) => formatKes(n)} tone="amber" />
            <StatCard label="Being paid" value={s?.preparedKes ?? 0} format={(n) => formatKes(n)} tone="blue" />
            <StatCard label="Paid so far" value={s?.paidKes ?? 0} format={(n) => formatKes(n)} tone="violet" emphasis />
          </Figures>
        )}
      </Item>
      <Item>
        <Section eyebrow="Last 6 months" title="Earned and paid">
          <BarChart height={230} ariaLabel="Commission earned and paid per month" labels={months.map((m) => m.label)}
            series={[{ name: "Earned", values: earned, color: "var(--hp-chart-1)", format: (n) => formatKes(n) }, { name: "Paid out", values: paid, color: "var(--hp-chart-2)", format: (n) => formatKes(n) }]} emptyLabel="Commission appears when a referred landlord pays" />
        </Section>
      </Item>
      <Item>
        <Section eyebrow="Payouts" title="Statements">
          <StaggerList className="divide-y divide-[var(--hp-line)]">
            {st.data?.length === 0 && <li><Empty>Your first statement is prepared at the start of next month.</Empty></li>}
            {st.data?.map((x) => (
              <ItemLi key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="text-sm">{monthLabel(x.month)} · {x.entries} payments{x.ref ? ` · M-Pesa ${x.ref}` : ""}{x.paidAt ? ` · paid ${fmtDate(x.paidAt)}` : ""}</span>
                <span className="flex items-center gap-2 font-semibold">{formatKes(x.amount)} <Chip tone={x.status === "paid" ? "ok" : "neutral"}>{x.status === "prepared" ? "being checked" : x.status === "approved" ? "approved" : "paid"}</Chip></span>
              </ItemLi>
            ))}
          </StaggerList>
        </Section>
      </Item>
      <Item>
        <Section eyebrow="Ledger" title="Recent commission">
          <StaggerList className="divide-y divide-[var(--hp-line)]">
            {co.data?.length === 0 && <li><Empty>Commission appears here when a landlord you referred makes a plan payment.</Empty></li>}
            {co.data?.map((c, i) => (
              <ItemLi key={`${c.month}-${c.name}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="text-sm">{c.name} · {formatKes(c.base)} at {pct(c.rateBp)} · {monthLabel(c.month)}</span>
                <span className="flex items-center gap-2 font-semibold">{formatKes(c.amount)}{c.status === "cancelled" && <Chip tone="danger">cancelled</Chip>}</span>
              </ItemLi>
            ))}
          </StaggerList>
        </Section>
      </Item>
    </Stagger>
  );
}
