import { handle, HttpError, requireUser, userClient } from "../_shared/http.ts";
import { createPaystackPayouts } from "../_shared/paystack_payouts.ts";
import { paystackSecret } from "../_shared/wiring.ts";

// The Kenyan banks Paystack can pay. A landlord picks theirs from this list, so the bank code always comes from Paystack itself.
// Only an active landlord may ask. The list is kept for ten minutes per server instance.
let cache: { at: number; banks: unknown[] } | null = null;
Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const { data: active } = await userClient(req).rpc("landlord_active", { p_landlord: user.id });
  if (active !== true) throw new HttpError(403, "Not allowed");
  if (cache && Date.now() - cache.at < 600_000) return { banks: cache.banks };
  const secret = paystackSecret();
  if (!secret) throw new HttpError(503, "Bank payouts are not available right now");
  try {
    const banks = (await createPaystackPayouts().listBanks(secret)).sort((a, b) => a.name.localeCompare(b.name));
    cache = { at: Date.now(), banks };
    return { banks };
  } catch (e) {
    console.error("paystack bank list failed", e instanceof Error ? e.message : e);
    throw new HttpError(502, "We could not load the bank list. Please try again.");
  }
}));
