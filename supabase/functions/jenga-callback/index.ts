import { handle } from "../_shared/http.ts";
import { handleJengaCallback } from "../_shared/settlement.ts";
import { settlementDeps } from "../_shared/wiring.ts";

// Jenga's notification about a bank payout. Set this address (with the secret at the end) as the callback in the Jenga portal.
Deno.serve(handle(async (req) => {
  const token = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  return handleJengaCallback(settlementDeps(), token, await req.json().catch(() => null));
}));
