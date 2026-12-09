import { useState } from "react";
import type { AdminPayout, AdminPayoutDestination } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field } from "@/components/ui/Field";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useAdminPayoutDestinations, useAdminPayouts, useAdminPlatformSettings, useFailPayout, useMarkPayoutPaid, useRetryPayout, useSetPlatformSetting } from "@/features/admin/hooks";
import { fmtDate, formatKes } from "@/lib/format";

const where = (kind: string, destination: string, accountRef: string | null, bankName: string | null, accountName: string | null) =>
  kind === "mpesa_phone" ? `Safaricom M-Pesa ${destination}`
    : kind === "till" ? `Safaricom Till ${destination}`
    : kind === "bank" ? `${bankName ?? "Bank"} account ${destination}${accountName ? ` (${accountName})` : ""}`
    : `Safaricom Paybill ${destination}, account ${accountRef}`;
const railLabel = (rail: string | null) => rail === "ps_mpesa" ? "Paystack to M-Pesa" : rail === "ps_paybill" ? "Paystack to Paybill" : rail === "ps_till" ? "Paystack to Till" : rail === "ps_bank" ? "Paystack to bank" : rail === "manual" ? "Send by hand" : rail === "b2c" ? "B2C to phone" : rail === "b2b_paybill" ? "B2B to Paybill" : rail === "b2b_till" ? "B2B to Till" : rail === "bank" ? "Bank transfer" : "—";

const SETTINGS: { key: string; label: string; hint: string }[] = [
  { key: "platform_paybill", label: "Platform Paybill shown to tenants", hint: "Set automatically when you register the Paybill URLs." },
  { key: "payout_hold_minutes", label: "Hold after a payment (minutes)", hint: "A confirmed payment waits this long before it is paid out." },
  { key: "payout_min_amount", label: "Minimum payout (KES)", hint: "Smaller balances wait until they add up." },
  { key: "payout_destination_hold_hours", label: "Hold after a destination change (hours)", hint: "Protects landlords from account takeover." },
  { key: "payout_max_attempts", label: "Automatic attempts before review", hint: "After this many refused attempts a person checks." },
  { key: "payout_stale_minutes", label: "Flag a silent payout after (minutes)", hint: "No result from the provider in this time means it needs a check." },
  { key: "fee_transfer_mpesa", label: "Paystack transfer fee: M-Pesa (KES)", hint: "Taken from the landlord's payout and shown to them. Copy it from your Paystack pricing." },
  { key: "fee_transfer_paybill", label: "Paystack transfer fee: Paybill (KES)", hint: "Taken from the landlord's payout and shown to them." },
  { key: "fee_transfer_till", label: "Paystack transfer fee: Till (KES)", hint: "Taken from the landlord's payout and shown to them." },
  { key: "fee_transfer_bank", label: "Paystack transfer fee: bank (KES)", hint: "Taken from the landlord's payout and shown to them." },
  { key: "payout_retry_minutes", label: "Back-off between attempts (minutes)", hint: "Multiplied by the attempt number." },
];

