import nodeAssert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { generateKeyPairSync, createVerify } from "node:crypto";

import { buildB2bBody, buildB2cBody, createDaraja, DarajaError, isTemporaryPayoutFailure, parsePayoutResult, type PayoutCreds } from "../_shared/daraja.ts";
import { buildPesalinkBody, createJenga, JengaError, pesalinkSigningText, signRsaSha256, type JengaCreds } from "../_shared/jenga.ts";
import { fromDb } from "../_shared/ops.ts";
import { classifySendError, dispatchPayouts, handleJengaCallback, handlePayoutResult, handlePayoutTimeout, runPayoutCycle, type ClaimedPayout, type SettlementDeps } from "../_shared/settlement.ts";

const eq = (a: unknown, b: unknown) => nodeAssert.deepStrictEqual(a, b);
async function rejectsWith(fn: () => Promise<unknown>, status: number) {
  try { await fn(); } catch (e) { eq((e as { status?: number }).status, status); return; }
  throw new Error("expected the call to fail");
}

const CREDS: PayoutCreds = { consumerKey: "k", consumerSecret: "s", shortcode: "600999", initiatorName: "hp_initiator", securityCredential: "CRED" };
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const JCREDS: JengaCreds = { apiKey: "api", merchantCode: "MC1", consumerSecret: "cs", sourceAccount: "0011223344556", sourceName: "HousePlug Kenya", privateKeyPem: PEM };

const claimed = (over: Partial<ClaimedPayout> = {}): ClaimedPayout => ({
  id: "p1", landlord_id: "l1", amount: 6500, rail: "b2c", destination_kind: "mpesa_phone", destination: "0711000001", account_ref: null,
  account_name: null, bank_code: null, bank_name: null, originator_id: "11111111-2222-3333-4444-555555555555", attempts: 1, ...over,
});

type Call = { fn: string; args: Record<string, unknown> };
function harness(opts: { rows?: ClaimedPayout[]; enabled?: boolean; b2c?: () => Promise<unknown>; b2b?: () => Promise<unknown>; pesalink?: () => Promise<unknown>; payout?: boolean; jenga?: boolean; resultAnswer?: string; dispatchFailedAnswer?: string } = {}) {
  const calls: Call[] = [];
  const sent: { kind: string; arg: unknown }[] = [];
  const d: SettlementDeps = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      const data = fn === "claim_payouts_for_dispatch" ? (opts.rows ?? []) : fn === "payout_result" ? (opts.resultAnswer ?? "paid")
        : fn === "payout_dispatch_failed" ? (opts.dispatchFailedAnswer ?? "retry") : fn === "create_due_payouts" ? 2 : fn === "sweep_stale_payouts" ? 1 : null;
      return Promise.resolve({ data, error: null });
    },
    daraja: {
      b2c: async (_c, r) => { sent.push({ kind: "b2c", arg: r }); if (opts.b2c) await opts.b2c(); return { conversationId: "AG_1", originatorConversationId: r.originatorId }; },
      b2b: async (_c, r) => { sent.push({ kind: "b2b", arg: r }); if (opts.b2b) await opts.b2b(); return { conversationId: "AG_2", originatorConversationId: "x" }; },
    },
    jenga: { pesalink: async (_c, r) => { sent.push({ kind: "bank", arg: r }); return (opts.pesalink ? await opts.pesalink() : { transactionId: "JNG123", outcome: "success" }) as never; } },
    enabled: opts.enabled ?? true, resultToken: "RESULTTOKEN", functionsUrl: "https://x.supabase.co/functions/v1",
    paystack: {} as never, paystackSecret: () => null,
    payoutCreds: async () => (opts.payout === false ? null : CREDS), jengaCreds: async () => (opts.jenga === false ? null : JCREDS),
    now: () => new Date("2026-11-14T10:00:00Z"),
  };
  return { d, calls, sent, last: (fn: string) => [...calls].reverse().find((c) => c.fn === fn)?.args };
}

