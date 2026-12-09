import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, anon, server, sql, rejects, buildWorld, paystackPay } from "./helpers.mjs";

const ref = () => "RHPS-" + crypto.randomUUID();

describe("paystack settlement: rent in, payouts out", () => {
  let db, w, hBig, n = 0;
  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'");
    hBig = (await sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
      values ($1,'Big',39,(select id from towns where name='Bungoma Town'),'Bedsitter',6500,6500,50,50) returning id`, [w.la]))[0].id;
    await sql(db, "update profiles set phone='0711000001', full_name='Wanjiku A' where id=$1", [w.la]);
    await as(db, user(w.la), "select save_payout_destination('mpesa_phone','0711000001')");
    await as(db, user(w.la), "select set_payment_mode('platform')");
    await sql(db, "update payout_destinations set updated_at = now() - interval '2 days'");
  });
  const tenancy = async () => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'T${n}','Tenant','07117${String(n).padStart(5, "0")}','Emma','07227${String(n).padStart(5, "0")}','mum',6500,6500,5) returning id, tenancy_code`, [w.la, hBig]))[0];
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,10,6500)", [t.id, w.la]);
    return t;
  };
  const start = (t, amount, r = ref()) => as(db, server, "select * from start_paystack_rent_attempt($1,$2,'0711000001',$3)", [t, r, amount]);
  const claim = () => as(db, server, "select * from claim_payouts_for_dispatch(10)");
  /** Paystack-held money that is old enough to be paid out (the ledger cannot be edited, so it is inserted aged). */
  const stage = async (t, amount = 6500, method = "paystack") => sql(db, `insert into ledger_entries(tenancy_id,landlord_id,kind,bucket,amount,method,provider_ref,custody,created_at)
    values ($1,$2,'rent_payment','rent',$3,$4,$5,'platform',now()-interval '2 hours')`, [t.id, w.la, amount, method, "S" + crypto.randomUUID().replaceAll("-", "").slice(0, 10)]);

  it("a tenant can pay part, all, or ahead through Paystack, and never beyond balance plus twelve months", async () => {
    const t = await tenancy();
    assert.equal((await start(t.id, 2000))[0].amount, 2000);
    await sql(db, "update payment_attempts set status='failed'");
    await start(t.id, 6500 + 12 * 6500);
    await sql(db, "update payment_attempts set status='failed'");
    await rejects(start(t.id, 6500 + 12 * 6500 + 1), /twelve months of rent/);
    await rejects(start(t.id, 0), /positive/);
    await rejects(start(t.id, 1000, "not-a-reference"), /Invalid payment reference/);
  });
  it("only the server can start one, and only for a landlord on platform collection", async () => {
    const t = await tenancy();
    await rejects(as(db, user(w.la), "select * from start_paystack_rent_attempt($1,$2,'0711000001',100)", [t.id, ref()]), /permission denied/);
    await rejects(as(db, anon, "select * from start_paystack_rent_attempt($1,$2,'0711000001',100)", [t.id, ref()]), /permission denied/);
    await sql(db, "update payment_accounts set mode='bank_paybill' where landlord_id=$1", [w.la]);
    await rejects(start(t.id, 100), /Tenancy not found/);
    await sql(db, "update payment_accounts set mode='platform' where landlord_id=$1", [w.la]);
  });
  it("a confirmed checkout is Paystack-held money: credited once, method paystack, custody platform; the wrong amount is held", async () => {
    const t = await tenancy(); const r = ref();
    await start(t.id, 3000, r);
    const id = (await as(db, server, "select confirm_payment($1,$2,3000,'0711000001') id", [r, "PSK-" + r]))[0].id;
    assert.deepEqual((await sql(db, "select method, custody, amount from ledger_entries where id=$1", [id]))[0], { method: "paystack", custody: "platform", amount: 3000 });
    assert.equal((await as(db, server, "select confirm_payment($1,$2,3000,'0711000001') id", [r, "PSK-" + r]))[0].id, id);
    await sql(db, "update payment_attempts set status='failed' where status='pending'");
    const r2 = ref(); await start(t.id, 1000, r2);
    assert.equal((await as(db, server, "select confirm_payment($1,$2,999,'0711000001') id", [r2, "PSK-" + r2]))[0].id, null);
    assert.equal((await sql(db, "select reason from held_payments where provider_ref=$1", ["PSK-" + r2]))[0].reason, "amount_mismatch");
  });
  it("Paystack money is queued for a Paystack transfer; money collected earlier through the platform Paybill waits for a person", async () => {
    const t = await tenancy();
    await stage(t, 6500);
    await stage(t, 5000, "c2b");
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    const [p] = await sql(db, "select amount, rail, needs_review from payouts where status='scheduled' order by created_at desc limit 1");
    assert.equal(p.rail, "ps_mpesa"); assert.equal(p.needs_review, false);
    assert.equal(p.amount, 6500);                                                    // only the Paystack money, never the Paybill money
    const c = (await claim())[0];
    assert.equal(c.rail, "ps_mpesa"); assert.equal(c.recipient_name, "Wanjiku A"); assert.equal(c.recipient_code, null);
    assert.equal((await sql(db, "select count(*)::int n from payout_items i join ledger_entries l on l.id=i.ledger_entry_id where l.method='c2b'"))[0].n, 0);
    await as(db, server, "select payout_result($1,'TRF_1','0','Paystack: success','TRF_ONE',null) r", [c.originator_id]);
    // the Paybill money is queued next, as a payout a person must send, which the dispatcher never claims
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    const [m] = await sql(db, "select rail, needs_review, review_reason from payouts where status='scheduled'");
    assert.equal(m.rail, "manual"); assert.equal(m.needs_review, true); assert.match(m.review_reason, /platform Paybill/);
    assert.equal((await claim()).length, 0);
    await sql(db, "update payouts set status='failed', failure_reason='test reset' where status='scheduled'");
  });
  it("the recipient is remembered on the payout, with a valid code only; only the server can do it", async () => {
    await sql(db, "update payouts set created_at = now() - interval '9 days' where status='failed'");
    await sql(db, "delete from payout_items where payout_id in (select id from payouts where status='failed')").catch(() => {});
    const t = await tenancy(); await stage(t, 6500);
    await sql(db, "update payouts set attempts=0 where status='failed'");
    await as(db, server, "select create_due_payouts()");
    const c = (await claim())[0];
    await rejects(as(db, server, "select payout_set_recipient($1,'nope')", [c.id]), /Invalid recipient code/);
    await rejects(as(db, user(w.la), "select payout_set_recipient($1,'RCP_abcdefghij')", [c.id]), /permission denied/);
    await as(db, server, "select payout_set_recipient($1,'RCP_abcdefghij')", [c.id]);
    assert.equal((await sql(db, "select paystack_recipient_code c from payouts where id=$1", [c.id]))[0].c, "RCP_abcdefghij");
    globalThis.__c = c;
  });
  it("no Paystack balance yet is a wait, not a failed attempt, and a person is called after three days", async () => {
    const c = globalThis.__c;
    assert.equal((await as(db, server, "select payout_defer($1,'balance is not enough',60) r", [c.id]))[0].r, "deferred");
    assert.deepEqual((await sql(db, "select status, attempts, next_attempt_at > now() later from payouts where id=$1", [c.id]))[0], { status: "scheduled", attempts: 0, later: true });
    assert.equal((await claim()).length, 0);
    await sql(db, "update payouts set next_attempt_at=now() where id=$1", [c.id]);
    const again = (await claim())[0];
    assert.equal(again.attempts, 1);
    assert.notEqual(again.originator_id, c.originator_id);
    await sql(db, "update payouts set created_at = now() - interval '4 days' where id=$1", [c.id]);
    assert.equal((await as(db, server, "select payout_defer($1,'balance is not enough',60) r", [c.id]))[0].r, "review");
    assert.equal((await sql(db, "select needs_review from payouts where id=$1", [c.id]))[0].needs_review, true);
    await sql(db, "update payouts set needs_review=false, review_reason=null where id=$1", [c.id]);
    globalThis.__c = again;
  });
  it("transfer references resolve to their payout; only the server can look them up", async () => {
    const c = globalThis.__c;
    const l = (await as(db, server, "select paystack_transfer_lookup($1) l", [c.originator_id]))[0].l;
    assert.deepEqual({ id: l.payout_id, status: l.status, rail: l.rail, current: l.current }, { id: c.id, status: "processing", rail: "ps_mpesa", current: true });
    assert.equal((await as(db, server, "select paystack_transfer_lookup('nope') l"))[0].l, null);
    assert.ok((await as(db, server, "select * from pending_paystack_payouts('0 seconds')")).some((r) => r.id === c.id));
    assert.equal((await as(db, server, "select * from pending_paystack_payouts('1 day')")).length, 0);
    await rejects(as(db, user(w.la), "select paystack_transfer_lookup('x')"), /permission denied/);
    await rejects(as(db, user(w.la), "select * from pending_paystack_payouts()"), /permission denied/);
  });
  it("a transfer Paystack reverses after paying puts the money back in the landlord's balance and is audited", async () => {
    const c = globalThis.__c;
    await as(db, server, "select payout_result($1,'TRF_2','0','Paystack: success','TRF_TWO',null)", [c.originator_id]);
    assert.equal((await sql(db, "select status from payouts where id=$1", [c.id]))[0].status, "paid");
    const before = (await as(db, user(w.la), "select my_payout_summary() s"))[0].s;
    assert.equal((await as(db, server, "select payout_reversed($1,'TRF_2','recipient bank rejected') r", [c.originator_id]))[0].r, "reversed");
    const row = (await sql(db, "select status, failure_reason, paid_at from payouts where id=$1", [c.id]))[0];
    assert.equal(row.status, "failed"); assert.match(row.failure_reason, /reversed by Paystack/); assert.equal(row.paid_at, null);
    const after = (await as(db, user(w.la), "select my_payout_summary() s"))[0].s;
    assert.equal(after.available, before.available + c.amount);
    assert.equal((await as(db, server, "select payout_reversed($1,'TRF_2','again') r", [c.originator_id]))[0].r, "already_failed");
    assert.equal((await as(db, server, "select payout_reversed('nope','x','y') r"))[0].r, "unknown");
    assert.equal((await sql(db, "select count(*)::int n from audit_log where action='payout_reversed'"))[0].n, 1);
    await rejects(as(db, user(w.la), "select payout_reversed($1,'x','y')", [c.originator_id]), /permission denied/);
  });
  it("destinations: Paybill needs the account, Till and phone cannot carry bank fields, and any change restarts the 24 hour wait", async () => {
    await as(db, user(w.la), "select save_payout_destination('paybill','522522','FLAT-1')");
    assert.deepEqual((await sql(db, "select kind, destination, account_ref from payout_destinations where landlord_id=$1", [w.la]))[0], { kind: "paybill", destination: "522522", account_ref: "FLAT-1" });
    await rejects(as(db, user(w.la), "select save_payout_destination('paybill','522522',null)"), /account reference/);
    await rejects(as(db, user(w.la), "select save_payout_destination('till','522522','X')"), /does not use/);
    assert.ok((await as(db, user(w.la), "select my_payout_summary() s"))[0].s.opensAt);
    assert.equal((await sql(db, "select payout_rail_for('paybill') r"))[0].r, "ps_paybill");
    assert.equal((await sql(db, "select payout_rail_for('till') r"))[0].r, "ps_till");
    assert.equal((await sql(db, "select payout_rail_for('bank') r"))[0].r, "ps_bank");
  });
});
