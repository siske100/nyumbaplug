// Paystack Transfers (Kenya, KES): how landlords are paid. Paystack holds the money, so HousePlug Kenya's own Paybill is never involved.
//   M-Pesa wallet   recipient type mobile_money, bank_code MPESA
//   Paybill / Till  recipient type mobile_money_business, bank_code MPPAYBILL / MPTILL (an account reference is sent with the transfer)
//   Bank account    recipient type kepss, bank_code from Paystack's own list of Kenyan banks
// Rules that never bend: a transfer reference is the payout attempt's own UUID (so a repeat can never send twice), nothing is believed
// until Paystack itself is asked (verify by reference), and an answer we cannot read is treated as unknown, never as a failure.
import { PaystackError, paystackRequest } from "./paystack.ts";

export interface PaystackBank { code: string; name: string; type: string }
export type RecipientInput =
  | { kind: "mpesa_phone"; name: string; phone: string }
  | { kind: "till"; name: string; number: string }
  | { kind: "paybill"; name: string; number: string }
  | { kind: "bank"; name: string; account: string; bankCode: string };

export type TransferState = "success" | "pending" | "failed" | "reversed" | "otp";
export interface TransferResult { state: TransferState; reference: string; transferCode: string | null; amountMinor: number | null; currency: string; reason: string | null }
export interface TransferInput { recipient: string; amountKes: number; reference: string; reason: string; accountReference?: string }

export interface PaystackPayouts {
  listBanks(secret: string): Promise<PaystackBank[]>;
  createRecipient(secret: string, r: RecipientInput): Promise<string>;
  transfer(secret: string, t: TransferInput): Promise<TransferResult>;
  /** null means Paystack has no transfer with this reference: it was never created. */
  verifyTransfer(secret: string, reference: string): Promise<TransferResult | null>;
  /** Available balance in KES (whole shillings), for the admin readiness check. */
  availableBalance(secret: string): Promise<number | null>;
}

/** Transfer references: 16 to 50 characters of a-z, 0-9, dash and underscore. Ours are UUIDs. */
export const TRANSFER_REFERENCE = /^[a-z0-9_-]{16,50}$/;
export const RECIPIENT_CODE = /^RCP_[A-Za-z0-9]{6,40}$/;

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

export function toTransferState(status: unknown): TransferState | null {
  switch (String(status ?? "").toLowerCase()) {
    case "success": return "success";
    case "failed": case "rejected": case "declined": return "failed";
    case "reversed": return "reversed";
    case "otp": return "otp";
    case "pending": case "received": case "queued": case "processing": case "ongoing": return "pending";
    default: return null;
  }
}

function parseTransfer(d: Record<string, unknown>, fallbackRef: string): TransferResult {
  // An unrecognised status is NOT a failure and NOT a success: it stays pending until Paystack says something we understand.
  return {
    state: toTransferState(d.status) ?? "pending",
    reference: str(d.reference) || fallbackRef,
    transferCode: str(d.transfer_code, 60) || null,
    amountMinor: typeof d.amount === "number" ? d.amount : null,
    currency: str(d.currency, 5),
    reason: str(d.reason, 200) || null,
  };
}

export function recipientBody(r: RecipientInput) {
  if (r.kind === "mpesa_phone") return { type: "mobile_money", name: r.name, account_number: r.phone, bank_code: "MPESA", currency: "KES" };
  if (r.kind === "till") return { type: "mobile_money_business", name: r.name, account_number: r.number, bank_code: "MPTILL", currency: "KES" };
  if (r.kind === "paybill") return { type: "mobile_money_business", name: r.name, account_number: r.number, bank_code: "MPPAYBILL", currency: "KES" };
  return { type: "kepss", name: r.name, account_number: r.account, bank_code: r.bankCode, currency: "KES" };
}