Deno.test("B2C and B2B bodies carry the shortcode, initiator, amount and our callback addresses", () => {
  const b2c = buildB2cBody(CREDS, { originatorId: "o-1", amount: 6500, msisdn: "254711000001", remarks: "Rent payout", resultUrl: "https://r", timeoutUrl: "https://t" });
  eq([b2c.CommandID, b2c.PartyA, b2c.PartyB, b2c.Amount, b2c.InitiatorName, b2c.OriginatorConversationID, b2c.ResultURL, b2c.QueueTimeOutURL],
    ["BusinessPayment", "600999", "254711000001", 6500, "hp_initiator", "o-1", "https://r", "https://t"]);
  const paybill = buildB2bBody(CREDS, { amount: 9000, receiver: "400200", kind: "paybill", accountRef: "FLAT-12", remarks: "Rent payout", resultUrl: "https://r", timeoutUrl: "https://t" });
  eq([paybill.CommandID, paybill.RecieverIdentifierType, paybill.PartyB, paybill.AccountReference], ["BusinessPayBill", "4", "400200", "FLAT-12"]);
  const till = buildB2bBody(CREDS, { amount: 9000, receiver: "567890", kind: "till", accountRef: "ignored", remarks: "x", resultUrl: "https://r", timeoutUrl: "https://t" });
  eq([till.CommandID, till.RecieverIdentifierType, till.AccountReference], ["BusinessBuyGoods", "2", "Rent"]);
  nodeAssert.throws(() => buildB2cBody(CREDS, { originatorId: "o", amount: 5, msisdn: "x", remarks: "r", resultUrl: "u", timeoutUrl: "t" }));
  nodeAssert.throws(() => buildB2bBody(CREDS, { amount: 10.5, receiver: "1", kind: "till", accountRef: "", remarks: "r", resultUrl: "u", timeoutUrl: "t" }));
});

Deno.test("Safaricom result bodies are read for success, failure, single parameter and junk", () => {
  const ok = parsePayoutResult({ Result: { ResultCode: 0, ResultDesc: "done", OriginatorConversationID: "abcdefgh-1", ConversationID: "AG_9", TransactionID: "NLJ7RT61SV", ResultParameters: { ResultParameter: [{ Key: "TransactionAmount", Value: 6500 }, { Key: "ReceiverPartyPublicName", Value: "x" }] } } });
  eq(ok, { originatorId: "abcdefgh-1", conversationId: "AG_9", code: "0", desc: "done", receipt: "NLJ7RT61SV", amount: 6500 });
  const bad = parsePayoutResult({ Result: { ResultCode: "2001", ResultDesc: "The initiator information is invalid.", OriginatorConversationID: "abcdefgh-2", ConversationID: "AG_8" } });
  eq([bad?.code, bad?.receipt, bad?.amount], ["2001", undefined, undefined]);
  eq(parsePayoutResult({ Result: { ResultCode: 0, OriginatorConversationID: "abcdefgh-3", TransactionID: "bad id!", ResultParameters: { ResultParameter: { Key: "Amount", Value: "100" } } } })?.amount, 100);
  eq(parsePayoutResult({ Result: { ResultCode: 0, OriginatorConversationID: "abcdefgh-3", TransactionID: "bad id!" } })?.receipt, undefined);
  eq(parsePayoutResult({ nope: 1 }), null); eq(parsePayoutResult(null), null);
  eq(parsePayoutResult({ Result: { ResultCode: 0, OriginatorConversationID: "x" } }), null);
  eq([isTemporaryPayoutFailure("1"), isTemporaryPayoutFailure("2001"), isTemporaryPayoutFailure("2040")], [true, true, false]);
});

Deno.test("the Daraja client sends B2C with a bearer token and refuses an unaccepted response", async () => {
  const seen: { url: string; body?: string; auth?: string }[] = [];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, body: init?.body as string, auth: (init?.headers as Record<string, string>)?.Authorization });
    if (url.includes("/oauth/")) return new Response(JSON.stringify({ access_token: "T", expires_in: "3599" }));
    if (url.includes("b2c")) return new Response(JSON.stringify({ ConversationID: "AG_1", OriginatorConversationID: "o-1", ResponseCode: "0" }));
    return new Response(JSON.stringify({ ResponseCode: "1", ResponseDescription: "no" }));
  }) as unknown as typeof fetch;
  const api = createDaraja("sandbox", fakeFetch);
  const ack = await api.b2c(CREDS, { originatorId: "o-1", amount: 100, msisdn: "254711000001", remarks: "r", resultUrl: "u", timeoutUrl: "t" });
  eq(ack, { conversationId: "AG_1", originatorConversationId: "o-1" });
  eq(seen[1]!.auth, "Bearer T");
  eq(seen[1]!.url, "https://sandbox.safaricom.co.ke/mpesa/b2c/v3/paymentrequest");
  await rejectsWith(() => api.b2b(CREDS, { amount: 100, receiver: "400200", kind: "paybill", accountRef: "A", remarks: "r", resultUrl: "u", timeoutUrl: "t" }), 400);
  eq((await createDaraja("production", fakeFetch, { b2c: "/custom/b2c" }).b2c(CREDS, { originatorId: "o", amount: 100, msisdn: "254711000001", remarks: "r", resultUrl: "u", timeoutUrl: "t" })).conversationId, "AG_1");
});

