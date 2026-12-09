import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/api";
import { MastercardLogo, MpesaLogo, VisaLogo } from "@/components/brand/Logos";
import { HouseLoader, PayCelebration } from "@/components/motion/Doodles";
import { BarChart } from "@/components/dash/charts";
import { Figures } from "@/components/dash/Figures";
import { Hero, Section } from "@/components/dash/Section";
import { StatCard } from "@/components/dash/StatCard";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { ErrorNote } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive, useLiveMutation } from "@/features/live";
import type { PaystackCheckout, RentChannel } from "@/api/types";
import { fmtDate, formatKes } from "@/lib/format";
import { bucketByMonth, lastMonths } from "@/lib/months";

const ordinal = (n: number) => { const v = n % 100; if (v >= 11 && v <= 13) return "th"; return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"; };

export default function Pay() {
  const [waiting, setWaiting] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const before = useRef<{ attemptId: string | null } | null>(null);
  const home = useLive("tenant", "home", () => api.tenant.home(), { refetchInterval: waiting ? 4000 : 60_000 });
  const pay = useLiveMutation<number, { message: string; amount: number }>("tenant", (amount) => api.tenant.pay(amount));
  // Landlords on platform collection are paid through Paystack: the tenant pays by M-Pesa or card on Paystack's own page.
  const card = useLiveMutation<{ amount: number; channel: RentChannel }, PaystackCheckout>("tenant", (v) => api.tenant.payByPaystack(v.amount, v.channel));
  const [channel, setChannel] = useState<RentChannel>("mobile_money");
  const manualPay = useLiveMutation("tenant", (v: { amount: number; message: string }) =>
    api.tenant.submitManualRentPayment(v.amount, v.message));
  const [copied, setCopied] = useState<string>();
  const [transferMessage, setTransferMessage] = useState("");
  const [paymentAmount, setPaymentAmount] = useState<string | null>(null);
  const [payInAdvance, setPayInAdvance] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const h = home.data;
  const maxPayment = h ? Math.max(0, h.balance + 12 * h.tenancy.rent) : 0;

  useEffect(() => {
    if (h && paymentAmount === null) setPaymentAmount(String(Math.min(Math.max(h.balance, 1), maxPayment)));
  }, [h, paymentAmount, maxPayment]);

  useEffect(() => {
    if (!waiting || h?.paymentMode === "bank_paybill") return;
    const stop = setTimeout(() => setWaiting(false), 3 * 60_000);
    return () => clearTimeout(stop);
  }, [waiting, h?.paymentMode]);
  useEffect(() => {
    if (!waiting || !h) return;
    if (!before.current) return;
    const attempt = h.lastAttempt;
    if (!attempt || attempt.id === before.current.attemptId) return;
    if (attempt.status === "succeeded") {
      setWaiting(false);
      setCelebrate(true);
    } else if (attempt.status === "failed" || attempt.status === "timeout") {
      setWaiting(false);
    }
  }, [h, waiting]);

  if (home.isPending) return <HouseLoader />;
  if (!h) return <Panel className="p-8 text-center">{home.error ? <ErrorNote error={home.error} /> : <><p className="text-lg">We could not find your tenancy.</p><p className="mt-1 text-graphite-300">Ask your landlord to check your details.</p></>}</Panel>;
  const t = h.tenancy;
  const paidMonths = lastMonths(6);
  const paidByMonth = bucketByMonth(paidMonths, h.history, (p) => p.at, (p) => (p.kind === "reversal" ? -p.amount : p.amount));
  const selectedAmount = Number(paymentAmount ?? "");
  const validPaymentAmount = Number.isInteger(selectedAmount) && selectedAmount > 0 && selectedAmount <= maxPayment;
  const copy = (key: string, v: string) => { void navigator.clipboard.writeText(v); setCopied(key); };

  return (
    <div className="grid gap-4">
      <Hero
        title="Rent & payments"
        sub={`${t.houseTitle}, unit ${t.unit}. Rent ${formatKes(t.rent)} is due on the ${t.dueDay}${ordinal(t.dueDay)}.`}
      />
      <ErrorNote error={home.error} />
      <Figures lead>
        <StatCard label={h.balance > 0 ? "Rent to pay" : h.balance < 0 ? "Rent credit" : "Rent balance"} value={Math.abs(h.balance)} format={(n) => formatKes(n)} note={h.balance > 0 ? "Due now" : h.balance < 0 ? "Applied to your next rent" : "You are paid up"} emphasis={h.balance > 0} />
        <StatCard label="Next due" value={`${t.dueDay}${ordinal(t.dueDay)}`} note="Every month" />
        <StatCard label="Paid so far" value={h.paid} format={(n) => formatKes(n)} note="Confirmed rent" />
      </Figures>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(17rem,0.75fr)]">
      <Panel className="grid content-start gap-4 p-4 sm:p-6">
        {celebrate ? <PayCelebration message="Payment received. Thank you!" /> : h.balance <= 0 && !payInAdvance ? (
          <>
            <h2 className="text-xl">You are paid up</h2>
            <p className="text-graphite-300">
              {h.balance < 0
                ? `You have rent credit of ${formatKes(-h.balance)}. Your next rent of ${formatKes(t.rent)} is due on the ${t.dueDay}th.`
                : `Nothing to pay right now. Your next rent of ${formatKes(t.rent)} is due on the ${t.dueDay}th.`}
            </p>
            {h.paymentMode !== "unavailable" && (
              <Button variant="glass" size="sm" onClick={() => setPayInAdvance(true)}>Pay rent in advance</Button>
            )}
          </>
        ) : (
          <>
            <h2 className="text-xl">Pay rent</h2>
            {h.paymentMode === "unavailable" ? <p role="status" className="text-graphite-300">Your landlord has not yet enabled a verified rent payment method. Please contact your landlord for payment instructions.</p> : <p className="text-graphite-300">
              Your balance is <span className="text-bone">{formatKes(h.balance)}</span>. Choose any amount to pay, including rent in advance for up to 12 months.
              {h.paymentMode === "bank_paybill"
                ? " Pay the selected amount from M-Pesa to the Paybill below, then paste the M-Pesa message. Your landlord confirms it before it is added to your rent record."
                : h.paymentMode === "platform" ? " Choose M-Pesa or card below. You will pay on Paystack's secure page."
                : " You will get an M-Pesa prompt on your phone: enter your PIN to finish."}
            </p>}
            <ErrorNote error={pay.error} />
            <ErrorNote error={manualPay.error} />
            {waiting && <p role="status" className="text-ember-300">Check your phone and enter your M-Pesa PIN. This page updates by itself.</p>}
            {!waiting && (h.lastAttempt?.status === "failed" || h.lastAttempt?.status === "timeout") && <p className="text-sm text-graphite-300">{h.lastAttempt.status === "timeout" ? "We could not confirm your last payment. Check your M-Pesa messages before trying again." : "Your last payment did not go through. You were not charged. Try again."}</p>}
            {h.paymentMode !== "unavailable" && <label className="grid gap-1.5 text-sm text-graphite-200">
              Amount to pay (KES)
              <input type="number" min={1} max={maxPayment} step={1} value={paymentAmount ?? ""}
                onChange={(e) => setPaymentAmount(e.target.value)}
                className="w-full rounded-[10px] border border-white/10 bg-graphite-900/60 px-3.5 py-2.5 text-bone focus:border-ember-400/70 focus:outline-none" />
              <span className="text-xs text-graphite-400">Maximum now: {formatKes(maxPayment)} (balance plus up to 12 months of rent; pending payments may lower the limit).</span>
            </label>}
            {h.paymentMode === "platform" && <>
              <fieldset className="grid gap-2.5">
                <legend className="mb-1.5 text-sm text-graphite-200">Pay with</legend>
                <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Payment method">
                  {([
                    ["mobile_money", "M-Pesa", "PIN prompt on your phone", <MpesaLogo key="m" className="h-7 w-auto" />],
                    ["card", "Card", "Visa or Mastercard", <span key="c" className="flex items-center gap-2"><VisaLogo /><MastercardLogo /></span>],
                  ] as const).map(([value, name, note, mark]) => (
                    <button key={value} type="button" role="radio" aria-checked={channel === value} onClick={() => setChannel(value)}
                      className={`grid min-h-[6.5rem] content-between gap-3 rounded-xl border p-3.5 text-left transition-colors duration-150 ${channel === value ? "border-[var(--hp-accent)] bg-[var(--hp-accent-soft)] shadow-[inset_0_0_0_1px_var(--hp-accent)]" : "border-[var(--hp-border-strong)] hover:border-[var(--hp-accent)]"}`}>
                      <span className="flex h-8 items-center rounded-md bg-white px-2 self-start">{mark}</span>
                      <span><span className="block font-semibold">{name}</span><span className="block text-xs text-[var(--hp-text-3)]">{note}</span></span>
                    </button>
                  ))}
                </div>
              </fieldset>
              <Button magnetic size="md" loading={card.isPending} disabled={card.isPending || !validPaymentAmount}
                onClick={() => card.mutate({ amount: selectedAmount, channel }, { onSuccess: (r) => { if (r.state === "open") window.location.assign(r.checkoutUrl); } })}>
                {`Pay ${validPaymentAmount ? formatKes(selectedAmount) : "rent"} ${channel === "card" ? "by card" : "with M-Pesa"}`}
              </Button>
              <ErrorNote error={card.error} />
              {card.data && card.data.state !== "open" && <p role="status" className="text-sm text-ember-300">{card.data.state === "paid" ? "That payment is already recorded." : "We received a payment that needs checking. Please do not pay again."}</p>}
              <p className="text-xs text-graphite-400">You will pay on Paystack's secure page and come back here. Card details never reach HousePlug. There is no extra charge: you pay exactly the amount shown and all of it counts toward your rent. Your rent record updates automatically once Paystack confirms.</p>
            </>}
            {h.paymentMode === "own" && <Button magnetic size="md" loading={pay.isPending} disabled={waiting || !validPaymentAmount} onClick={() => { before.current = { attemptId: h.lastAttempt?.id ?? null }; setCelebrate(false); pay.mutate(selectedAmount, { onSuccess: () => setWaiting(true) }); }}>
              {waiting ? "Waiting for M-Pesa..." : `Pay ${validPaymentAmount ? formatKes(selectedAmount) : "rent"} with M-Pesa`}
            </Button>}
            {h.paymentMode === "bank_paybill" && h.manualPayment && (
              <div className="grid gap-4">
                <p className="text-sm text-graphite-300">In your M-Pesa app: Lipa na M-Pesa, Pay Bill, then enter:</p>
                {([
                  ...(h.manualPayment.kind === "bank_paybill" ? [["Bank", h.manualPayment.bankName ?? "", "manual-bank"] as const] : h.manualPayment.displayName ? [["Business", h.manualPayment.displayName, "manual-label"] as const] : []),
                  ["Paybill number", h.manualPayment.paybill, "manual-paybill"],
                  ["Account number", h.manualPayment.accountNumber, "manual-account"],
                  ["Account name", h.manualPayment.accountName, "manual-holder"],
                ] as const).map(([label, value, key]) => (
                  <div key={key} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/4 px-4 py-3">
                    <div><p className="text-sm text-graphite-300">{label}</p><p className="font-display text-lg tracking-wide">{value}</p></div>
                    <Button variant="glass" size="sm" onClick={() => copy(key, value)}>{copied === key ? "Copied" : "Copy"}</Button>
                  </div>
                ))}
                {h.manualClaims.some((claim) => claim.status === "pending") ? (
                  <p role="status" className="rounded-lg border border-ember-500/30 bg-ember-500/8 p-3 text-sm text-graphite-200">
                    Your payment is awaiting landlord review. It is not counted toward rent until your landlord confirms the money arrived.
                  </p>
                ) : (
                  <>
                    <label className="grid gap-1.5 text-sm text-graphite-200">
                      <span>Amount you paid: <b>{formatKes(validPaymentAmount ? selectedAmount : 0)}</b></span>
                      <span>Paste the M-Pesa confirmation message</span>
                      <textarea rows={4} maxLength={2000} value={transferMessage} onChange={(e) => setTransferMessage(e.target.value)}
                        placeholder="Paste the full M-Pesa message here, for example: SJK3T5V7AB Confirmed. Ksh6,500.00 paid to..."
                        className="w-full rounded-[10px] border border-white/10 bg-graphite-900/60 px-3.5 py-2.5 text-bone placeholder:text-graphite-400 focus:border-ember-400/70 focus:outline-none" />
                      <span className="text-xs text-graphite-400">The amount in the message must match what you entered, and the same message cannot be used twice.</span>
                    </label>
                    <Button loading={manualPay.isPending} disabled={transferMessage.trim().length < 10 || !validPaymentAmount}
                      onClick={() => manualPay.mutate({ amount: selectedAmount, message: transferMessage.trim() }, { onSuccess: () => setTransferMessage("") })}>
                      Send for landlord confirmation
                    </Button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </Panel>
      <Section title={t.houseTitle} eyebrow="Your home" className="content-start">
        <div className="grid gap-4">
          <dl className="grid gap-3">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--hp-line)] pb-3"><dt className="text-sm text-[var(--hp-text-3)]">Unit</dt><dd className="text-sm font-semibold">{t.unit}</dd></div>
            <div className="flex items-center justify-between gap-3 border-b border-[var(--hp-line)] pb-3"><dt className="text-sm text-[var(--hp-text-3)]">Monthly rent</dt><dd className="text-sm font-semibold">{formatKes(t.rent)}</dd></div>
            <div className="flex items-center justify-between gap-3"><dt className="text-sm text-[var(--hp-text-3)]">Rent due</dt><dd className="text-sm font-semibold">Every {t.dueDay}{ordinal(t.dueDay)}</dd></div>
          </dl>
        </div>
      </Section>
      </div>

      {h.manualClaims.length > 0 && (
        <Panel className="p-4 sm:p-6">
          <h2 className="text-lg">Payments awaiting or confirmed by your landlord</h2>
          <ul className="mt-3 divide-y divide-white/8">
            {h.manualClaims.map((claim) => (
              <li key={claim.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span>{formatKes(claim.amount)} · {fmtDate(claim.submittedAt)}</span>
                <Chip tone={claim.status === "received" ? "ok" : claim.status === "rejected" ? "danger" : "neutral"}>
                  {claim.status === "received" ? "Landlord confirmed received" : claim.status === "rejected" ? "Rejected — contact your landlord" : "Awaiting landlord review"}
                </Chip>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel className="grid gap-3 p-4 sm:p-6">
        <h2 className="text-lg">Electricity tokens</h2>
        {t.kplcPaybill && t.meterNumber ? (
          <>
            <p className="text-sm text-graphite-300">In your M-Pesa app: Lipa na M-Pesa, Pay Bill, then enter these. Token payments go straight to KPLC and are not part of your rent record.</p>
            {([["Paybill number", t.kplcPaybill, "pb"], ["Account number (your meter)", t.meterNumber, "mn"]] as const).map(([label, v, k]) => (
              <div key={k} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/4 px-4 py-3"><div><p className="text-sm text-graphite-300">{label}</p><p className="font-display text-xl tracking-wide">{v}</p></div><Button variant="glass" size="sm" onClick={() => copy(k, v)}>{copied === k ? "Copied" : "Copy"}</Button></div>
            ))}
          </>
        ) : <p className="text-sm text-graphite-300">Your landlord has not added the KPLC paybill and meter details yet. Ask them to add the details to your tenancy.</p>}
      </Panel>

      <Section title="Payment history">
        {h.history.length === 0 ? <p className="text-sm text-[var(--hp-text-3)]">No payments yet.</p> : (
          <ul className="hp-list">
            {(showAllHistory ? h.history : h.history.slice(0, 5)).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3">
                <div className="min-w-0"><p className="font-semibold">{fmtDate(p.at)}</p><p className="truncate text-sm text-[var(--hp-text-3)]">Receipt {p.receipt}</p></div>
                <div className="flex shrink-0 items-center gap-2">{p.kind === "reversal" && <Chip tone="danger">Reversed</Chip>}<span className="font-bold tabular-nums">{formatKes(p.amount)}</span></div>
              </li>
            ))}
          </ul>
        )}
        {h.history.length > 5 && <button type="button" onClick={() => setShowAllHistory((v) => !v)} className="mt-3 text-sm font-bold text-[var(--hp-accent)]">{showAllHistory ? "Show fewer" : `Show all ${h.history.length}`}</button>}
      </Section>

      <Section eyebrow="Last 6 months" title="Rent paid">
        <BarChart height={190} ariaLabel="Rent paid per month" labels={paidMonths.map((m) => m.label)} series={[{ name: "Paid", values: paidByMonth, color: "var(--hp-chart-1)", format: (n) => formatKes(n) }]} emptyLabel="Your payments will appear here" />
      </Section>

      <p className="text-sm text-[var(--hp-text-2)]">Something wrong with your home or your rent record? <Link to="/tenant/complaints" className="font-bold text-[var(--hp-accent)]">Tell your landlord</Link></p>
    </div>
  );
}
