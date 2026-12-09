// Automatic settlement of platform-collected rent to landlords.
//
// The database decides WHAT is owed and guarantees a payout is claimed once. This module only talks to the providers:
//   Safaricom B2C (to a phone) and B2B (to a Paybill or Till), and Equity Jenga PesaLink (to a bank account).
// The rules that keep money safe:
//   * Nothing is sent unless AUTO_PAYOUTS=true. Until then payouts just queue, as before, for an admin to send by hand.
//   * A request the provider definitely refused is retried later; one whose outcome we cannot know (timeout, crash, 5xx)
//     is NEVER retried automatically. It goes to "needs review" for a person to check against the statement.
//   * A landlord is only told "could not be paid" when the provider said the destination itself was wrong.
//   * Results are matched by the identifier we generated for that attempt, are idempotent, and never trusted for amount.
import { DarajaError, type DarajaPayouts, isTemporaryPayoutFailure, parsePayoutResult, type PayoutCreds, toMsisdn } from "./daraja.ts";
import { JengaError, type JengaApi, type JengaCreds } from "./jenga.ts";
import { fromDb, HttpError, type Rpc } from "./ops.ts";
import { classifyPaystackSendError, type PaystackPayouts, type RecipientInput, type SendOutcome, type TransferResult } from "./paystack_payouts.ts";
import { safeEqual } from "./text.ts";

export interface ClaimedPayout {
  id: string; landlord_id: string; amount: number; rail: string | null; destination_kind: string; destination: string;
  account_ref: string | null; account_name: string | null; bank_code: string | null; bank_name: string | null; originator_id: string; attempts: number;
  recipient_name?: string | null; recipient_code?: string | null;
}

export interface SettlementDeps {
  rpc: Rpc;
  daraja: DarajaPayouts;
  jenga: JengaApi;
  /** Paystack Transfers: how every new payout is sent. */
  paystack: PaystackPayouts;
  /** The platform's Paystack secret key, or null when it is missing or does not match the environment. */
  paystackSecret(): string | null;
  enabled: boolean;                       // AUTO_PAYOUTS=true
  resultToken: string;                    // secret in the callback addresses we give Safaricom and Jenga
  functionsUrl: string;
  payoutCreds(): Promise<PayoutCreds | null>;
  jengaCreds(): Promise<JengaCreds | null>;
  now?: () => Date;
}

export interface DispatchSummary { claimed: number; sent: number; paid: number; retry: number; review: number; failed: number }

const ACK = { ResultCode: 0, ResultDesc: "Accepted" };
const trim = (v: unknown, n = 200) => String(v ?? "").slice(0, n);
const nairobiDate = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

type Outcome = { kind: "retry" | "review"; reason: string };

/** Turn a failure to SEND into what happens next. Never "failed": only a provider result about the destination can do that. */
export function classifySendError(e: unknown): Outcome {
  if (e instanceof DarajaError) {
    const why = e.providerDetails?.errorMessage ?? e.providerDetails?.ResponseDescription ?? e.message;
    if (e.status === 0 || e.status >= 500) return { kind: "review", reason: `Safaricom did not confirm the request (${trim(why, 120)})` };
    return { kind: "retry", reason: trim(why, 160) };
  }
  if (e instanceof JengaError) {
    if (e.ambiguous) return { kind: "review", reason: `Jenga did not confirm the transfer (${trim(e.message, 120)})` };
    return { kind: "retry", reason: trim(e.detail ? `${e.message}: ${e.detail}` : e.message, 160) };
  }
  return { kind: "retry", reason: trim(e instanceof Error ? e.message : "Unexpected error", 160) };
}

async function record(d: SettlementDeps, fn: string, args: Record<string, unknown>) {
  const r = await d.rpc(fn, args);
  if (r.error) { console.error("payout bookkeeping failed", fn, r.error.code, r.error.message); return null; }
  return r.data;
}

