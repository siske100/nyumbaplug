import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, sql, rejects, buildWorld } from "./helpers.mjs";

describe("fees: the landlord pays Paystack's fees, itemised, and the tenant is credited in full", () => {
  let db, w, hBig, n = 0;
  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'");
    await db.exec("drop trigger test_zero_fee on ledger_entries");               // here a fee must really be recorded
    hBig = (await sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
      values ($1,'Big',39,(select id from towns where name='Bungoma Town'),'Bedsitter',6500,6500,50,50) returning id`, [w.la]))[0].id;
    await sql(db, "update profiles set phone='0711000001', full_name='Wanjiku A' where id=$1", [w.la]);
    await as(db, user(w.la), "select save_payout_destination('mpesa_phone','0711000001')");
    await as(db, user(w.la), "select set_payment_mode('platform')");
    await sql(db, "update payout_destinations set updated_at = now() - interval '2 days'");
  });
  const stage = async (amount = 6500, fee = null) => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'F${n}','Tenant','07118${String(n).padStart(5, "0")}','Emma','07228${String(n).padStart(5, "0")}','mum',6500,6500,5) returning id`, [w.la, hBig]))[0];
    const id = (await sql(db, `insert into ledger_entries(tenancy_id,landlord_id,kind,bucket,amount,method,provider_ref,custody,created_at)
      values ($1,$2,'rent_payment','rent',$3,'paystack',$4,'platform',now()-interval '2 hours') returning id`, [t.id, w.la, amount, "PSK-F" + n]))[0].id;
    if (fee !== null) await as(db, server, "select record_collection_fee($1,$2)", [id, fee]);
    return id;
  };
  const reset = () => sql(db, "update payouts set status='failed', failure_reason='reset' where status in ('scheduled','processing')");
  const queue = async () => { await as(db, server, "select create_due_payouts()"); return (await sql(db, "select * from payouts where status='scheduled' order by created_at desc limit 1"))[0]; };

  it("fees that eat the whole balance wait instead of paying nothing", async () => {
    await sql(db, "insert into platform_settings(key,value) values ('payout_min_amount','10') on conflict (key) do update set value='10'");
    await as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','500')");
    const eid = await stage(300, 0);
    assert.equal(await queue(), undefined);                                                    // 300 less a 500 transfer fee is nothing: it waits
    await as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','100')");
    const p = await queue();                                                                   // still too small: 300 - 100 = 200 is above the minimum, so it is paid net
    assert.deepEqual([p.gross_amount, p.fee_transfer, p.amount], [300, 100, 200]);
    await as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','0')");
    await reset();
    await as(db, user(w.la), "select reverse_payment($1,'test cleanup')", [eid]);
  });
  it("Paystack money whose fee is not recorded yet is never paid out", async () => {
    await stage(6500);
    assert.equal(await queue(), undefined);
    assert.equal((await as(db, server, "select count(*)::int n from ledger_missing_fees('0 seconds')"))[0].n, 1);
  });
  it("the payout is rent collected, less Paystack's collection fees (rounded up to the shilling), less the transfer fee, and says so", async () => {
    await as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','20')");
    const id = (await sql(db, "select id from ledger_entries where provider_ref='PSK-F2'"))[0].id;
    await as(db, server, "select record_collection_fee($1,$2)", [id, 9751]);             // KES 97.51
    await stage(6500, 9750);                                                             // KES 97.50
    const p = await queue();
    assert.deepEqual([p.gross_amount, p.fee_collection, p.fee_transfer, p.amount], [13000, 196, 20, 12784]);   // ceil(195.01) = 196
    assert.equal(p.rail, "ps_mpesa");
    const c = (await as(db, server, "select * from claim_payouts_for_dispatch(5)"))[0];
    assert.equal(c.amount, 12784);                                                       // what is sent to Paystack is the net amount
    await assert.rejects(sql(db, "update payouts set amount = 13000 where id=$1", [p.id]), /payouts_fees_add_up/);
    await as(db, server, "select payout_result($1,'TRF_1','0','Paystack: success','TRF_NET',12784,false)", [c.originator_id]).catch(() => {});
    await reset();
  });
  it("a payout with no fees reads exactly as before", async () => {
    await sql(db, "delete from platform_settings where key='fee_transfer_mpesa'");
    await stage(6500, 0);
    const p = await queue();
    assert.deepEqual([p.gross_amount, p.fee_collection, p.fee_transfer, p.amount], [6500, 0, 0, 6500]);
    await reset();
  });
  it("the first recorded fee is final, only Paystack payments can have one, and only the server records it", async () => {
    const id = await stage(6500, 1000);
    await as(db, server, "select record_collection_fee($1,5000)", [id]);
    assert.equal((await sql(db, "select fee_minor from ledger_fees where ledger_entry_id=$1", [id]))[0].fee_minor, 1000);
    const c2b = (await sql(db, `insert into ledger_entries(tenancy_id,landlord_id,kind,bucket,amount,method,provider_ref,custody)
      select tenancy_id, landlord_id, 'rent_payment','rent',100,'c2b','C2BX1','landlord' from ledger_entries limit 1 returning id`))[0].id;
    await rejects(as(db, server, "select record_collection_fee($1,10)", [c2b]), /Not a Paystack payment/);
    await rejects(as(db, server, "select record_collection_fee($1,-1)", [id]), /Invalid fee/);
    await rejects(as(db, user(w.la), "select record_collection_fee($1,1)", [id]), /permission denied/);
    await rejects(as(db, user(w.la), "insert into ledger_fees values ($1, 1)", [c2b]), /permission denied/);
  });
  it("a landlord sees the fees on their own payments only; the transfer fee setting is validated and admin only", async () => {
    assert.ok((await as(db, user(w.la), "select * from ledger_fees")).length >= 1);
    assert.equal((await as(db, user(w.lb), "select * from ledger_fees")).length, 0);
    await rejects(as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','abc')"), /whole shillings/);
    await rejects(as(db, user(w.admin), "select admin_set_platform_setting('fee_transfer_mpesa','501')"), /whole shillings/);
    await rejects(as(db, user(w.la), "select admin_set_platform_setting('fee_transfer_mpesa','5')"), /Not allowed/);
    assert.equal((await as(db, user(w.la), "select my_payout_summary() s"))[0].s.feesPaid, 216);   // the paid payout above: 196 collection + 20 transfer
  });
});
