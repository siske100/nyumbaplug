import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { LogOut, Menu, X, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { EASE, PageTransition } from "@/components/dash/motion";
import { ThemeToggle } from "@/components/dash/ThemeToggle";
import { useSession, useSignOut } from "@/features/auth/useSession";
import { cn } from "@/lib/cn";
import { BackToTop } from "@/components/ui/BackToTop";
import { useScrollReveal } from "@/lib/useScrollReveal";
import { useTheme } from "@/lib/theme";
import { NotificationsBell } from "./NotificationsBell";

export interface NavItem { to?: string; label: string; icon?: LucideIcon; end?: boolean; badge?: number; mobileOnly?: boolean; headerLabel?: string; section?: string; disabled?: boolean }

const ROLE_LABEL: Record<string, string> = { admin: "Administrator", landlord: "Landlord", tenant: "Tenant", ambassador: "Local ambassador" };

/** Signs a person out after this long with no activity. Override with VITE_IDLE_SIGNOUT_MINUTES (0 turns it off). */
const configuredIdle = import.meta.env.VITE_IDLE_SIGNOUT_MINUTES as string | undefined;
const IDLE_MINUTES = configuredIdle !== undefined && configuredIdle !== "" && Number.isFinite(Number(configuredIdle)) && Number(configuredIdle) >= 0 ? Number(configuredIdle) : 30;

export function AppShell({ items, railFooter, children, theme = "default" }: { items: NavItem[]; railFooter?: ReactNode; children?: ReactNode; theme?: "default" | "landlord" | "tenant" }) {
  const { data: session } = useSession();
  const { theme: resolvedTheme } = useTheme();
  const signOut = useSignOut();
  const reduce = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useScrollReveal(location.pathname);

  const navigable = items.filter((item) => !item.disabled && item.to);
  const currentItem = navigable.find((item) => {
    const [path, hash] = item.to!.split("#");
    return !!hash && location.pathname === path && location.hash === `#${hash}`;
  }) ?? navigable.find((item) => {
    const [path, hash] = item.to!.split("#");
    const [pathname, query] = path!.split("?");
    return !hash && location.pathname === pathname && (!query || location.search === `?${query}`);
  });
  const pageTitle = currentItem?.headerLabel ?? currentItem?.label ?? "Dashboard";
  const initials = session?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "HP";

  const isCurrent = (item: NavItem) => {
    if (!item.to || item.disabled) return false;
    const [path, hash] = item.to.split("#");
    const [pathname, query] = path!.split("?");
    return location.pathname === pathname
      && (hash ? location.hash === `#${hash}` : !items.some((candidate) => candidate.to?.startsWith(`${path}#`)) || !location.hash)
      && (!query || location.search === `?${query}`);
  };

  // Mirror the resolved theme on <html> while a workspace is open, so overscroll and the browser chrome match.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.appTheme = resolvedTheme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const previous = meta?.content;
    if (meta) meta.content = resolvedTheme === "dark" ? "#07110d" : "#eef3f0";
    return () => { delete root.dataset.appTheme; if (meta && previous !== undefined) meta.content = previous; };
  }, [resolvedTheme]);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    const closeOnDesktop = () => { if (window.matchMedia("(min-width: 768px)").matches) setMenuOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnDesktop);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!location.hash) return;
    document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: "start" });
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (signOut.isPending || IDLE_MINUTES === 0) return;
    let timeout: number;
    const resetIdleTimeout = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => signOut.mutate(), IDLE_MINUTES * 60_000);
    };
    const activityEvents = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart", "wheel"];
    activityEvents.forEach((event) => window.addEventListener(event, resetIdleTimeout, { passive: true }));
    resetIdleTimeout();
    return () => {
      window.clearTimeout(timeout);
      activityEvents.forEach((event) => window.removeEventListener(event, resetIdleTimeout));
    };
  }, [signOut.isPending, signOut.mutate]);

  const renderNavItems = (groupId: string, mobile = false) => {
    const visibleItems = items.filter((item) => !item.mobileOnly);
    return (
      <LayoutGroup id={groupId}>
        {visibleItems.map((item, index) => {
          const { to, label, icon: Icon, badge } = item;
          const showSection = item.section && (index === 0 || visibleItems[index - 1]?.section !== item.section);
          const active = isCurrent(item);
          return (
            <Fragment key={`${item.section ?? ""}-${label}`}>
              {showSection && <p className="dashboard-nav-section">{item.section}</p>}
              {item.disabled || !to ? (
                <span className={cn("hp-nav-link cursor-not-allowed opacity-55")} aria-disabled="true" title="This section is not available yet">
                  {Icon && <Icon className="size-[1.15rem] shrink-0" aria-hidden />}{label}<span className="sr-only">, coming soon</span>
                </span>
              ) : (
                <NavLink to={to} end={item.end ?? !to.includes("#")} onClick={mobile ? () => setMenuOpen(false) : undefined} className="hp-nav-link" data-active={active} aria-current={active ? "page" : undefined}>
                  {active && <motion.span layoutId="hp-nav-pill" className="hp-nav-pill" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }} />}
                  {Icon && <Icon className="size-[1.15rem] shrink-0" aria-hidden />}{label}
                  {!!badge && <span className="hp-nav-badge">{badge}</span>}
                </NavLink>
              )}
            </Fragment>
          );
        })}
      </LayoutGroup>
    );
  };

  const accountCard = (
    <div className="flex items-center gap-3 rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] p-2.5">
      <span className="dashboard-avatar grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold">{initials}</span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-[var(--hp-text)]">{session?.name ?? "Account"}</span>
        <span className="block truncate text-xs text-[var(--hp-text-3)]">{ROLE_LABEL[session?.role ?? ""] ?? "Signed in"}</span>
      </span>
    </div>
  );

  const signOutButton = (onDone?: () => void) => (
    <button type="button" onClick={() => { onDone?.(); signOut.mutate(); }} className="hp-nav-link w-full text-left">
      <LogOut className="size-[1.15rem]" aria-hidden />Sign out
    </button>
  );

  return (
    <div className="dashboard-shell min-h-dvh" data-dashboard-theme={theme} data-theme={resolvedTheme}>
      <div className="dashboard-frame mx-auto grid min-h-dvh w-full max-w-[1800px] md:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="dashboard-sidebar hidden h-dvh flex-col overflow-y-auto p-3 md:sticky md:top-0 md:flex">
          <div className="mb-5 px-1">
            <img src="/houseplug-kenya-wordmark.png" alt="HousePlug Kenya — Find, Book, Manage" className="dashboard-brand-logo h-auto w-full rounded-xl" />
          </div>
          <nav aria-label="Main" className="grid content-start gap-1">{renderNavItems("desktop-nav")}</nav>
          <div className="mt-auto grid gap-2 pt-6">
            {railFooter}
            {accountCard}
            {signOutButton()}
          </div>
        </aside>

        <div className="min-w-0">
          <header className="dashboard-topbar sticky top-0 z-20 flex h-[4.25rem] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button type="button" className="dashboard-icon-button grid size-9 shrink-0 place-items-center rounded-lg md:hidden" aria-label="Open navigation menu" aria-expanded={menuOpen} aria-controls="mobile-navigation" onClick={() => setMenuOpen(true)}>
                <Menu className="size-5" aria-hidden />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold sm:text-xl">{pageTitle}</h1>
                <p className="hidden text-xs sm:block">{ROLE_LABEL[session?.role ?? ""] ?? "Workspace"}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              <ThemeToggle className="hidden sm:inline-flex" />
              {(theme === "landlord" || theme === "tenant") && <NotificationsBell />}
            </div>
          </header>
          <main className="min-w-0 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
            <p className="sr-only">Signed in as {session?.name}</p>
            <PageTransition routeKey={location.pathname}>{children ?? <Outlet />}</PageTransition>
          </main>
        </div>
      </div>
      <BackToTop />

      <AnimatePresence>
        {menuOpen && (
          <div className="fixed inset-0 z-30 md:hidden">
            <motion.button type="button" className="hp-drawer-backdrop absolute inset-0 size-full" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
            <motion.aside
              id="mobile-navigation"
              className="dashboard-sidebar dashboard-drawer fixed inset-y-0 left-0 z-40 flex min-h-0 w-[min(18rem,85vw)] flex-col overflow-y-auto overscroll-contain rounded-r-3xl p-4 shadow-2xl"
              aria-label="Mobile navigation"
              initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ duration: 0.32, ease: EASE }}
            >
              <div className="mb-6 flex items-center justify-between gap-2.5 px-1">
                <img src="/houseplug-kenya-wordmark.png" alt="HousePlug Kenya — Find, Book, Manage" className="dashboard-brand-logo h-auto w-40 rounded-xl" />
                <button type="button" className="dashboard-icon-button size-9 rounded-lg" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)}><X className="size-5" aria-hidden /></button>
              </div>
              <nav aria-label="Main" className="grid gap-1">{renderNavItems("mobile-nav", true)}</nav>
              <div className="mt-auto grid gap-2 pt-6">
                {railFooter}
                <div className="flex items-center justify-between gap-3 px-1 text-sm font-semibold text-[var(--hp-text-2)]">Appearance<ThemeToggle /></div>
                {accountCard}
                {signOutButton(() => setMenuOpen(false))}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