function recipientFor(p: ClaimedPayout): RecipientInput {
  const name = (p.recipient_name ?? p.account_name ?? "Landlord").slice(0, 100);
  if (p.rail === "ps_mpesa") return { kind: "mpesa_phone", name, phone: p.destination };
  if (p.rail === "ps_till") return { kind: "till", name, number: p.destination };
  if (p.rail === "ps_paybill") return { kind: "paybill", name, number: p.destination };
  if (!p.bank_code || !p.account_name) throw new Error("The bank details are incomplete");
  return { kind: "bank", name: p.account_name, account: p.destination, bankCode: p.bank_code };
}

/** Paystack wants an account reference for Paybill and Till transfers: the landlord's own account for a Paybill, our payout reference for a Till. */
const accountReferenceFor = (p: ClaimedPayout) => p.rail === "ps_paybill" ? p.account_ref ?? undefined : p.rail === "ps_till" ? p.originator_id.replaceAll("-", "").slice(0, 20) : undefined;

/** What Paystack says about a transfer, written into the payout. Used right after sending, by the webhook and by the reconcile job. */
async function applyTransfer(d: SettlementDeps, payoutId: string, originator: string, r: TransferResult, amountKes: number, s?: DispatchSummary): Promise<string> {
  if (r.state === "success") {
    const kes = r.amountMinor !== null && Number.isInteger(r.amountMinor) && r.amountMinor % 100 === 0 ? r.amountMinor / 100 : null;
    const out = await record(d, "payout_result", { p_originator: originator, p_conversation: r.transferCode, p_code: "0", p_desc: "Paystack: success", p_receipt: r.transferCode ?? r.reference, p_amount: kes ?? -1, p_retryable: false });
    if (s) s.paid++;
    return String(out);
  }
  if (r.state === "reversed") { const out = await record(d, "payout_reversed", { p_originator: originator, p_conversation: r.transferCode, p_desc: r.reason ?? "reversed" }); return String(out); }
  if (r.state === "failed") {
    const out = await record(d, "payout_result", { p_originator: originator, p_conversation: r.transferCode, p_code: "PS_FAILED", p_desc: `Paystack: ${r.reason ?? "the transfer failed"}`.slice(0, 200), p_receipt: null, p_amount: null, p_retryable: true });
    if (s) { if (out === "review") s.review++; else s.retry++; }
    return String(out);
  }
  if (r.state === "otp") {
    await record(d, "payout_dispatch_accepted", { p_id: payoutId, p_conversation: r.transferCode });
    await record(d, "payout_flag_review", { p_id: payoutId, p_reason: "Paystack is waiting for an OTP. Turn off transfer OTP for API transfers in the Paystack dashboard, then check the transfer there." });
    if (s) s.review++;
    return "review";
  }
  await record(d, "payout_dispatch_accepted", { p_id: payoutId, p_conversation: r.transferCode });      // pending: the webhook or the reconcile job finishes it
  if (s) s.sent++;
  return "pending";
}

async function sendOutcome(d: SettlementDeps, p: ClaimedPayout, o: SendOutcome, secret: string, s: DispatchSummary) {
  if (o.kind === "verify") {
    try {
      const r = await d.paystack.verifyTransfer(secret, p.originator_id);
      if (r) { await applyTransfer(d, p.id, p.originator_id, r, p.amount, s); return; }
      o = { kind: "retry", reason: "Paystack has no record of this transfer, so it was not sent" };      // never created: a new attempt is safe
    } catch {
      await record(d, "payout_flag_review", { p_id: p.id, p_reason: "Paystack did not confirm the transfer and could not be asked. Check the Paystack dashboard before retrying." });
      s.review++; return;
    }
  }
  if (o.kind === "defer") { const r = await record(d, "payout_defer", { p_id: p.id, p_reason: o.reason, p_minutes: 60 }); if (r === "review") s.review++; else s.retry++; return; }
  const r = await record(d, "payout_dispatch_failed", { p_id: p.id, p_reason: o.reason, p_retryable: o.kind === "retry" });
  if (r === "review") s.review++; else if (r === "failed") s.failed++; else s.retry++;
}

