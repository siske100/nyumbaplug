import { DEFAULT_PLAN, TRIAL_DAYS, planByCode } from "@rh/shared";
import { api } from "@/api";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { Stats } from "@/components/ui/Stats";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate, formatKes } from "@/lib/format";

export default function Plan() {
  const sub = useLive("landlord", "subscription", () => api.landlord.subscription(), { refetchInterval: 5_000 });
  const d = sub.data;
  const pay = useLiveMutation("landlord", () => api.landlord.pay("subscription", d!.quote.amount));
  const waiting = d?.lastAttempt?.status === "pending" && Date.now() - new Date(d.lastAttempt.at).getTime() < 5 * 60_000;

  const plan = planByCode(d?.plan ?? DEFAULT_PLAN);

  return (
    <div className="grid gap-4">
      <PageHead title="Plan" sub="Prepaid by M-Pesa. Your account stays active while the plan is paid." />
      <ErrorNote error={sub.error} />
      {d?.isTrial && (
        <Panel tone="hero" className="grid gap-1 p-5">
          <h2 className="text-xl">Your {TRIAL_DAYS}-day free trial is running</h2>
          <p className="text-graphite-300">{Math.max(0, d.daysLeft ?? 0)} days left. Pay any time and your paid month starts when the trial ends, so no trial days are lost.</p>
        </Panel>
      )}
      <Stats loading={sub.isPending} items={[
        { label: "Due", value: formatKes(d?.quote.amount ?? 0) },
        { label: d?.isTrial ? "Trial days left" : "Days left", value: d?.daysLeft === null || d?.daysLeft === undefined ? "-" : String(Math.max(0, d.daysLeft)), tone: (d?.daysLeft ?? 99) <= 7 ? "warn" : undefined, note: d?.periodEnd ? `until ${fmtDate(d.periodEnd)}` : "" },
        { label: "Houses", value: String(d?.units ?? 0), note: `Up to ${plan.houseLimit} included` },
        { label: "Status", value: d?.state === "active" ? (d.isTrial ? "Trial" : "Active") : d?.state ?? "" },
      ]} />

      <Panel tone="hero" className="grid gap-4 p-5 sm:p-6">
        <h2 className="text-2xl">{d?.isTrial ? "Keep going after your trial" : "Renew"}</h2>
        <p className="text-graphite-300">
          {`Renewing early adds 30 days to your end date. You pay ${d ? formatKes(d.quote.amount) : "..."} for the landlord plan${d?.quote.extraUnits ? `, including ${d.quote.extraUnits} extra houses` : ""}.`}
        </p>
        <ErrorNote error={pay.error} />
        {pay.data && <p role="status" className="text-sm text-ok">{pay.data.message} Your subscription updates when M-Pesa confirms.</p>}
        {waiting && <p role="status" className="text-sm text-ember-300">Waiting for your M-Pesa confirmation...</p>}
        {d?.lastAttempt?.status === "failed" && !waiting && <p className="text-sm text-graphite-300">Your last payment did not go through. You were not charged.</p>}
        <div><Button magnetic loading={pay.isPending} disabled={!d} onClick={() => pay.mutate()}>Pay {d ? formatKes(d.quote.amount) : ""} with M-Pesa</Button></div>
        <p className="text-sm text-graphite-400">If your plan lapses, your houses are hidden and tenant logins pause. Call customer care on 0142719885 to reactivate.</p>
      </Panel>

      <Panel className="p-5 sm:p-6">
        <h2 className="text-xl">Payment history</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-graphite-400">
              <tr><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">M-Pesa code</th><th className="py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {d?.payments.map((p) => <tr key={p.id}>
                <td data-label="Date" className="py-3 pr-3">{fmtDate(p.at)}</td>
                <td data-label="Amount" className="py-3 pr-3 font-semibold">{formatKes(p.amount)}</td>
                <td data-label="M-Pesa code" className="py-3 pr-3 font-mono">{p.ref}</td>
                <td data-label="Status" className="py-3"><Chip tone="ok">paid</Chip></td>
              </tr>)}
              {d?.payments.length === 0 && <tr><td colSpan={4} className="py-3 text-graphite-300">No payments yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
