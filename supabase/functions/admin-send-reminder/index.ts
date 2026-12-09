import { adminClient, handle, readJson, requireAdmin } from "../_shared/http.ts";
import { HttpError, sendSubscriptionReminder } from "../_shared/ops.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Reminders live in the app: this writes a notification the landlord sees in their dashboard (and as a phone pop-up if they allowed it).
Deno.serve(handle(async (req) => {
  const admin = await requireAdmin(req);
  const { landlordId } = await readJson(req);
  if (typeof landlordId !== "string" || !UUID.test(landlordId)) throw new HttpError(400, "Choose a landlord");
  const db = adminClient();
  return sendSubscriptionReminder(admin.id, landlordId, {
    rpc: (fn, args) => db.rpc(fn, args),
    notify: async (userId, title, body, href, dedupeKey) => {
      const { error } = await db.from("app_notifications").insert({ user_id: userId, title, body: body.slice(0, 320), href, dedupe_key: dedupeKey });
      if (error) throw new Error(error.message);
    },
  });
}));