async function sendPaystack(d: SettlementDeps, p: ClaimedPayout, s: DispatchSummary) {
  const secret = d.paystackSecret();
  if (!secret) throw new Error("Paystack payouts are not configured on the server");
  let recipient = p.recipient_code ?? null;
  if (!recipient) {
    try { recipient = await d.paystack.createRecipient(secret, recipientFor(p)); }
    catch (e) { await sendOutcome(d, p, classifyPaystackSendError(e, "recipient"), secret, s); return; }
    await record(d, "payout_set_recipient", { p_id: p.id, p_recipient: recipient });
  }
  try {
    const r = await d.paystack.transfer(secret, { recipient, amountKes: p.amount, reference: p.originator_id, reason: "Rent payout", accountReference: accountReferenceFor(p) });
    await applyTransfer(d, p.id, p.originator_id, r, p.amount, s);
  } catch (e) { await sendOutcome(d, p, classifyPaystackSendError(e, "transfer"), secret, s); }
}

async function sendOne(d: SettlementDeps, p: ClaimedPayout, s: DispatchSummary) {
  if (p.rail === "ps_mpesa" || p.rail === "ps_paybill" || p.rail === "ps_till" || p.rail === "ps_bank") {
    try { await sendPaystack(d, p, s); }
    catch (e) {
      const o = classifyPaystackSendError(e, "recipient");
      const r = await record(d, "payout_dispatch_failed", { p_id: p.id, p_reason: o.reason, p_retryable: true });
      if (r === "review") s.review++; else s.retry++;
      console.error("payout send problem", p.id, p.rail, o.reason);
    }
    return;
  }
  const resultUrl = `${d.functionsUrl}/daraja-payout-result/${d.resultToken}`;
  const timeoutUrl = `${d.functionsUrl}/daraja-payout-timeout/${d.resultToken}`;
  try {
    if (p.rail === "b2c" || p.rail === "b2b_paybill" || p.rail === "b2b_till") {
      const creds = await d.payoutCreds();
      if (!creds) throw new Error("Safaricom payouts are not configured on the server");
      const ack = p.rail === "b2c"
        ? await d.daraja.b2c(creds, { originatorId: p.originator_id, amount: p.amount, msisdn: toMsisdn(p.destination), remarks: "Rent payout", resultUrl, timeoutUrl })
        : await d.daraja.b2b(creds, { amount: p.amount, receiver: p.destination, kind: p.rail === "b2b_till" ? "till" : "paybill", accountRef: p.account_ref ?? "Rent", remarks: "Rent payout", resultUrl, timeoutUrl });
      await record(d, "payout_dispatch_accepted", { p_id: p.id, p_conversation: ack.conversationId });
      s.sent++;
      return;
    }
    if (p.rail === "bank") {
      const creds = await d.jengaCreds();
      if (!creds) throw new Error("Bank payouts are not configured on the server");
      if (!p.bank_code || !p.account_name) throw new JengaError("The bank details are incomplete", 400, false);
      const ack = await d.jenga.pesalink(creds, {
        reference: p.originator_id, amount: p.amount, bankCode: p.bank_code, accountNumber: p.destination, accountName: p.account_name,
        description: "Rent payout", date: nairobiDate(d.now?.() ?? new Date()),
      });
      if (ack.outcome === "success") {
        await record(d, "payout_result", { p_originator: p.originator_id, p_conversation: ack.transactionId, p_code: "0", p_desc: "Jenga: success", p_receipt: ack.transactionId, p_amount: p.amount, p_retryable: false });
        s.paid++;
      } else {
        await record(d, "payout_dispatch_accepted", { p_id: p.id, p_conversation: ack.transactionId });
        s.sent++;
      }
      return;
    }
    await record(d, "payout_flag_review", { p_id: p.id, p_reason: "Unknown payout route. Check the destination type." });
    s.review++;
  } catch (e) {
    const o = classifySendError(e);
    if (o.kind === "review") {
      await record(d, "payout_flag_review", { p_id: p.id, p_reason: o.reason });
      s.review++;
    } else {
      const outcome = await record(d, "payout_dispatch_failed", { p_id: p.id, p_reason: o.reason, p_retryable: true });
      if (outcome === "review") s.review++; else s.retry++;
    }
    console.error("payout send problem", p.id, p.rail, o.kind, o.reason);               // never the credentials, the key or the destination
  }
}