function SettingsPanel() {
  const settings = useAdminPlatformSettings();
  const save = useSetPlatformSetting();
  const [edits, setEdits] = useState<Record<string, string>>({});
  return (
    <Panel className="p-4 sm:p-5">
     <details className="hp-fold">
      <summary><span className="text-lg font-semibold">Automatic settlement settings</span><span className="block text-sm font-normal text-graphite-300">Payouts are sent automatically when the server setting AUTO_PAYOUTS is on. These rules apply either way.</span></summary>
      <div className="mt-4 grid gap-3">
      <ErrorNote error={settings.error ?? save.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {SETTINGS.map(({ key, label, hint }) => {
          const current = settings.data?.[key] ?? "";
          const value = edits[key] ?? current;
          return (
            <div key={key} className="grid gap-1.5">
              <Field label={label} value={value} inputMode="numeric" onChange={(e) => setEdits((o) => ({ ...o, [key]: e.target.value.replace(/\D/g, "") }))} />
              <p className="text-xs text-graphite-400">{hint}</p>
              {edits[key] !== undefined && edits[key] !== current && (
                <Button size="sm" className="w-fit" loading={save.isPending} onClick={() => save.mutate({ key, value: edits[key] ?? "" }, { onSuccess: () => setEdits((o) => { const n = { ...o }; delete n[key]; return n; }) })}>Save</Button>
              )}
            </div>
          );
        })}
      </div>
      </div>
     </details>
    </Panel>
  );
}

function PayoutRow({ p }: { p: AdminPayout }) {
  const mark = useMarkPayoutPaid();
  const retry = useRetryPayout();
  const fail = useFailPayout();
  const [mode, setMode] = useState<"paid" | "fail" | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const waiting = p.status === "scheduled" || p.status === "processing";
  const close = () => { setMode(null); setText(""); setProblem(undefined); };
  const submit = () => {
    if (mode === "paid") {
      if (text.trim().length < 8) return setProblem("Enter the full M-Pesa or bank reference.");
      mark.mutate({ id: p.id, ref: text.trim() }, { onSuccess: close });
    } else {
      if (text.trim().length < 5) return setProblem("Say why the payout could not be paid.");
      fail.mutate({ id: p.id, reason: text.trim() }, { onSuccess: close });
    }
  };
  return (
    <div className="grid gap-3 p-5">
      <ErrorNote error={mark.error ?? retry.error ?? fail.error} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-medium">{p.landlordName}</p>
          <p className="text-sm text-graphite-300">{formatKes(p.amount)} · {where(p.destinationKind, p.destination, p.accountRef, p.bankName, p.accountName)}</p>
          <p className="text-sm text-graphite-400">{railLabel(p.rail)} · created {fmtDate(p.at)}{p.attempts > 0 ? ` · ${p.attempts} attempt${p.attempts === 1 ? "" : "s"}` : ""}{p.ref ? ` · paid ${fmtDate(p.paidAt)} · ${p.ref}` : ""}</p>
          {p.status === "failed" && p.failureReason && <p className="text-sm text-danger">{p.failureReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.needsReview && <Chip tone="danger">Needs review</Chip>}
          <Chip tone={p.status === "paid" ? "ok" : p.status === "failed" ? "danger" : "ember"}>{p.status}</Chip>
        </div>
      </div>
      {p.needsReview && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-50/70 p-3 text-sm text-amber-900">
          <p className="font-semibold">Check the {p.rail === "bank" ? "bank" : "M-Pesa"} statement before doing anything.</p>
          <p>{p.reviewReason ?? "The outcome of this payout is unknown."}</p>
          <p className="mt-1">If the money left: record the payment reference. If it did not: send it again, or mark it failed so it returns to the landlord's balance.</p>
        </div>
      )}
      {waiting && mode === null && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => { setMode("paid"); setText(""); }}>Record sent payout</Button>
          {p.needsReview && <Button size="sm" variant="glass" loading={retry.isPending} onClick={() => retry.mutate(p.id)}>Send again</Button>}
          <Button size="sm" variant="ghost" onClick={() => { setMode("fail"); setText(""); }}>Mark failed</Button>
        </div>
      )}
      {mode !== null && (
        <div className="grid gap-3 rounded-xl border border-white/10 bg-white/4 p-4">
          <Field label={mode === "paid" ? "M-Pesa or bank reference of the payment" : "Why could it not be paid?"} value={text} onChange={(e) => setText(e.target.value)} error={problem} />
          <div className="flex gap-2"><Button loading={mark.isPending || fail.isPending} onClick={submit}>{mode === "paid" ? "Confirm payout" : "Mark failed"}</Button><Button variant="ghost" onClick={close}>Cancel</Button></div>
        </div>
      )}
    </div>
  );
}

export default function Payouts() {
  const { data, isPending, error } = useAdminPayouts();
  const destinations = useAdminPayoutDestinations();
  const review = (data ?? []).filter((p) => p.needsReview && (p.status === "scheduled" || p.status === "processing")).length;
  return (
    <div className="grid gap-4">
      <PageHead title="Payouts" sub="Rent collected by the platform is paid out to landlords automatically by M-Pesa (B2C and B2B) or bank transfer. Anything uncertain waits here for a person." />
      <ErrorNote error={error} />
      <ErrorNote error={destinations.error} />
      {review > 0 && <Panel className="border border-amber-400/50 p-4 text-sm text-amber-900">{review} payout{review === 1 ? "" : "s"} need{review === 1 ? "s" : ""} a check. Nothing is retried automatically until you decide.</Panel>}
      <SettingsPanel />
      <Panel className="grid gap-3 p-5">
        <div><h2 className="text-lg font-semibold">Payout destinations</h2><p className="text-sm text-graphite-300">Landlords currently set up to receive platform payouts.</p></div>
        {destinations.isPending && <div className="skeleton h-16" />}
        {destinations.data?.length === 0 && <p className="text-sm text-graphite-300">No payout destinations are configured.</p>}
        {destinations.data?.map((d: AdminPayoutDestination) => (
          <div key={d.landlordId} className="flex flex-wrap justify-between gap-2 border-t border-white/8 pt-3">
            <span className="font-medium">{d.landlordName}</span>
            <span className="text-sm text-graphite-300">{where(d.kind, d.destination, d.accountRef, d.bankName, d.accountName)}</span>
          </div>
        ))}
      </Panel>
      {isPending && <div className="skeleton h-24" />}
      <Panel className="divide-y divide-white/8">
        {data?.length === 0 && <p className="p-6 text-graphite-300">No payouts yet.</p>}
        {data?.map((p) => <PayoutRow key={p.id} p={p} />)}
      </Panel>
    </div>
  );
}
