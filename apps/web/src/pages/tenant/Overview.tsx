import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api";
import { Figures } from "@/components/dash/Figures";
import { Hero, Section } from "@/components/dash/Section";
import { StatCard } from "@/components/dash/StatCard";
import { HouseLoader } from "@/components/motion/Doodles";
import { Chip } from "@/components/ui/Chip";
import { useSession } from "@/features/auth/useSession";
import { useLive } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};
const ordinal = (n: number) => { const v = n % 100; if (v >= 11 && v <= 13) return "th"; return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"; };

const links = [
  { to: "/tenant/maintenance", title: "Maintenance", detail: "Property updates and repair conversations" },
  { to: "/tenant/complaints", title: "Complaints", detail: "Report a problem and read the replies" },
  { to: "/tenant/documents", title: "Documents", detail: "Your agreement and emergency contact" },
];

export default function Overview() {
  const { data: session } = useSession();
  const home = useLive("tenant", "home", () => api.tenant.home());
  const h = home.data;
  const name = session?.name ? `, ${session.name.split(" ")[0]}` : "";

  if (home.isPending) return <HouseLoader />;

  return (
    <div className="grid gap-5">
      <Hero title={<>{greeting()}{name}</>} sub={h ? `${h.tenancy.houseTitle}, unit ${h.tenancy.unit}` : "We could not find your tenancy yet. Ask your landlord to check your details."} />

      {h && (
        <>
          <Figures lead>
            <StatCard label={h.balance > 0 ? "Rent to pay" : h.balance < 0 ? "Rent credit" : "Rent balance"} value={Math.abs(h.balance)} format={(n) => formatKes(n)}
              note={h.balance > 0 ? `Due on the ${h.tenancy.dueDay}${ordinal(h.tenancy.dueDay)} of each month` : h.balance < 0 ? "Applied to your next rent" : "You are paid up"} emphasis={h.balance > 0} />
            <StatCard label="Monthly rent" value={h.tenancy.rent} format={(n) => formatKes(n)} />
            <StatCard label="Paid so far" value={h.paid} format={(n) => formatKes(n)} />
          </Figures>

          <Link to="/tenant/payments" className="hp-btn-primary inline-flex w-full items-center justify-center rounded-[11px] px-5 py-3 text-[0.95rem] font-semibold sm:w-fit">{h.balance > 0 ? "Pay rent" : "Payments and receipts"}</Link>

          <Section title="Latest payments" action={h.history.length > 3 ? <Link to="/tenant/payments" className="text-sm font-bold text-[var(--hp-accent)]">See all</Link> : undefined}>
            {h.history.length === 0 ? <p className="text-sm text-[var(--hp-text-3)]">No payments yet. Once you pay, each receipt shows up here.</p> : (
              <ul className="hp-list">
                {h.history.slice(0, 3).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0"><p className="font-semibold">{fmtDate(p.at)}</p><p className="truncate text-sm text-[var(--hp-text-3)]">Receipt {p.receipt}</p></div>
                    <div className="flex shrink-0 items-center gap-2">{p.kind === "reversal" && <Chip tone="danger">Reversed</Chip>}<span className="font-bold tabular-nums">{formatKes(p.amount)}</span></div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <Section title="More">
        <ul className="hp-list">
          {links.map(({ to, title, detail }) => (
            <li key={to}>
              <Link to={to} className="flex items-center justify-between gap-3">
                <span className="min-w-0"><span className="block font-semibold">{title}</span><span className="block text-sm text-[var(--hp-text-3)]">{detail}</span></span>
                <ChevronRight className="size-4 shrink-0 text-[var(--hp-text-3)]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
