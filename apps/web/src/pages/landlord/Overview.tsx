import { ArrowRight, CalendarDays, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api";
import type { LedgerRow, VisitItem } from "@/api/types";
import { Figures } from "@/components/dash/Figures";
import { Empty, Hero, Section } from "@/components/dash/Section";
import { StatCard } from "@/components/dash/StatCard";
import { Button } from "@/components/ui/Button";
import { DashboardTrend, type TrendPoint } from "@/components/ui/DashboardTrend";
import { ErrorNote } from "@/components/ui/PageHead";
import { Chip } from "@/components/ui/Chip";
import { useSession } from "@/features/auth/useSession";
import { useLandlordHouses, useLandlordSummary } from "@/features/landlord/hooks";
import { useLive } from "@/features/live";
import { fmtDay, formatKes } from "@/lib/format";
import { bucketByMonth, lastMonths, monthDelta } from "@/lib/months";

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

/** Confirmed rent for a ledger row: payments count, reversals take it back. */
const rentAmount = (row: LedgerRow) => (row.bucket !== "rent" ? 0 : row.kind === "rent_payment" ? row.amount : row.kind === "reversal" ? -row.amount : 0);

const VIEWING_TONE: Record<VisitItem["status"], "ember" | "ok" | "neutral" | "danger"> = {
  new: "ember", contacted: "neutral", scheduled: "ok", rescheduled: "ok",
  done: "ok", no_show: "danger", house_taken: "danger", cancelled: "neutral",
};
const VIEWING_LABEL: Record<VisitItem["status"], string> = {
  new: "New", contacted: "Contacted", scheduled: "Scheduled", rescheduled: "Rescheduled",
  done: "Done", no_show: "No-show", house_taken: "House taken", cancelled: "Cancelled",
};

export default function Overview() {
  const { data: session } = useSession();
  const summary = useLandlordSummary();
  const houses = useLandlordHouses();
  const tenants = useLive("landlord", "dashboard-tenants", () => api.landlord.tenants());
  const visits = useLive("landlord", "visits", () => api.landlord.visits());
  const ledger = useLive("landlord", "dashboard-ledger", () => api.landlord.dashboardLedger());

  const months = lastMonths(6);
  const visitList = visits.data ?? [];
  const bookingsByMonth = bucketByMonth(months, visitList, (visit) => visit.createdAt);
  const revenueByMonth = bucketByMonth(months, ledger.data ?? [], (row) => row.at, rentAmount);
  const points: TrendPoint[] = months.map((month, index) => ({ label: month.label, bookings: bookingsByMonth[index] ?? 0, revenue: revenueByMonth[index] ?? 0 }));

  const activeTenants = (tenants.data ?? []).filter((tenant) => tenant.status === "active").length;
  const thisMonthRevenue = revenueByMonth[revenueByMonth.length - 1] ?? 0;
  const newRequests = visitList.filter((visit) => visit.status === "new").length;

  const houseList = houses.data ?? [];
  const totalUnits = houseList.reduce((sum, house) => sum + house.total, 0);
  const vacantUnits = houseList.reduce((sum, house) => sum + house.vacant, 0);
  const occupiedUnits = Math.max(0, totalUnits - vacantUnits);
  const occupiedPercent = totalUnits ? Math.round((occupiedUnits / totalUnits) * 100) : 0;

  const recent = [...visitList].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const errors = [summary.error, houses.error, tenants.error, visits.error, ledger.error].filter(Boolean);
  const collectedPercent = Math.min(100, Math.max(0, Math.round(summary.data?.collectedPercent ?? 0)));
  const attention = summary.data?.next ?? [];
  const delta = monthDelta(revenueByMonth);

  return (
    <div className="grid min-w-0 gap-5">
      {errors.slice(0, 1).map((error, index) => <ErrorNote key={index} error={error} />)}

      <Hero
        photo
        title={<>{greeting()}{session?.name ? `, ${session.name.split(" ")[0]}` : ""}</>}
        sub={summary.data ? `${summary.data.vacantUnits} of ${summary.data.totalUnits} units vacant. ${summary.data.subscriptionDaysLeft} days left on your plan.` : "Here is how your rentals are doing."}
        actions={<>
          <Link to="/landlord/houses?new=1"><Button size="sm"><Plus className="size-4" aria-hidden />Add property</Button></Link>
          <Link to="/landlord/visits"><Button size="sm" variant="glass"><CalendarDays className="size-4" aria-hidden />{newRequests > 0 ? `${newRequests} new viewing requests` : "Viewings"}</Button></Link>
        </>}
      />

      <Figures lead>
        <Link to="/landlord/accounting" className="block min-w-0"><StatCard label="Rent received this month" value={thisMonthRevenue} format={(n) => formatKes(n)} note="Confirmed payments" delta={delta} emphasis /></Link>
        <Link to="/landlord/tenants" className="block min-w-0"><StatCard label="Active tenants" value={activeTenants} note="Current tenancies" /></Link>
        <Link to="/landlord/houses" className="block min-w-0"><StatCard label="Properties" value={houses.data ? houseList.length : 0} note={`${summary.data?.totalUnits ?? totalUnits} rental units`} /></Link>
      </Figures>

      {attention.length > 0 && (
        <Section title="Needs your attention">
          <ul className="hp-list">
            {attention.slice(0, 4).map((step) => (
              <li key={step.id} className="flex gap-3">
                <span className="mt-2 size-2 shrink-0 rounded-full" style={{ background: step.tone === "urgent" ? "var(--hp-danger)" : "var(--hp-accent)" }} aria-hidden />
                <span className="min-w-0"><span className="block font-semibold">{step.title}</span><span className="block text-sm text-[var(--hp-text-3)]">{step.detail}</span></span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Rent and occupancy" eyebrow={summary.data ? `${formatKes(summary.data.rentToday)} received today` : undefined}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <div className="flex items-baseline justify-between gap-3"><p className="text-sm font-semibold">Rent collected this month</p><p className="hp-figure text-xl">{collectedPercent}%</p></div>
            <div className="hp-meter mt-2" role="img" aria-label={`${collectedPercent} percent of rent collected`}><span style={{ width: `${collectedPercent}%`, background: "var(--hp-chart-1)" }} /></div>
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-3"><p className="text-sm font-semibold">Units occupied</p><p className="hp-figure text-xl">{houses.isPending ? "…" : `${occupiedUnits} of ${totalUnits}`}</p></div>
            <div className="hp-meter mt-2" role="img" aria-label={`${occupiedPercent} percent of units occupied`}><span style={{ width: `${occupiedPercent}%`, background: "var(--hp-chart-1)" }} /></div>
            {!houses.isPending && totalUnits === 0 && <p className="mt-2 text-sm text-[var(--hp-text-3)]">Add a property to see occupancy.</p>}
          </div>
        </div>
      </Section>

      <Section title="Rent and bookings" eyebrow="Last 6 months">
        <DashboardTrend bare data={points} title="Rent and bookings" height={200} />
      </Section>

      <Section title="My properties" action={<Link to="/landlord/houses" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--hp-accent)]">View all <ArrowRight className="size-3.5" aria-hidden /></Link>}>
        {houses.isPending && <div className="skeleton h-32" />}
        {!houses.isPending && houseList.length === 0 && <Empty>No properties yet. Add one to get started.</Empty>}
        <ul className="hp-list">
          {houseList.slice(0, 4).map((house) => (
            <li key={house.id}>
              <Link to="/landlord/houses" className="flex items-center gap-3">
                <img src={house.coverPhoto || "/apartment-building.jpg"} alt={house.coverPhoto ? house.title : ""} loading="lazy" className="size-14 shrink-0 rounded-[var(--hp-radius-xs)] object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{house.title}</span>
                  <span className="block truncate text-sm text-[var(--hp-text-3)]"><span className="font-bold tabular-nums text-[var(--hp-text)]">{formatKes(house.rent)}</span> a month · {house.vacant === 0 ? "full" : `${house.vacant} of ${house.total} vacant`}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Recent viewing requests" action={<Link to="/landlord/visits" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--hp-accent)]">View all <ArrowRight className="size-3.5" aria-hidden /></Link>}>
        {visits.isPending && <div className="skeleton h-24" />}
        {!visits.isPending && recent.length === 0 && <Empty>New viewing requests will appear here.</Empty>}
        {recent.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-graphite-400">
                <tr>
                  <th className="py-2 pr-3">Name / phone</th>
                  <th className="py-2 pr-3">Preferred day and time</th>
                  <th className="py-2 pr-3">Property</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {recent.map((visit) => (
                  <tr key={visit.id}>
                    <td data-label="Name / phone" className="py-3 pr-3">
                      <p className="font-semibold">{visit.visitorName}</p>
                      <a className="text-sm text-ember-300 hover:underline" href={`tel:${visit.visitorPhone}`}>{visit.visitorPhone}</a>
                    </td>
                    <td data-label="Preference" className="py-3 pr-3">
                      <p>{fmtDay(visit.preferredDate)}, {visit.timeWindow.toLowerCase()}</p>
                      {visit.scheduledDate && (
                        <p className="text-sm text-ok">
                          Scheduled {fmtDay(visit.scheduledDate)}, {visit.scheduledWindow?.toLowerCase()}
                          {visit.reschedules ? ` · rescheduled ${visit.reschedules} of 2` : ""}
                        </p>
                      )}
                    </td>
                    <td data-label="Property" className="py-3 pr-3">{visit.houseTitle}</td>
                    <td data-label="Action" className="py-3">
                      <Chip tone={VIEWING_TONE[visit.status]}>{VIEWING_LABEL[visit.status]}</Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <p className="text-sm text-[var(--hp-text-2)]">Need a hand? <Link to="/landlord/support" className="font-bold text-[var(--hp-accent)]">Message the HousePlug team</Link></p>
    </div>
  );
}
