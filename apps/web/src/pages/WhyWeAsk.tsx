import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HouseJourney, type JourneyChapter } from "@/components/story/HouseJourney";
import { ReadingBar, Reveal, Words } from "@/components/story/motion";
import { CONTACT_EMAIL } from "./aboutConfig";

// Everything on this page restates what the Privacy Policy already says, in plain words. It adds no new promise and no detail about how
// the service is built. If the policy changes, change this page with it.

const ask = (what: string, why: ReactNode) => (
  <>
    <p><strong className="text-[var(--s-ink)]">What we ask:</strong> {what}</p>
    <p>{why}</p>
  </>
);

const CHAPTERS: JourneyChapter[] = [
  { id: "sign-in", eyebrow: "Sign-in details", title: "So the account is yours.", body: ask("Your name and email address, and a password or Google sign-in.", "Your name and email identify your account, and the password or Google sign-in proves it is you. Google provides basic profile information for sign-in only.") },
  { id: "phone", eyebrow: "Phone number", title: "So the right person can reach you.", body: ask("A phone number.", "It is used so landlords can follow up on viewing requests, and for account or payment-related communication, as relevant to your role.") },
  { id: "landlord-documents", eyebrow: "Landlord identity and KRA documents", title: "So listings are real.", body: ask("Identity and KRA documents, from landlords only.", "They are collected to review landlord eligibility and help protect rental listings from fraudulent accounts.") },
  { id: "viewings", eyebrow: "Viewing requests", title: "So a viewing can actually happen.", body: ask("Your name, phone number, the house you chose and your preferred time.", "These are shared with the landlord of that house so they can contact you and arrange the viewing.") },
  { id: "payments", eyebrow: "Payment and message records", title: "So the record is always right.", body: ask("Payment records, and messages sent through the service.", "They are used to confirm payments, maintain rent records, and give you notifications in the app or as opted-in phone alerts. We do not ask for or store your M-Pesa PIN or full card details.") },
];

export default function WhyWeAsk() {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="story">
      <ReadingBar />
      <div className="story-wrap grid gap-6 pb-16 pt-20 lg:pt-28">
        <p className="story-eyebrow">Why we ask for information</p>
        <h1 className="max-w-4xl text-[clamp(2.6rem,6.4vw,5.4rem)]"><Words text="Every question we ask has a reason." /></h1>
        <Reveal delay={0.5}><p className="story-lede">Five things we ask for, one at a time. For each: what we ask, and why. Scroll, and the house lights up one window at a time.</p></Reveal>
      </div>
      <hr className="story-rule" />
      <HouseJourney chapters={CHAPTERS} tone="wine" label="The information we ask for, and why" />

      <div className="story-dark">
        <div className="story-wrap grid gap-8 py-24 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <div className="grid gap-4">
            <p className="story-eyebrow !text-[#f0b9a1]">What stays true</p>
            <h2 className="text-[clamp(2rem,4vw,3.4rem)] !text-white">We do not sell personal information.</h2>
            <Reveal><p className="max-w-lg text-lg leading-8 text-[#f1e3df]">Access to private account information is limited by role. Read the full <Link to="/privacy" className="underline underline-offset-4">Privacy Policy</Link> and the <Link to="/terms" className="underline underline-offset-4">Terms</Link>, or write to <a className="underline underline-offset-4" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> with any question about your data.</p></Reveal>
          </div>
          <Reveal className="flex flex-wrap content-center gap-3"><Link to="/privacy" className="story-btn" data-kind="primary">Privacy Policy</Link><Link to="/about" className="story-btn" data-kind="line">Back to About</Link></Reveal>
        </div>
      </div>
    </div>
  );
}