/** Claims due payouts and sends them, one at a time. Safe to run concurrently: the database hands each payout to one caller. */
export async function dispatchPayouts(d: SettlementDeps, limit = 10): Promise<DispatchSummary> {
  const s: DispatchSummary = { claimed: 0, sent: 0, paid: 0, retry: 0, review: 0, failed: 0 };
  if (!d.enabled) return s;
  const r = await d.rpc("claim_payouts_for_dispatch", { p_limit: limit });
  if (r.error) throw fromDb(r.error);
  const rows = (Array.isArray(r.data) ? r.data : []) as ClaimedPayout[];
  s.claimed = rows.length;
  for (const p of rows) await sendOne(d, p, s);
  return s;
}

function checkToken(d: SettlementDeps, token: string) {
  if (!d.resultToken || !safeEqual(token, d.resultToken)) throw new HttpError(403, "Not allowed");
}

/** Safaricom's final answer for a B2C or B2B payout. */
export async function handlePayoutResult(d: SettlementDeps, token: string, body: unknown) {
  checkToken(d, token);
  const r = parsePayoutResult(body);
  if (!r) throw new HttpError(400, "Invalid result");
  const res = await d.rpc("payout_result", {
    p_originator: r.originatorId, p_conversation: r.conversationId, p_code: r.code, p_desc: r.desc,
    p_receipt: r.receipt ?? null, p_amount: r.amount ?? null, p_retryable: isTemporaryPayoutFailure(r.code),
  });
  if (res.error) throw fromDb(res.error);
  if (res.data === "unknown") console.error("payout result for an attempt we never made", r.originatorId);
  if (res.data === "duplicate") console.error("DUPLICATE SETTLEMENT detected", r.originatorId);
  return ACK;
}

/** Safaricom says the request timed out in its queue. We cannot know what happened, so a person checks. */
export async function handlePayoutTimeout(d: SettlementDeps, token: string, body: unknown) {
  checkToken(d, token);
  const r = parsePayoutResult(body);
  if (!r) throw new HttpError(400, "Invalid result");
  const res = await d.rpc("payout_timeout", { p_originator: r.originatorId, p_conversation: r.conversationId });
  if (res.error) throw fromDb(res.error);
  return ACK;
}

const JENGA_OK = new Set(["SUCCESS", "SUCCESSFUL", "COMPLETED", "PROCESSED", "PAID"]);
const JENGA_FAILED = new Set(["FAILED", "REJECTED", "DECLINED", "ERROR", "REVERSED"]);