Deno.test("send failures are classified: refused means retry later, unknown means a person checks", () => {
  eq(classifySendError(new DarajaError("Safaricom answered 400", 400, { errorMessage: "Invalid Access Token" })).kind, "retry");
  eq(classifySendError(new DarajaError("Could not reach Safaricom")).kind, "review");
  eq(classifySendError(new DarajaError("Safaricom answered 503", 503)).kind, "review");
  eq(classifySendError(new JengaError("Jenga could not confirm the transfer", 502, true)).kind, "review");
  eq(classifySendError(new JengaError("Jenga rejected our credentials", 401, false)).kind, "retry");
  eq(classifySendError(new Error("boom")).kind, "retry");
});

Deno.test("dispatch does nothing at all unless automatic payouts are switched on", async () => {
  const h = harness({ enabled: false, rows: [claimed()] });
  eq(await dispatchPayouts(h.d), { claimed: 0, sent: 0, paid: 0, retry: 0, review: 0, failed: 0 });
  eq(h.calls.length, 0); eq(h.sent.length, 0);
});

Deno.test("dispatch sends each rail with the right details and records acceptance", async () => {
  const h = harness({ rows: [
    claimed(),
    claimed({ id: "p2", rail: "b2b_paybill", destination_kind: "paybill", destination: "400200", account_ref: "FLAT-12", originator_id: "22222222-2222-3333-4444-555555555555" }),
    claimed({ id: "p3", rail: "b2b_till", destination_kind: "till", destination: "567890", originator_id: "33333333-2222-3333-4444-555555555555" }),
  ] });
  const s = await dispatchPayouts(h.d);
  eq([s.claimed, s.sent], [3, 3]);
  const b2c = h.sent[0]!.arg as { msisdn: string; originatorId: string; resultUrl: string; timeoutUrl: string };
  eq([b2c.msisdn, b2c.originatorId], ["254711000001", "11111111-2222-3333-4444-555555555555"]);
  eq([b2c.resultUrl, b2c.timeoutUrl], ["https://x.supabase.co/functions/v1/daraja-payout-result/RESULTTOKEN", "https://x.supabase.co/functions/v1/daraja-payout-timeout/RESULTTOKEN"]);
  eq((h.sent[1]!.arg as { kind: string; accountRef: string }).accountRef, "FLAT-12");
  eq((h.sent[2]!.arg as { kind: string }).kind, "till");
  eq(h.calls.filter((c) => c.fn === "payout_dispatch_accepted").length, 3);
});

Deno.test("a bank payout that Jenga reports done is paid straight away; a pending one waits for the callback", async () => {
  const bank = claimed({ id: "b1", rail: "bank", destination_kind: "bank", destination: "0123456789", account_name: "Wanjiku A", bank_code: "68", bank_name: "Equity Bank", originator_id: "HPABCDEF1234" });
  const done = harness({ rows: [bank] });
  const s1 = await dispatchPayouts(done.d);
  eq([s1.paid, s1.sent], [1, 0]);
  eq(done.last("payout_result"), { p_originator: "HPABCDEF1234", p_conversation: "JNG123", p_code: "0", p_desc: "Jenga: success", p_receipt: "JNG123", p_amount: 6500, p_retryable: false });
  eq(done.sent[0]!.arg, { reference: "HPABCDEF1234", amount: 6500, bankCode: "68", accountNumber: "0123456789", accountName: "Wanjiku A", description: "Rent payout", date: "2026-11-14" });
  const pending = harness({ rows: [bank], pesalink: async () => ({ transactionId: "JNG777", outcome: "pending" }) });
  const s2 = await dispatchPayouts(pending.d);
  eq([s2.paid, s2.sent], [0, 1]);
  eq(pending.last("payout_dispatch_accepted"), { p_id: "b1", p_conversation: "JNG777" });
});

