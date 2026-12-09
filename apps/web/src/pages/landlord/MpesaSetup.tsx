import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api } from "@/api";
import type { DarajaInput, DisconnectKind, LedgerRow, ManualPaymentInput, PaymentMode, PaymentsOverview, PayoutDestinationInput, PayoutKind } from "@/api/types";
import { MpesaLogo, PaystackLogo, SafaricomMpesaLogo } from "@/components/brand/Logos";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field, SelectField } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";

type Method = "daraja" | "manual" | "paystack";
const PERIODS = [{ days: 7, label: "Last 7 days" }, { days: 30, label: "Last 30 days" }, { days: 90, label: "Last 90 days" }] as const;
const DAY = 86_400_000;

/** Which partner a ledger row came through. A reversal is shown on its own, as it was not a payment. */
const channelOf = (r: LedgerRow): "M-Pesa" | "Paystack" | "Reversal" => (r.kind === "reversal" || r.method === "reversal" ? "Reversal" : r.method === "paystack" ? "Paystack" : "M-Pesa");

function Dot() { return <span aria-hidden className="mt-[0.55rem] size-1.5 shrink-0 rounded-full bg-[var(--hp-accent)]" />; }
function Points({ items }: { items: string[] }) {
  return <ul className="grid gap-2 text-sm text-[var(--hp-text-2)]">{items.map((t) => <li key={t} className="flex gap-2.5"><Dot />{t}</li>)}</ul>;
}
function Detail({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid gap-1.5 rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] p-3.5 text-sm">
      {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-[var(--hp-text-3)]">{k}</dt><dd className="min-w-0 truncate text-right font-semibold tabular-nums">{v}</dd></div>)}
    </dl>
  );
}

interface CardProps {
  id: Method; logo: ReactNode; title: string; blurb: string; points: string[];
  connected: boolean; active: boolean; detail: ReactNode; confirming: boolean; busy: boolean;
  canUse: boolean; useLabel: string;
  onConfigure: () => void; onUse: () => void; onAskDisconnect: () => void; onCancelDisconnect: () => void; onDisconnect: () => void;
}
function MethodCard(c: CardProps) {
  return (
    <section aria-labelledby={`m-${c.id}`} className={`landlord-payment-method flex flex-col gap-4 p-5 ${c.active ? "is-selected" : ""}`}>
      <div className="flex min-h-[3.25rem] items-start justify-between gap-3">
        <div className="flex h-12 items-center">{c.logo}</div>
        {c.active ? <Chip tone="ok">In use for tenants</Chip> : c.connected ? <Chip tone="ok">Connected</Chip> : <Chip>Available</Chip>}
      </div>
      <div>
        <h3 id={`m-${c.id}`} className="text-lg font-bold">{c.title}</h3>
        <p className="mt-1 text-sm leading-6 text-[var(--hp-text-3)]">{c.blurb}</p>
      </div>
      <Points items={c.points} />
      <div className="mt-auto grid gap-3 pt-1">
        {c.detail}
        {c.connected && !c.active && c.canUse && <Button size="sm" loading={c.busy} onClick={c.onUse}>{c.useLabel}</Button>}
        <div className="grid grid-cols-2 gap-2.5">
          <Button size="sm" onClick={c.onConfigure}>Configure</Button>
          {c.connected
            ? c.confirming
              ? <Button size="sm" variant="ghost" onClick={c.onCancelDisconnect}>Keep it</Button>
              : <Button size="sm" variant="ghost" onClick={c.onAskDisconnect}>Disconnect</Button>
            : <span />}
        </div>
        {c.confirming && (
          <div role="alert" className="grid gap-2 rounded-[var(--hp-radius-sm)] border border-[color:var(--hp-danger)]/30 p-3 text-sm">
            <p>{c.active ? "Tenants will not be able to pay rent until you pick another method. " : ""}Money already collected is not affected.</p>
            <button type="button" disabled={c.busy} onClick={c.onDisconnect} className="w-fit rounded-[10px] bg-[var(--hp-danger)] px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50">{c.busy ? "Disconnecting…" : "Yes, disconnect"}</button>
          </div>
        )}
      </div>
    </section>
  );
}

