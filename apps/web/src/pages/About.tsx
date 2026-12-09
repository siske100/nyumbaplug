import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Reveal } from "@/components/story/motion";
import { formatKes } from "@/lib/format";
import { COMPANY_DETAILS, CONTACT_EMAIL, FEE_EXAMPLE, LAST_UPDATED, OPERATOR } from "./aboutConfig";
import { ABOUT_PHOTOS } from "./storyConfig";

// What is deliberately NOT on this page: the technology and vendors behind the service, how payments are routed or checked internally,
// how landlords are vetted (criteria, limits, thresholds), and any screen from the admin side. Say what people get, never how it is built.
// The layout is a plain top-to-bottom flow: nothing is pinned or sticky, so sections never overlap while you scroll.

const STEPS = {
  hunters: ["Browse houses by county and type, with no account needed.", "Open a listing to see rent, amenities and availability.", "Request a viewing with your name, phone number and preferred time.", "The landlord contacts you to arrange the visit."],
  landlords: ["Create a landlord account and submit your details for review.", "Once approved, publish your available houses.", "Set up rent collection and invite your tenants.", "Follow every payment, notice and complaint in one place."],
  tenants: ["Accept your landlord's invitation.", "See your rent balance, notices and documents.", "Pay by M-Pesa or bank card, in part, in full or ahead.", "Your payment is recorded and your balance updates."],
} as const;

const FEATURES = [
  ["Find a home", "Search vacant houses across Kenya and request a viewing.", "House hunters"],
  ["Pay rent your way", "M-Pesa or bank card, part or full payments, and paying ahead.", "Tenants"],
  ["Always-current records", "Every payment recorded as it happens, with a clear balance for both sides.", "Landlords and tenants"],
  ["Simple rent collection", "Collect rent through the platform's payment flow and manage payment records in one place.", "Landlords"],
  ["One chat for every issue", "Maintenance, complaints and notices all live in one continuous conversation between landlord and tenant.", "Landlords and tenants"],
  ["Documents", "Keep tenancy documents together and share them with the right person.", "Landlords and tenants"],
] as const;

const FAQ: { q: string; a: ReactNode }[] = [
  { q: "Do I pay anything extra when I pay my rent?", a: "No. You pay exactly the amount you choose, and all of it counts toward your rent." },
  { q: "Who pays the payment fees?", a: "The provider's fees are taken from the landlord's payout, never added to the tenant's payment. Every payout shows the rent collected, each fee, and the amount sent to the landlord." },
  { q: "When does a landlord receive the money?", a: "After a payment has cleared, which can take about a day. Each payout and its status can be viewed in the app." },
  { q: "Can I pay part of my rent, or pay ahead?", a: "Yes. You can pay part of what you owe, the full balance, or ahead of time. Your record shows each payment." },
  { q: "What if I paid twice, or the amount was wrong?", a: "Do not pay again. Payments we cannot match automatically are held safely and our team will contact you. You can also raise it with your landlord or email us." },
  { q: "Is it free to look for a house?", a: "Yes. You can browse listings and request viewings without signing in." },
  { q: "How will I be reminded about rent?", a: "Reminders arrive inside the app as notifications. We do not send rent reminders by text message." },
  { q: "Do you sell my information?", a: <>No. Access to private information is limited by role, and we explain what we collect and why on <Link to="/why-we-ask" className="ab-link">Why we ask</Link> and in the <Link to="/privacy" className="ab-link">privacy policy</Link>.</> },
];

/** A real photograph. A missing file falls back (hero only) or shows a quiet block with its caption, so the layout never breaks. */
function Photo({ photo, ratio = "4 / 3", priority = false }: { photo: { src: string; alt: string; caption: string; fallback?: string }; ratio?: string; priority?: boolean }) {
  const [src, setSrc] = useState<string | null>(photo.src);
  return (
    <figure className="ab-photo" data-missing={src === null} data-ratio={ratio === "1 / 1" ? "square" : "landscape"}>
      {src && <img src={src} alt={photo.alt} loading={priority ? "eager" : "lazy"} decoding="async" onError={() => setSrc(src === photo.src && photo.fallback ? photo.fallback : null)} />}
      <figcaption>{photo.caption}</figcaption>
    </figure>
  );
}

function Steps({ items }: { items: readonly string[] }) {
  return <ol className="ab-steps">{items.map((s, i) => <li key={s}><span>{i + 1}</span><p>{s}</p></li>)}</ol>;
}

