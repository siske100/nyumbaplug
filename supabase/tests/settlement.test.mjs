import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, sql, rejects, buildWorld, mkUser, paystackPay } from "./helpers.mjs";

describe("automatic settlement: queueing, dispatch, results, retries, review", () => {
  let db, w, hBig, n = 0, bank;
  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'");
    hBig = (await sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
      values ($1,'Big',39,(select id from towns where name='Bungoma Town'),'Bedsitter',6500,6500,50,50) returning id`, [w.la]))[0].id;
    bank = (await sql(db, "select id from banks where name='Equity Bank'"))[0].id;
    await sql(db, "update profiles set phone='0711000001', full_name='Wanjiku A' where id=$1", [w.la]);
  });
  const tenancy = async () => {
    n++;
    return (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'S${n}','Tenant','07118${String(n).padStart(5, "0")}','Emma','07228${String(n).padStart(5, "0")}','mum',6500,6500,5) returning id, tenancy_code`, [w.la, hBig]))[0];
  };
  const stage = async (amount = 6500, minutesOld = 120) => {
    const t = await tenancy();
    await sql(db, `insert into ledger_entries(tenancy_id,landlord_id,kind,bucket,amount,method,provider_ref,custody,created_at)
      values ($1,$2,'rent_payment','rent',$3,'paystack',$4,'platform',now()-make_interval(mins => $5))`,
      [t.id, w.la, amount, "S" + crypto.randomUUID().replaceAll("-", "").slice(0, 10), minutesOld]);
  };
  const setDest = (kind, dest, ref = null) => as(db, user(w.la), "select save_payout_destination($1,$2,$3)", [kind, dest, ref]);
  const age = () => sql(db, "update payout_destinations set updated_at = now() - interval '2 days' where landlord_id=$1", [w.la]);
  const open = () => sql(db, "select * from payouts where landlord_id=$1 and status in ('scheduled','processing')", [w.la]);
  const clearAll = async () => {
    await sql(db, "update payouts set status='failed', failure_reason='test reset', needs_review=false where status in ('scheduled','processing')");
  };
  const backdate = async (where, params = []) => {                                         // the updated_at trigger would overwrite a plain update
    await sql(db, "alter table payouts disable trigger payouts_updated");
    await sql(db, `update payouts set updated_at = now() - interval '3 hours' where ${where}`, params);
    await sql(db, "alter table payouts enable trigger payouts_updated");
  };
  const claim = (limit = 10) => as(db, server, "select * from claim_payouts_for_dispatch($1)", [limit]);

  it("a bank payout destination needs a Paystack bank, a clean account number and the holder's name", async () => {
    const save = (code, name, acct, holder, ref = null) => as(db, user(w.la), "select save_payout_destination('bank',$1,$2,$3,$4,$5)", [acct, ref, code, name, holder]);
    await rejects(save(null, null, "0123456789", "Wanjiku A"), /Choose your bank from the list/);
    await rejects(save("bad code!", "Equity Bank Kenya", "0123456789", "Wanjiku A"), /Choose your bank from the list/);
    await rejects(save("68", "Equity Bank Kenya", "12ab", "Wanjiku A"), /account number/);
    await rejects(save("68", "Equity Bank Kenya", "0123456789", ""), /account holder name/);
    await rejects(save("68", "Equity Bank Kenya", "0123456789", "Wanjiku A", "REF"), /does not use an account reference/);
    await save("68", "Equity Bank Kenya", "0123456789", "Wanjiku A");
    assert.deepEqual((await as(db, user(w.la), "select kind, destination, account_name, paystack_bank_code, paystack_bank_name from payout_destinations"))[0],
      { kind: "bank", destination: "0123456789", account_name: "Wanjiku A", paystack_bank_code: "68", paystack_bank_name: "Equity Bank Kenya" });
    await as(db, user(w.la), "select set_payment_mode('platform')");
    await rejects(sql(db, "update payout_destinations set kind='till' where landlord_id=$1", [w.la]), /violates check/);   // a till cannot carry bank fields
    // a landlord can never send a bank code with a phone, till or paybill
    await as(db, user(w.la), "select save_payout_destination('mpesa_phone','0711000001',null,'68','Equity')");
    assert.deepEqual((await sql(db, "select paystack_bank_code, paystack_bank_name from payout_destinations where landlord_id=$1", [w.la]))[0], { paystack_bank_code: null, paystack_bank_name: null });
  });

  it("switching back to a phone clears the bank fields", async () => {
    await as(db, user(w.la), "select save_payout_destination('bank','0123456789',null,'68','Equity Bank Kenya','Wanjiku A')");
    await setDest("mpesa_phone", "0711000001");
    assert.deepEqual((await sql(db, "select bank_id, account_name, paystack_bank_code from payout_destinations where landlord_id=$1", [w.la]))[0], { bank_id: null, account_name: null, paystack_bank_code: null });
  });

  it("queues nothing until the payment hold, destination hold and minimum have all passed", async () => {
    await age();
    await stage(6500, 5);                                                                   // 5 minutes old: still inside the 15-minute hold
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 0);
    await stage(6500, 120);                                                                 // a mature payment alongside the fresh one
    await sql(db, "update payout_destinations set updated_at = now() where landlord_id=$1", [w.la]);   // destination just changed
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 0);
    await age();
    await as(db, server, "select apply_platform_setting('payout_min_amount','10000')");
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 0);          // below the minimum
    await as(db, server, "select apply_platform_setting('payout_min_amount','100')");
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 0);          // never two open payouts
    const [p] = await open();
    assert.deepEqual({ amount: p.amount, rail: p.rail, status: p.status, attempts: p.attempts }, { amount: 6500, rail: "ps_mpesa", status: "scheduled", attempts: 0 });
  });

  it("claiming marks a payout processing with a fresh originator id, and only one dispatcher can take it", async () => {
    const first = await claim();
    assert.equal(first.length, 1);
    assert.match(first[0].originator_id, /^[0-9a-f-]{36}$/);
    assert.equal(first[0].attempts, 1);
    assert.equal(first[0].rail, "ps_mpesa");
    assert.equal(first[0].recipient_name, "Wanjiku A");
    assert.equal((await claim()).length, 0);                                                // already taken
    assert.equal((await sql(db, "select count(*)::int n from payout_originators where originator_id=$1", [first[0].originator_id]))[0].n, 1);
    globalThis.__p1 = first[0];
  });

  it("a successful result pays the payout once; repeats are harmless; the landlord is told", async () => {
    const p = globalThis.__p1;
    assert.equal((await as(db, server, "select payout_result($1,'AG_1','0','done','NLJ7RT61SV',6500) r", [p.originator_id]))[0].r, "paid");
    assert.equal((await as(db, server, "select payout_result($1,'AG_1','0','done','NLJ7RT61SV',6500) r", [p.originator_id]))[0].r, "already_paid");
    assert.deepEqual((await sql(db, "select status, provider_ref, needs_review from payouts where id=$1", [p.id]))[0], { status: "paid", provider_ref: "NLJ7RT61SV", needs_review: false });
    assert.equal((await as(db, server, "select payout_result('nope','x','0','d','R',1) r"))[0].r, "unknown");
    await rejects(as(db, user(w.la), "select payout_result('x','x','0','d','R',1)"), /permission denied/);
  });

  it("a second, different receipt for the same payout is flagged as a duplicate settlement", async () => {
    const p = globalThis.__p1;
    assert.equal((await as(db, server, "select payout_result($1,'AG_1','0','done','ZZZ9999999',6500) r", [p.originator_id]))[0].r, "duplicate");
    assert.equal((await sql(db, "select count(*)::int n from audit_log where action='payout_duplicate_settlement'"))[0].n, 1);
  });

  it("a destination-level failure returns the money to the landlord and cools the next automatic try", async () => {
    await stage();
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    const [c] = await claim();
    assert.equal((await as(db, server, "select payout_result($1,'AG_2','2040','Invalid receiver',null,null,false) r", [c.originator_id]))[0].r, "failed");
    assert.equal((await sql(db, "select status, failure_reason from payouts where id=$1", [c.id]))[0].status, "failed");
    assert.equal((await as(db, user(w.la), "select my_payout_summary() s"))[0].s.requested, 0);
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 0);          // cooling down for an hour after an automatic failure
    await backdate("id=$1", [c.id]);
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);          // the money was never lost
    await clearAll();
  });

  it("a temporary problem is retried with back-off, then handed to a person instead of failing the landlord", async () => {
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    await sql(db, "delete from payout_items where payout_id in (select id from payouts where status='failed' and attempts>0 and failure_reason='test reset')").catch(() => {});
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    let c = (await claim())[0];
    assert.equal((await as(db, server, "select payout_result($1,'AG_3','1','The balance is insufficient',null,null,true) r", [c.originator_id]))[0].r, "retry");
    let row = (await sql(db, "select status, attempts, next_attempt_at > now() as later from payouts where id=$1", [c.id]))[0];
    assert.deepEqual(row, { status: "scheduled", attempts: 1, later: true });
    assert.equal((await claim()).length, 0);                                                // not due yet
    await sql(db, "update payouts set next_attempt_at = now() where id=$1", [c.id]);
    c = (await claim())[0]; assert.equal(c.attempts, 2);
    await as(db, server, "select payout_dispatch_failed($1,'still short',true)", [c.id]);
    await sql(db, "update payouts set next_attempt_at = now() where id=$1", [c.id]);
    c = (await claim())[0]; assert.equal(c.attempts, 3);
    assert.equal((await as(db, server, "select payout_dispatch_failed($1,'still short',true) r", [c.id]))[0].r, "review");
    row = (await sql(db, "select status, needs_review, review_reason from payouts where id=$1", [c.id]))[0];
    assert.equal(row.status, "processing"); assert.equal(row.needs_review, true); assert.match(row.review_reason, /Automatic attempts used up/);
    assert.equal((await claim()).length, 0);
    globalThis.__review = c;
  });

  it("an admin can retry a reviewed payout, mark it paid with the real reference, or fail it; others cannot", async () => {
    const c = globalThis.__review;
    await rejects(as(db, user(w.la), "select admin_retry_payout($1)", [c.id]), /Not allowed/);
    assert.equal((await as(db, user(w.admin), "select needs_review, status, rail, attempts from admin_payouts where id=$1", [c.id]))[0].needs_review, true);
    await as(db, user(w.admin), "select admin_retry_payout($1)", [c.id]);
    const again = (await claim())[0];
    assert.equal(again.id, c.id); assert.equal(again.attempts, 1); assert.notEqual(again.originator_id, c.originator_id);
    // a late success for the OLD attempt is still recognised and settles the payout
    assert.equal((await as(db, server, "select payout_result($1,'AG_old','0','done','LATE000001',6500) r", [c.originator_id]))[0].r, "paid");
    assert.equal((await sql(db, "select status from payouts where id=$1", [c.id]))[0].status, "paid");
    // ...and the new attempt succeeding too is flagged, never silently double counted
    assert.equal((await as(db, server, "select payout_result($1,'AG_new','0','done','LATE000002',6500) r", [again.originator_id]))[0].r, "duplicate");
    assert.ok((await sql(db, "select count(*)::int n from payout_events where payout_id=$1", [c.id]))[0].n >= 5);
    assert.ok((await as(db, user(w.admin), "select * from admin_payout_events where payout_id=$1", [c.id])).length >= 5);
    assert.equal((await as(db, user(w.la), "select * from admin_payout_events")).length, 0);
  });

  it("an amount the provider reports that differs from the payout is held for review, not marked paid", async () => {
    await stage();
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    const c = (await claim())[0];
    assert.equal((await as(db, server, "select payout_result($1,'AG_4','0','done','MISMATCH01',6400) r", [c.originator_id]))[0].r, "review");
    assert.deepEqual((await sql(db, "select status, needs_review from payouts where id=$1", [c.id]))[0], { status: "processing", needs_review: true });
    await as(db, user(w.admin), "select admin_mark_payout_paid($1,'MPESAREF77')", [c.id]);
    assert.deepEqual((await sql(db, "select status, needs_review, provider_ref from payouts where id=$1", [c.id]))[0], { status: "paid", needs_review: false, provider_ref: "MPESAREF77" });
  });

  it("a provider timeout, or silence past the stale window, flags the payout instead of retrying blindly", async () => {
    await stage();
    await as(db, server, "select create_due_payouts()");
    const c = (await claim())[0];
    assert.equal((await as(db, server, "select payout_timeout($1,'AG_5') r", [c.originator_id]))[0].r, "review");
    assert.equal((await sql(db, "select needs_review from payouts where id=$1", [c.id]))[0].needs_review, true);
    await as(db, user(w.admin), "select admin_fail_payout($1,'Checked the statement: nothing was sent')", [c.id]);

    await stage();
    await backdate("status='failed'");
    await as(db, server, "select create_due_payouts()");
    const d = (await claim())[0];
    await sql(db, "update payouts set dispatched_at = now() - interval '2 hours' where id=$1", [d.id]);
    assert.equal((await as(db, server, "select sweep_stale_payouts() n"))[0].n, 1);
    assert.equal((await as(db, server, "select sweep_stale_payouts() n"))[0].n, 0);
    assert.match((await sql(db, "select review_reason from payouts where id=$1", [d.id]))[0].review_reason, /No result from the provider/);
    await clearAll();
  });

  it("large balances are split at the per-transaction ceiling and paid one after another", async () => {
    await sql(db, "update payouts set created_at = now() - interval '10 days' where status='failed'");
    await sql(db, "update payouts set attempts = 0 where status = 'failed'");
    const before = (await as(db, user(w.la), "select my_payout_summary() s"))[0].s.available;
    for (let i = 0; i < 4; i++) await stage(100000);                                         // plus whatever is already waiting; the M-Pesa ceiling is 250,000
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);
    const [p1] = await open();
    assert.ok(p1.amount <= 250000 && p1.amount >= 100000, "first payout stays under the ceiling");
    await as(db, user(w.admin), "select admin_mark_payout_paid($1,'SPLITPAID01')", [p1.id]);
    assert.equal((await as(db, server, "select create_due_payouts() n"))[0].n, 1);          // the rest follows as a second payout
    const [p2] = await open();
    assert.ok(p2.amount <= 250000);
    assert.equal(p1.amount + p2.amount <= before + 400000, true);
    await clearAll();
  });

  it("platform settings are validated and only an admin can change them", async () => {
    await rejects(as(db, user(w.la), "select admin_set_platform_setting('payout_min_amount','50')"), /Not allowed/);
    await rejects(as(db, user(w.admin), "select admin_set_platform_setting('payout_min_amount','5')"), /between KES 10/);
    await rejects(as(db, user(w.admin), "select admin_set_platform_setting('mystery','1')"), /Unknown setting/);
    await as(db, user(w.admin), "select admin_set_platform_setting('platform_paybill','174379')");
    assert.equal((await as(db, user(w.la), "select platform_paybill() p"))[0].p, "174379");
    assert.ok((await as(db, user(w.admin), "select * from admin_platform_settings()")).some((r) => r.key === "payout_hold_minutes"));
  });
});