Deno.test("a refused request is retried; an unknown outcome goes to review and is never retried; missing configuration is retried, not failed", async () => {
  const refused = harness({ rows: [claimed()], b2c: async () => { throw new DarajaError("Safaricom answered 400", 400, { errorMessage: "Invalid Access Token" }); } });
  const r1 = await dispatchPayouts(refused.d);
  eq([r1.retry, r1.review], [1, 0]);
  eq(refused.last("payout_dispatch_failed"), { p_id: "p1", p_reason: "Invalid Access Token", p_retryable: true });

  const exhausted = harness({ rows: [claimed({ attempts: 3 })], b2c: async () => { throw new DarajaError("Safaricom answered 400", 400); }, dispatchFailedAnswer: "review" });
  eq((await dispatchPayouts(exhausted.d)).review, 1);

  const unknown = harness({ rows: [claimed()], b2c: async () => { throw new DarajaError("Could not reach Safaricom"); } });
  const r2 = await dispatchPayouts(unknown.d);
  eq([r2.review, r2.retry], [1, 0]);
  eq(unknown.calls.some((c) => c.fn === "payout_dispatch_failed"), false);                      // never retried blindly
  eq(unknown.last("payout_flag_review")!.p_id, "p1");

  const unconfigured = harness({ rows: [claimed()], payout: false });
  eq((await dispatchPayouts(unconfigured.d)).retry, 1);
  eq(unconfigured.sent.length, 0);
  eq((await dispatchPayouts(harness({ rows: [claimed({ rail: "bank", destination_kind: "bank", account_name: "A", bank_code: "68" })], jenga: false }).d)).retry, 1);
  eq((await dispatchPayouts(harness({ rows: [claimed({ rail: null })] }).d)).review, 1);       // an unknown route is a person's job
});

Deno.test("payout results: secret address required, mapped to the database, temporary codes marked retryable", async () => {
  const body = (code: number | string) => ({ Result: { ResultCode: code, ResultDesc: "d", OriginatorConversationID: "abcdefgh-1", ConversationID: "AG_1", TransactionID: "NLJ7RT61SV", ResultParameters: { ResultParameter: [{ Key: "TransactionAmount", Value: 6500 }] } } });
  const h = harness();
  await rejectsWith(() => handlePayoutResult(h.d, "WRONG", body(0)), 403);
  await rejectsWith(() => handlePayoutResult(h.d, "RESULTTOKEN", { junk: 1 }), 400);
  eq(await handlePayoutResult(h.d, "RESULTTOKEN", body(0)), { ResultCode: 0, ResultDesc: "Accepted" });
  eq(h.last("payout_result"), { p_originator: "abcdefgh-1", p_conversation: "AG_1", p_code: "0", p_desc: "d", p_receipt: "NLJ7RT61SV", p_amount: 6500, p_retryable: false });
  await handlePayoutResult(h.d, "RESULTTOKEN", body(1));
  eq(h.last("payout_result")!.p_retryable, true);
  await handlePayoutResult(h.d, "RESULTTOKEN", body("2040"));
  eq(h.last("payout_result")!.p_retryable, false);
  eq((await handlePayoutResult(harness({ resultAnswer: "unknown" }).d, "RESULTTOKEN", body(0))).ResultCode, 0);   // always acknowledge so Safaricom stops resending
});

Deno.test("a timeout callback flags the payout for review", async () => {
  const h = harness();
  await rejectsWith(() => handlePayoutTimeout(h.d, "WRONG", {}), 403);
  await handlePayoutTimeout(h.d, "RESULTTOKEN", { Result: { ResultCode: 1, ResultDesc: "timed out", OriginatorConversationID: "abcdefgh-1", ConversationID: "AG_1" } });
  eq(h.last("payout_timeout"), { p_originator: "abcdefgh-1", p_conversation: "AG_1" });
  await rejectsWith(() => handlePayoutTimeout(h.d, "RESULTTOKEN", null), 400);
});

Deno.test("Jenga callbacks: success pays, failure fails, anything unrecognised is ignored safely", async () => {
  const h = harness();
  await rejectsWith(() => handleJengaCallback(h.d, "WRONG", {}), 403);
  await handleJengaCallback(h.d, "RESULTTOKEN", { data: { reference: "HPABCDEF1234", status: "Success", transactionId: "JNG9" } });
  eq(h.last("payout_result"), { p_originator: "HPABCDEF1234", p_conversation: "JNG9", p_code: "0", p_desc: "Jenga: SUCCESS", p_receipt: "JNG9", p_amount: null, p_retryable: false });
  const f = harness();
  await handleJengaCallback(f.d, "RESULTTOKEN", { transaction: { reference: "HPABCDEF1234", status: "FAILED" } });
  eq([f.last("payout_result")!.p_code, f.last("payout_result")!.p_receipt], ["JENGA_FAILED", null]);
  const n = harness();
  eq((await handleJengaCallback(n.d, "RESULTTOKEN", { reference: "HPABCDEF1234", status: "PENDING" })).ResultCode, 0);
  await handleJengaCallback(n.d, "RESULTTOKEN", { reference: "not-ours", status: "SUCCESS" });
  await handleJengaCallback(n.d, "RESULTTOKEN", null);
  eq(n.calls.length, 0);
});

