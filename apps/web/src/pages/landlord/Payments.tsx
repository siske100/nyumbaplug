import { useState } from "react";
import { api } from "@/api";
import { ToLet } from "@/components/motion/Doodles";
import { Button } from "@/components/ui/Button";
import { SelectField } from "@/components/ui/Field";
import { Chip } from "@/components/ui/Chip";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { Stats } from "@/components/ui/Stats";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";

export default function Payments({ embedded = false }: { embedded?: boolean }) {
  const { data, isPending, error } = useLive("landlord", "payments", () => api.landlord.payments());
  const tenants = useLive("landlord", "tenants", () => api.landlord.tenants());
  const resolve = useLiveMutation("landlord", (v: { held: string; tenancy: string }) => api.landlord.resolveHeld(v.held, v.tenancy));
  const reviewManual = useLiveMutation("landlord", (v: { claimId: string; received: boolean }) =>
    api.landlord.reviewManualRentPayment(v.claimId, v.received));
  const [pick, setPick] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState<{ id: string; received: boolean } | null>(null);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const monthEntries = (data?.monthlyLedger ?? []).filter((l) => new Date(l.at) >= monthStart && l.bucket === "rent");
  const month = monthEntries.reduce((a, l) => a + (l.kind === "reversal" ? -l.amount : l.kind === "rent_payment" ? l.amount : 0), 0);
  const currentTenants = (tenants.data ?? []).filter((t) => t.status !== "ended");
  const tenantById = new Map((tenants.data ?? []).map((tenant) => [tenant.id, tenant]));
  const collectedByTenancy = new Map<string, number>();
  for (const entry of monthEntries) {
    collectedByTenancy.set(entry.tenancyId, (collectedByTenancy.get(entry.tenancyId) ?? 0) +
      (entry.kind === "reversal" ? -entry.amount : entry.kind === "rent_payment" ? entry.amount : 0));
  }
  const propertyTotals = new Map<string, { id: string; title: string; expected: number; collected: number }>();
  for (const tenant of currentTenants) {
    const row = propertyTotals.get(tenant.houseId) ?? { id: tenant.houseId, title: tenant.houseTitle, expected: 0, collected: 0 };
    row.expected += tenant.rent;
    row.collected += collectedByTenancy.get(tenant.id) ?? 0;
    propertyTotals.set(tenant.houseId, row);
  }
  const propertyRows = [...propertyTotals.values()].sort((a, b) => a.title.localeCompare(b.title));
  const tenantRows = currentTenants.map((tenant) => ({
    ...tenant,
    paid: collectedByTenancy.get(tenant.id) ?? 0,
  })).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div id="ledger" className="grid gap-4">
      {!embedded && <PageHead title="Accounting" sub="Track rent expected, money collected by property, outstanding balances, and each tenant's payment ledger." />}
      <ErrorNote error={error} />
      <div className="landlord-payment-summary">
      <Stats lead loading={isPending} items={[
        { label: "Collected this month", value: formatKes(month), tone: "ok" },
        { label: "Expected monthly rent", value: formatKes(currentTenants.reduce((sum, tenant) => sum + tenant.rent, 0)) },
        { label: "Still owed", value: formatKes(data?.owed ?? 0), tone: (data?.owed ?? 0) > 0 ? "warn" : undefined },
        { label: "Unmatched payments", value: String(data?.held.length ?? 0), tone: data?.held.length ? "warn" : undefined },
      ]} />
      </div>

      <Panel className="min-w-0 p-4 sm:p-6">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Property rent summary</h2>
          <p className="text-sm text-slate-500">Expected rent uses current tenancies; collected amounts are confirmed rent ledger entries this month.</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2 pr-3">Property</th><th className="py-2 pr-3">Expected monthly</th><th className="py-2">Collected this month</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {propertyRows.map((property) => <tr key={property.id}>
                <th scope="row" className="py-3 pr-3 font-semibold text-slate-800">{property.title}</th>
                <td data-label="Expected monthly" className="py-3 pr-3 text-slate-700">{formatKes(property.expected)}</td>
                <td data-label="Collected this month" className="py-3 font-semibold text-slate-900">{formatKes(property.collected)}</td>
              </tr>)}
              {propertyRows.length === 0 && <tr><td colSpan={3} className="py-4 text-slate-500">{tenants.isPending ? "Loading property totals…" : "No active tenancies yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="min-w-0 p-4 sm:p-6">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Tenant rent summary</h2>
          <p className="text-sm text-slate-500">Monthly rent, confirmed rent received this month, and current outstanding balance.</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[42rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Property</th><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Monthly rent</th><th className="py-2 pr-3">Paid this month</th><th className="py-2">Outstanding</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {tenantRows.map((tenant) => <tr key={tenant.id}>
                <th scope="row" className="py-3 pr-3 font-semibold text-slate-800">{tenant.name}</th>
                <td data-label="Property" className="py-3 pr-3 text-slate-600">{tenant.houseTitle}</td>
                <td data-label="Unit" className="py-3 pr-3 text-slate-600">{tenant.unit}</td>
                <td data-label="Monthly rent" className="py-3 pr-3 text-slate-700">{formatKes(tenant.rent)}</td>
                <td data-label="Paid this month" className="py-3 pr-3 text-slate-700">{formatKes(tenant.paid)}</td>
                <td data-label="Outstanding" className={`py-3 font-semibold ${tenant.balance > 0 ? "text-amber-700" : "text-emerald-700"}`}>{formatKes(tenant.balance)}</td>
              </tr>)}
              {tenantRows.length === 0 && <tr><td colSpan={6} className="py-4 text-slate-500">{tenants.isPending ? "Loading tenant totals…" : "No active tenancies yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="min-w-0 p-4 sm:p-6">
          <h2 className="text-xl">Payment confirmation</h2>
          <p className="text-sm text-graphite-300">A pasted transaction message is an unverified claim. Check your bank or M-Pesa account independently; only mark received after confirming the funds arrived.</p>
          <ErrorNote error={reviewManual.error} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Property</th><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Date</th><th className="py-2">Action</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data?.manualClaims.map((claim) => {
                  const tenant = tenantById.get(claim.tenancyId);
                  return <tr key={claim.id}>
                    <th scope="row" className="py-3 pr-3 font-semibold text-slate-800">{claim.tenantName}</th>
                    <td data-label="Property" className="py-3 pr-3 text-slate-700">{tenant?.houseTitle ?? "—"}</td>
                    <td data-label="Unit" className="py-3 pr-3 text-slate-700">{claim.unit}</td>
                    <td data-label="Amount" className="py-3 pr-3 font-semibold text-slate-800">{formatKes(claim.amount)}</td>
                    <td data-label="Date" className="py-3 pr-3 text-slate-700">{fmtDate(claim.submittedAt)}</td>
                    <td data-label="Action" className="py-3">
                      <div className="grid justify-items-start gap-2">
                        <Chip tone={claim.status === "received" ? "ok" : claim.status === "rejected" ? "danger" : "ember"}>{claim.status}</Chip>
                        <details>
                          <summary className="cursor-pointer text-xs font-semibold text-emerald-800">View transaction message</summary>
                          <pre className="mt-2 max-w-sm whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2 text-xs text-slate-700">{claim.transactionMessage}</pre>
                        </details>
                        {claim.status === "pending" && !reviewing?.id && (
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" disabled={reviewManual.isPending} onClick={() => setReviewing({ id: claim.id, received: true })}>Mark received</Button>
                            <Button variant="ghost" size="sm" disabled={reviewManual.isPending} onClick={() => setReviewing({ id: claim.id, received: false })}>Reject claim</Button>
                          </div>
                        )}
                        {reviewing?.id === claim.id && (
                          <div className="grid gap-2 rounded-lg border border-ember-500/30 bg-ember-500/8 p-3">
                            <p className="text-sm">{reviewing.received
                              ? `Confirm that you independently verified ${formatKes(claim.amount)} reached your account. This will add it to the rent ledger.`
                              : "Reject this claim? It will not be added to the rent ledger."}</p>
                            <div className="flex flex-wrap gap-2">
                              <Button size="sm" loading={reviewManual.isPending} onClick={() => reviewManual.mutate(
                                { claimId: claim.id, received: reviewing.received },
                                { onSuccess: () => setReviewing(null) },
                              )}>{reviewing.received ? "Confirm funds received" : "Confirm rejection"}</Button>
                              <Button variant="ghost" size="sm" onClick={() => setReviewing(null)}>Cancel</Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>;
                })}
                {data?.manualClaims.length === 0 && <tr><td colSpan={6} className="py-4 text-slate-500">No payments need confirmation.</td></tr>}
              </tbody>
            </table>
          </div>
      </Panel>

      {data && data.held.length > 0 && (
        <Panel className="grid gap-3 p-5 sm:p-6">
          <h2 className="text-xl">Payments that need you</h2>
          <p className="text-sm text-graphite-300">These arrived but could not be matched safely (wrong amount). Assign each to the right tenant.</p>
          <ErrorNote error={resolve.error} />
          {data.held.map((h) => (
            <div key={h.id} className="grid items-end gap-3 rounded-xl border border-ember-500/30 bg-ember-500/8 p-3 sm:grid-cols-[1fr_1fr_auto]">
              <div><p className="font-medium">{formatKes(h.amount)}</p><p className="text-sm text-graphite-300">{fmtDate(h.at)} · {h.ref} · account {h.billRef}</p></div>
              <SelectField label="Assign to" value={pick[h.id] ?? ""} onChange={(e) => setPick({ ...pick, [h.id]: e.target.value })}><option value="">Choose a tenant</option>{tenants.data?.filter((t) => t.status !== "ended").map((t) => <option key={t.id} value={t.id}>{t.name} (unit {t.unit})</option>)}</SelectField>
              <Button size="sm" disabled={!pick[h.id]} loading={resolve.isPending} onClick={() => resolve.mutate({ held: h.id, tenancy: pick[h.id]! })}>Assign</Button>
            </div>
          ))}
        </Panel>
      )}



      {data && data.payouts.length > 0 && (
        <Panel className="p-5 sm:p-6">
          <h2 className="text-xl">Payouts to you</h2>
          <p className="mt-1 text-sm text-graphite-300">Payouts requested from platform-collected rent are manually reviewed and processed by an admin.</p>
          <ul className="mt-3 divide-y divide-white/8">{data.payouts.map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span>{fmtDate(p.at)} · {formatKes(p.amount)}{p.gross !== null && p.collectionFee + p.transferFee > 0 && <span className="block text-xs text-graphite-400">Rent collected {formatKes(p.gross)} − Paystack fees {formatKes(p.collectionFee)} − transfer fee {formatKes(p.transferFee)} = {formatKes(p.amount)} sent to you</span>}</span><span className="flex items-center gap-2 text-sm text-graphite-300">{p.ref}{p.needsReview && <Chip tone="danger">Being checked</Chip>}{p.status === "failed" && p.failureReason ? <span className="text-xs text-danger">{p.failureReason}</span> : null}<Chip tone={p.status === "paid" ? "ok" : p.status === "failed" ? "danger" : "ember"}>{p.status === "scheduled" || p.status === "processing" ? "sending" : p.status}</Chip></span></li>)}</ul>
        </Panel>
      )}

      <Panel className="landlord-payment-ledger min-w-0 p-4 sm:p-6">
        <div>
          <h2 className="text-lg font-bold text-slate-900 sm:text-xl">Rent ledger</h2>
          <p className="text-sm text-slate-500">Confirmed receipts and adjustments</p>
        </div>
        {data?.ledger.length === 0 && <ToLet title="No payments yet" note="Rent appears here after Safaricom confirms a payment or you confirm a manual payment." />}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Property</th><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Amount</th><th className="py-2">Date</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data?.ledger.map((l) => {
                const tenant = tenantById.get(l.tenancyId);
                const method = l.method === "stk_push" ? "M-Pesa prompt" : l.method === "c2b" ? "Paybill" : l.method === "bank_paybill" ? "Bank Paybill (historical)" : l.method === "manual_transfer" ? "Manual bank transfer" : l.method === "paystack" ? "Paystack (M-Pesa or card)" : "Reversal";
                return <tr key={l.id}>
                  <th scope="row" className="py-3 pr-3 font-semibold text-slate-800">{l.tenantName}</th>
                  <td data-label="Property" className="py-3 pr-3 text-slate-700">{tenant?.houseTitle ?? "—"}</td>
                  <td data-label="Unit" className="py-3 pr-3 text-slate-700">{l.unit}</td>
                  <td data-label="Amount" className="py-3 pr-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {l.reversed && <Chip>Reversed</Chip>}
                      {l.kind === "reversal" && <Chip tone="danger">Reversal</Chip>}
                      <span className={`font-bold ${l.kind === "reversal" ? "text-danger" : "text-slate-900"}`}>{l.kind === "reversal" ? "−" : ""}{formatKes(l.amount)}</span>
                      {l.fee !== null && l.fee !== undefined && l.method === "paystack" && <span className="text-xs text-slate-500">Paystack fee {formatKes(l.fee)}</span>}
                    </div>
                  </td>
                  <td data-label="Date" className="py-3 text-slate-700">{fmtDate(l.at)}<span className="block text-xs text-slate-500">{method} · {l.ref}</span></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