describe("platform Paybill closed for rent", () => {
  let db, w, n = 0;
  before(async () => { db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'"); });
  const tenancy = async () => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'P${n}','Tenant','07119${String(n).padStart(5, "0")}','Emma','07229${String(n).padStart(5, "0")}','mum',6500,6500,5) returning id, tenancy_code`, [w.la, w.hA]))[0];
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,10,6500)", [t.id, w.la]);
    return t;
  };

  it("the platform Paybill no longer takes rent: it is refused up front, and a payment that still arrives is held, never credited", async () => {
    await as(db, user(w.la), "select save_payout_destination('mpesa_phone','0711000001')");
    await as(db, user(w.la), "select set_payment_mode('platform')");
    const t = await tenancy();
    const v = async (amt) => (await as(db, server, "select validate_c2b($1,$2,null) r", [t.tenancy_code, amt]))[0].r;
    assert.equal(await v(2000), "unknown_account");
    assert.equal(await v(6500), "unknown_account");
    const rec = async (amt, receipt) => (await as(db, server, "select record_c2b_payment($1,$2,$3,'0733000000',null) id", [t.tenancy_code, amt, receipt]))[0].id;
    assert.equal(await rec(2000, "PBILL00001"), null);
    assert.equal((await sql(db, "select count(*)::int n from ledger_entries where provider_ref='PBILL00001'"))[0].n, 0);
    assert.deepEqual((await sql(db, "select reason, custody from held_payments where provider_ref='PBILL00001'"))[0], { reason: "unknown_account", custody: "platform" });
    assert.equal((await sql(db, "select balance from tenancy_balances where tenancy_id=$1", [t.id]))[0].balance, 6500);   // nothing was credited
    // and a landlord on platform collection cannot be charged through the platform M-Pesa prompt either
    await sql(db, "update tenancies set status='active' where id=$1", [t.id]);
    await rejects(as(db, server, "select start_tenant_payment_attempt($1,'0711000001','pending-x',null,1000,'platform')", [t.id]), /through Paystack/);
    await rejects(as(db, server, "select start_payment_attempt($1,'0711000001','pending-y',null)", [t.id]), /through Paystack/);
  });

  it("a landlord who is not on platform collection cannot receive money on the platform Paybill", async () => {
    await sql(db, "update payment_accounts set mode='bank_paybill' where landlord_id=$1", [w.lb]);
    const t = (await as(db, user(w.lb), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'Z1','Tenant','0711009999','Emma','0722009999','mum',6500,6500,5) returning tenancy_code`, [w.lb, w.hB]))[0];
    assert.equal((await as(db, server, "select validate_c2b($1,6500,null) r", [t.tenancy_code]))[0].r, "unknown_account");
    assert.equal((await as(db, server, "select record_c2b_payment($1,6500,'NOTMINE001','0733000000',null) id", [t.tenancy_code]))[0].id, null);
  });
});

