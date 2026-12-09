import { useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { BackToTop } from "@/components/ui/BackToTop";
import { useScrollReveal } from "@/lib/useScrollReveal";
import { Ambient } from "./Ambient";
import { SiteFooter } from "./SiteFooter";
import { CONTACT } from "@/config/site";

export function PublicLayout() {
  const location = useLocation();
  const isHome = location.pathname === "/";
  const [menuOpen, setMenuOpen] = useState(false);
  useScrollReveal(location.pathname);
  return (
    <>
      <Ambient />
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-3 py-3 shadow-sm backdrop-blur sm:px-6">
        <div className="mx-auto flex w-full max-w-[1500px] items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5" aria-label="HousePlug Kenya home">
            <img src="/houseplug-kenya-wordmark.png" alt="HousePlug Kenya" className="h-8 w-auto sm:h-10 lg:h-12" />
            <span className="sr-only">HousePlug Kenya — Find, Book, Manage</span>
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            <Link to="/" className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">Home</Link>
            <Link to="/#properties" className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Properties</Link>
            <Link to="/about" className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">About Us</Link>
            {isHome
              ? <a href={CONTACT.whatsapp} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Help</a>
              : <Link to="/sign-in" className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Help</Link>}
          </nav>
          <div className="flex shrink-0 items-center gap-1">
                        <button type="button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)} className="rounded-full px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 lg:hidden">
              {menuOpen ? "Close" : "Menu"}
            </button>
            <Link to="/sign-in" className="hidden rounded-full border border-emerald-700 px-3 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 lg:inline-flex">Sign in</Link>
            <Link to="/sign-up" className="hidden rounded-full bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 lg:inline-flex">Register</Link>
          </div>
        </div>
        {menuOpen && (
          <nav aria-label="Mobile menu" className="mx-auto grid w-full max-w-[1500px] gap-1 border-t border-slate-200 py-2 lg:hidden">
            <Link to="/about" onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">About us</Link>
            {isHome
              ? <a href={CONTACT.whatsapp} target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Help on WhatsApp</a>
              : <Link to="/sign-in" onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Help & support</Link>}
            <div className="grid grid-cols-2 gap-2 px-2 py-1">
              <Link to="/sign-in" onClick={() => setMenuOpen(false)} className="rounded-full border border-emerald-700 px-3 py-2 text-center text-sm font-semibold text-emerald-900">Sign in</Link>
              <Link to="/sign-up" onClick={() => setMenuOpen(false)} className="rounded-full bg-emerald-600 px-3 py-2 text-center text-sm font-semibold text-white">Register</Link>
            </div>
          </nav>
        )}
      </header>
      <main className="mx-auto w-full px-3 pb-8 pt-4 sm:px-6"><Outlet /></main>
      <BackToTop />
      <SiteFooter />
    </>
  );
}