type PhotoInfo = { src: string; alt: string; caption: string; fallback?: string };
function Row({ id, eyebrow, title, steps, cta, photo, flip }: { id: string; eyebrow: string; title: string; steps: readonly string[]; cta?: ReactNode; photo: PhotoInfo; flip?: boolean }) {
  return (
    <section id={id} className="ab-row" data-flip={flip ? "true" : undefined}>
      <Reveal className="ab-row-photo"><Photo photo={photo} ratio="4 / 3" /></Reveal>
      <Reveal delay={0.1} className="ab-row-text">
        <p className="ab-eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
        <Steps items={steps} />
        {cta}
      </Reveal>
    </section>
  );
}

export default function About() {
  const { hash } = useLocation();
  useEffect(() => {
    document.documentElement.classList.add("ab-smooth");
    return () => document.documentElement.classList.remove("ab-smooth");
  }, []);
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    return () => clearTimeout(t);
  }, [hash]);
  // Minimal organisation markup so search results show the right name. It carries nothing about how the service works.
  useEffect(() => {
    const el = document.createElement("script");
    el.type = "application/ld+json";
    el.text = JSON.stringify({ "@context": "https://schema.org", "@type": "Organization", name: "HousePlug Kenya", url: window.location.origin, email: CONTACT_EMAIL, telephone: "+254142719885", parentOrganization: { "@type": "Organization", name: OPERATOR } });
    document.head.appendChild(el);
    return () => { el.remove(); };
  }, []);

  return (
    <div className="ab-page">
      <section id="about-rental-houses" className="ab-hero">
        <div className="ab-hero-text">
          <p className="ab-eyebrow ab-rise" style={{ "--d": "0ms" } as React.CSSProperties}>About HousePlug Kenya</p>
          <h1 className="ab-rise" style={{ "--d": "100ms" } as React.CSSProperties}>Real houses. Real people. One clear record.</h1>
          <p className="ab-lede ab-rise" style={{ "--d": "220ms" } as React.CSSProperties}>
            HousePlug Kenya connects people looking for a home with landlords, and gives landlords and tenants one place to manage rent, notices, documents and complaints. It is operated by {OPERATOR}.
          </p>
          <div className="ab-actions ab-rise" style={{ "--d": "340ms" } as React.CSSProperties}>
            <Link to="/" className="ab-btn ab-btn-solid">Find a house</Link>
            <Link to="/sign-up" className="ab-btn">List your property</Link>
          </div>
        </div>
        <div className="ab-hero-photo ab-rise" style={{ "--d": "200ms" } as React.CSSProperties}><Photo photo={ABOUT_PHOTOS.hero} ratio="4 / 3" priority /></div>
      </section>

      <ul className="ab-facts">
        {["Pay by M-Pesa or bank card", "No extra charge for tenants", "Landlord details reviewed before listing", "Every payout itemised"].map((t, i) => <Reveal as="li" key={t} delay={i * 0.06}>{t}</Reveal>)}
      </ul>

      <div id="how-it-works" className="ab-intro"><Reveal><p className="ab-eyebrow">How it works</p><h2>One house, three ways through the door.</h2></Reveal></div>
      <Row id="for-house-hunters" eyebrow="For house hunters" title="Find the right door." steps={STEPS.hunters} photo={ABOUT_PHOTOS.hunters} cta={<Link to="/" className="ab-link">Browse available houses</Link>} />
      <Row id="for-landlords" eyebrow="For landlords" title="Open it up to the right people." steps={STEPS.landlords} photo={ABOUT_PHOTOS.landlords} flip cta={<Link to="/sign-up" className="ab-link">Create a landlord account</Link>} />
      <Row id="for-tenants" eyebrow="For tenants" title="Come home to a clear record." steps={STEPS.tenants} photo={ABOUT_PHOTOS.tenants} />

      <section className="ab-gallery" aria-label="Houses and people">
        {ABOUT_PHOTOS.gallery.map((p, i) => <Reveal key={p.src} delay={i * 0.08}><Photo photo={p} ratio="1 / 1" /></Reveal>)}
      </section>

      <section id="money" className="ab-band">
        <Reveal className="ab-narrow">
          <p className="ab-eyebrow">Where the money goes</p>
          <h2>Tenant pays. Landlord receives. Nothing hidden in between.</h2>
        </Reveal>
        <div className="ab-three">
          {[["Tenants", "Pay exactly the amount they choose. No added charge. All of it counts toward rent."], ["Landlords", "Receive the rent less the payment provider's fees, shown line by line on every payout."], ["Both", "See the same up-to-date record of every payment, so there is nothing to argue about."]].map(([t, b], i) => (
            <Reveal key={t} delay={i * 0.1}><h3>{t}</h3><p>{b}</p></Reveal>
          ))}
        </div>
        <Reveal className="ab-ledger">
          <h3>What a landlord's payout shows</h3>
          {FEE_EXAMPLE ? (
            <dl>
              <div><dt>Rent collected</dt><dd>{formatKes(FEE_EXAMPLE.rent)}</dd></div>
              <div><dt>Payment fee</dt><dd>− {formatKes(FEE_EXAMPLE.collectionFee)}</dd></div>
              <div><dt>Transfer fee</dt><dd>− {formatKes(FEE_EXAMPLE.transferFee)}</dd></div>
              <div><dt>Sent to the landlord</dt><dd>{formatKes(FEE_EXAMPLE.rent - FEE_EXAMPLE.collectionFee - FEE_EXAMPLE.transferFee)}</dd></div>
            </dl>
          ) : <p>Rent collected − payment fee − transfer fee = amount sent to the landlord</p>}
          <p className="ab-small">The provider's current fees apply. Landlords see the exact figures on every payout before and after it is sent. Something wrong with a payment? Email {CONTACT_EMAIL} or raise it from your account.</p>
        </Reveal>
      </section>

      <section id="features" className="ab-section">
        <Reveal className="ab-narrow"><p className="ab-eyebrow">What you get</p><h2>Six things, done properly.</h2></Reveal>
        <ul className="ab-features">
          {FEATURES.map(([title, body, who], i) => (
            <Reveal as="li" key={title} delay={(i % 3) * 0.08}><h3>{title}</h3><p>{body}</p><span>For {who.toLowerCase()}</span></Reveal>
          ))}
        </ul>
      </section>

      <section id="trust-and-safety" className="ab-band ab-dark">
        <Reveal className="ab-narrow"><p className="ab-eyebrow">Our commitments</p><h2>What we will always do, and never do.</h2></Reveal>
        <ul className="ab-commit">
          {[["Landlords are reviewed.", "Landlords submit details for review before they can list."], ["Your information is protected.", "Private information is visible only to the people who need it, and important activity is recorded."], ["We never ask for your M-Pesa PIN", "and we do not store your card details."], ["We do not sell personal information.", ""]].map(([a, b], i) => (
            <Reveal as="li" key={a} delay={i * 0.08}><strong>{a}</strong> {b}</Reveal>
          ))}
        </ul>
      </section>

      <section id="why-we-ask" className="ab-section ab-split">
        <Reveal><p className="ab-eyebrow">Your information</p><h2>Every question we ask has a reason.</h2></Reveal>
        <Reveal delay={0.1}><p>Your name, your phone number, a landlord's documents. We walk through each one: what we ask, why, and who sees it.</p><Link to="/why-we-ask" className="ab-link">Read why we ask</Link></Reveal>
      </section>

      <section id="company" className="ab-band">
        <Reveal className="ab-narrow">
          <p className="ab-eyebrow">Who runs it</p>
          <p>HousePlug Kenya is operated by {OPERATOR}, Kenya.</p>
          {COMPANY_DETAILS.length > 0 && <dl className="ab-company">{COMPANY_DETAILS.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>}
          <p>Questions, complaints, or requests about your data: <a href={`mailto:${CONTACT_EMAIL}`} className="ab-link">{CONTACT_EMAIL}</a>. For phone support, use the Call, WhatsApp, or SMS links in the footer.</p>
          <p className="ab-small">Last updated {LAST_UPDATED}.</p>
        </Reveal>
      </section>

      <section id="faq" className="ab-section ab-narrow">
        <Reveal><p className="ab-eyebrow">Questions</p><h2>Questions people ask.</h2></Reveal>
        <div className="ab-faq">
          {FAQ.map(({ q, a }, i) => (
            <Reveal key={q} delay={Math.min(i, 4) * 0.04}><details><summary>{q}</summary><p>{a}</p></details></Reveal>
          ))}
        </div>
      </section>

      <section className="ab-cta">
        <Reveal><h2>Ready to get started?</h2><div className="ab-actions"><Link to="/" className="ab-btn ab-btn-solid">Find a house</Link><Link to="/sign-up" className="ab-btn">List your property</Link></div></Reveal>
      </section>
    </div>
  );
}
