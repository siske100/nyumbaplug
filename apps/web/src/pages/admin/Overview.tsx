import { ArrowRight, FileCheck2, LifeBuoy } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api";
import { AreaChart, Legend, Meter } from "@/components/dash/charts";
import { Figures } from "@/components/dash/Figures";
import { Empty, Hero, Section } from "@/components/dash/Section";
import { StatCard } from "@/components/dash/StatCard";
import { ErrorNote } from "@/components/ui/PageHead";
import { Button } from "@/components/ui/Button";
import { useAdminKyc, useAdminLandlords, useAdminPayments, useAmbassadors, useRiskFlags } from "@/features/admin/hooks";
import { useSession } from "@/features/auth/useSession";
import { useLive } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";
import { bucketByMonth, lastMonths, monthDelta } from "@/lib/months";

const ONBOARDING = new Set(["pending_email", "pending_phone", "pending_kyc", "kyc_submitted", "kyc_approved"]);
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

export default function AdminOverview() {
  const { data: session } = useSession();
  const dashboard = useLive("admin", "dashboard-analytics", () => api.admin.dashboard());
  const support = useLive("admin", "support-preview", () => api.admin.supportRequests());
  const landlords = useAdminLandlords(), kyc = useAdminKyc(), payments = useAdminPayments(), risk = useRiskFlags(), ambassadors = useAmbassadors();
  const summary = dashboard.data;

  const months = lastMonths(6);
  const paymentRows = payments.data ?? [];
  const revenueByMonth = bucketByMonth(months, paymentRows, (p) => p.paidAt, (p) => p.amount);
  const paymentsByMonth = bucketByMonth(months, paymentRows, (p) => p.paidAt);

  const list = landlords.data ?? [];
  const paying = list.filter((l) => l.state === "active" && !l.isTrial).length;
  const trial = list.filter((l) => l.state === "active" && l.isTrial).length;
  const onboarding = list.filter((l) => ONBOARDING.has(l.state)).length;
  const expired = list.filter((l) => l.state === "expired").length;
  const suspended = list.filter((l) => l.state === "suspended").length;

  const openSupport = (support.data ?? []).filter((request) => request.status === "open");
  const openRisk = (risk.data ?? []).filter((flag) => flag.status === "open");
  const pendingAmbassadors = (ambassadors.data ?? []).filter((a) => (a.status === "applied" && a.submittedAt) || a.status === "verified");
  const attention = (kyc.data?.length ?? 0) + openRisk.length + pendingAmbassadors.length + openSupport.length;

  const queue = [
    { to: "/admin/documents", label: "Landlord verification", count: kyc.data?.length ?? 0 },
    { to: "/admin/risk", label: "Open risk flags", count: openRisk.length },
    { to: "/admin/ambassadors", label: "Ambassador reviews", count: pendingAmbassadors.length },
    { to: "/admin/support", label: "Support requests", count: openSupport.length },
  ];
  const queueMax = Math.max(1, ...queue.map((q) => q.count));

  const activity = [
    ...paymentRows.slice(0, 6).map((payment) => ({ id: `payment-${payment.id}`, title: "Subscription payment", detail: `${payment.landlordName} · ${formatKes(payment.amount)}`, at: payment.paidAt })),
    ...(kyc.data ?? []).map((submission) => ({ id: `verification-${submission.id}`, title: "Verification awaiting review", detail: submission.name, at: submission.createdAt })),
    ...openRisk.map((flag) => ({ id: `risk-${flag.id}`, title: `Risk flag · ${flag.severity}`, detail: flag.subjectName ?? flag.kind.replace(/_/g, " "), at: flag.at })),
    ...openSupport.map((request) => ({ id: `support-${request.id}`, title: "New support request", detail: `${request.name} · ${request.role}`, at: request.createdAt })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6);

  const errors = [dashboard.error, landlords.error, payments.error, support.error, kyc.error, risk.error, ambassadors.error].filter(Boolean);

  const statusTotal = Math.max(1, list.length);
  const statuses = [
    { label: "Paying", color: "var(--hp-chart-1)", value: paying },
    { label: "On trial", color: "var(--hp-chart-2)", value: trial },
    { label: "Onboarding", color: "var(--hp-chart-4)", value: onboarding },
    { label: "Expired", color: "var(--hp-chart-3)", value: expired },
    { label: "Suspended", color: "var(--hp-danger)", value: suspended },
  ];

  return (
    <div className="grid min-w-0 gap-5">
      {errors.slice(0, 1).map((error, index) => <ErrorNote key={index} error={error} />)}

      <Hero
        title={<>{greeting()}{session?.name ? `, ${session.name.split(" ")[0]}` : ""}</>}
        sub={attention > 0 ? `${attention} ${attention === 1 ? "item needs" : "items need"} your attention across verification, risk, ambassadors and support.` : "Everything is up to date. New reviews and requests will appear here."}
        actions={<>
          <Link to="/admin/documents"><Button size="sm"><FileCheck2 className="size-4" aria-hidden />Review verification</Button></Link>
          <Link to="/admin/support"><Button size="sm" variant="glass"><LifeBuoy className="size-4" aria-hidden />Support inbox</Button></Link>
        </>}
      />

      <Figures lead>
        <StatCard label="Total revenue" value={summary?.totalRevenue ?? 0} format={(n) => formatKes(n)} note="Subscriptions and platform fees" delta={monthDelta(revenueByMonth)} emphasis />
        <StatCard label="Landlords" value={list.length} note={`${paying} paying, ${trial} on trial`} />
        <StatCard label="Needs attention" value={attention} note={attention === 0 ? "All clear" : "Across four queues"} />
        <StatCard label="Properties" value={summary?.totalProperties ?? 0} note="Published on the platform" />
      </Figures>

      <Section title="Needs your attention">
        <ul className="grid gap-1.5">
          {queue.map(({ to, label, count }) => (
            <li key={to}>
              <Link to={to} className="hp-row group">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{label}</span><span className="hp-figure text-xl">{count}</span></span>
                  <Meter className="mt-1.5" value={count / queueMax} color={count > 0 ? "var(--hp-chart-3)" : "var(--hp-accent)"} />
                </span>
                <ArrowRight className="size-4 text-[var(--hp-text-3)]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm font-bold text-[var(--hp-accent)]"><Link to="/admin/payouts">Manage payouts</Link><Link to="/admin/payments">View payments</Link></p>
      </Section>

      <Section title="Landlord accounts" eyebrow={`${list.length} in total`}>
        <div className="flex h-2 overflow-hidden rounded-full bg-[var(--hp-surface-sunken)]" role="img" aria-label="Landlords by status">
          {statuses.map((status) => <span key={status.label} style={{ width: `${(status.value / statusTotal) * 100}%`, background: status.color }} />)}
        </div>
        <Legend className="mt-3" items={statuses} />
      </Section>

      <Section title="Subscription revenue" eyebrow="Last 6 months" action={<Legend items={[{ label: "Revenue (KES)", color: "var(--hp-chart-1)" }, { label: "Payments", color: "var(--hp-chart-2)" }]} />}>
        <AreaChart
          height={200}
          ariaLabel="Subscription revenue and payment count by month"
          labels={months.map((m) => m.label)}
          series={[
            { name: "Revenue", values: revenueByMonth, color: "var(--hp-chart-1)", format: (n) => formatKes(n) },
            { name: "Payments", values: paymentsByMonth, color: "var(--hp-chart-2)", axis: "right", area: false },
          ]}
        />
      </Section>

      <Section title="Recent activity">
        {activity.length === 0 ? <Empty>No recent platform activity.</Empty> : (
          <ul className="hp-list">
            {activity.map((entry) => (
              <li key={entry.id}>
                <p className="font-semibold">{entry.title}</p>
                <p className="truncate text-sm text-[var(--hp-text-2)]">{entry.detail}</p>
                <p className="text-xs text-[var(--hp-text-3)]">{fmtDate(entry.at)}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Open support requests" action={<Link to="/admin/support" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--hp-accent)]">Open inbox <ArrowRight className="size-3.5" aria-hidden /></Link>}>
        {openSupport.length === 0 ? <Empty>No open support requests.</Empty> : (
          <ul className="hp-list">
            {openSupport.slice(0, 5).map((request) => (
              <li key={request.id}>
                <p className="text-sm font-semibold">{request.name} <span className="font-normal text-[var(--hp-text-3)]">{request.role}, {fmtDate(request.createdAt)}</span></p>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-sm text-[var(--hp-text-2)]">{request.message}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
