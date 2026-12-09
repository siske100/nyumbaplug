import { useState } from "react";
import { api } from "@/api";
import { useSession } from "@/features/auth/useSession";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate } from "@/lib/format";

export default function Account() {
  const session = useSession().data;
  const sum = useLive("ambassador", "summary", () => api.ambassador.summary());
  const s = sum.data;
  const [phone, setPhone] = useState("");
  const [done, setDone] = useState(false);
  const save = useLiveMutation("ambassador", (p: string) => api.ambassador.setPayoutPhone(p));
  const held = s?.payoutHoldUntil && new Date(s.payoutHoldUntil).getTime() > Date.now();
  return (
    <div className="grid gap-4">
      <PageHead title="Account" sub="Your details and where your commission is paid." />
      <ErrorNote error={sum.error} />
      <Panel className="grid gap-1 p-5 sm:p-6">
        <p className="text-lg">{session?.name}</p>
        <p className="text-graphite-300">{session?.email}</p>
        {s?.area && <p className="text-sm text-graphite-400">Working in {s.area}</p>}
      </Panel>
      <Panel className="grid gap-4 p-5 sm:p-6">
        <h2 className="text-xl">Where we pay you</h2>
        <p className="text-graphite-300">Commission goes to <span className="text-bone">{s?.payoutPhone ?? "no number saved"}</span> by M-Pesa. The number must be registered in your own name.</p>
        {held && <p role="status" className="rounded-lg border border-ember-400/40 bg-ember-500/10 p-3 text-sm">You changed this number recently. For your protection, payouts wait until {fmtDate(s!.payoutHoldUntil!)}.</p>}
        <Field label="New M-Pesa number" type="tel" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setDone(false); }} hint="Changing it pauses payouts for 48 hours and alerts our team." />
        <ErrorNote error={save.error} />
        {done && <p role="status" className="text-sm text-ok">Saved. Payouts to the new number start after the 48-hour check.</p>}
        <div><Button loading={save.isPending} disabled={phone.trim().length < 9} onClick={() => save.mutate(phone, { onSuccess: () => { setDone(true); setPhone(""); } })}>Change number</Button></div>
      </Panel>
      <Panel className="p-5 sm:p-6">
        <h2 className="text-xl">Security</h2>
        <p className="mt-1 text-graphite-300">You sign in with a password and a code from your authenticator app, so someone who learns your password still cannot reach your earnings or your payout number.</p>
      </Panel>
    </div>
  );
}
