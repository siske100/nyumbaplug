import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { DEFAULT_PLAN, planByCode, priceFormula } from "@rh/shared";
import { api } from "@/api";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/PageHead";
import { useLive } from "@/features/live";
import { qk } from "@/lib/queryKeys";
import { formatKes } from "@/lib/format";

/**
 * Normally approval opens the free trial by itself and this step is skipped. It shows when a trial is not available
 * (one trial per person), so the landlord pays the standard first month by M-Pesa.
 */
export function ActivateStep() {
  const qc = useQueryClient();
  const sub = useLive("landlord", "subscription", () => api.landlord.subscription());
  const d = sub.data;
  const price = d?.quote.amount ?? 0;
  const plan = planByCode(d?.plan ?? DEFAULT_PLAN);
  const [waiting, setWaiting] = useState(false);
  const pay = useMutation({ mutationFn: () => api.landlord.pay("subscription", price), onSuccess: () => setWaiting(true) });

  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => void qc.invalidateQueries({ queryKey: qk.session }), 4000);
    const stop = setTimeout(() => setWaiting(false), 3 * 60_000);
    return () => { clearInterval(id); clearTimeout(stop); };
  }, [waiting, qc]);

  return (
    <div className="grid gap-4">
      <div>
        <h2 className="text-2xl">You are verified</h2>
        <p className="mt-1 text-graphite-300">Your free trial is not available on this account. Pay for the landlord plan to switch on your account. You will get an M-Pesa prompt on your verified phone.</p>
      </div>
      <ErrorNote error={pay.error} />
      {d && <p className="text-sm text-graphite-300">One plan: {formatKes(plan.price)} per month for up to {plan.houseLimit} houses, then {formatKes(plan.extraHousePrice ?? 0)} per extra house. {priceFormula(d.quote.plan, d.units)}. You pay {formatKes(price)} now.</p>}
      {waiting && <p role="status" className="text-ember-300">Check your phone and enter your M-Pesa PIN. This page updates by itself.</p>}
      <Button magnetic loading={pay.isPending} disabled={waiting || !d} onClick={() => pay.mutate()}>{waiting ? "Waiting for M-Pesa..." : `Pay ${formatKes(price)} with M-Pesa`}</Button>
      {!waiting && pay.isSuccess && <p className="text-sm text-graphite-300">Nothing happened? You can try again. You are only charged once the PIN is entered.</p>}
    </div>
  );
}
