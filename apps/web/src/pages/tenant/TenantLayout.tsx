import { AppShell, type NavItem } from "@/components/layout/AppShell";

const items: NavItem[] = [
  { to: "/tenant", label: "Dashboard", headerLabel: "Tenant Dashboard", end: true },
  { to: "/tenant/payments", label: "Payments" },
  { to: "/tenant/maintenance", label: "Maintenance" },
  { to: "/tenant/complaints", label: "Complaints" },
  { to: "/tenant/documents", label: "Documents" },
];
export default function TenantLayout() { return <AppShell items={items} theme="tenant" />; }
