import { useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { api } from "@/api";
import { isDemo } from "@/api/demo";
import type { AmbassadorApplication, AmbassadorSummary } from "@/api/types";
import { BarChart, Donut, Meter, ProgressRing } from "@/components/dash/charts";
import { Item, Stagger } from "@/components/dash/motion";
import { Hero, Section } from "@/components/dash/Section";
import { Figures } from "@/components/dash/Figures";
import { StatCard } from "@/components/dash/StatCard";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field } from "@/components/ui/Field";
import { FileField } from "@/components/ui/FileField";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive, useLiveMutation } from "@/features/live";
import { formatKes } from "@/lib/format";
import { bucketByMonth, lastMonths, monthDelta } from "@/lib/months";
import { AMBASSADOR_AGREEMENT } from "./agreement";
import { TIERS, pct } from "./format";

const EASE = [0.22, 1, 0.36, 1] as const;

/** Fades and lifts its children into view once. With reduced motion it simply shows. */
function Rise({ children, delay = 0, x = 0, y = 14, className }: { children: ReactNode; delay?: number; x?: number; y?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial={{ opacity: 0, x, y }} whileInView={{ opacity: 1, x: 0, y: 0 }} viewport={{ once: true, margin: "0px 0px -8% 0px" }} transition={{ duration: 0.6, delay, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** The referral code, one character at a time. */
function Code({ value }: { value: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <span className="tracking-[0.18em]">{value}</span>;
  return (
    <span className="inline-flex tracking-[0.18em]" aria-label={value}>
      {value.split("").map((ch, i) => (
        <motion.span key={`${ch}-${i}`} aria-hidden initial={{ opacity: 0, y: 18, rotateX: -70 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ duration: 0.55, delay: 0.15 + i * 0.07, ease: EASE }} style={{ display: "inline-block" }}>{ch}</motion.span>
      ))}
    </span>
  );
}

/** A status message that fades in and lifts slightly. */
function Notice({ title, children }: { title: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
      <Panel className="p-6"><h2 className="text-xl">{title}</h2><p className="mt-1 text-graphite-300">{children}</p></Panel>
    </motion.div>
  );
}

function Application({ s }: { s: AmbassadorSummary }) {
  const reduce = useReducedMotion();
  const [f, setF] = useState({ nationalId: "", kraPin: "", area: "", payoutPhone: "" });
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const [problem, setProblem] = useState<string>();
  const apply = useLiveMutation("ambassador", (input: AmbassadorApplication) => api.ambassador.apply(input));
  const submit = () => {
    if (!front || !back) return setProblem("Upload the front and back of your national ID.");
    setProblem(undefined);
    apply.mutate({ ...f, idFront: front, idBack: back, agree });
  };
  const field = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.5, delay: 0.1 + i * 0.07, ease: EASE } });
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE }}>
      <Panel tone="hero" className="grid gap-4 p-5 sm:p-7">
        <h2 className="text-2xl">Apply to become an ambassador</h2>
        <p className="text-graphite-300">An admin checks your documents and then authorizes you. When you are active you get a personal code to share.</p>
        <AnimatePresence>
          {s.reviewNote && (
            <motion.p key="note" role="alert" initial={reduce ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden rounded-lg border border-ember-400/40 bg-ember-500/10 p-3 text-sm">
              Please fix this and send again: {s.reviewNote}
            </motion.p>
          )}
        </AnimatePresence>
        <div className="grid gap-4 sm:grid-cols-2">
          <motion.div {...field(0)}><Field label="National ID number" inputMode="numeric" value={f.nationalId} onChange={(e) => setF({ ...f, nationalId: e.target.value })} /></motion.div>
          <motion.div {...field(1)}><Field label="KRA PIN" value={f.kraPin} onChange={(e) => setF({ ...f, kraPin: e.target.value.toUpperCase() })} placeholder="A123456789B" /></motion.div>
          <motion.div {...field(2)}><Field label="Where will you work?" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} hint="A town or estate, for example Kisumu or Kasarani." /></motion.div>
          <motion.div {...field(3)}><Field label="M-Pesa number for your commission" type="tel" inputMode="tel" value={f.payoutPhone} onChange={(e) => setF({ ...f, payoutPhone: e.target.value })} hint="It must be a number registered in your own name." /></motion.div>
          <motion.div {...field(4)}><FileField label="National ID, front" file={front} onPick={setFront} /></motion.div>
          <motion.div {...field(5)}><FileField label="National ID, back" file={back} onPick={setBack} /></motion.div>
        </div>
        <details className="rounded-lg border border-white/10 p-3 text-sm text-graphite-300">
          <summary className="cursor-pointer text-bone">Read the ambassador agreement</summary>
          <ul className="mt-3 grid list-disc gap-2 pl-5">
            {AMBASSADOR_AGREEMENT.map((line, i) => (
              <motion.li key={line} initial={reduce ? false : { opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.4, delay: i * 0.05, ease: EASE }}>{line}</motion.li>
            ))}
          </ul>
        </details>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read and accept the ambassador agreement.</label>
        <ErrorNote error={apply.error} />
        <AnimatePresence>
          {problem && <motion.p key="problem" role="alert" initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: [0, -6, 6, -3, 0] }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }} className="text-sm text-danger">{problem}</motion.p>}
        </AnimatePresence>
        <motion.div whileTap={reduce ? undefined : { scale: 0.97 }} className="w-fit"><Button loading={apply.isPending} disabled={!agree} onClick={submit}>Send my application</Button></motion.div>
      </Panel>
    </motion.div>
  );
}

