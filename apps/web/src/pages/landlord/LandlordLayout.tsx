import { AppShell, type NavItem } from "@/components/layout/AppShell";
import { DemoBanner } from "@/components/layout/DemoBanner";
import { isDemo } from "@/api/demo";

export const LANDLORD_NAV: NavItem[] = [
  { to: "/landlord", label: "Dashboard", headerLabel: "Landlord Dashboard", end: true, section: "Overview" },
  { to: "/landlord/houses", label: "Properties", section: "Portfolio" },
  { to: "/landlord/tenants", label: "Tenants", section: "Portfolio" },
  { to: "/landlord/integrations", label: "Integrations", section: "Finance" },
  { to: "/landlord/accounting", label: "Accounting", section: "Finance" },
  { to: "/landlord/maintenance", label: "Maintenance", section: "Operations" },
  { to: "/landlord/complaints", label: "Complaints", section: "Operations" },
  { to: "/landlord/visits", label: "Visitors", headerLabel: "Viewings", section: "Operations" },
  { to: "/landlord/documents", label: "Documents", section: "Operations" },
  { to: "/landlord/plan", label: "Plan", section: "Accounts" },
  { to: "/landlord/settings", label: "Settings", section: "Accounts" },
  { to: "/landlord/support", label: "Help & support", section: "Accounts" },
];
export default function LandlordLayout() {
  return <>{isDemo() && <DemoBanner />}<AppShell items={LANDLORD_NAV} theme="landlord" /></>;
}
