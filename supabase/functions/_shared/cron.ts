import { fromDb, HttpError, type Rpc } from "./ops.ts";
import { reconcilePending, type PayDeps } from "./payments.ts";
import { runBrowserReminders, runPendingPush } from "./messaging.ts";
import type { PushSubscription, WebPushPayload } from "./webpush.ts";
import { runPayoutCycle, type SettlementDeps } from "./settlement.ts";
import { backfillCollectionFees, reconcilePaystack, type PaystackDeps } from "./paystack.ts";
import { runAdminTelegramAlerts, type AdminTelegramSender } from "./admin-telegram.ts";

/** Scheduled jobs. Each one is safe to run twice. */
export async function runCron(task: unknown, d: { rpc: Rpc; pay: PayDeps; sendPush?: (subscription: PushSubscription, payload: WebPushPayload) => Promise<void>; sendAdminTelegram?: AdminTelegramSender; settle?: SettlementDeps; paystack?: PaystackDeps; now?: Date }) {
  const nairobi = new Date((d.now ?? new Date()).getTime() + 3 * 3600_000);          // days and months follow Nairobi time
  const iso = nairobi.toISOString().slice(0, 10);
  switch (task) {
    case "generate-charges": { const r = await d.rpc("generate_charges", { p_year: nairobi.getUTCFullYear(), p_month: nairobi.getUTCMonth() + 1 }); return { created: r.data }; }
    case "guard-cleanup": return { removed: (await d.rpc("guard_cleanup", {})).data };                         // old request counters and faded address scores
    case "expire-subscriptions": return { expired: (await d.rpc("expire_subscriptions", {})).data };
    case "risk-scan": return { flagged: (await d.rpc("scan_risk_signals", {})).data };                // patterns across many rows: idle referrals, payout numbers, held payments
    case "commission-statements": {                                                               // on the 1st: last month's ambassador commission becomes statements for an admin to approve
      const lastMonth = new Date(Date.UTC(nairobi.getUTCFullYear(), nairobi.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
      const r = await d.rpc("prepare_commission_statements", { p_month: lastMonth });
      if (r.error) throw fromDb(r.error);
      return { statements: r.data };
    }
    case "reminders":
      if (!d.sendPush) throw new Error("Web Push sender is not configured");
      return runBrowserReminders({ rpc: d.rpc, sendPush: d.sendPush }, iso);
    case "push-notifications":
      if (!d.sendPush) throw new Error("Web Push sender is not configured");
      return runPendingPush({ rpc: d.rpc, sendPush: d.sendPush });
    case "admin-telegram-alerts":
      if (!d.sendAdminTelegram) throw new Error("Admin Telegram sender is not configured");
      return runAdminTelegramAlerts({ rpc: d.rpc, send: d.sendAdminTelegram });
    case "reconcile": return { ...(await reconcilePending(d.pay)), ...(d.paystack ? { paystack: await reconcilePaystack(d.paystack), fees: await backfillCollectionFees(d.paystack) } : {}) };   // prompts and checkouts that never reported back
    case "payouts": {
      if (d.settle) return runPayoutCycle(d.settle);                                       // queue, send (when AUTO_PAYOUTS is on) and flag quiet payouts
      const result = await d.rpc("create_due_payouts", {});
      if (result.error) throw fromDb(result.error);
      return { queued: result.data };
    }
    default: throw new HttpError(400, "Unknown task");
  }
}
