// End to end: the real TypeScript Paystack code talking to the real database functions. Only Paystack itself is a stand-in.
// Run with: npm run test:e2e
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, sql, buildWorld } from "../helpers.mjs";
import { PaystackError } from "../../functions/_shared/paystack.ts";
import { dispatchPayouts, handleTransferEvent, reconcilePaystackPayouts, runPayoutCycle } from "../../functions/_shared/settlement.ts";
import { handlePaystackWebhook, startRentCheckout, settleReference } from "../../functions/_shared/paystack.ts";

const KEY = "sk_test_ABCDEFGHIJKLMNOPQRSTUV";
describe("Paystack: tenant pays, landlord is paid, through the real code", () => {
  let db, w, hBig, n = 0, transfers, recipients, behaviour, verifyAnswers;
  const rpcFor = (fn, args) => {
    const keys = Object.keys(args);
    const call = `select * from ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
    return as(db, server, call, keys.map((k) => args[k])).then(
      (rows) => ({ data: ["claim_payouts_for_dispatch", "start_paystack_rent_attempt", "open_paystack_rent_attempt", "pending_paystack_payouts", "pending_paystack_attempts"].includes(fn) ? rows : rows.length === 1 && fn in rows[0] ? rows[0][fn] : rows, error: null }),
      (e) => ({ data: null, error: { code: e.code ?? "P0001", message: e.message } }),
    );
  };
  const paystackPayouts = {
    listBanks: async () => [], availableBalance: async () => 0,
    createRecipient: async (_s, r) => { recipients.push(r); if (behaviour.recipient) await behaviour.recipient(); return "RCP_" + "a".repeat(12); },
    transfer: async (_s, t) => { transfers.push(t); if (behaviour.transfer) return behaviour.transfer(t); return { state: "pending", reference: t.reference, transferCode: "TRF_" + transfers.length, amountMinor: t.amountKes * 100, currency: "KES", reason: null }; },
    verifyTransfer: async (_s, ref) => (ref in verifyAnswers ? verifyAnswers[ref] : null),
  };
  const sdeps = (enabled = true) => ({ rpc: rpcFor, enabled, resultToken: "T", functionsUrl: "x", daraja: {}, jenga: {}, paystack: paystackPayouts, paystackSecret: () => KEY,
    payoutCreds: async () => null, jengaCreds: async () => null });
  const stage = async (amount = 6500) => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'E${n}','Tenant','0711${String(n).padStart(6, "0")}','Emma','0722${String(n).padStart(6, "0")}','mum',6500,6500,5) returning id, tenancy_code`, [w.la, hBig]))[0];
    await sql(db, `insert into ledger_entries(tenancy_id,landlord_id,kind,bucket,amount,method,provider_ref,custody,created_at)
      values ($1,$2,'rent_payment','rent',$3,'paystack',$4,'platform', now()-interval '2 hours')`, [t.id, w.la, amount, "PSK-E" + String(n).padStart(9, "0")]);
    return t;
  };
  const payoutRow = async () => (await sql(db, "select * from payouts where landlord_id=$1 order by created_at desc limit 1", [w.la]))[0];
  const clear = () => sql(db, "update payouts set status='failed', failure_reason='test reset', attempts=0, needs_review=false where status in ('scheduled','processing')");
  const setDest = async (sqlText) => { await as(db, user(w.la), sqlText); await sql(db, "update payout_destinations set updated_at = now() - interval '3 days' where landlord_id=$1", [w.la]); };

  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'"); transfers = []; recipients = []; behaviour = {}; verifyAnswers = {};
    hBig = (await sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
      values ($1,'Big',39,(select id from towns where name='Bungoma Town'),'Bedsitter',6500,6500,50,50) returning id`, [w.la]))[0].id;
    await sql(db, "update profiles set phone='0711000001', full_name='Wanjiku A' where id=$1", [w.la]);
    await setDest("select save_payout_destination('mpesa_phone','0711000001')");
    await as(db, user(w.la), "select set_payment_mode('platform')");
  });

  it("a tenant's checkout is limited to card and M-Pesa, for the amount they chose, and is credited once when Paystack confirms it", async () => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'C1','Tenant','0711555555','Emma','0722555555','mum',6500,6500,5) returning id, tenancy_code`, [w.la, hBig]))[0];
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,11,6500)", [t.id, w.la]);
    const inits = []; let verified = null;
    const d = { rpc: rpcFor, platformSecret: KEY, notifyPaid: async () => {},
      env: { appOrigin: "https://app.example.ke", functionsUrl: "x", platformToken: "PTOKEN", live: false },
      paystack: { initialize: async (_s, i) => { inits.push(i); return { authorizationUrl: "https://checkout.paystack.com/abc", reference: i.reference }; },
        verify: async (_s, ref) => verified ?? { status: "abandoned", reference: ref, amountMinor: 0, currency: "KES", id: null, channel: null }, checkKey: async () => {} } };
    const out = await startRentCheckout(d, { tenancyId: t.id, tenancyCode: t.tenancy_code, email: "t@x.ke", phone: "0711555555", amount: 2500 });
    assert.equal(out.state, "open");
    assert.deepEqual([inits[0].amountKes, inits[0].channels], [2500, ["card", "mobile_money"]]);
    assert.equal((await sql(db, "select expected_amount, provider from payment_attempts where checkout_request_id=$1", [inits[0].reference]))[0].expected_amount, 2500);
    // the same amount re-opens the same checkout; a browser claim alone credits nothing
    assert.equal((await startRentCheckout(d, { tenancyId: t.id, tenancyCode: t.tenancy_code, email: "t@x.ke", phone: "0711555555", amount: 2500 })).reference, inits[0].reference);
    assert.equal((await sql(db, "select count(*)::int n from ledger_entries where tenancy_id=$1", [t.id]))[0].n, 0);
    verified = { status: "success", reference: inits[0].reference, amountMinor: 250000, currency: "KES", id: 1, channel: "mobile_money" };
    assert.equal((await settleReference(d, inits[0].reference)).state, "paid");
    assert.equal((await settleReference(d, inits[0].reference)).state, "paid");
    assert.deepEqual((await sql(db, "select amount, method, custody from ledger_entries where tenancy_id=$1", [t.id])).map((r) => [r.amount, r.method, r.custody]), [[2500, "paystack", "platform"]]);
    await assert.rejects(startRentCheckout(d, { tenancyId: t.id, tenancyCode: t.tenancy_code, email: "t@x.ke", phone: "0711555555", amount: 99999999 }), /twelve months/);
  });

  it("the scheduled cycle queues the money, makes a recipient from the payout's own snapshot, sends one transfer, and the webhook completes it once", async () => {
    await stage(); transfers.length = 0; recipients.length = 0;
    const summary = await runPayoutCycle(sdeps());
    assert.equal(summary.queued >= 1, true); assert.equal(summary.dispatch.sent, 1);
    assert.deepEqual(recipients[0], { kind: "mpesa_phone", name: "Wanjiku A", phone: "0711000001" });
    const p = await payoutRow();
    assert.equal(transfers.length, 1);
    assert.deepEqual([transfers[0].reference, transfers[0].amountKes, transfers[0].recipient, p.status, p.rail, p.attempts], [p.originator_id, p.amount, "RCP_aaaaaaaaaaaa", "processing", "ps_mpesa", 1]);
    assert.equal(p.paystack_recipient_code, "RCP_aaaaaaaaaaaa");
    verifyAnswers[p.originator_id] = { state: "success", reference: p.originator_id, transferCode: "TRF_9", amountMinor: p.amount * 100, currency: "KES", reason: null };
    assert.equal((await handleTransferEvent(sdeps(), "transfer.success", p.originator_id)).state, "paid");
    assert.deepEqual([(await payoutRow()).status, (await payoutRow()).provider_ref], ["paid", "TRF_9"]);
    await handleTransferEvent(sdeps(), "transfer.success", p.originator_id);                       // Paystack sends it again: nothing changes
    assert.equal((await sql(db, "select count(*)::int n from notification_outbox where kind='payout_paid'"))[0].n, 1);
    assert.equal((await dispatchPayouts(sdeps())).claimed, 0);
  });

  it("a webhook that lies is not believed: Paystack is asked, and only its answer counts", async () => {
    await stage();
    await runPayoutCycle(sdeps());
    const p = await payoutRow();
    verifyAnswers[p.originator_id] = { state: "pending", reference: p.originator_id, transferCode: "TRF_10", amountMinor: p.amount * 100, currency: "KES", reason: null };
    await handleTransferEvent(sdeps(), "transfer.success", p.originator_id);               // claims success, Paystack says pending
    assert.equal((await payoutRow()).status, "processing");
    assert.deepEqual(await handleTransferEvent(sdeps(), "transfer.success", "00000000-0000-4000-8000-000000000000"), { state: "unknown" });
    await clear();
  });

  it("no settled Paystack balance yet waits without using up an attempt", async () => {
    await stage(); transfers.length = 0;
    behaviour.transfer = async () => { throw new PaystackError("Your balance is not enough to fulfil this request", 400); };
    await runPayoutCycle(sdeps());
    const p = await payoutRow();
    assert.deepEqual([p.status, p.attempts, p.needs_review], ["scheduled", 0, false]);
    behaviour.transfer = null; await clear();
  });

  it("an unknown outcome is checked with Paystack by reference: never created means retry, created means follow it", async () => {
    await stage(); transfers.length = 0;
    behaviour.transfer = async () => { throw new PaystackError("Paystack could not be reached", 0, "network"); };
    await runPayoutCycle(sdeps());
    let p = await payoutRow();
    assert.deepEqual([p.status, p.attempts, p.needs_review], ["scheduled", 1, false]);                 // not created: a new attempt is safe
    await clear();
    await stage();
    behaviour.transfer = async (t) => { verifyAnswers[t.reference] = { state: "pending", reference: t.reference, transferCode: "TRF_77", amountMinor: t.amountKes * 100, currency: "KES", reason: null }; throw new PaystackError("Paystack could not be reached", 0, "network"); };
    await runPayoutCycle(sdeps());
    p = await payoutRow();
    assert.deepEqual([p.status, p.conversation_id, p.needs_review], ["processing", "TRF_77", false]);   // it did go through: followed, not sent twice
    assert.equal(transfers.filter((t) => t.reference === p.originator_id).length, 1);
    behaviour.transfer = null; await clear();
  });

  it("the reconcile job settles a transfer whose webhook never arrived", async () => {
    await stage();
    await runPayoutCycle(sdeps());
    const p = await payoutRow();
    await sql(db, "update payouts set dispatched_at = now() - interval '10 minutes' where id=$1", [p.id]);
    verifyAnswers[p.originator_id] = { state: "success", reference: p.originator_id, transferCode: "TRF_11", amountMinor: p.amount * 100, currency: "KES", reason: null };
    const out = await reconcilePaystackPayouts(sdeps());
    assert.equal(out.settled, 1);
    assert.equal((await payoutRow()).status, "paid");
  });

  it("a transfer Paystack later reverses returns the money to the landlord and tells them", async () => {
    const p = await payoutRow();
    verifyAnswers[p.originator_id] = { state: "reversed", reference: p.originator_id, transferCode: "TRF_11", amountMinor: p.amount * 100, currency: "KES", reason: "bank rejected" };
    assert.equal((await handleTransferEvent(sdeps(), "transfer.reversed", p.originator_id)).state, "reversed");
    assert.equal((await payoutRow()).status, "failed");
    assert.equal((await sql(db, "select count(*)::int n from notification_outbox where kind='payout_failed'"))[0].n >= 1, true);
  });

  it("the landlord pays Paystack's fees: the transfer sent to Paystack is the rent less the collection and transfer fees", async () => {
    await clear();
    await setDest("select save_payout_destination('mpesa_phone','0711000001')");
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    await sql(db, "insert into platform_settings(key,value) values ('fee_transfer_mpesa','20') on conflict (key) do update set value='20'");
    const t = await stage(6500); transfers.length = 0;
    await sql(db, "update ledger_fees set fee_minor = 9750 where ledger_entry_id in (select id from ledger_entries where tenancy_id=$1)", [t.id]);   // KES 97.50
    await runPayoutCycle(sdeps());
    const p = await payoutRow();
    // earlier tests' unpaid money is in this payout too (fees were zero for it); this payment adds KES 98 (97.50 rounded up) and the transfer adds 20
    assert.deepEqual([p.fee_collection, p.fee_transfer, p.amount === p.gross_amount - 118, transfers[0].amountKes === p.amount], [98, 20, true, true]);
    await sql(db, "delete from platform_settings where key='fee_transfer_mpesa'");
    await clear();
  });

  it("a Paybill payout sends the landlord's account reference; a bank payout uses the bank chosen from Paystack's list", async () => {
    await clear();
    await setDest("select save_payout_destination('paybill','522522','FLAT-12')");
    await stage(); transfers.length = 0; recipients.length = 0;
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    await runPayoutCycle(sdeps());
    assert.deepEqual(recipients[0], { kind: "paybill", name: "Wanjiku A", number: "522522" });
    assert.equal(transfers[0].accountReference, "FLAT-12");
    await clear();
    await setDest("select save_payout_destination('bank','0123456789',null,'68','Equity Bank Kenya','Wanjiku A')");
    await stage(); recipients.length = 0; transfers.length = 0;
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    await runPayoutCycle(sdeps());
    assert.deepEqual(recipients[0], { kind: "bank", name: "Wanjiku A", account: "0123456789", bankCode: "68" });
    await clear();
  });

  it("a destination Paystack refuses fails the payout, and the landlord is told; a payment signed with the wrong key is refused", async () => {
    await setDest("select save_payout_destination('till','567890')");
    await stage(); recipients.length = 0;
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    behaviour.recipient = async () => { throw new PaystackError("Invalid till number", 422); };
    await runPayoutCycle(sdeps());
    const p = await payoutRow();
    assert.equal(p.status, "failed"); assert.match(p.failure_reason, /could not use these payout details/);
    behaviour.recipient = null;
    const dd = { rpc: rpcFor, platformSecret: KEY, paystack: {}, notifyPaid: async () => {}, onTransfer: async () => ({}), env: { appOrigin: "x", functionsUrl: "x", platformToken: "PTOKEN", live: false } };
    await assert.rejects(handlePaystackWebhook(dd, "PTOKEN", JSON.stringify({ event: "transfer.success", data: { reference: p.originator_id } }), "0".repeat(128)), /Invalid signature/);
    await assert.rejects(handlePaystackWebhook(dd, "WRONG", "{}", "0".repeat(128)), /Not allowed/);
  });
});
