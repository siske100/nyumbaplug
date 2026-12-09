// Builds the real dependencies from environment settings. Kept apart so the logic can be tested with stand-ins.
import { buildSecurityCredential } from "./credential.ts";
import { createDaraja, type PayoutCreds } from "./daraja.ts";
import { createJenga, type JengaCreds } from "./jenga.ts";
import { createPaystack, keyAllowed, type PaystackDeps } from "./paystack.ts";
import { createPaystackPayouts } from "./paystack_payouts.ts";
import { handleTransferEvent } from "./settlement.ts";
import { adminClient, mustEnv } from "./http.ts";
import { notifyPaid } from "./messaging.ts";
import type { Rpc } from "./ops.ts";
import { sendWebPush, type PushSubscription, type WebPushPayload } from "./webpush.ts";
import type { ConnectDeps, PayEnv, Secrets } from "./payments.ts";
import type { SettlementDeps } from "./settlement.ts";
import { decryptJson, encryptJson, fromPgBytea, toPgBytea } from "./vault.ts";
import { createTelegramSender } from "./admin-telegram.ts";
import type { AdminTelegramSender } from "./admin-telegram.ts";

const get = (k: string) => Deno.env.get(k);
const telegramAdminChatId = () => {
  const value = get("TELEGRAM_ADMIN_CHAT_ID") || get("TELEGRAM_CHAT_ID");
  if (!value) throw new Error("Missing setting TELEGRAM_ADMIN_CHAT_ID");
  return value;
};
export const pepper = (purpose: string) => `${mustEnv("CODE_PEPPER")}:${purpose}`;       // one secret, kept separate for codes, addresses and invites

export function makeRpc(): Rpc { const admin = adminClient(); return (fn, args) => admin.rpc(fn, args); }
export const pushSender = (subscription: PushSubscription, payload: WebPushPayload) =>
  sendWebPush(subscription, payload, {
    publicKey: mustEnv("WEB_PUSH_PUBLIC_KEY"),
    privateKey: mustEnv("WEB_PUSH_PRIVATE_KEY"),
    subject: mustEnv("WEB_PUSH_SUBJECT"),
  });
export const adminTelegramSender: AdminTelegramSender = (alert) =>
  createTelegramSender(
    mustEnv("TELEGRAM_BOT_TOKEN"),
    telegramAdminChatId(),
    mustEnv("APP_ORIGIN"),
  )(alert);

export function payEnv(): PayEnv {
  return {
    platform: { consumerKey: mustEnv("PLATFORM_DARAJA_CONSUMER_KEY"), consumerSecret: mustEnv("PLATFORM_DARAJA_CONSUMER_SECRET"), shortcode: mustEnv("PLATFORM_DARAJA_SHORTCODE"), passkey: mustEnv("PLATFORM_DARAJA_PASSKEY") },
    platformToken: mustEnv("PLATFORM_CALLBACK_TOKEN"),
    functionsUrl: `${mustEnv("SUPABASE_URL")}/functions/v1`,
  };
}

export function payDeps(rpc: Rpc = makeRpc()): ConnectDeps {
  return {
    rpc, env: payEnv(), daraja: createDaraja(get("DARAJA_ENV") ?? "sandbox"),
    decrypt: (hex, landlordId) => decryptJson<Secrets>(fromPgBytea(hex), landlordId, mustEnv("CREDENTIALS_KEY")),
    encrypt: async (s, landlordId) => toPgBytea(await encryptJson(s, landlordId, mustEnv("CREDENTIALS_KEY"))),
    notifyPaid: (ledgerId) => notifyPaid({ rpc }, ledgerId),
  };
}

/**
 * Paystack. One secret key (PAYSTACK_SECRET_KEY) collects rent and pays landlords. PAYSTACK_LIVE=true makes the server refuse a test key,
 * so a test key can never "succeed" with fake money in production. Webhook address: .../paystack-webhook/<PLATFORM_CALLBACK_TOKEN>.
 */
export const paystackLive = () => get("PAYSTACK_LIVE") === "true";
export function paystackSecret(): string | null {
  const k = get("PAYSTACK_SECRET_KEY");
  return k && keyAllowed(k, paystackLive()) ? k : null;
}
export function paystackDeps(rpc: Rpc = makeRpc()): PaystackDeps {
  return {
    rpc, paystack: createPaystack(), platformSecret: paystackSecret(),
    notifyPaid: (ledgerId) => notifyPaid({ rpc }, ledgerId),
    onTransfer: (event, reference) => handleTransferEvent(settlementDeps(rpc), event, reference),
    env: { appOrigin: mustEnv("APP_ORIGIN"), functionsUrl: `${mustEnv("SUPABASE_URL")}/functions/v1`, platformToken: mustEnv("PLATFORM_CALLBACK_TOKEN"), live: paystackLive() },
  };
}

