import { adminClient, handle, mustEnv, requireUser } from "../_shared/http.ts";
import { sendPhoneCode } from "../_shared/ops.ts";
import { assertSmsConfigured, providerFromEnv } from "../_shared/sms.ts";

// Sends a new landlord a phone verification code as a WhatsApp message through Reawap (https://reawap.com/docs). Nothing else is sent outside the app.
Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  assertSmsConfigured((k) => Deno.env.get(k));
  const admin = adminClient();
  return sendPhoneCode(user.id, {
    rpc: (fn, args) => admin.rpc(fn, args),
    phoneOf: async (id) => (await admin.from("profiles").select("phone").eq("id", id).single()).data?.phone ?? null,
    sms: providerFromEnv((k) => Deno.env.get(k)),
    pepper: mustEnv("CODE_PEPPER"),
  });
}));
