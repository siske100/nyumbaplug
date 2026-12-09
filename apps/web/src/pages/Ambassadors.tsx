import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useInView, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { TIERS, pct } from "@/pages/ambassador/format";

const EASE = [0.22, 1, 0.36, 1] as const;
const GREEN = "#1f8f5f";
const AMBER = "#f2b04a";
const SOFT = "rgba(31,143,95,0.14)";

const STEPS = [
  ["Apply", "Create an account, confirm your email and send your ID and KRA PIN."],
  ["Get verified", "Our team checks your documents and authorizes you, usually within a day or two."],
  ["Share your code", "Landlords who sign up with your link or code are yours for as long as they stay."],
  ["Earn every month", "You earn a share of each plan payment they make. We pay you by M-Pesa after each month ends."],
];

/** Fades and lifts into view once. With reduced motion it simply shows. */
function Rise({ children, delay = 0, x = 0, y = 18, className }: { children: ReactNode; delay?: number; x?: number; y?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial={{ opacity: 0, x, y }} whileInView={{ opacity: 1, x: 0, y: 0 }} viewport={{ once: true, margin: "0px 0px -10% 0px" }} transition={{ duration: 0.7, delay, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** A headline whose words rise into place one after another. */
function Words({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <h1 className={className}>{text}</h1>;
  return (
    <h1 className={className} aria-label={text}>
      {text.split(" ").map((w, i) => (
        <span key={i} aria-hidden className="inline-block overflow-hidden pb-1 align-bottom">
          <motion.span className="inline-block" initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ duration: 0.7, delay: 0.08 * i, ease: EASE }}>{w}&nbsp;</motion.span>
        </span>
      ))}
    </h1>
  );
}

/** A line that draws itself when it scrolls into view. */
function Draw({ d, stroke, width = 3, delay = 0, fill = "none", dash }: { d: string; stroke: string; width?: number; delay?: number; fill?: string; dash?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.path d={d} fill={fill} stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash}
      initial={reduce ? false : { pathLength: 0, opacity: 0 }} whileInView={{ pathLength: 1, opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.9, delay, ease: EASE }} />
  );
}
/** A shape that pops in. */
function Pop({ children, delay = 0, origin = "50% 50%" }: { children: ReactNode; delay?: number; origin?: string }) {
  const reduce = useReducedMotion();
  return <motion.g style={{ transformOrigin: origin, transformBox: "fill-box" }} initial={reduce ? false : { scale: 0, opacity: 0 }} whileInView={{ scale: 1, opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay, ease: EASE }}>{children}</motion.g>;
}

/* ---------- the four pictures: 120 x 90, drawn in the page's own colours ---------- */

/** 1. Apply: a form with an ID card on top. */
function PictureApply() {
  return (
    <svg viewBox="0 0 120 90" role="img" aria-label="A form being filled in, with an ID card" className="h-full w-full">
      <Draw d="M26 10h50a4 4 0 0 1 4 4v62a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z" stroke="currentColor" width={2.5} fill={SOFT} />
      <Draw d="M32 24h30M32 34h38M32 44h24" stroke="currentColor" width={2.5} delay={0.3} />
      <Pop delay={0.6} origin="100% 100%"><rect x="58" y="50" width="48" height="30" rx="4" fill="#fff" stroke={GREEN} strokeWidth="2.5" /><circle cx="70" cy="61" r="5" fill={GREEN} /><path d="M64 74c1-5 11-5 12 0" stroke={GREEN} strokeWidth="2.5" fill="none" strokeLinecap="round" /><path d="M82 59h16M82 67h12" stroke={AMBER} strokeWidth="2.5" strokeLinecap="round" /></Pop>
    </svg>
  );
}
/** 2. Get verified: a shield with a tick. */
function PictureVerified() {
  return (
    <svg viewBox="0 0 120 90" role="img" aria-label="A shield with a tick: your documents are checked" className="h-full w-full">
      <Draw d="M60 8l30 11v22c0 20-13 33-30 41C43 74 30 61 30 41V19z" stroke={GREEN} width={3} fill={SOFT} />
      <Draw d="M46 44l10 10 20-22" stroke={GREEN} width={5} delay={0.6} />
      <Pop delay={0.9}><circle cx="96" cy="20" r="3" fill={AMBER} /></Pop>
      <Pop delay={1}><circle cx="24" cy="30" r="2.5" fill={AMBER} /></Pop>
      <Pop delay={1.1}><circle cx="100" cy="64" r="2" fill={GREEN} /></Pop>
    </svg>
  );
}
/** 3. Share your code: a phone showing a code, with links flying out to landlords. */
function PictureShare() {
  return (
    <svg viewBox="0 0 120 90" role="img" aria-label="A phone showing your code, shared with landlords" className="h-full w-full">
      <Draw d="M18 8h30a4 4 0 0 1 4 4v66a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z" stroke="currentColor" width={2.5} fill={SOFT} />
      <Pop delay={0.4}><rect x="20" y="30" width="26" height="14" rx="3" fill="#fff" stroke={GREEN} strokeWidth="2" /><path d="M24 37h18" stroke={GREEN} strokeWidth="3" strokeLinecap="round" strokeDasharray="1 5" /></Pop>
      <Draw d="M56 36c12-14 22-16 34-12" stroke={AMBER} width={2.5} delay={0.7} dash="2 6" />
      <Draw d="M56 46h34" stroke={AMBER} width={2.5} delay={0.8} dash="2 6" />
      <Draw d="M56 56c12 14 22 16 34 12" stroke={AMBER} width={2.5} delay={0.9} dash="2 6" />
      {[[100, 24], [100, 46], [100, 68]].map(([cx, cy], i) => (
        <Pop key={i} delay={1.1 + i * 0.12}><circle cx={cx} cy={cy! - 4} r="5" fill={GREEN} /><path d={`M${cx! - 9} ${cy! + 12}c1-9 17-9 18 0`} stroke={GREEN} strokeWidth="3" fill="none" strokeLinecap="round" /></Pop>
      ))}
    </svg>
  );
}
/** 4. Earn every month: a phone receiving money, with coins. */
function PictureEarn() {
  const reduce = useReducedMotion();
  return (
    <svg viewBox="0 0 120 90" role="img" aria-label="Money arriving on your phone each month" className="h-full w-full">
      <Draw d="M40 8h40a4 4 0 0 1 4 4v66a4 4 0 0 1-4 4H40a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z" stroke="currentColor" width={2.5} fill={SOFT} />
      <Pop delay={0.4}><rect x="42" y="24" width="36" height="22" rx="4" fill="#fff" stroke={GREEN} strokeWidth="2" /><path d="M48 32h24M48 39h14" stroke={GREEN} strokeWidth="2.5" strokeLinecap="round" /></Pop>
      {[[18, 64, 0.7], [102, 52, 0.85], [96, 20, 1]].map(([cx, cy, d], i) => (
        <motion.g key={i} initial={reduce ? false : { y: -16, opacity: 0 }} whileInView={{ y: 0, opacity: 1 }} viewport={{ once: true }} transition={{ type: "spring", stiffness: 160, damping: 11, delay: d }}>
          <circle cx={cx} cy={cy} r="9" fill={AMBER} stroke="#c98a22" strokeWidth="2" /><text x={cx} y={cy! + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#7a4e08">K</text>
        </motion.g>
      ))}
      <Draw d="M48 62l6 6 12-14" stroke={GREEN} width={4} delay={0.9} />
    </svg>
  );
}
const PICTURES = [PictureApply, PictureVerified, PictureShare, PictureEarn];

/* ---------- growth: the real rate tiers drawn as a staircase ---------- */

function CountUp({ to, format }: { to: number; format: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const [n, setN] = useState(reduce ? to : 0);
  useEffect(() => { if (seen && !reduce) { const c = animate(0, to, { duration: 1.4, ease: EASE, onUpdate: setN }); return () => c.stop(); } }, [seen, reduce, to]);
  return <span ref={ref}>{format(n)}</span>;
}

function GrowthPicture() {
  // A line graph of the real rule: the rate you earn (up) against your active paying clients (across). It steps up at each tier.
  const W = 380, H = 230, L = 40, R = 14, T = 14, B = 34, XMAX = 120, YMIN = 5, YMAX = 11;
  const x = (c: number) => L + (c / XMAX) * (W - L - R);
  const y = (r: number) => T + (1 - (r - YMIN) / (YMAX - YMIN)) * (H - T - B);
  const rates = TIERS.map((t) => t.bp / 100);
  const path = TIERS.map((t, i) => {
    const r = rates[i]!, from = i === 0 ? 0 : t.from;
    return `${i === 0 ? `M${x(from)} ${y(r)}` : `V${y(r)}`} H${x(i + 1 < TIERS.length ? TIERS[i + 1]!.from : XMAX)}`;
  }).join(" ");
  const grid = [6, 7, 8, 9, 10];
  const ticks = [1, 20, 50, 100];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Line graph: your rate rises from 6% to 10% as your active paying clients grow from 1 to 100 or more" className="h-auto w-full text-graphite-300">
      {grid.map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="currentColor" strokeOpacity="0.18" strokeDasharray="3 5" />
          <text x={L - 8} y={y(g) + 4} textAnchor="end" fontSize="11" fill="currentColor" fillOpacity="0.8">{g}%</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="currentColor" strokeOpacity="0.4" />
      {ticks.map((c) => (
        <g key={c}>
          <line x1={x(c)} x2={x(c)} y1={H - B} y2={H - B + 5} stroke="currentColor" strokeOpacity="0.4" />
          <text x={x(c)} y={H - B + 18} textAnchor="middle" fontSize="11" fill="currentColor" fillOpacity="0.8">{c === 100 ? "100+" : c}</text>
        </g>
      ))}
      <text x={(L + W - R) / 2} y={H - 2} textAnchor="middle" fontSize="11" fill="currentColor" fillOpacity="0.8">Active paying clients</text>
      <Draw d={path} stroke={GREEN} width={3.5} delay={0.2} />
      {TIERS.map((t, i) => (
        <Pop key={t.bp} delay={0.6 + i * 0.25}>
          <circle cx={x(i === 0 ? 1 : t.from)} cy={y(t.bp / 100)} r="5.5" fill={AMBER} stroke="#fff" strokeWidth="2" />
          <text x={x(i === 0 ? 1 : t.from) + 2} y={y(t.bp / 100) - 12} fontSize="12" fontWeight="700" fill={GREEN}>{pct(t.bp)}</text>
        </Pop>
      ))}
    </svg>
  );
}

export default function Ambassadors() {
  const reduce = useReducedMotion();
  const fade = (delay: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease: EASE } });
  const top = TIERS[TIERS.length - 1]!;
  return (
    <div className="mx-auto grid max-w-4xl gap-8 px-2 py-6 sm:gap-12 sm:px-6 sm:py-8">
      <header>
        <Words text="Earn as a HousePlug ambassador" className="text-[1.575rem] sm:text-4xl" />
        <motion.p className="mt-1.5 max-w-2xl text-[0.8rem] text-graphite-300 sm:mt-2 sm:text-lg" {...fade(0.5)}>Help landlords in your area manage their houses and collect rent in one place, and earn a share of what they pay for as long as they stay.</motion.p>
        <motion.div className="mt-3.5 flex flex-wrap gap-2 sm:mt-5 sm:gap-3" {...fade(0.65)}>
          <motion.div whileHover={reduce ? undefined : { y: -2 }} whileTap={reduce ? undefined : { scale: 0.97 }}><Link to="/ambassadors/join"><Button magnetic className="px-3 py-1.5 text-xs sm:px-4 sm:py-2.5 sm:text-[0.95rem]">Apply now</Button></Link></motion.div>
          <motion.div whileHover={reduce ? undefined : { y: -2 }} whileTap={reduce ? undefined : { scale: 0.97 }}><Link to="/sign-in" className="inline-flex items-center rounded-full bg-white/10 px-3.5 py-1.5 text-xs transition-colors hover:bg-white/15 sm:px-5 sm:py-2 sm:text-base">I already have an account</Link></motion.div>
        </motion.div>
      </header>

      <Rise>
        <section className="grid gap-1"><h2 className="text-[1.05rem] sm:text-2xl">How it works</h2>
          <ol className="relative mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain px-1 pb-2 pt-1 sm:mt-5 sm:grid sm:grid-flow-row sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:px-0 sm:pb-0 sm:pt-0 lg:grid-cols-4">
            {STEPS.map(([t, d], i) => {
              const Picture = PICTURES[i]!;
              return (
                <motion.li key={t} className="relative grid w-[70%] shrink-0 snap-start content-start gap-1.5 rounded-xl bg-white/5 p-3 text-center transition-colors hover:bg-white/10 sm:w-auto sm:shrink sm:gap-2 sm:p-4"
                  initial={reduce ? false : { opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -8% 0px" }}
                  transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }} whileHover={reduce ? undefined : { y: -4 }}>
                  <div className="mx-auto h-20 w-full max-w-[10.5rem] text-graphite-300 sm:h-28"><Picture /></div>
                  <p className="text-xs text-ember-300 sm:text-sm">Step {i + 1}</p><p className="text-base sm:text-lg">{t}</p><p className="text-xs text-graphite-300 sm:text-sm">{d}</p>
                </motion.li>
              );
            })}
          </ol>
        </section>
      </Rise>

      <Rise>
        <section className="grid gap-1"><h2 className="text-[1.05rem] sm:text-2xl">Watch your earnings grow</h2>
          <p className="mt-1 text-[0.8rem] text-graphite-300 sm:text-base">Your rate steps up as more of your landlords stay and pay. The line steps up each time you reach the next tier.</p>
          <div className="mt-3 grid items-center gap-3 md:mt-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] md:gap-5">
            <GrowthPicture />
            <div className="grid gap-1 text-center md:text-left">
              <p className="text-xs text-graphite-300 sm:text-sm">From the first client to the top tier</p>
              <p className="text-3xl font-bold sm:text-4xl"><CountUp to={TIERS[0]!.bp / 100} format={(n) => `${n.toFixed(0)}%`} /> <span className="text-xl text-ember-300 sm:text-2xl">→</span> <CountUp to={top.bp / 100} format={(n) => `${n.toFixed(0)}%`} /></p>
              <p className="text-xs text-graphite-300 sm:text-sm">of every plan payment that clears, for as long as they stay.</p>
            </div>
          </div>
        </section>
      </Rise>

      <Rise>
        <section className="grid gap-1"><h2 className="text-[1.05rem] sm:text-2xl">What you earn</h2>
          <p className="mt-1 text-[0.8rem] text-graphite-300 sm:text-base">A percentage of every plan payment your landlords make. The more active paying clients you have, the higher your rate.</p>
          <ul className="mt-3 grid gap-1 sm:mt-4">
            {TIERS.map((t, i) => (
              <motion.li key={t.bp} className="flex items-center justify-between rounded-lg px-2 py-2 text-xs odd:bg-white/5 sm:px-3 sm:py-3 sm:text-base" initial={reduce ? false : { opacity: 0, x: -16 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                transition={{ duration: 0.5, delay: i * 0.08, ease: EASE }} whileHover={reduce ? undefined : { x: 4 }}>
                <span>{t.label}</span>
                <motion.span className="text-base sm:text-xl" initial={reduce ? false : { opacity: 0, scale: 0.7 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.2 + i * 0.08, ease: EASE }}>{pct(t.bp)}</motion.span>
              </motion.li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-graphite-400 sm:mt-3 sm:text-sm">Nothing is earned on free trials, only on payments that clear. You can watch every referral and every shilling in your own dashboard.</p>
        </section>
      </Rise>

      <Rise>
        <section className="grid gap-1"><h2 className="text-[1.05rem] sm:text-2xl">What we ask</h2>
          <ul className="mt-2 grid list-disc gap-1.5 pl-4 text-xs text-graphite-300 sm:mt-3 sm:gap-2 sm:pl-5 sm:text-base">
            {[
              "A national ID, a KRA PIN and an M-Pesa number in your own name.",
              "An authenticator app on your phone. It protects your earnings.",
              "Honest selling: no false promises, and no collecting money or documents from landlords.",
              "No referring yourself or people in your own household. Our system checks, and suspicious activity is reviewed by our team.",
            ].map((line, i) => (
              <motion.li key={line} initial={reduce ? false : { opacity: 0, x: -12 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: i * 0.08, ease: EASE }}>{line}</motion.li>
            ))}
          </ul>
        </section>
      </Rise>
    </div>
  );
}