export default function MpesaSetup() {
  const navigate = useNavigate();
  const { method: routeMethod } = useParams();
  const acct = useLive("landlord", "account", () => api.landlord.paymentAccount());
  const payments = useLive<PaymentsOverview>("landlord", "payments", () => api.landlord.payments());
  const payout = useLive("landlord", "payout-summary", () => api.landlord.payoutSummary());
  const manualSetup = useLive("landlord", "manual-payment-setup", () => api.landlord.manualPaymentSetup());
  const payoutBanks = useLive("landlord", "payout-banks", () => api.landlord.payoutBanks());
  const saveDestination = useLiveMutation("landlord", (v: PayoutDestinationInput) => api.landlord.savePayoutDestination(v));
  const saveManual = useLiveMutation("landlord", (v: ManualPaymentInput) => api.landlord.saveManualPaymentMethod(v));
  const setMode = useLiveMutation("landlord", (mode: PaymentMode) => api.landlord.setPaymentMode(mode));
  const connectDaraja = useLiveMutation("landlord", async (input: DarajaInput) => {
    const result = await api.landlord.connectDaraja(input);
    if (result.status === "connected") await api.landlord.setPaymentMode("own");
    return result;
  });

  // A. Paystack settlement: where Paystack pays you (M-Pesa number, Till, Paybill or bank account)
  const [kind, setKind] = useState<PayoutKind>("mpesa_phone");
  const [destination, setDestination] = useState("");
  const [accountRef, setAccountRef] = useState("");
  const [payBankCode, setPayBankCode] = useState("");
  const [payName, setPayName] = useState("");
  const [destErrors, setDestErrors] = useState<Record<string, string>>({});
  // B. Own Daraja, and manual confirmation
  const [darajaInput, setDarajaInput] = useState<DarajaInput>({ shortcode: "", consumerKey: "", consumerSecret: "", passkey: "" });
  const [manualPaybill, setManualPaybill] = useState("");
  const [manualAccount, setManualAccount] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualLabel, setManualLabel] = useState("");
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string>();
  const [confirming, setConfirming] = useState<Method | null>(null);
  const [periodDays, setPeriodDays] = useState<number>(30);
  const disconnect = useLiveMutation("landlord", (kind: DisconnectKind) => api.landlord.disconnectPaymentMethod(kind));

  const a = acct.data;
  const saved = payments.data?.destination ?? null;
  const mode = a?.mode;
  const paystackSelected = mode === "platform" && !!saved;
  const ownSelected = mode === "own";
  const manualSelected = mode === "bank_paybill";
  const summary = payout.data;
  const opensAt = summary?.opensAt ? new Date(summary.opensAt) : null;
  const payoutOpen = !opensAt || opensAt.getTime() <= Date.now();
  const inReview = (payments.data?.payouts ?? []).filter((p) => p.needsReview && (p.status === "scheduled" || p.status === "processing")).length;
  const method = manualSetup.data?.method ?? null;

  useEffect(() => {
    if (!saved) return;
    setKind(saved.kind);
    setDestination(saved.destination);
    setAccountRef(saved.accountRef ?? "");
    setPayBankCode(saved.bankCode ?? "");
    setPayName(saved.accountName ?? "");
  }, [saved]);

  useEffect(() => {
    if (!method) return;
    setManualPaybill(method.paybill);
    setManualAccount(method.accountNumber);
    setManualName(method.accountName);
    setManualLabel(method.displayName ?? "");
  }, [method]);

  const savePaystackDestination = () => {
    const errors: Record<string, string> = {};
    if (kind === "mpesa_phone" && !/^(07|01)\d{8}$/.test(destination)) errors.destination = "Enter a valid Kenyan M-Pesa phone number";
    else if ((kind === "till" || kind === "paybill") && !/^\d{5,7}$/.test(destination)) errors.destination = "Enter a 5 to 7 digit Till or Paybill number";
    else if (kind === "bank" && !/^\d{5,20}$/.test(destination)) errors.destination = "Enter your bank account number (5 to 20 digits)";
    if (kind === "paybill" && !/^[A-Za-z0-9 ._-]{1,40}$/.test(accountRef.trim())) errors.accountRef = "Enter the account reference used for this Paybill";
    const bank = payoutBanks.data?.find((b) => b.code === payBankCode);
    if (kind === "bank" && !bank) errors.bank = "Choose your bank";
    if (kind === "bank" && (payName.trim().length < 2 || payName.trim().length > 120)) errors.name = "Enter the account holder name exactly as the bank has it";
    setDestErrors(errors);
    if (Object.keys(errors).length) return;
    setNotice(undefined);
    saveDestination.mutate({
      kind, destination, accountRef: kind === "paybill" ? accountRef.trim() : null,
      bankCode: kind === "bank" ? bank!.code : null, bankName: kind === "bank" ? bank!.name : null, accountName: kind === "bank" ? payName.trim() : null,
    }, { onSuccess: () => setNotice("Payout destination saved. For your safety, payouts are held for 24 hours after a destination change.") });
  };

  const saveManualMethod = () => {
    const errors: Record<string, string> = {};
    if (!/^\d{5,7}$/.test(manualPaybill)) errors.paybill = "Enter the 5 to 7 digit Paybill number";
    if (!/^[A-Za-z0-9 ._-]{1,40}$/.test(manualAccount.trim())) errors.account = "Enter the account number tenants must type";
    if (manualName.trim().length < 2 || manualName.trim().length > 120) errors.name = "Enter the recipient name tenants will see on the M-Pesa payment";
    if (manualLabel.trim() && (manualLabel.trim().length < 2 || manualLabel.trim().length > 80)) errors.label = "The label must be 2 to 80 characters";
    setManualErrors(errors);
    if (Object.keys(errors).length) return;
    setNotice(undefined);
    saveManual.mutate({
      kind: "safaricom_paybill", bankId: null, paybill: manualPaybill,
      accountNumber: manualAccount.trim(), accountName: manualName.trim(), displayName: manualLabel.trim() || null,
    }, { onSuccess: () => setNotice("Payment details saved. Tenants will see them on their payment page.") });
  };

  const connectOwnDaraja = () => {
    setNotice(undefined);
    connectDaraja.mutate({
      shortcode: darajaInput.shortcode.trim(), consumerKey: darajaInput.consumerKey.trim(),
      consumerSecret: darajaInput.consumerSecret.trim(), passkey: darajaInput.passkey.trim(),
    }, {
      onSuccess: (result) => {
        if (result.status === "connected") {
          setDarajaInput({ shortcode: "", consumerKey: "", consumerSecret: "", passkey: "" });
          setNotice("Safaricom Daraja connected. Tenants now pay directly to your Paybill.");
        } else setNotice(result.reason ?? "We could not connect to Safaricom Daraja. Check your details and try again.");
      },
    });
  };

  const changeMode = (next: PaymentMode, message: string) => {
    setNotice(undefined);
    setMode.mutate(next, { onSuccess: () => setNotice(message) });
  };


  const connected: Record<Method, boolean> = { daraja: a?.status === "connected", manual: !!method, paystack: !!saved };
  const active: Record<Method, boolean> = { daraja: ownSelected && connected.daraja, manual: manualSelected && connected.manual, paystack: paystackSelected };
  const askDisconnect = (m: Method) => { setConfirming(m); setNotice(undefined); };
  const doDisconnect = (m: Method) => disconnect.mutate(m, { onSuccess: () => { setConfirming(null); setNotice("Disconnected. Your other methods are unchanged."); } });

  // Overview: only what the ledger can prove. Reversals are subtracted, and the previous period of the same length gives the trend.
  const overview = useMemo(() => {
    const rows = payments.data?.ledger ?? [];
    const now = Date.now(), from = now - periodDays * DAY, prev = from - periodDays * DAY;
    const net = (lo: number, hi: number) => rows.filter((r) => { const t = new Date(r.at).getTime(); return t >= lo && t < hi && r.bucket === "rent"; })
      .reduce((n, r) => n + (r.kind === "reversal" ? -r.amount : r.amount), 0);
    const count = rows.filter((r) => r.kind === "rent_payment" && !r.reversed && new Date(r.at).getTime() >= from).length;
    const total = net(from, now + 1), before = net(prev, from);
    return { total, count, change: before > 0 ? Math.round(((total - before) / before) * 100) : null };
  }, [payments.data, periodDays]);
  const pendingClaims = (payments.data?.manualClaims ?? []).filter((c) => c.status === "pending");
  const recent = useMemo(() => {
    const paid = (payments.data?.ledger ?? []).map((r) => ({ key: r.id, at: r.at, tenant: r.tenantName, channel: channelOf(r), amount: r.kind === "reversal" ? -r.amount : r.amount, status: r.kind === "reversal" ? "Reversed" : r.reversed ? "Reversed" : "Confirmed" }));
    const waiting = pendingClaims.map((c) => ({ key: c.id, at: c.submittedAt, tenant: c.tenantName, channel: "Manual" as const, amount: c.amount, status: "Pending" }));
    return [...waiting, ...paid].sort((x, y) => +new Date(y.at) - +new Date(x.at)).slice(0, 6);
  }, [payments.data, pendingClaims]);
  const kindLabel = kind === "mpesa_phone" ? "M-Pesa phone number" : kind === "till" ? "Safaricom Till number" : kind === "paybill" ? "Safaricom Paybill number" : "Bank account number";
  const panel_manual = (
    <div className="grid max-w-xl gap-3">
          <ErrorNote error={manualSetup.error} />
          <ErrorNote error={saveManual.error} />
          <Field label="Paybill number" inputMode="numeric" maxLength={7} value={manualPaybill} onChange={(e) => setManualPaybill(e.target.value.replace(/\D/g, ""))} error={manualErrors.paybill} />
          <Field label="Account number tenants type" maxLength={40} value={manualAccount} onChange={(e) => setManualAccount(e.target.value)} error={manualErrors.account} />
          <Field label="Name shown on the M-Pesa payment" maxLength={120} value={manualName} onChange={(e) => setManualName(e.target.value)} error={manualErrors.name} />
          <Field label="Business or Paybill name (optional)" maxLength={80} value={manualLabel} onChange={(e) => setManualLabel(e.target.value)} error={manualErrors.label} />
<Button className="w-fit" loading={saveManual.isPending} onClick={saveManualMethod}>Save payment details</Button>
<p className="text-xs text-[var(--hp-text-3)]">You cannot change these details while a payment claim is waiting for your review.</p>
</div>
  );
  const panel_paystack = (
    <div className="grid max-w-xl gap-3">
          <SelectField label="Receive your money in" value={kind} onChange={(e) => { setKind(e.target.value as PayoutKind); setDestination(""); setDestErrors({}); }}>
            <option value="mpesa_phone">M-Pesa phone number</option>
            <option value="till">Safaricom Till</option>
            <option value="paybill">Safaricom Paybill</option>
            <option value="bank">Bank account</option>
          </SelectField>
          {kind === "bank" && <>
            <ErrorNote error={payoutBanks.error} />
            <SelectField label="Bank" value={payBankCode} onChange={(e) => setPayBankCode(e.target.value)} error={destErrors.bank}>
              <option value="">Choose a bank</option>{payoutBanks.data?.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
            </SelectField>
          </>}
          <Field label={kindLabel} inputMode={kind === "mpesa_phone" ? "tel" : "numeric"} maxLength={kind === "bank" ? 20 : 10} value={destination}
            onChange={(e) => setDestination(e.target.value.replace(/\D/g, ""))} error={destErrors.destination} />
          {kind === "paybill" && <Field label="Paybill account reference" value={accountRef} maxLength={40} onChange={(e) => setAccountRef(e.target.value)} error={destErrors.accountRef} />}
          {kind === "bank" && <Field label="Account holder name" maxLength={120} value={payName} onChange={(e) => setPayName(e.target.value)} error={destErrors.name} />}
          {saved && <p className="text-xs text-[var(--hp-text-3)]">Current destination: {saved.kind === "bank" ? `${saved.bankName ?? "bank"} · ${saved.destination} · ${saved.accountName ?? ""}` : `${saved.kind.replaceAll("_", " ")} · ${saved.destination}${saved.accountRef ? ` · account ${saved.accountRef}` : ""}`}</p>}
{saved && <p className="text-xs text-[var(--hp-text-3)]">Current destination: {saved.kind === "bank" ? `${saved.bankName ?? "bank"} · ${saved.destination} · ${saved.accountName ?? ""}` : `${saved.kind.replaceAll("_", " ")} · ${saved.destination}${saved.accountRef ? ` · account ${saved.accountRef}` : ""}`}</p>}
<Button className="w-fit" loading={saveDestination.isPending} onClick={savePaystackDestination}>Save payout destination</Button>
<ErrorNote error={saveDestination.error} />
<p className="text-xs text-[var(--hp-text-3)]"><strong>Fees:</strong> tenants pay exactly their rent and are credited in full. Paystack's collection fee and the transfer fee are taken out of your payout, and every payout shows rent collected, each fee and the amount sent to you. A payout can take about a day after Paystack settles the payment.</p>
</div>
  );
  const panel_daraja = (
    <div className="grid max-w-xl gap-3">
          <Field label="Safaricom Paybill number" inputMode="numeric" value={darajaInput.shortcode} onChange={(e) => setDarajaInput((o) => ({ ...o, shortcode: e.target.value.replace(/\D/g, "") }))} />
          <Field label="Consumer key" autoComplete="off" value={darajaInput.consumerKey} onChange={(e) => setDarajaInput((o) => ({ ...o, consumerKey: e.target.value }))} />
          <Field label="Consumer secret" type="password" autoComplete="new-password" value={darajaInput.consumerSecret} onChange={(e) => setDarajaInput((o) => ({ ...o, consumerSecret: e.target.value }))} />
          <Field label="Lipa Na M-Pesa passkey" type="password" autoComplete="new-password" value={darajaInput.passkey} onChange={(e) => setDarajaInput((o) => ({ ...o, passkey: e.target.value }))} />
<p className="text-xs text-[var(--hp-text-3)]">Your keys are stored encrypted and never shown again. You do not need initiator credentials: we only collect, we never send money from your Paybill.</p>
<ErrorNote error={connectDaraja.error} />
<Button className="w-fit" loading={connectDaraja.isPending} onClick={connectOwnDaraja}>{connected.daraja ? "Update and use Daraja" : "Connect and use Daraja"}</Button>
</div>
  );

  const dest = saved ? (saved.kind === "bank" ? `${saved.bankName ?? "Bank"} · ${saved.destination}` : `${saved.kind.replaceAll("_", " ")} · ${saved.destination}`) : "";
  const common = (m: Method) => ({
    id: m, connected: connected[m], active: active[m], confirming: confirming === m, busy: disconnect.isPending || setMode.isPending,
    onConfigure: () => navigate(`/landlord/integrations/${m}`), onAskDisconnect: () => askDisconnect(m), onCancelDisconnect: () => setConfirming(null), onDisconnect: () => doDisconnect(m),
  });

  const methods: Method[] = ["daraja", "manual", "paystack"];
  const selectedMethod = methods.find((candidate) => candidate === routeMethod);
  if (routeMethod && !selectedMethod) return <Navigate to="/landlord/integrations" replace />;
  if (selectedMethod) {
    const form = selectedMethod === "daraja" ? panel_daraja : selectedMethod === "manual" ? panel_manual : panel_paystack;
    return (
      <div id="payment-setup" className="grid gap-4">
        <ErrorNote error={acct.error} />
        <ErrorNote error={payments.error} />
        <ErrorNote error={setMode.error} />
        <ErrorNote error={disconnect.error} />
        {notice && <p role="status" className="text-sm text-[var(--hp-ok)]">{notice}</p>}
        <Link to="/landlord/integrations" className="w-fit text-sm font-semibold text-[var(--hp-accent)] hover:underline">Back to integrations</Link>
        {form}
      </div>
    );
  }

  return (
    <div id="payment-setup" className="grid gap-5">
      <ErrorNote error={acct.error} />
      <ErrorNote error={payments.error} />
      <ErrorNote error={setMode.error} />
      <ErrorNote error={disconnect.error} />
      {notice && <p role="status" className="text-sm text-[var(--hp-ok)]">{notice}</p>}
      <p className="max-w-3xl text-sm text-[var(--hp-text-3)]">Tenants pay through one method at a time, the one marked in use. You can keep the others connected and switch whenever you like. A payment already in progress finishes on the route it started with.</p>

      <div className="grid gap-4 lg:grid-cols-3">
        <MethodCard {...common("daraja")} logo={<SafaricomMpesaLogo />} title="M-Pesa Daraja API"
          blurb="Connect your own Daraja integration so tenants get an automatic M-Pesa prompt on their phone."
          points={["Automatic M-Pesa prompt", "Confirmed the moment it is paid", "Your own Paybill"]}
          canUse useLabel="Use for tenants"
          onUse={() => changeMode("own", "Your Daraja is active. Tenants now pay directly to your Paybill.")}
          detail={connected.daraja ? <Detail rows={[["Connected as", a?.shortcode ?? ""], ["Paybill", a?.shortcode ?? ""]]} /> : a?.status === "failed" ? <p className="text-sm text-[var(--hp-danger)]">{a.failureReason ?? "The last connection attempt failed."}</p> : null} />
        <MethodCard {...common("manual")} logo={<MpesaLogo className="h-8 w-auto" />} title="Manual M-Pesa"
          blurb="Show your payment details and let tenants pay directly. You confirm each payment yourself."
          points={["Any bank or Safaricom Paybill", "Tenant pastes their M-Pesa message", "You confirm after the money arrives"]}
          canUse useLabel="Use for tenants"
          onUse={() => changeMode("bank_paybill", "Manual confirmation is active. Confirm each payment after you see the money.")}
          detail={method ? <Detail rows={[["Paybill number", method.paybill], ["Account number", method.accountNumber], ["Account name", method.accountName]]} /> : null} />
        <MethodCard {...common("paystack")} logo={<PaystackLogo />} title="Paystack"
          blurb="Tenants pay by card or M-Pesa on Paystack's secure page, and Paystack pays you out automatically."
          points={["Card and M-Pesa", "Confirmed the moment it is paid", "Paid out to your account, Till or number"]}
          canUse useLabel="Use for tenants"
          onUse={() => changeMode("platform", "Paystack is active. Tenants pay by M-Pesa or card and you are paid automatically.")}
          detail={connected.paystack ? <Detail rows={[["Settlement to", dest], ["Status", saved?.verified ? "Verified" : "Saved"]]} /> : null} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Panel className="grid content-start gap-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-lg font-bold">Payment overview</h3><p className="text-sm text-[var(--hp-text-3)]">How your rent collection is doing.</p></div>
            <SelectField label="Period" className="w-40" value={periodDays} onChange={(e) => setPeriodDays(Number(e.target.value))}>
              {PERIODS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
            </SelectField>
          </div>
          <div>
            <p className="hp-eyebrow">Total received</p>
            <p className="text-4xl font-bold tabular-nums tracking-tight sm:text-5xl">{formatKes(overview.total)}</p>
            {overview.change !== null && <p className={`mt-1 text-sm font-semibold ${overview.change >= 0 ? "text-[var(--hp-ok)]" : "text-[var(--hp-danger)]"}`}>{overview.change >= 0 ? "Up" : "Down"} {Math.abs(overview.change)}% on the period before</p>}
          </div>
          <div className="grid grid-cols-3 gap-4 border-t border-[var(--hp-line)] pt-4">
            <div><p className="text-2xl font-bold tabular-nums">{overview.count}</p><p className="text-xs text-[var(--hp-text-3)]">Payments</p></div>
            <div><p className="text-2xl font-bold tabular-nums">{pendingClaims.length}</p><p className="text-xs text-[var(--hp-text-3)]">Waiting for you</p></div>
            <div><p className="text-2xl font-bold tabular-nums">{formatKes(payments.data?.owed ?? 0)}</p><p className="text-xs text-[var(--hp-text-3)]">Still owed</p></div>
          </div>
          {summary && (
            <div className="grid gap-1 border-t border-[var(--hp-line)] pt-4 text-sm text-[var(--hp-text-2)]">
              <p>Waiting to be paid out: <strong className="tabular-nums">{formatKes(summary.available)}</strong> · Being sent: <strong className="tabular-nums">{formatKes(summary.requested)}</strong> · Paid out: <strong className="tabular-nums">{formatKes(summary.paidOut)}</strong></p>
              {opensAt && !payoutOpen && <p className="text-xs text-[var(--hp-text-3)]">Payouts resume after {fmtDate(opensAt.toISOString())} because your destination was recently changed.</p>}
              {inReview > 0 && <p className="text-xs text-[var(--hp-text-3)]">{inReview === 1 ? "One payout is" : `${inReview} payouts are`} being checked by our team. Your money is safe.</p>}
            </div>
          )}
          <ErrorNote error={payout.error} />
        </Panel>

        <Panel className="grid content-start gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div><h3 className="text-lg font-bold">Recent transactions</h3><p className="text-sm text-[var(--hp-text-3)]">Latest rent payments across all methods.</p></div>
            <Link to="/landlord/accounting" className="text-sm font-semibold text-[var(--hp-accent)]">View all</Link>
          </div>
          {recent.length === 0
            ? <p className="rounded-[var(--hp-radius-sm)] border border-dashed border-[var(--hp-border-strong)] p-4 text-sm text-[var(--hp-text-3)]">No payments yet. They appear here the moment a tenant pays.</p>
            : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead><tr className="text-xs text-[var(--hp-text-3)]"><th className="pb-2 font-semibold">Date and time</th><th className="pb-2 font-semibold">Tenant</th><th className="pb-2 font-semibold">Method</th><th className="pb-2 text-right font-semibold">Amount</th><th className="pb-2 pl-4 font-semibold">Status</th></tr></thead>
                  <tbody>
                    {recent.map((r) => (
                      <tr key={r.key} className="border-t border-[var(--hp-line)]">
                        <td className="py-3 pr-3 tabular-nums text-[var(--hp-text-2)]">{new Date(r.at).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                        <td className="py-3 pr-3 font-semibold">{r.tenant}</td>
                        <td className="py-3 pr-3">{r.channel === "M-Pesa" ? <MpesaLogo className="h-5 w-auto" /> : r.channel === "Paystack" ? <PaystackLogo className="h-5 w-auto" /> : <span className="text-[var(--hp-text-2)]">{r.channel}</span>}</td>
                        <td className="py-3 text-right font-semibold tabular-nums">{formatKes(r.amount)}</td>
                        <td className="py-3 pl-4"><Chip tone={r.status === "Confirmed" ? "ok" : r.status === "Pending" ? "ember" : "danger"}>{r.status}</Chip></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </Panel>
      </div>
    </div>
  );
}
