import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, anon, server, mkUser, sql, rejects, buildWorld } from "./helpers.mjs";

describe("account settings", () => {
  let db, a, b;
  before(async () => {
    db = await freshDb();
    a = await mkUser(db, "a@x.ke", { meta: { full_name: "Amina Otieno", phone: "0712345678" } });
    b = await mkUser(db, "b@x.ke", { meta: { full_name: "Brian K" } });
  });

  it("a person edits their own name and business name, with limits", async () => {
    await as(db, user(a), "select update_my_profile('Amina W. Otieno', 'Otieno Homes')");
    const [p] = await as(db, user(a), "select * from my_profile_details()");
    assert.equal(p.full_name, "Amina W. Otieno");
    assert.equal(p.business_name, "Otieno Homes");
    await rejects(as(db, user(a), "select update_my_profile('A', null)"), /full name/);
    await rejects(as(db, user(a), "select update_my_profile('Amina', 'x')"), /Business name/);
    await as(db, user(a), "select update_my_profile('Amina', '')");
    assert.equal((await as(db, user(a), "select * from my_profile_details()"))[0].business_name, null);
  });
  it("nobody signed out can use any of it", async () => {
    await rejects(as(db, anon, "select update_my_profile('Someone', null)"), /permission denied/);
    await rejects(as(db, anon, "select * from my_account_activity()"), /permission denied/);
  });
  it("activity shows only the caller's own account events", async () => {
    await as(db, user(a), "select record_my_password_change()");
    await as(db, user(b), "select update_my_profile('Brian Kamau', null)");
    const mine = await as(db, user(a), "select action from my_account_activity()");
    assert.deepEqual(mine.map((r) => r.action).sort(), ["password_changed", "profile_updated", "profile_updated"]);
    const his = await as(db, user(b), "select action from my_account_activity()");
    assert.deepEqual(his.map((r) => r.action), ["profile_updated"]);
  });
  it("the blockers check is for the server only and is empty for a new account", async () => {
    await rejects(as(db, user(a), "select account_deletion_blockers($1)", [a]), /permission denied/);
    const r = await as(db, server, "select account_deletion_blockers($1) b", [a]);
    assert.deepEqual(r[0].b, []);
  });
  it("a closing request is recorded against the caller", async () => {
    await as(db, user(a), "select request_account_deletion()");
    const rows = await sql(db, "select count(*)::int n from audit_log where actor=$1 and action='account_deletion_requested'", [a]);
    assert.equal(rows[0].n, 1);
  });
});

describe("disconnecting a payment method", () => {
  let db, w;
  before(async () => {
    db = await freshDb({ directOnly: true }); w = await buildWorld(db);
    await as(db, user(w.la), "select save_manual_payment_method('safaricom_paybill',null,'400200','A1','Sunrise Apartments')");
  });
  const one = async (text, params) => (await sql(db, text, params))[0];

  it("removes the manual details, and tenants stop being offered that route", async () => {
    await as(db, user(w.la), "select set_payment_mode('bank_paybill')");
    await as(db, user(w.la), "select disconnect_payment_method('manual')");
    assert.equal((await one("select count(*)::int n from manual_payment_methods where landlord_id=$1", [w.la])).n, 0);
    assert.equal((await one("select count(*)::int n from audit_log where action='payment_method_disconnected' and actor=$1", [w.la])).n, 1);
  });
  it("is refused while a manual claim waits for review", async () => {
    await as(db, user(w.la), "select save_manual_payment_method('safaricom_paybill',null,'400200','A1','Sunrise Apartments')");
    const t = (await sql(db, "select id from tenancies where landlord_id=$1 limit 1", [w.la]))[0].id;
    await sql(db, "insert into manual_rent_payment_claims(tenancy_id, landlord_id, amount, transaction_message) values ($1,$2,6500,'SJK3T5V7AB Confirmed. Ksh6,500.00 paid')", [t, w.la]);
    await rejects(as(db, user(w.la), "select disconnect_payment_method('manual')"), /pending manual payment claims/);
  });
  it("disconnecting Daraja clears the credentials and moves the account off the own route", async () => {
    await sql(db, "update payment_accounts set mode='own', shortcode='522522', shortcode_kind='paybill', credentials_ciphertext='\\x00', key_version=1, status='connected' where landlord_id=$1", [w.la]);
    await as(db, user(w.la), "select disconnect_payment_method('daraja')");
    const a = await one("select mode::text m, shortcode, status::text st, credentials_ciphertext c from payment_accounts where landlord_id=$1", [w.la]);
    assert.deepEqual([a.m, a.shortcode, a.st, a.c], ["bank_paybill", null, "not_connected", null]);
  });
  it("only the account's own landlord, and only known methods", async () => {
    await rejects(as(db, user(w.la), "select disconnect_payment_method('jenga')"), /Choose a payment method/);
    await rejects(as(db, anon, "select disconnect_payment_method('manual')"), /permission denied/);
    await rejects(as(db, user(w.ta), "select disconnect_payment_method('manual')"), /not active/);
  });
});