const FUNNEL: { key: keyof AmbassadorSummary["funnel"]; label: string; color: string }[] = [
  { key: "signedUp", label: "Signed up", color: "var(--hp-chart-4)" },
  { key: "settingUp", label: "Setting up their account", color: "var(--hp-chart-2)" },
  { key: "verified", label: "Verified, trial not started", color: "var(--hp-chart-2)" },
  { key: "trial", label: "On a free trial", color: "var(--hp-chart-3)" },
  { key: "paying", label: "Paying", color: "var(--hp-chart-1)" },
  { key: "lapsed", label: "Lapsed or trial ended", color: "var(--hp-danger)" },
];

function Dashboard({ s }: { s: AmbassadorSummary }) {
  const reduce = useReducedMotion();
  const demo = isDemo();
  const link = `${location.origin}/sign-up?ref=${s.code ?? ""}`;
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* the link is shown, so it can be copied by hand */ } };
  const share = `https://wa.me/?text=${encodeURIComponent(`Manage your rental houses and collect rent in one place. Free 14-day trial: ${link}`)}`;
  const next = s.nextTierAt === null ? "Top rate reached" : `${s.nextTierAt - s.activeClients} more active clients for ${pct(s.nextTierRateBp ?? 0)}`;
  const f = s.funnel;
  const funnelMax = Math.max(1, ...FUNNEL.map((row) => f[row.key]));
  const commissions = useLive("ambassador", "commissions", () => api.ambassador.commissions());
  const months = lastMonths(6);
  const earned = bucketByMonth(months, (commissions.data ?? []).filter((c) => c.status !== "cancelled"), (c) => `${c.month}T00:00:00`, (c) => c.amount);
  const tierProgress = s.nextTierAt === null ? 1 : Math.min(1, s.activeClients / s.nextTierAt);
  return (
    <Stagger className="grid min-w-0 gap-4" gap={0.07}>
      <Item>
        <Hero
          eyebrow="Your referral code"
          title={<Code value={s.code ?? ""} />}
          sub={<span className="break-all">{link}</span>}
          actions={<>
            <motion.div whileHover={reduce ? undefined : { y: -2 }} whileTap={reduce ? undefined : { scale: 0.96 }}>
              <Button size="sm" onClick={copy}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={copied ? "copied" : "copy"} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} className="inline-block">{copied ? "Copied" : "Copy link"}</motion.span>
                </AnimatePresence>
              </Button>
            </motion.div>
            {demo
              ? <Button size="sm" variant="glass" disabled>WhatsApp sharing disabled in demo</Button>
              : <motion.a href={share} target="_blank" rel="noreferrer" whileHover={reduce ? undefined : { y: -2 }} whileTap={reduce ? undefined : { scale: 0.96 }} className="glass-quiet inline-flex items-center rounded-[11px] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Share on WhatsApp</motion.a>}
          </>}
        />
        <Rise delay={0.2} y={8}><p className="mt-3 px-1 text-sm text-[var(--hp-text-3)]">A landlord counts as yours when they sign up with this link or code. You earn only on plan payments that clear, never on free trials.</p></Rise>
      </Item>

      <Item>
        <Figures lead>
          <StatCard label="Earned this month" value={s.thisMonthKes} format={(n) => formatKes(n)} note={`${formatKes(s.accruedKes)} not yet on a statement`} spark={earned} delta={monthDelta(earned)} />
          <StatCard label="Active paying clients" value={s.activeClients} note={next} tone="blue" />
          <StatCard label="Your rate" value={pct(s.rateBp)} note="Of each cleared plan payment" tone="violet" emphasis />
          <StatCard label="Paid to you so far" value={s.paidKes} format={(n) => formatKes(n)} note={s.preparedKes > 0 ? `${formatKes(s.preparedKes)} being paid` : "M-Pesa after each month"} tone="amber" />
        </Figures>
      </Item>

      <Item>
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]">
          <Rise x={-24} y={0}>
            <Section eyebrow="Last 6 months" title="Commission earned">
              <BarChart height={236} ariaLabel="Commission earned per month" labels={months.map((m) => m.label)} series={[{ name: "Commission", values: earned, color: "var(--hp-chart-1)", format: (n) => formatKes(n) }]} emptyLabel="Commission appears when a referred landlord pays" />
            </Section>
          </Rise>
          <Rise x={24} y={0} delay={0.1}>
            <Section eyebrow="Rates" title="Your tier">
              <div className="grid gap-4">
                <div className="flex items-center gap-4">
                  <motion.div initial={reduce ? false : { scale: 0.7, rotate: -90, opacity: 0 }} whileInView={{ scale: 1, rotate: 0, opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.8, ease: EASE }}>
                    <ProgressRing value={tierProgress} size={104} thickness={9} ariaLabel={`${Math.round(tierProgress * 100)} percent of the way to the next rate`}>
                      <div><p className="hp-figure text-xl">{pct(s.rateBp)}</p><p className="text-[10px] text-[var(--hp-text-3)]">now</p></div>
                    </ProgressRing>
                  </motion.div>
                  <p className="text-sm text-[var(--hp-text-2)]">{next}.</p>
                </div>
                <p className="text-xs text-[var(--hp-text-3)]">Set by how many clients paid in the 35 days before the month began.</p>
                <ul className="grid gap-1">
                  {TIERS.map((t, i) => {
                    const current = t.bp === s.rateBp;
                    return (
                      <motion.li key={t.bp} initial={reduce ? false : { opacity: 0, x: 16 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ duration: 0.45, delay: 0.1 + i * 0.07, ease: EASE }}
                        whileHover={reduce ? undefined : { x: 4 }} className="flex items-center justify-between rounded-[var(--hp-radius-xs)] px-3 py-2 text-sm" style={current ? { background: "var(--hp-accent-soft)" } : undefined}>
                        <span>{t.label}</span>
                        <span className="flex items-center gap-2 font-semibold">
                          {pct(t.bp)}
                          {current && <motion.span animate={reduce ? undefined : { scale: [1, 1.12, 1] }} transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }} className="inline-flex"><Chip tone="ok">now</Chip></motion.span>}
                        </span>
                      </motion.li>
                    );
                  })}
                </ul>
              </div>
            </Section>
          </Rise>
        </div>
      </Item>

      <Item>
        <Section eyebrow="Pipeline" title="Where your referrals are">
          <div className="grid gap-5 md:grid-cols-[auto_minmax(0,1fr)] md:items-center">
            <motion.div className="grid place-items-center" initial={reduce ? false : { opacity: 0, scale: 0.85 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.7, ease: EASE }}>
              <Donut ariaLabel="Referrals by stage" size={150} thickness={14} segments={FUNNEL.map((row) => ({ label: row.label, value: f[row.key], color: row.color }))}
                center={<div><p className="hp-figure text-3xl">{FUNNEL.reduce((sum, row) => sum + f[row.key], 0)}</p><p className="text-xs text-[var(--hp-text-3)]">referrals</p></div>} />
            </motion.div>
            <ul className="grid gap-3">
              {FUNNEL.map((row, i) => (
                <motion.li key={row.key} initial={reduce ? false : { opacity: 0, x: -14 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: i * 0.07, ease: EASE }}>
                  <div className="mb-1 flex items-center justify-between text-sm"><span className="text-[var(--hp-text-2)]">{row.label}</span><b className="hp-figure text-base">{f[row.key]}</b></div>
                  <motion.div style={{ originX: 0 }} initial={reduce ? false : { scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.9, delay: 0.15 + i * 0.07, ease: EASE }}>
                    <Meter value={f[row.key] / funnelMax} color={row.color} />
                  </motion.div>
                </motion.li>
              ))}
            </ul>
          </div>
        </Section>
      </Item>
    </Stagger>
  );
}

export default function AmbassadorHome() {
  const sum = useLive("ambassador", "summary", () => api.ambassador.summary(), { refetchInterval: 30_000 });
  const s = sum.data;
  return (
    <div className="grid gap-4">
      <PageHead title="Local Ambassador" sub="Bring landlords onto the platform and earn a share of what they pay." />
      <ErrorNote error={sum.error} />
      {!s ? null : s.status === "applied" && !s.submitted ? <Application s={s} />
        : s.status === "applied" ? <Notice title="Application received">An admin is checking your documents. This page updates when there is news.</Notice>
        : s.status === "verified" ? <Notice title="You are verified">One last step: an admin authorizes your account and your personal code appears here.</Notice>
        : s.status === "suspended" ? <Notice title="Your account is paused">{s.suspendedReason ?? "Please contact customer care on 0142719885."} Commission already earned stays safe while this is reviewed.</Notice>
        : s.status === "terminated" ? <Notice title="Your ambassador account has ended">{s.suspendedReason ?? "Contact customer care on 0142719885 if you have questions."}</Notice>
        : <Dashboard s={s} />}
    </div>
  );
}