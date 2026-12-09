import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, LogIn, UserPlus } from "lucide-react";

type Props = {
  active: "sign-up" | "sign-in";
  children: ReactNode;
};

const points = [
  "List your houses and take viewing requests",
  "Add tenants and send each one an invite link",
  "See who has paid and what is still owed",
  "Tenants pay by M-Pesa or card and keep a receipt",
];

export function AuthShell({ active, children }: Props) {
  const [params] = useSearchParams();
  const preservedParams = new URLSearchParams();
  for (const key of ["next", "ref"]) {
    const value = params.get(key);
    if (value) preservedParams.set(key, value);
  }
  const preservedQuery = preservedParams.toString();
  const query = preservedQuery ? `?${preservedQuery}` : "";

  return (
    <main className="auth-layout">
      <section className="auth-hero" aria-label="HousePlug Kenya">
        <div className="auth-hero-overlay" aria-hidden />
        <div className="auth-hero-content">
          <Link to="/" className="auth-brand" aria-label="HousePlug Kenya home">
            <span className="auth-brand-mark"><Building2 size={29} strokeWidth={2.2} aria-hidden /></span>
            <span className="auth-brand-copy"><strong>HousePlug</strong><small>KENYA</small></span>
          </Link>

          <div className="auth-hero-message">
            <p className="auth-eyebrow">FOR LANDLORDS AND TENANTS</p>
            <h2>Collect rent and<br />keep your houses<br /><span>in order.</span></h2>
            <p className="auth-hero-description">HousePlug Kenya shows a landlord who has paid, who has not, and which units are empty.</p>
            <ul className="auth-benefits">
              {points.map((label) => <li key={label}>{label}</li>)}
            </ul>
          </div>

          <p className="auth-hero-footer">Made in Kenya, <span>for Kenyan rentals.</span></p>
        </div>
      </section>

      <section className="auth-main">
        <div className="auth-main-inner">
          <div className="auth-card">
            <nav className="auth-tabs" aria-label="Account access">
              <Link to={`/sign-up${query}`} aria-current={active === "sign-up" ? "page" : undefined} className={active === "sign-up" ? "auth-tab active" : "auth-tab"}>
                <UserPlus size={19} aria-hidden /> Sign Up
              </Link>
              <Link to={`/sign-in${query}`} aria-current={active === "sign-in" ? "page" : undefined} className={active === "sign-in" ? "auth-tab active" : "auth-tab"}>
                <LogIn size={19} aria-hidden /> Sign In
              </Link>
            </nav>
            {children}
          </div>
          <p className="auth-main-footer">Need help? Call 0799 326 074</p>
        </div>
      </section>
    </main>
  );
}
