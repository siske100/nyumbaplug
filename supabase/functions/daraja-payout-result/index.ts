import { handle } from "../_shared/http.ts";
import { handlePayoutResult } from "../_shared/settlement.ts";
import { settlementDeps } from "../_shared/wiring.ts";

// Safaricom's final answer for a B2C or B2B payout. The secret in the address and the attempt id we generated both have to match.
Deno.serve(handle(async (req) => {
  const token = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  return handlePayoutResult(settlementDeps(), token, await req.json().catch(() => null));
}));
