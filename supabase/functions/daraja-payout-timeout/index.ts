import { handle } from "../_shared/http.ts";
import { handlePayoutTimeout } from "../_shared/settlement.ts";
import { settlementDeps } from "../_shared/wiring.ts";

// Safaricom's request sat in its queue and timed out: the outcome is unknown, so a person checks before anything is retried.
Deno.serve(handle(async (req) => {
  const token = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  return handlePayoutTimeout(settlementDeps(), token, await req.json().catch(() => null));
}));