/**
 * Settlement (automatic payouts). Off unless AUTO_PAYOUTS=true. Settings:
 *   Safaricom B2C/B2B: PAYOUT_INITIATOR_NAME, and PAYOUT_SECURITY_CREDENTIAL (or PAYOUT_INITIATOR_PASSWORD + DARAJA_CERT_PEM),
 *     PAYOUT_SHORTCODE (defaults to PLATFORM_DARAJA_SHORTCODE), PAYOUT_DARAJA_CONSUMER_KEY / _SECRET (default to the platform app's)
 *   Bank (Jenga): JENGA_API_KEY, JENGA_MERCHANT_CODE, JENGA_CONSUMER_SECRET, JENGA_SOURCE_ACCOUNT, JENGA_SOURCE_NAME, JENGA_PRIVATE_KEY_PEM
 *   Callback address secret: PAYOUT_CALLBACK_TOKEN. Optional: DARAJA_B2C_PATH, DARAJA_B2B_PATH, JENGA_ENV, JENGA_AUTH_PATH, JENGA_PESALINK_PATH
 */
export function settlementDeps(rpc: Rpc = makeRpc()): SettlementDeps {
  const daraja = createDaraja(get("DARAJA_ENV") ?? "sandbox", fetch, { b2c: get("DARAJA_B2C_PATH"), b2b: get("DARAJA_B2B_PATH") });
  const jenga = createJenga(get("JENGA_ENV") ?? get("DARAJA_ENV") ?? "sandbox", fetch, {
    ...(get("JENGA_AUTH_PATH") ? { auth: get("JENGA_AUTH_PATH")! } : {}), ...(get("JENGA_PESALINK_PATH") ? { pesalink: get("JENGA_PESALINK_PATH")! } : {}),
  });
  return {
    rpc, daraja, jenga,
    paystack: createPaystackPayouts(),
    paystackSecret,
    enabled: get("AUTO_PAYOUTS") === "true",
    resultToken: get("PAYOUT_CALLBACK_TOKEN") ?? "",
    functionsUrl: `${mustEnv("SUPABASE_URL")}/functions/v1`,
    async payoutCreds(): Promise<PayoutCreds | null> {
      const initiatorName = get("PAYOUT_INITIATOR_NAME");
      const shortcode = get("PAYOUT_SHORTCODE") ?? get("PLATFORM_DARAJA_SHORTCODE");
      const consumerKey = get("PAYOUT_DARAJA_CONSUMER_KEY") ?? get("PLATFORM_DARAJA_CONSUMER_KEY");
      const consumerSecret = get("PAYOUT_DARAJA_CONSUMER_SECRET") ?? get("PLATFORM_DARAJA_CONSUMER_SECRET");
      let securityCredential = get("PAYOUT_SECURITY_CREDENTIAL");
      if (!securityCredential && get("PAYOUT_INITIATOR_PASSWORD") && get("DARAJA_CERT_PEM")) {
        securityCredential = await buildSecurityCredential(get("PAYOUT_INITIATOR_PASSWORD")!, get("DARAJA_CERT_PEM")!);
      }
      if (!initiatorName || !shortcode || !consumerKey || !consumerSecret || !securityCredential) return null;
      return { initiatorName, shortcode, consumerKey, consumerSecret, securityCredential };
    },
    async jengaCreds(): Promise<JengaCreds | null> {
      const apiKey = get("JENGA_API_KEY"), merchantCode = get("JENGA_MERCHANT_CODE"), consumerSecret = get("JENGA_CONSUMER_SECRET");
      const sourceAccount = get("JENGA_SOURCE_ACCOUNT"), sourceName = get("JENGA_SOURCE_NAME"), privateKeyPem = get("JENGA_PRIVATE_KEY_PEM");
      if (!apiKey || !merchantCode || !consumerSecret || !sourceAccount || !sourceName || !privateKeyPem) return null;
      return { apiKey, merchantCode, consumerSecret, sourceAccount, sourceName, privateKeyPem: privateKeyPem.replace(/\\n/g, "\n") };
    },
  };
}
