// In-app notifications and phone pop-ups. Nothing here sends an SMS.
import { fromDb, HttpError, type Rpc } from "./ops.ts";
import { ExpiredPushSubscription, type PushSubscription, type WebPushPayload } from "./webpush.ts";

/** Add a durable app notification after rent is received. Notification failures never reverse the payment. */
export async function notifyPaid(d: { rpc: Rpc }, ledgerId: string) {
  try {
    const r = await d.rpc("notify_tenant_payment_received", { p_ledger: ledgerId });
    if (r.error) throw fromDb(r.error);
  } catch (e) { console.error("payment notification failed", e instanceof Error ? e.message : e); }
}

interface BrowserNotification { id: string; user_id: string; title: string; body: string; href: string }
type PushSender = (subscription: PushSubscription, payload: WebPushPayload) => Promise<void>;

/** Deliver queued phone notifications; dashboard inbox items remain available if a device is offline. */
export async function runPendingPush(d: { rpc: Rpc; sendPush: PushSender }) {
  const claimed = await d.rpc("notifications_claim_push", { p_limit: 50 });
  if (claimed.error) throw fromDb(claimed.error);
  const notifications = (claimed.data as BrowserNotification[] | null) ?? [];
  if (notifications.length === 0) return { pushSent: 0, pushFailed: 0 };

  const users = [...new Set(notifications.map((n) => n.user_id))];
  const found = await d.rpc("notifications_push_subscriptions", { p_users: users });
  if (found.error) throw fromDb(found.error);
  const subscriptions = (found.data as PushSubscription[] | null) ?? [];
  const byUser = new Map<string, PushSubscription[]>();
  for (const sub of subscriptions) byUser.set(sub.user_id, [...(byUser.get(sub.user_id) ?? []), sub]);

  let pushSent = 0, pushFailed = 0;
  for (const notification of notifications) {
    let delivered = false;
    for (const subscription of byUser.get(notification.user_id) ?? []) {
      try {
        await d.sendPush(subscription, { title: notification.title, body: notification.body, href: notification.href, tag: notification.id });
        delivered = true;
      } catch (e) {
        if (e instanceof ExpiredPushSubscription) {
          const removed = await d.rpc("notifications_remove_push_subscription", { p_id: subscription.id });
          if (removed.error) console.error("could not remove expired push subscription", removed.error.code, removed.error.message);
        } else {
          console.error("phone notification failed", e instanceof Error ? e.message : e);
        }
      }
    }

    const marked = await d.rpc("notifications_mark_push", { p_id: notification.id, p_ok: delivered });
    if (marked.error) throw fromDb(marked.error);
    if (delivered) pushSent++; else pushFailed++;
  }
  return { pushSent, pushFailed };
}

/** Create durable dashboard reminders, then send phone pop-ups to subscribed devices. */
export async function runBrowserReminders(d: { rpc: Rpc; sendPush: PushSender }, isoDate: string) {
  const created = await d.rpc("create_due_rent_notifications", { p_date: isoDate });
  if (created.error) throw fromDb(created.error);
  const push = await runPendingPush(d);
  return { created: Number(created.data ?? 0), ...push };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function submitVisitRequest(d: { rpc: Rpc; ipHash: string }, b: Record<string, unknown>) {
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (typeof b.houseId !== "string" || !UUID.test(b.houseId)) throw new HttpError(400, "Choose a house");
  if (name.length < 2 || name.length > 120) throw new HttpError(400, "Enter your name");
  if (typeof b.phone !== "string" || !PHONE.test(b.phone)) throw new HttpError(400, "Enter a valid Kenyan phone number");
  if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw new HttpError(400, "Pick a date");
  if (!["Morning", "Afternoon", "Evening"].includes(String(b.window))) throw new HttpError(400, "Pick a time of day");
  const r = await d.rpc("create_public_visit_request", { p_house: b.houseId, p_name: name, p_phone: b.phone, p_date: b.date, p_window: b.window, p_ip_hash: d.ipHash });
  if (r.error) throw fromDb(r.error);
  return { ok: true };
}