/** Jenga's notification about a PesaLink transfer. Field names vary between Jenga products, so several shapes are read; anything else is ignored and the stale sweep flags the payout. */
export async function handleJengaCallback(d: SettlementDeps, token: string, body: unknown) {
  checkToken(d, token);
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const nest = [b, b.data, b.transaction, b.transfer].filter((x) => x && typeof x === "object") as Record<string, unknown>[];
  const pick = (...keys: string[]) => { for (const o of nest) for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return String(o[k]); return ""; };
  const reference = pick("reference", "merchantReference", "originatorReference");
  const status = pick("status", "transactionStatus", "state").toUpperCase();
  const txId = pick("transactionId", "transactionReference", "id");
  if (!/^HP[A-Z0-9]{10}$/.test(reference)) { console.error("jenga callback without a usable reference"); return ACK; }
  const ok = JENGA_OK.has(status), bad = JENGA_FAILED.has(status);
  if (!ok && !bad) { console.error("jenga callback with an unrecognised status", status.slice(0, 40)); return ACK; }
  const res = await d.rpc("payout_result", {
    p_originator: reference, p_conversation: txId || null, p_code: ok ? "0" : "JENGA_FAILED", p_desc: `Jenga: ${status.slice(0, 40)}`,
    p_receipt: ok ? txId || null : null, p_amount: null, p_retryable: false,
  });
  if (res.error) throw fromDb(res.error);
  return ACK;
}

/**
 * Paystack's webhook for a transfer (transfer.success / failed / reversed). The body is only a hint: Paystack is asked directly
 * by reference and ITS answer is what is recorded. Safe to receive any number of times, in any order.
 */
export async function handleTransferEvent(d: SettlementDeps, _event: string, reference: string) {
  const look = await d.rpc("paystack_transfer_lookup", { p_reference: reference });
  if (look.error) throw fromDb(look.error);
  const row = look.data as { payout_id: string; amount: number; current: boolean } | null;
  if (!row) return { state: "unknown" };
  const secret = d.paystackSecret();
  if (!secret) throw new HttpError(503, "Paystack payouts are not available right now");
  let r: TransferResult | null;
  try { r = await d.paystack.verifyTransfer(secret, reference); }
  catch (e) { console.error("transfer verify failed", e instanceof Error ? e.message : e); throw new HttpError(502, "Could not confirm the transfer with Paystack yet"); }   // a non-200 makes Paystack send the webhook again
  if (!r) return { state: "unknown" };
  // a late FAILURE of an old attempt must never fail the payout's current attempt; a late success or reversal is still recorded
  if (r.state === "failed" && !row.current) return { state: "ignored" };
  return { state: await applyTransfer(d, row.payout_id, reference, r, row.amount) };
}

/** Scheduled safety net: every transfer that was sent and never reported back is asked about, so a missed webhook never strands money. */
export async function reconcilePaystackPayouts(d: SettlementDeps) {
  const out = { checked: 0, settled: 0, notFound: 0, errors: 0 };
  if (!d.enabled) return out;
  const secret = d.paystackSecret();
  if (!secret) return out;
  const list = await d.rpc("pending_paystack_payouts", { p_min_age: "3 minutes" });
  if (list.error) throw fromDb(list.error);
  for (const p of (list.data as { id: string; originator_id: string; amount: number; needs_review: boolean }[] | null) ?? []) {
    out.checked++;
    try {
      const r = await d.paystack.verifyTransfer(secret, p.originator_id);
      if (!r) {
        out.notFound++;
        if (!p.needs_review) await record(d, "payout_dispatch_failed", { p_id: p.id, p_reason: "Paystack has no record of this transfer, so it was not sent", p_retryable: true });
        continue;
      }
      if (r.state !== "pending") { await applyTransfer(d, p.id, p.originator_id, r, p.amount); out.settled++; }
    } catch (e) { out.errors++; console.error("paystack payout reconcile failed for one payout", e instanceof Error ? e.message : e); }
  }
  return out;
}

/** The scheduled job: queue what is due, send it (if automatic payouts are on), and flag anything that went quiet. */
export async function runPayoutCycle(d: SettlementDeps) {
  const q = await d.rpc("create_due_payouts", {});
  if (q.error) throw fromDb(q.error);
  const dispatch = await dispatchPayouts(d);
  const reconciled = await reconcilePaystackPayouts(d);
  const f = await d.rpc("sweep_stale_payouts", {});
  if (f.error) throw fromDb(f.error);
  return { queued: q.data, automatic: d.enabled, dispatch, reconciled, flagged: f.data };
}