export function createPaystackPayouts(fetchFn: typeof fetch = fetch): PaystackPayouts {
  const call = (secret: string, path: string, init: RequestInit = {}) => paystackRequest(fetchFn, secret, path, init);
  return {
    async listBanks(secret) {
      const d = await call(secret, "/bank?country=kenya&currency=KES&perPage=200");
      const rows = (d.__array ?? []) as Record<string, unknown>[];
      return rows
        .filter((b) => b && b.active !== false && b.is_deleted !== true && typeof b.code === "string" && typeof b.name === "string"
          && (b.currency === undefined || b.currency === "KES") && b.type !== "mobile_money")
        .map((b) => ({ code: str(b.code, 12), name: str(b.name, 80), type: str(b.type, 20) }))
        .filter((b) => /^[A-Za-z0-9]{2,12}$/.test(b.code) && b.name.length >= 2);
    },
    async createRecipient(secret, r) {
      const d = await call(secret, "/transferrecipient", { method: "POST", body: JSON.stringify(recipientBody(r)) });   // creating the same account again returns the existing recipient
      const code = str(d.recipient_code, 60);
      if (!RECIPIENT_CODE.test(code)) throw new PaystackError("Paystack did not return a usable recipient");
      return code;
    },
    async transfer(secret, t) {
      if (!TRANSFER_REFERENCE.test(t.reference)) throw new PaystackError("Invalid transfer reference");
      if (!Number.isInteger(t.amountKes) || t.amountKes <= 0) throw new PaystackError("Invalid transfer amount");
      const d = await call(secret, "/transfer", {
        method: "POST",
        body: JSON.stringify({
          source: "balance", amount: t.amountKes * 100, currency: "KES", recipient: t.recipient, reference: t.reference, reason: t.reason.slice(0, 100),
          ...(t.accountReference ? { account_reference: t.accountReference } : {}),
        }),
      });
      return parseTransfer(d, t.reference);
    },
    async verifyTransfer(secret, reference) {
      if (!TRANSFER_REFERENCE.test(reference)) return null;
      try { return parseTransfer(await call(secret, `/transfer/verify/${encodeURIComponent(reference)}`), reference); }
      catch (e) { if (e instanceof PaystackError && e.code === "not_found") return null; throw e; }
    },
    async availableBalance(secret) {
      const d = await call(secret, "/balance");
      const rows = (d.__array ?? []) as Record<string, unknown>[];
      const kes = rows.find((b) => b.currency === "KES");
      return kes && typeof kes.balance === "number" ? Math.floor(kes.balance / 100) : null;
    },
  };
}

/** What a send error means for the payout. Pure, so it is easy to test. */
export type SendOutcome =
  | { kind: "defer"; reason: string }      // Paystack has no settled money yet: wait, do not use up an attempt
  | { kind: "retry"; reason: string }      // our side or a temporary problem: try again with a new attempt
  | { kind: "destination"; reason: string } // Paystack says the account itself is wrong: the landlord is told
  | { kind: "verify"; reason: string };    // we cannot know whether it was sent: ask Paystack by reference

export function classifyPaystackSendError(e: unknown, stage: "recipient" | "transfer"): SendOutcome {
  if (!(e instanceof PaystackError)) return { kind: "retry", reason: e instanceof Error ? e.message.slice(0, 160) : "Unexpected error" };
  const msg = e.message;
  if (e.ambiguous) return stage === "transfer" ? { kind: "verify", reason: "Paystack did not confirm the transfer" } : { kind: "retry", reason: "Paystack could not be reached" };
  if (e.code === "rejected_key") return { kind: "retry", reason: "Paystack did not accept our key" };
  if (/balance/i.test(msg) && /(not enough|insufficient|low)/i.test(msg)) return { kind: "defer", reason: "Waiting for the Paystack balance to settle" };
  if (/reference/i.test(msg) && /(already|duplicate|exist)/i.test(msg)) return { kind: "verify", reason: "Paystack already has this reference" };
  if (stage === "recipient" && (e.status === 400 || e.status === 422)
      && /(account|bank|number|paybill|till|recipient|invalid|not found|resolve)/i.test(msg) && !/(key|permission|business|activate|starter|third party)/i.test(msg)) {
    return { kind: "destination", reason: `Paystack could not use these payout details: ${msg.slice(0, 120)}` };
  }
  return { kind: "retry", reason: msg.slice(0, 160) };
}
