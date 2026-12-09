import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/api";
import type { PaystackCheck } from "@/api/types";
import { HouseLoader } from "@/components/motion/Doodles";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { useSession } from "@/features/auth/useSession";

const SHAPE = /^RHPS-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Where Paystack sends the payer back. Nothing in the address is trusted: the server asks Paystack, and only then is anything credited.
 * While Paystack is still working (M-Pesa can take a moment) this page asks again every few seconds, for up to two minutes.
 */
export default function PaystackReturn() {
  const { data: session, isPending } = useSession();
  const [params] = useSearchParams();
  const reference = params.get("reference") ?? params.get("trxref") ?? "";
  const [result, setResult] = useState<PaystackCheck | null>(null);
  const [failed, setFailed] = useState(false);
  const queryClient = useQueryClient();
  const started = useRef(false);

  useEffect(() => {
    if (!session || started.current || !SHAPE.test(reference)) return;
    started.current = true;
    let stop = false;
    const deadline = Date.now() + 120_000;
    const tick = async () => {
      try {
        const r = await api.tenant.checkPaystackPayment(reference);
        if (stop) return;
        setResult(r); setFailed(false);
        if (r.state === "paid") void queryClient.invalidateQueries();
        if (r.state === "pending" && Date.now() < deadline) setTimeout(tick, 4000);
      } catch { if (!stop) { setFailed(true); if (Date.now() < deadline) setTimeout(tick, 6000); } }
    };
    void tick();
    return () => { stop = true; };
  }, [session, reference, queryClient]);

  if (isPending) return <HouseLoader />;
  if (!session) return <Navigate to="/sign-in" replace />;
  const home = session.role === "landlord" ? "/landlord" : "/tenant/payments";
  const state = !SHAPE.test(reference) ? "unknown" : result?.state ?? "pending";

  const copy: Record<string, { title: string; body: string }> = {
    paid: { title: "Payment received", body: "Thank you. Your payment is recorded and your balance is updated." },
    held: { title: "We received your payment", body: "It could not be matched automatically, so our team will sort it out. You do not need to pay again." },
    pending: { title: "Confirming your payment", body: "We are waiting for Paystack to confirm. If you approved the M-Pesa prompt, this takes a few seconds." },
    failed: { title: "The payment did not go through", body: "You were not charged. You can go back and try again." },
    expired: { title: "The payment was not completed", body: "Nothing was charged. You can go back and try again." },
    unknown: { title: "We could not find this payment", body: "If money left your account, do not pay again. Contact your landlord or customer care with your M-Pesa or card message." },
  };
  const c = copy[state] ?? copy.unknown!;
  return (
    <div className="mx-auto grid max-w-xl gap-4 p-4 sm:p-8">
      <Panel tone="hero" className="grid gap-3 p-6 text-center">
        <h1 className="text-2xl">{c.title}</h1>
        <p role="status" className="text-graphite-300">{c.body}</p>
        {state === "pending" && failed && <p className="text-sm text-graphite-400">We could not reach the server just now. Trying again...</p>}
        <Link to={home}><Button className="mx-auto">{session.role === "landlord" ? "Back to my dashboard" : "Back to payments"}</Button></Link>
      </Panel>
    </div>
  );
}
