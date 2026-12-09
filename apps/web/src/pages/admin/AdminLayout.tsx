import { AppShell, type NavItem } from "@/components/layout/AppShell";
import { useAdminKyc, useAmbassadors, useRiskFlags } from "@/features/admin/hooks";

export default function AdminLayout() {
  const kyc = useAdminKyc();
  const risk = useRiskFlags();
  const ambassadors = useAmbassadors();
  const items: NavItem[] = [
    { to: "/admin", label: "Dashboard", end: true, headerLabel: "Admin Dashboard" },
    { to: "/admin/subscriptions", label: "Plans" },
    { to: "/admin/payments", label: "Payments" },
    { to: "/admin/documents", label: "Documents", badge: kyc.data?.length },
    { to: "/admin/risk", label: "Risk", badge: risk.data?.filter((f) => f.status === "open").length },
    { to: "/admin/ambassadors", label: "Ambassadors", badge: ambassadors.data?.filter((a) => (a.status === "applied" && a.submittedAt) || a.status === "verified").length },
    { to: "/admin/notices", label: "Notices" },
    { to: "/admin/payouts", label: "Payouts" },
    { to: "/admin/support", label: "Support inbox" },
  ];
  return <AppShell items={items} />;
}