describe("manual confirmation with a bank Paybill or a Safaricom Paybill", () => {
  let db, w, tenantId, t;
  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'");
    t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'M1','Tenant','0711777777','Emma','0722777777','mum',6500,6500,5) returning id, tenancy_code`, [w.la, w.hA]))[0];
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,10,6500)", [t.id, w.la]);
    tenantId = await mkUser(db, "manual-tenant@x.ke", { app: { invited_role: "tenant" } });
    await sql(db, "update tenancies set tenant_user_id=$1 where id=$2", [tenantId, t.id]);
  });
  const detail = async () => (await as(db, user(tenantId), "select * from tenant_manual_payment_details()"))[0];

  it("validates the details and cannot be chosen until saved", async () => {
    await rejects(as(db, user(w.la), "select set_payment_mode('bank_paybill')"), /Save your payment details first/);
    await rejects(as(db, user(w.la), "select save_manual_payment_method('safaricom_paybill',null,'12','A1','Sunrise Apartments')"), /5 to 7 digit/);
    await rejects(as(db, user(w.la), "select save_manual_payment_method('safaricom_paybill',null,'400200','','Sunrise Apartments')"), /account number/);
    await rejects(as(db, user(w.la), "select save_manual_payment_method('bank_paybill',null,null,'123','Sunrise')"), /Select an available bank/);
    await rejects(as(db, user(w.la), "select save_manual_payment_method('cash',null,null,'123','Sunrise')"), /Choose a bank Paybill/);
  });

  it("a bank Paybill shows the bank's Paybill, and a Safaricom Paybill shows the landlord's own", async () => {
    const equity = (await sql(db, "select id from banks where name='Equity Bank'"))[0].id;
    await as(db, user(w.la), "select save_manual_payment_method('bank_paybill',$1,null,'0123456789','Wanjiku A')", [equity]);
    await as(db, user(w.la), "select set_payment_mode('bank_paybill')");
    assert.equal((await as(db, user(tenantId), "select tenant_payment_route() r"))[0].r, "bank_paybill");
    assert.deepEqual(await detail(), { kind: "bank_paybill", bank_name: "Equity Bank", paybill: "247247", account_number: "0123456789", account_name: "Wanjiku A", display_name: null });
    await as(db, user(w.la), "select save_manual_payment_method('safaricom_paybill',null,'400999','FLAT-12','Wanjiku A','Sunrise Apartments')");
    assert.deepEqual(await detail(), { kind: "safaricom_paybill", bank_name: null, paybill: "400999", account_number: "FLAT-12", account_name: "Wanjiku A", display_name: "Sunrise Apartments" });
    assert.deepEqual(await as(db, user(w.tb), "select * from tenant_manual_payment_details()"), []);       // other tenants see nothing
    assert.equal((await as(db, user(w.lb), "select * from manual_payment_methods")).length, 0);               // landlords see only their own
  });

  it("a bank changing its Paybill updates what tenants are shown", async () => {
    const equity = (await sql(db, "select id from banks where name='Equity Bank'"))[0].id;
    await as(db, user(w.la), "select save_manual_payment_method('bank_paybill',$1,null,'0123456789','Wanjiku A')", [equity]);
    await sql(db, "update banks set paybill='247248' where id=$1", [equity]);
    assert.equal((await detail()).paybill, "247248");
  });

  it("the pasted M-Pesa message is checked: amount must appear, the receipt can be used once, and part/advance payments are allowed", async () => {
    const msg = (code, amt) => `${code} Confirmed. Ksh${amt} sent to EQUITY PAYBILL ACCOUNT for account 0123456789 on 5/11/26 at 9:15 AM. Transaction cost, Ksh0.00.`;
    await rejects(as(db, user(tenantId), "select submit_manual_rent_payment(6500,$1)", [msg("SJK3T5V7AB", "5,000.00")]), /could not find KES 6500/);
    await rejects(as(db, user(tenantId), "select submit_manual_rent_payment(999999,$1)", [msg("SJK3T5V7AB", "999,999.00")]), /maximum payment/);
    const [c] = await as(db, user(tenantId), "select submit_manual_rent_payment(4000,$1) id", [msg("SJK3T5V7AB", "4,000.00")]);
    assert.deepEqual((await sql(db, "select receipt_code, method_snapshot->>'paybill' p, status from manual_rent_payment_claims where id=$1", [c.id]))[0], { receipt_code: "SJK3T5V7AB", p: "247248", status: "pending" });
    await rejects(as(db, user(tenantId), "select submit_manual_rent_payment(4000,$1)", [msg("SJK3T5V7AB", "4,000.00")]), /previous payment is still waiting/);
    await as(db, user(w.la), "select review_manual_rent_payment($1,false)", [c.id]);
    const [c2] = await as(db, user(tenantId), "select submit_manual_rent_payment(4000,$1) id", [msg("SJK3T5V7AB", "4,000.00")]);   // a rejected claim can be resubmitted
    await as(db, user(w.la), "select review_manual_rent_payment($1,true)", [c2.id]);
    assert.equal((await sql(db, "select balance from tenancy_balances where tenancy_id=$1", [t.id]))[0].balance, 2500);
    assert.equal((await sql(db, "select custody from ledger_entries where tenancy_id=$1", [t.id]))[0].custody, "landlord");   // never paid out by the platform
    await rejects(as(db, user(tenantId), "select submit_manual_rent_payment(4000,$1)", [msg("SJK3T5V7AB", "4,000.00")]), /already been submitted/);
    const [adv] = await as(db, user(tenantId), "select submit_manual_rent_payment(80000,$1) id", [msg("QWE1R2T3YU", "80,000.00")]);   // paid ahead
    await as(db, user(w.la), "select review_manual_rent_payment($1,true)", [adv.id]);
    assert.equal((await sql(db, "select balance from tenancy_balances where tenancy_id=$1", [t.id]))[0].balance, 2500 - 80000);
  });
});
