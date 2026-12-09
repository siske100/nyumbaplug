import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, mkUser, sql, rejects } from "./helpers.mjs";

const one = async (db, text, params) => (await sql(db, text, params))[0];

describe("plans, trial, one person per account, and risk flags", () => {
  let db, admin, town;
  before(async () => {
    db = await freshDb();
    admin = await mkUser(db, "admin@x.ke", { app: { invited_role: "admin" } });
    town = await one(db, "select id, county_id from towns limit 1");
  });

  const paths = (id) => [`${id}/id-front.jpg`, `${id}/id-back.jpg`, `${id}/kra.pdf`];
  const landlord = async (email, phone, plan) => {
    const id = await mkUser(db, email, { meta: { phone, ...(plan ? { plan } : {}) } });
    await as(db, server, "select mark_contact_verified($1,'email')", [id]);
    return id;
  };
  const submit = (id, nid, kra) => as(db, user(id), "select submit_kyc($1,$2,$3,$4,$5) id", [nid, kra, ...paths(id)]).then((r) => r[0].id);
  const approve = (sid) => as(db, user(admin), "select review_kyc($1,true)", [sid]);
  const state = async (id) => (await one(db, "select landlord_state s from profiles where id=$1", [id])).s;
  const house = (landlordId, units) => sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
    values ($1,'Block',$2,$3,'Bedsitter',5000,5000,$4,$4) returning id`, [landlordId, town.county_id, town.id, units]).then((r) => r[0].id);
  const quote = async (id) => (await as(db, user(id), "select my_subscription_quote() q"))[0].q;
  // a landlord who has paid (no trial), with the given days left in the month
  const payingLandlord = async (email, phone, plan, daysLeft = 30) => {
    const id = await landlord(email, phone, plan);
    await sql(db, "update profiles set landlord_state='kyc_approved' where id=$1", [id]);
    await as(db, server, "select activate_subscription($1,$2,10000)", [id, "PAY-" + email]);
    await sql(db, "update subscriptions set period_start = current_date + ($2::int) - 30, period_end = current_date + ($2::int) where landlord_id=$1", [id, daysLeft]);
    return id;
  };

  describe("the single landlord plan", () => {
    it("signup metadata cannot select another plan; nobody can write the plan table", async () => {
      const a = await landlord("pick-pro@x.ke", "0722000001", "pro");
      const b = await landlord("pick-none@x.ke", "0722000002");
      const c = await landlord("pick-bad@x.ke", "0722000003", "platinum");
      for (const id of [a, b, c])
        assert.equal((await one(db, "select plan_code p from landlord_plans where landlord_id=$1", [id])).p, "pro");
      await rejects(as(db, user(b), "update landlord_plans set plan_code='pro' where landlord_id=$1", [b]), /permission denied/);
      await rejects(as(db, user(b), "insert into landlord_plans(landlord_id, plan_code) values ($1,'pro')", [b]), /permission denied/);
      assert.deepEqual((await as(db, user(b), "select plan_code from landlord_plans")).map((r) => r.plan_code), ["pro"]);   // and sees only their own
    });
    it("prices are public and readable; a stranger cannot change them", async () => {
      assert.equal((await as(db, { uid: "", role: "anon" }, "select count(*)::int n from plans"))[0].n, 1);
      await rejects(as(db, user(admin), "update plans set price_kes = 1"), /permission denied/);
    });
  });

  describe("house pricing", () => {
    it("permits more than 60 houses and charges KES 25 for each extra house", async () => {
      const l = await payingLandlord("single-plan-peak@x.ke", "0722000020", "pro");
      const h = await house(l, 65);
      assert.deepEqual(await quote(l), { kind: "renewal", plan: "pro", amount: 1424, units: 65, extra_units: 5 });
      await sql(db, "update houses set total_units = 60, vacant_units = 60 where id=$1", [h]);
      assert.equal((await quote(l)).amount, 1424);
    });
    it("rejects attempts to choose a retired plan", async () => {
      const l = await landlord("retired-plan@x.ke", "0722000022", "standard");
      await rejects(as(db, user(l), "select choose_plan('starter')"), /Unknown plan/);
      await as(db, user(l), "select choose_plan('pro')");
      assert.equal((await one(db, "select plan_code p from landlord_plans where landlord_id=$1", [l])).p, "pro");
      await rejects(as(db, user(l), "select choose_plan('gold')"), /Unknown plan/);
      await rejects(as(db, user(admin), "select choose_plan('pro')"), /Not allowed/);
    });
  });

  describe("single plan assignment", () => {
    it("does not schedule a plan change when the only plan is selected", async () => {
      const l = await payingLandlord("same-plan@x.ke", "0722000041", "pro", 12);
      await as(db, user(l), "select choose_plan('pro')");
      assert.equal((await one(db, "select pending_plan_code p from landlord_plans where landlord_id=$1", [l])).p, null);
      assert.equal((await quote(l)).amount, 1299);
    });
    it("a suspended landlord cannot change plan", async () => {
      const l = await payingLandlord("sus-plan@x.ke", "0722000042", "pro");
      await as(db, user(admin), "select admin_suspend_landlord($1,'Unpaid')", [l]);
      await rejects(as(db, user(l), "select choose_plan('pro')"), /suspended/);
    });
  });

  describe("the 14-day trial and one account per person", () => {
    let a, b, c;
    it("approval opens a 14-day trial on the landlord plan, and a trial ends like any subscription", async () => {
      a = await landlord("trial-a@x.ke", "0733000001", "standard");
      await approve(await submit(a, "40000001", "A040000001B"));
      assert.equal(await state(a), "active");
      assert.deepEqual(await one(db, "select is_trial, amount_kes, (period_end - current_date) d from subscriptions where landlord_id=$1", [a]), { is_trial: true, amount_kes: 0, d: 14 });
      assert.equal((await quote(a)).amount, 1299);
      await sql(db, "update subscriptions set period_end = current_date - 1 where landlord_id=$1", [a]);
      await as(db, server, "select expire_subscriptions()");
      assert.equal(await state(a), "expired");
      await as(db, server, "select activate_subscription($1,'TRIAL-A',1299)", [a]);                   // paying after a trial restores it
      assert.equal(await state(a), "active");
      assert.deepEqual(await one(db, "select is_trial, (period_end - period_start) d from subscriptions where landlord_id=$1", [a]), { is_trial: false, d: 30 });
    });
    it("the same phone number cannot start a second trial, and the admin is told", async () => {
      b = await landlord("trial-b@x.ke", "0733000001");                                               // new ID and KRA, same phone
      await approve(await submit(b, "40000002", "A040000002B"));
      assert.equal(await state(b), "kyc_approved");                                                   // verified, but must pay to begin
      assert.equal((await one(db, "select count(*)::int n from subscriptions where landlord_id=$1", [b])).n, 0);
      const flag = await one(db, "select kind, severity, subject_id, related_id, detail from risk_flags where kind='trial_reuse'");
      assert.deepEqual({ kind: flag.kind, severity: flag.severity, subject: flag.subject_id, related: flag.related_id, matched: flag.detail.matched }, { kind: "trial_reuse", severity: "medium", subject: b, related: a, matched: ["phone"] });
      await as(db, server, "select activate_subscription($1,'TRIAL-B',1299)", [b]);                    // they can still subscribe normally
      assert.equal(await state(b), "active");
    });
    it("a second account on the same ID is flagged at once and cannot be approved", async () => {
      c = await landlord("trial-c@x.ke", "0733000003");
      const sid = await submit(c, "40000001", "A040000003B");                                         // A's national ID again
      const flag = await one(db, "select severity, subject_id, related_id from risk_flags where kind='duplicate_identity'");
      assert.deepEqual({ severity: flag.severity, subject: flag.subject_id, related: flag.related_id }, { severity: "high", subject: c, related: a });
      await rejects(approve(sid), /already belongs to another landlord account/);
      assert.equal(await state(c), "kyc_submitted");
      const kra = await landlord("trial-d@x.ke", "0733000004");
      await submit(kra, "40000004", "A040000001B");                                                   // A's KRA PIN again
      assert.equal((await one(db, "select count(*)::int n from risk_flags where kind='duplicate_identity'")).n, 2);
    });
    it("the claims that stop repeat trials are private, hashed, and cannot be altered", async () => {
      for (const t of ["trial_claims", "app_secrets"]) await rejects(as(db, user(admin), `select 1 from ${t}`), /permission denied/);
      await rejects(as(db, server, "select 1 from app_secrets"), /permission denied/);                // even the server cannot read the key
      const claims = await sql(db, "select kind, value_hash from trial_claims where landlord_id=$1 order by kind", [a]);
      assert.deepEqual(claims.map((r) => r.kind), ["kra_pin", "national_id", "phone"]);
      assert.ok(claims.every((r) => /^[0-9a-f]{64}$/.test(r.value_hash) && !r.value_hash.includes("40000001")));
      await rejects(sql(db, "delete from trial_claims"), /append-only/);
    });
  });

  describe("risk flags on the admin dashboard", () => {
    it("only an admin can see them, and only the server can raise them", async () => {
      const seen = await as(db, user(admin), "select kind, status from admin_risk_flags order by created_at");
      assert.ok(seen.length >= 3 && seen.every((r) => r.status === "open"));
      const l = await landlord("watcher@x.ke", "0744000001");
      assert.equal((await as(db, user(l), "select 1 from admin_risk_flags")).length, 0);
      assert.equal((await as(db, user(l), "select 1 from risk_flags")).length, 0);
      await rejects(as(db, user(admin), "select raise_risk_flag('x_test','low','system',null)"), /permission denied/);
      const id = (await as(db, server, "select raise_risk_flag('payout_change_burst','high','landlord',$1,null,'{\"n\":3}') id", [l]))[0].id;
      assert.ok(id);
      assert.equal((await as(db, server, "select raise_risk_flag('payout_change_burst','high','landlord',$1,null,'{}') id", [l]))[0].id, null);   // the same signal is recorded once
    });
    it("the admin can monitor, dismiss, reopen or suspend, always with a reason, and every step is kept", async () => {
      const f = (await one(db, "select id, subject_id from risk_flags where kind='payout_change_burst'"));
      await rejects(as(db, user(f.subject_id), "select admin_review_flag($1,'dismiss','fine')", [f.id]), /Not allowed/);
      await rejects(as(db, user(admin), "select admin_review_flag($1,'monitor','')", [f.id]), /short note/);
      await rejects(as(db, user(admin), "select admin_review_flag($1,'ban','because')", [f.id]), /Unknown action/);
      const status = async () => (await as(db, user(admin), "select status from admin_risk_flags where id=$1", [f.id]))[0].status;
      await as(db, user(admin), "select admin_review_flag($1,'monitor','Watching for a week')", [f.id]);
      assert.equal(await status(), "monitoring");
      await as(db, user(admin), "select admin_review_flag($1,'dismiss','Owner confirmed by phone')", [f.id]);
      assert.equal(await status(), "dismissed");
      await as(db, user(admin), "select admin_review_flag($1,'reopen','New complaint received')", [f.id]);
      assert.equal(await status(), "open");
      await sql(db, "update profiles set landlord_state='kyc_approved' where id=$1", [f.subject_id]);
      await as(db, server, "select activate_subscription($1,'WATCH-1',1299)", [f.subject_id]);
      await as(db, user(admin), "select admin_review_flag($1,'suspend','Payout number changed three times in a day')", [f.id]);
      assert.equal(await status(), "suspended");
      assert.equal(await state(f.subject_id), "suspended");
      assert.equal((await one(db, "select count(*)::int n from risk_flag_actions where flag_id=$1", [f.id])).n, 4);
      assert.ok((await as(db, user(admin), "select 1 from audit_log where action like 'risk_flag_%'")).length >= 4);
    });
    it("evidence cannot be edited or deleted, and only landlords can be suspended from a flag", async () => {
      await rejects(sql(db, "update risk_flags set severity='low'"), /append-only/);
      await rejects(sql(db, "delete from risk_flags"), /append-only/);
      await rejects(sql(db, "delete from risk_flag_actions"), /append-only/);
      const sysFlag = (await as(db, server, "select raise_risk_flag('webhook_signature_failures','high','system',null) id"))[0].id;
      await rejects(as(db, user(admin), "select admin_review_flag($1,'suspend','cannot suspend a system')", [sysFlag]), /Only landlords can be suspended/);
    });
  });
});
