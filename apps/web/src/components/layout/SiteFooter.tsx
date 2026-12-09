import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CONTACT, SOCIALS } from "@/config/site";
import { CONTACT_EMAIL } from "@/pages/aboutConfig";

type SocialName = (typeof SOCIALS)[number]["name"];

function SocialIcon({ name }: { name: SocialName }) {
  switch (name) {
    case "Instagram":
      return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="18" cy="6" r="1" fill="currentColor" stroke="none" /></svg>;
    case "WhatsApp":
      return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.1 11.7a8.1 8.1 0 0 1-11.9 7.1L4 20l1.2-4.1a8.1 8.1 0 1 1 14.9-4.2Z" /><path d="M8.2 7.8c.3-.6.6-.6.9-.6h.5c.2 0 .4.1.5.4l.8 1.9c.1.2.1.4-.1.6l-.6.7c-.2.2-.2.4 0 .6.5.8 1.2 1.5 2 2 .3.2.5.2.7-.1l.7-.8c.2-.2.4-.2.7-.1l1.8.9c.3.1.4.3.4.5 0 .3-.2 1.2-.8 1.7-.5.5-1.3.7-2 .5-1.2-.3-2.6-1-3.9-2.3-1.1-1.1-2-2.5-2.2-3.6-.2-.9.2-1.8.6-2.3Z" /></svg>;
    case "TikTok":
      return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.05 1.84 4.03 1.21 1 2.76 1.46 4.28 1.42v3.89c-1.42.05-2.85-.31-4.1-.99-.54-.29-1.04-.64-1.52-1.02-.01 2.9.01 5.8-.02 8.7-.08 1.42-.55 2.82-1.39 3.97-1.35 1.92-3.68 3.17-6.03 3.21-1.44.08-2.88-.31-4.11-1.05C3.33 22.9 2.29 21.67 1.7 20.25c-.9-2.16-.74-4.76.53-6.73.98-1.57 2.61-2.71 4.43-3.13 1.13-.27 2.32-.16 3.45.04.01 1.43-.04 2.86-.04 4.29-.76-.25-1.59-.36-2.38-.14-.58.17-1.11.52-1.49 1-.95 1.17-.7 3.14.65 3.91.42.25.94.38 1.43.36.86-.03 1.67-.55 2.1-1.3.15-.27.24-.57.27-.88.06-4.78.02-9.56.04-14.34z" /></svg>;
    case "Facebook":
      return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.99 4.39 10.95 10.13 11.85v-8.38H7.08V12h3.05V9.36c0-3.01 1.79-4.67 4.53-4.67 1.31 0 2.69.23 2.69.23v2.95h-1.51c-1.49 0-1.96.93-1.96 1.88V12h3.33l-.53 3.47h-2.8v8.38C19.61 22.95 24 17.99 24 12 24 5.37 18.63 0 12 0Z" /></svg>;
    case "X (Twitter)":
      return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.41l-5.8-7.59-6.64 7.59H.47l8.6-9.83L0 1.15h7.59l5.24 6.93Zm-1.29 19.49h2.04L6.48 3.25H4.29Z" /></svg>;
  }
}

/** The public footer. It rises into view once, social links use icons, and a slow line drifts along the top. */
export function SiteFooter() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.dataset.in = "true"; return; }
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { el.dataset.in = "true"; io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <footer ref={ref} className="site-footer" data-in="false">
      <div className="site-footer-line" aria-hidden />
      <div className="site-footer-grid">
        <div className="site-footer-col" style={{ "--i": 0 } as React.CSSProperties}>
          <span className="site-footer-brand">HousePlug Kenya</span>
          <p className="site-footer-lede">Find, book and manage rental homes in Kenya.</p>
        </div>

        <nav aria-label="Explore" className="site-footer-col" style={{ "--i": 1 } as React.CSSProperties}>
          <span className="site-footer-head">Explore</span>
          <Link to="/#properties" className="site-footer-link">Browse houses</Link>
          <Link to="/about" className="site-footer-link">About us</Link>
          <Link to="/sign-up" className="site-footer-link">Create a landlord account</Link>
          <Link to="/ambassadors" className="site-footer-link">Earn as an ambassador</Link>
          <Link to="/demo" className="site-footer-link">Try the landlord demo</Link>
        </nav>

        <nav aria-label="Support" className="site-footer-col" style={{ "--i": 2 } as React.CSSProperties}>
          <span className="site-footer-head">Support</span>
          <Link to="/why-we-ask" className="site-footer-link">Why we ask</Link>
          <Link to="/privacy" className="site-footer-link">Privacy</Link>
          <Link to="/terms" className="site-footer-link">Terms</Link>
          <a href={`mailto:${CONTACT_EMAIL}`} className="site-footer-link">Email us</a>
        </nav>

        <div className="site-footer-col" style={{ "--i": 3 } as React.CSSProperties}>
          <span className="site-footer-head">Contact</span>
          <a href={CONTACT.call} className="site-footer-link">Call</a>
          <a href={CONTACT.whatsapp} target="_blank" rel="noreferrer" className="site-footer-link">WhatsApp</a>
          <a href={CONTACT.sms} className="site-footer-link">SMS</a>
        </div>
      </div>

      <nav aria-label="Social media" className="site-footer-socials">
        {SOCIALS.map((s) => <a key={s.name} href={s.href} target="_blank" rel="noreferrer" className="site-footer-link site-footer-social-link" aria-label={s.name} title={s.name}><SocialIcon name={s.name} /></a>)}
      </nav>

      <div className="site-footer-base">
        <span>© {new Date().getFullYear()} HousePlug Kenya</span>
      </div>
    </footer>
  );
}
