import nodeAssert from "node:assert/strict";
import { PaystackError } from "../_shared/paystack.ts";
import { classifyPaystackSendError, createPaystackPayouts, recipientBody, toTransferState } from "../_shared/paystack_payouts.ts";

const eq = (a: unknown, b: unknown) => nodeAssert.deepStrictEqual(a, b);
const REF = "11111111-2222-4333-8444-555555555555";
const envelope = (data: unknown, status = 200) => new Response(JSON.stringify({ status: status < 400, message: "m", data }), { status });
function mk(answer: (url: string, init: RequestInit) => Response) {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => { seen.push({ url: String(url), init: init ?? {} }); return answer(String(url), init ?? {}); }) as typeof fetch;
  return { api: createPaystackPayouts(f), seen };
}

Deno.test("recipients: M-Pesa wallet, Till, Paybill and bank each use Paystack's own type and code", () => {
  eq(recipientBody({ kind: "mpesa_phone", name: "W A", phone: "0711000001" }), { type: "mobile_money", name: "W A", account_number: "0711000001", bank_code: "MPESA", currency: "KES" });
  eq(recipientBody({ kind: "till", name: "W A", number: "567890" }).bank_code, "MPTILL");
  eq(recipientBody({ kind: "paybill", name: "W A", number: "522522" }), { type: "mobile_money_business", name: "W A", account_number: "522522", bank_code: "MPPAYBILL", currency: "KES" });
  eq(recipientBody({ kind: "bank", name: "W A", account: "0123456789", bankCode: "68" }).type, "kepss");
});

Deno.test("transfer: sends KES cents from the balance with the payout's own reference, and the account reference only when given", async () => {
  const { api, seen } = mk(() => envelope({ status: "pending", reference: REF, transfer_code: "TRF_1", amount: 650000, currency: "KES" }));
  const r = await api.transfer("sk_live_K", { recipient: "RCP_abcdefghij", amountKes: 6500, reference: REF, reason: "Rent payout", accountReference: "FLAT-1" });
  eq(r, { state: "pending", reference: REF, transferCode: "TRF_1", amountMinor: 650000, currency: "KES", reason: null });
  const body = JSON.parse(String(seen[0]!.init.body));
  eq([seen[0]!.url, body.source, body.amount, body.currency, body.reference, body.account_reference], ["https://api.paystack.co/transfer", "balance", 650000, "KES", REF, "FLAT-1"]);
  eq((seen[0]!.init.headers as Record<string, string>).Authorization, "Bearer sk_live_K");
  await api.transfer("k", { recipient: "RCP_abcdefghij", amountKes: 100, reference: REF, reason: "r" });
  eq("account_reference" in JSON.parse(String(seen[1]!.init.body)), false);
  for (const bad of [{ amountKes: 0, reference: REF }, { amountKes: 10.5, reference: REF }, { amountKes: 100, reference: "SHORT" }, { amountKes: 100, reference: "ABCDEF01-2222-4333-8444-555555555555" }]) {
    let failed = false; try { await api.transfer("k", { recipient: "RCP_abcdefghij", reason: "r", ...bad }); } catch { failed = true; }
    eq(failed, true);
  }
});

Deno.test("verifyTransfer: found, never created (404) is null, and an unknown status is pending, never a success", async () => {
  eq((await mk(() => envelope({ status: "success", reference: REF, transfer_code: "TRF_2", amount: 100, currency: "KES" })).api.verifyTransfer("k", REF))?.state, "success");
  eq(await mk(() => envelope(null, 404)).api.verifyTransfer("k", REF), null);
  eq(await mk(() => new Response(JSON.stringify({ status: false, message: "Transfer not found" }), { status: 404 })).api.verifyTransfer("k", REF), null);
  eq((await mk(() => envelope({ status: "something-new", reference: REF })).api.verifyTransfer("k", REF))?.state, "pending");
  eq(await mk(() => envelope({})).api.verifyTransfer("k", "bad ref"), null);
  let failed = false; try { await mk(() => new Response("x", { status: 500 })).api.verifyTransfer("k", REF); } catch (e) { failed = e instanceof PaystackError; }
  eq(failed, true);
  eq(["success", "failed", "reversed", "otp", "pending", "received", "weird"].map(toTransferState), ["success", "failed", "reversed", "otp", "pending", "pending", null]);
});

Deno.test("createRecipient returns only a well-formed code; listBanks keeps active Kenyan banks and drops wallets and junk", async () => {
  eq(await mk(() => envelope({ recipient_code: "RCP_abcdefghij" })).api.createRecipient("k", { kind: "till", name: "n", number: "567890" }), "RCP_abcdefghij");
  let failed = false; try { await mk(() => envelope({ recipient_code: "<script>" })).api.createRecipient("k", { kind: "till", name: "n", number: "567890" }); } catch { failed = true; }
  eq(failed, true);
  const { api, seen } = mk(() => envelope([
    { code: "68", name: "Equity Bank Kenya", type: "kepss", currency: "KES", active: true },
    { code: "MPESA", name: "M-Pesa", type: "mobile_money", currency: "KES", active: true },
    { code: "99", name: "Gone Bank", type: "kepss", currency: "KES", active: false },
    { code: "bad code!", name: "Junk", type: "kepss", currency: "KES", active: true },
    { code: "70", name: "Naira Bank", type: "nuban", currency: "NGN", active: true },
  ]));
  eq(await api.listBanks("k"), [{ code: "68", name: "Equity Bank Kenya", type: "kepss" }]);
  eq(seen[0]!.url.startsWith("https://api.paystack.co/bank?country=kenya&currency=KES"), true);
  eq(await mk(() => envelope([{ currency: "KES", balance: 1234599 }])).api.availableBalance("k"), 12345);
});

Deno.test("send errors: no balance waits, unknown outcomes are checked, a wrong account fails, our own problems retry", () => {
  const e = (m: string, status = 400, code: "provider" | "network" | "rejected_key" | "not_found" = "provider") => new PaystackError(m, status, code);
  eq(classifyPaystackSendError(e("Your balance is not enough to fulfil this request"), "transfer").kind, "defer");
  eq(classifyPaystackSendError(e("Paystack could not be reached", 0, "network"), "transfer").kind, "verify");
  eq(classifyPaystackSendError(e("Paystack could not be reached", 0, "network"), "recipient").kind, "retry");
  eq(classifyPaystackSendError(e("boom", 502), "transfer").kind, "verify");
  eq(classifyPaystackSendError(e("Transfer with this reference already exists"), "transfer").kind, "verify");
  eq(classifyPaystackSendError(e("Invalid paybill number", 422), "recipient").kind, "destination");
  eq(classifyPaystackSendError(e("Could not resolve account name", 400), "recipient").kind, "destination");
  eq(classifyPaystackSendError(e("You cannot initiate third party payouts as a starter business", 400), "transfer").kind, "retry");
  eq(classifyPaystackSendError(e("You cannot initiate third party payouts as a starter business", 400), "recipient").kind, "retry");
  eq(classifyPaystackSendError(e("no", 401, "rejected_key"), "transfer").kind, "retry");
  eq(classifyPaystackSendError(new Error("x"), "transfer").kind, "retry");
});
