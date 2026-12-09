import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useScroll } from "framer-motion";
import { House3D } from "@/components/story/House3D";
import { ReadingBar, Reveal, Words } from "@/components/story/motion";
import { CONTACT_EMAIL, OPERATOR } from "./aboutConfig";
import { EFFECTIVE_DATE, POLICY_VERSION } from "./legalConfig";

export const legalLink = "story-link";
export const Mail = () => <a className={legalLink} href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export interface LegalSection { id: string; title: string; body: ReactNode }

/** The section currently under the top of the screen, for the contents rail. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0] ?? "");
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const seen = new Map<string, number>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Infinity);
      const best = [...seen.entries()].filter(([, t]) => t !== Infinity).sort((a, b) => Math.abs(a[1] - 120) - Math.abs(b[1] - 120))[0];
      if (best) setActive(best[0]);
    }, { rootMargin: "-90px 0px -55% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [ids]);
  return active;
}

/** One layout for every legal page: plain-language summary, a contents rail that follows you, numbered sections with stable anchors, and the way to reach us. */
export function LegalDoc({ title, sub, summary, sections, other }: {
  title: string; sub: string; summary: string[]; sections: LegalSection[]; other: { to: string; label: string };
}) {
  const { hash } = useLocation();
  const ids = sections.map((s) => s.id);
  const active = useActiveSection(ids);
  const { scrollY } = useScroll();
  const [turn, setTurn] = useState(0);
  useEffect(() => scrollY.on("change", (v) => setTurn(Math.min(1, v / 1400))), [scrollY]);

  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="story">
      <ReadingBar />
      <div className="story-wrap grid items-center gap-6 pb-14 pt-16 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:pt-24">
        <div className="grid gap-5">
          <p className="story-eyebrow">Legal</p>
          <h1 className="text-[clamp(2.4rem,5.6vw,4.6rem)]"><Words text={title} /></h1>
          <Reveal delay={0.4}><p className="story-lede">{sub}</p></Reveal>
          <Reveal delay={0.55}><p className="text-sm text-[var(--s-mute)]">Effective {EFFECTIVE_DATE} · Version {POLICY_VERSION} · {OPERATOR}, Kenya</p></Reveal>
        </div>
        <div className="hidden justify-center lg:flex" aria-hidden><House3D tone="ink" lit={Math.round(turn * 3)} spin={[-40, 30]} style={{ transform: "scale(0.9)" }} /></div>
      </div>

      <div className="story-band">
        <div className="story-wrap grid gap-8 py-14 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
          <h2 className="text-3xl">In short</h2>
          <div>
            <ul className="grid gap-4">
              {summary.map((s, i) => <Reveal as="li" key={s} delay={i * 0.05} className="flex gap-4 border-t border-[var(--s-line)] pt-4 leading-7 text-[var(--s-ink)]"><span className="font-[var(--font-display)] text-[var(--s-wine)] tabular-nums">{i + 1}</span><span>{s}</span></Reveal>)}
            </ul>
            <p className="mt-6 text-xs text-[var(--s-mute)]">This summary helps you read the document. The full text below is what applies.</p>
          </div>
        </div>
      </div>

      <div className="story-wrap grid gap-12 py-16 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-16">
        <nav aria-label="Contents" className="hidden lg:block">
          <div className="sticky top-28">
            <p className="story-eyebrow mb-4">Contents</p>
            <ol className="grid gap-0.5 border-l border-[var(--s-line)] text-sm">
              {sections.map((s, i) => (
                <li key={s.id}><a href={`#${s.id}`} className="-ml-px block border-l-2 py-1.5 pl-4 transition-colors duration-300" style={{ borderColor: active === s.id ? "var(--s-wine)" : "transparent", color: active === s.id ? "var(--s-ink)" : "var(--s-mute)", fontWeight: active === s.id ? 600 : 400 }}>{i + 1}. {s.title}</a></li>
              ))}
            </ol>
          </div>
        </nav>
        <article className="grid min-w-0 gap-16">
          <details className="rounded-xl border border-[var(--s-line)] p-4 lg:hidden">
            <summary className="cursor-pointer font-semibold">Contents</summary>
            <ol className="mt-3 grid gap-1.5 text-sm">{sections.map((s, i) => <li key={s.id}><a href={`#${s.id}`} className="text-[var(--s-ink-2)]">{i + 1}. {s.title}</a></li>)}</ol>
          </details>
          {sections.map((s, i) => (
            <Reveal key={s.id} y={18} className="scroll-mt-28">
              <div id={s.id} className="scroll-mt-28 border-t border-[var(--s-ink)] pt-6">
                <h2 className="text-[clamp(1.6rem,2.6vw,2.2rem)]"><span className="mr-3 text-[var(--s-wine)] tabular-nums">{i + 1}</span>{s.title}</h2>
                <div className="story-prose mt-5">{s.body}</div>
              </div>
            </Reveal>
          ))}
          <p className="border-t border-[var(--s-line)] pt-6 text-[var(--s-ink-2)]">Questions about this document: <Mail />. Also read the <Link to={other.to} className={legalLink}>{other.label}</Link>.</p>
        </article>
      </div>
    </div>
  );
}
