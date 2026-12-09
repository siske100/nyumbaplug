import { LayoutGrid, Settings, Users, Wallet } from "lucide-react";
import { AppShell, type NavItem } from "@/components/layout/AppShell";
import { DemoBanner } from "@/components/layout/DemoBanner";
import { isDemo } from "@/api/demo";

const items: NavItem[] = [
  { to: "/ambassador", label: "Overview", icon: LayoutGrid, end: true, headerLabel: "Local Ambassador" },
  { to: "/ambassador/referrals", label: "Referrals", icon: Users },
  { to: "/ambassador/earnings", label: "Earnings", icon: Wallet },
  { to: "/ambassador/account", label: "Account", icon: Settings },
];

export default function AmbassadorLayout() {
  return <>{isDemo() && <DemoBanner />}<AppShell items={items} /></>;
}