Deno.test("the scheduled cycle queues, sends only when enabled, and flags quiet payouts", async () => {
  const on = harness({ rows: [claimed()] });
  eq(await runPayoutCycle(on.d), { queued: 2, automatic: true, dispatch: { claimed: 1, sent: 1, paid: 0, retry: 0, review: 0, failed: 0 }, reconciled: { checked: 0, settled: 0, notFound: 0, errors: 0 }, flagged: 1 });
  const off = harness({ enabled: false, rows: [claimed()] });
  const r = await runPayoutCycle(off.d);
  eq([r.queued, r.automatic, r.dispatch.claimed], [2, false, 0]);
  eq(off.calls.map((c) => c.fn), ["create_due_payouts", "sweep_stale_payouts"]);
  eq(fromDb({ code: "P0001", message: "x" }).status, 400);
});

Deno.test("Jenga: the signing string, the body checks and a real RSA signature that verifies with the public key", async () => {
  const r = { reference: "HPABCDEF1234", amount: 6500, bankCode: "68", accountNumber: "0123456789", accountName: "Wanjiku A", description: "Rent payout", date: "2026-11-14" };
  eq(pesalinkSigningText(JCREDS, r), "6500KESHPABCDEF1234Wanjiku A0011223344556");
  const body = buildPesalinkBody(JCREDS, r);
  eq([body.transfer.amount, body.transfer.currencyCode, body.destination.bankCode, body.source.accountNumber], ["6500", "KES", "68", "0011223344556"]);
  nodeAssert.throws(() => buildPesalinkBody(JCREDS, { ...r, bankCode: "x" }), /bank code/);
  nodeAssert.throws(() => buildPesalinkBody(JCREDS, { ...r, accountNumber: "12" }), /account number/);
  const sig = await signRsaSha256(PEM, "hello");
  const v = createVerify("RSA-SHA256"); v.update("hello");
  eq(v.verify(publicKey, Buffer.from(sig, "base64")), true);
  let msg = ""; try { await signRsaSha256("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----", "x"); } catch (e) { msg = (e as Error).message; }
  nodeAssert.match(msg, /PKCS#8/);
});

Deno.test("the Jenga client signs in once, signs each transfer, and classifies every answer", async () => {
  const seen: { url: string; headers: Record<string, string>; body?: string }[] = [];
  let transfer: () => Response = () => new Response(JSON.stringify({ status: true, data: { transactionId: "JNG1", status: "SUCCESS" } }));
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: init?.headers as Record<string, string>, body: init?.body as string });
    return url.includes("/authentication/") ? new Response(JSON.stringify({ accessToken: "TOK", expiresIn: 3600 })) : transfer();
  }) as unknown as typeof fetch;
  const api = createJenga("sandbox", fakeFetch);
  const req = { reference: "HPABCDEF1234", amount: 6500, bankCode: "68", accountNumber: "0123456789", accountName: "Wanjiku A", description: "Rent payout", date: "2026-11-14" };
  eq(await api.pesalink(JCREDS, req), { transactionId: "JNG1", outcome: "success" });
  eq(seen[0]!.url, "https://uat.finserve.africa/authentication/api/v3/authenticate/merchant");
  eq(seen[0]!.headers["Api-Key"], "api");
  eq([seen[1]!.headers.Authorization, typeof seen[1]!.headers.signature], ["Bearer TOK", "string"]);
  await api.pesalink(JCREDS, { ...req, reference: "HPABCDEF5678" });
  eq(seen.filter((s) => s.url.includes("/authentication/")).length, 1);                           // token reused

  transfer = () => new Response(JSON.stringify({ status: true, data: { transactionId: "JNG2", status: "PENDING" } }));
  eq((await api.pesalink(JCREDS, req)).outcome, "pending");
  const fails = async (r: () => Response) => { transfer = r; try { await api.pesalink(JCREDS, req); } catch (e) { return e as JengaError; } throw new Error("expected failure"); };
  const rejected = await fails(() => new Response(JSON.stringify({ status: false, message: "Invalid account" }), { status: 400 }));
  eq([rejected.ambiguous, rejected.detail], [false, "Invalid account"]);
  eq((await fails(() => new Response("{}", { status: 502 }))).ambiguous, true);                    // may have been processed
  eq((await fails(() => new Response(JSON.stringify({ status: true, data: {} })))).ambiguous, true);   // accepted but untraceable
});
