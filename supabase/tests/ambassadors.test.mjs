import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, mkUser, sql, rejects } from "./helpers.mjs";

const one = async (db, text, params) => (await sql(db, text, params))[0];

describe("ambassadors: onboarding, referrals, commission, statements, safeguards", () => {
  let db, admin, admin2, amb, code;
  before(async () => {
    db = await freshDb();
    admin = await mkUser(db, "admin@x.ke", { app: { invited_role: "admin" } });
  });

  const ambassador = async (email, phone, name = "Amina Otieno") => {
    const id = await mkUser(db, email, { meta: { requested_role: "ambassador", full_name: name, phone } });
    await sql(db, "update profiles set email_verified = true where id = $1", [id]);
    return id;
  };
  const apply = (id, nid, kra, payout, agree = true) => as(db, user(id),
    "select submit_ambassador_application($1,$2,'Kisumu',$3,$4,$5,$6)", [nid, kra, payout, `${id}/front.jpg`, `${id}/back.jpg`, agree]);
  const activate = async (id) => {
    await as(db, user(admin), "select admin_verify_ambassador($1,'ID matches')", [id]);
    return (await as(db, user(admin), "select admin_authorize_ambassador($1) c", [id]))[0].c;
  };
  const status = async (id) => (await one(db, "select status::text s from ambassadors where ambassador_id=$1", [id])).s;
  const landlord = async (email, phone, name, ref) => mkUser(db, email, { meta: { phone, full_name: name, ...(ref ? { ref } : {}) } });
  const pay = (id, ref, amount) => as(db, server, "select activate_subscription($1,$2,$3)", [id, ref, amount]);
  const pays = async (id) => { await sql(db, "update profiles set landlord_state='kyc_approved' where id=$1", [id]); };
  const flags = async (kind) => sql(db, "select severity, subject_id, related_id from risk_flags where kind=$1", [kind]);

  describe("becoming an ambassador", () => {
    it("signing up creates an application, and every call needs the authenticator code", async () => {
      amb = await ambassador("amb1@x.ke", "0711000001");
      assert.equal(await status(amb), "applied");
      assert.equal((await one(db, "select role::text r from profiles where id=$1", [amb])).r, "ambassador");
      await rejects(as(db, user(amb, "aal1"), "select my_ambassador()"), /authenticator/);
      await rejects(as(db, user(amb, "aal1"), "select submit_ambassador_application('12345678','A123456789B','Kisumu','0711000002','x','y',true)"), /authenticator/);
      assert.equal((await as(db, user(amb), "select my_ambassador() m"))[0].m.status, "applied");
    });
    it("the application needs valid details, an accepted agreement and both ID photos in their own folder", async () => {
      await rejects(apply(amb, "12345678", "A123456789B", "0711000002", false), /agreement/);
      await rejects(apply(amb, "123", "A123456789B", "0711000002"), /national ID/);
      await rejects(apply(amb, "12345678", "nope", "0711000002"), /KRA PIN/);
      await rejects(apply(amb, "12345678", "A123456789B", "12345"), /M-Pesa number/);
      await rejects(as(db, user(amb), "select submit_ambassador_application('12345678','A123456789B','Kisumu','0711000002','someone-else/f.jpg','someone-else/b.jpg',true)"), /both sides/);
      const unverified = await mkUser(db, "unverified@x.ke", { meta: { requested_role: "ambassador", phone: "0711000009" } });
      await rejects(apply(unverified, "12345679", "A123456780B", "0711000009"), /Confirm your email/);
      await apply(amb, "12345678", "A123456789B", "0711000002");
      await rejects(apply(amb, "12345678", "A123456789B", "0711000002"), /waiting for review/);
    });
    it("two admin steps: verify, then authorize, which issues the referral code", async () => {
      await rejects(as(db, user(admin), "select admin_authorize_ambassador($1)", [amb]), /Verify the application first/);
      await rejects(as(db, user(amb), "select admin_verify_ambassador($1)", [amb]), /Not allowed/);
      await as(db, user(admin), "select admin_verify_ambassador($1,'Called and confirmed')", [amb]);
      assert.equal(await status(amb), "verified");
      code = (await as(db, user(admin), "select admin_authorize_ambassador($1) c", [amb]))[0].c;
      assert.match(code, /^[A-HJ-NP-Z2-9]{7}$/);
      assert.equal(await status(amb), "active");
      assert.ok((await sql(db, "select count(*)::int n from audit_log where action like 'ambassador_%'"))[0].n >= 3);
    });
    it("an admin can send an application back with what to fix", async () => {
      const b = await ambassador("amb-return@x.ke", "0711000020");
      await apply(b, "22345678", "A223456789B", "0711000021");
      await rejects(as(db, user(admin), "select admin_return_application($1,'no')", [b]), /what to fix/);
      await as(db, user(admin), "select admin_return_application($1,'The ID photo is blurry')", [b]);
      assert.equal((await as(db, user(b), "select my_ambassador() m"))[0].m.reviewNote, "The ID photo is blurry");
      await apply(b, "22345678", "A223456789B", "0711000021");                                          // they can fix it and resubmit
    });
    it("with a second admin, the same person cannot both verify and authorize", async () => {
      admin2 = await mkUser(db, "admin2@x.ke", { app: { invited_role: "admin" } });
      const c = await ambassador("amb-four@x.ke", "0711000030");
      await apply(c, "32345678", "A323456789B", "0711000031");
      await as(db, user(admin), "select admin_verify_ambassador($1)", [c]);
      await rejects(as(db, user(admin), "select admin_authorize_ambassador($1)", [c]), /different admin/);
      await as(db, user(admin2), "select admin_authorize_ambassador($1)", [c]);
      assert.equal(await status(c), "active");
      await sql(db, "update profiles set role = 'client' where id = $1", [admin2]);                                    // later tests run with one admin, as you will at first
    });
  });

  describe("referrals", () => {
    it("a landlord who signs up with the code belongs to that ambassador, and a bad code is ignored", async () => {
      const l = await landlord("ref1@x.ke", "0722100001", "Wanjiku Kamau", code.toLowerCase());
      assert.equal((await one(db, "select ambassador_id a from referrals where landlord_id=$1", [l])).a, amb);
      const none = await landlord("ref-bad@x.ke", "0722100002", "No Code", "ZZZZZZZ");
      assert.equal((await sql(db, "select 1 from referrals where landlord_id=$1", [none])).length, 0);
      const early = await mkUser(db, "pending@x.ke", { meta: { requested_role: "ambassador", phone: "0711000040" } });   // not authorized yet
      assert.equal((await sql(db, "select 1 from ambassadors where ambassador_id=$1 and code is null", [early])).length, 1);
    });
    it("the ambassador sees masked names and each stage of the journey", async () => {
      const t = await landlord("ref-stage@x.ke", "0722100003", "Otieno Jabari", code);
      const rows = await as(db, user(amb), "select * from my_referrals()");
      const mine = rows.find((r) => r.masked_name === "Otieno J.");
      assert.ok(mine && mine.stage === "setting_up" && mine.plan_code === "pro");
      assert.ok(rows.every((r) => !/@|[0-9]{6}/.test(JSON.stringify(r))));                              // no emails or phone numbers
      assert.equal((await as(db, user(amb), "select my_ambassador() m"))[0].m.funnel.signedUp, 2);
      await sql(db, "delete from referrals where landlord_id=$1", [t]);
    });
    it("an ambassador cannot refer themselves, by phone or by ID, and it is flagged", async () => {
      await landlord("self-phone@x.ke", "0711000001", "Amina Otieno", code);                              // the ambassador's own phone
      const phoneFlag = await flags("self_referral");
      assert.equal(phoneFlag.length, 1);
      assert.deepEqual({ sev: phoneFlag[0].severity, subject: phoneFlag[0].subject_id }, { sev: "high", subject: amb });
      assert.equal((await sql(db, "select 1 from referrals r join profiles p on p.id = r.landlord_id where p.email='self-phone@x.ke'")).length, 0);
      const l = await landlord("self-id@x.ke", "0733000555", "Different Phone", code);                    // a new phone, but the ambassador's own ID
      await as(db, server, "select mark_contact_verified($1,'email')", [l]);
      const sid = (await as(db, user(l), "select submit_kyc('12345678','A777777777Z',$1,$2,$3) id", [`${l}/a`, `${l}/b`, `${l}/c`]))[0].id;
      await as(db, user(admin), "select review_kyc($1,true)", [sid]);
      const ref = await one(db, "select voided_at is not null as voided, void_reason from referrals where landlord_id=$1", [l]);
      assert.deepEqual(ref, { voided: true, void_reason: "Same ID or KRA PIN as the ambassador" });
      assert.equal((await flags("self_referral")).length, 2);
    });
  });

  describe("commission", () => {
    let l1, l2;
    it("nothing is earned during a free trial; the first cleared payment earns 6%", async () => {
      l1 = await landlord("com1@x.ke", "0722200001", "Mary Wambui", code);
      await pays(l1);
      await as(db, server, "select start_trial($1)", [l1]).catch(() => {});
      assert.equal((await sql(db, "select 1 from commission_entries where landlord_id=$1", [l1])).length, 0);
      await pay(l1, "COM-L1-1", 1299);
      const e = await one(db, "select base_kes, rate_bp, amount_kes, status from commission_entries where landlord_id=$1", [l1]);
      assert.deepEqual(e, { base_kes: 1299, rate_bp: 600, amount_kes: 78, status: "accrued" });        // round(1,299 * 6%) = 78
      await pay(l1, "COM-L1-1", 1299);                                                                // the same receipt again earns nothing more
      assert.equal((await sql(db, "select count(*)::int n from commission_entries where landlord_id=$1", [l1]))[0].n, 1);
    });
    it("the rate steps up with active clients: 7% from 20, 8% from 50, 10% from 100", async () => {
      const rates = (await sql(db, "select n, ambassador_rate_bp(n) bp from unnest(array[0,19,20,49,50,99,100,500]) n"));
      assert.deepEqual(rates.map((r) => r.bp), [600, 600, 700, 700, 800, 800, 1000, 1000]);
    });
    it("the rate is decided by clients who paid before the month began, so a late spike cannot raise it", async () => {
      const mk = async (i) => { const id = await landlord(`bulk${i}@x.ke`, `07223${String(i).padStart(5, "0")}`, `Bulk ${i}`, code); await pays(id); await pay(id, `BULK-${i}`, 1299); return id; };
      for (let i = 0; i < 21; i++) await mk(i);                                                       // 22 paying clients now, all in this month
      const last = (await sql(db, "select amount_kes, rate_bp from commission_entries order by created_at desc limit 1"))[0];
      assert.equal(last.rate_bp, 600);                                                                // none paid *before* this month, so still 6%
      // pretend those payments were made last month: next month they count, and the rate is 7%
      await db.exec("set session_replication_role = replica; update subscription_payments set paid_at = now() - interval '20 days'; set session_replication_role = origin;");   // the table is append-only, so step around its guard for this one test
      assert.equal((await sql(db, "select ambassador_active_clients($1, now()) n", [amb]))[0].n, 22);
      l2 = await landlord("com2@x.ke", "0722200002", "Peter Mwangi", code);
      await pays(l2); await pay(l2, "COM-L2-1", 1299);
      const e = await one(db, "select rate_bp from commission_entries where landlord_id=$1", [l2]);
      assert.equal(e.rate_bp, 700);
    });
    it("a suspended ambassador earns nothing new, and a landlord is never charged extra", async () => {
      const s = await ambassador("amb-sus@x.ke", "0711000050");
      await apply(s, "42345678", "A423456789B", "0711000051");
      const sc = await activate(s);
      const l = await landlord("sus-ref@x.ke", "0722200050", "Sam Otieno", sc);
      await as(db, user(admin), "select admin_suspend_ambassador($1,'Under investigation')", [s]);
      await pays(l); await pay(l, "SUS-1", 1299);
      assert.equal((await sql(db, "select 1 from commission_entries where landlord_id=$1", [l])).length, 0);
      assert.equal((await one(db, "select amount_kes a from subscription_payments where landlord_id=$1", [l])).a, 1299);
      await as(db, user(admin), "select admin_reinstate_ambassador($1)", [s]);
      assert.equal(await status(s), "active");
    });
  });

  describe("monthly statements and payouts", () => {
    const lastMonth = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); };
    let sid, total;
    it("statements cover finished months only, one per ambassador, and the totals match", async () => {
      await sql(db, "update commission_entries set month = $1::date", [lastMonth()]);                    // move everything into last month
      total = (await one(db, "select sum(amount_kes)::int t from commission_entries where ambassador_id=$1 and status='accrued'", [amb])).t;
      await rejects(as(db, user(admin), "select admin_prepare_statements(date_trunc('month', now())::date)"), /after the month has ended/);
      await rejects(as(db, user(admin), "select admin_prepare_statements('2026-01-15')"), /first day of a month/);
      await rejects(as(db, user(amb), "select admin_prepare_statements($1)", [lastMonth()]), /Not allowed/);
      assert.ok((await as(db, user(admin), "select admin_prepare_statements($1) n", [lastMonth()]))[0].n >= 1);
      const s = await one(db, "select id, amount_kes, entries from commission_statements where ambassador_id=$1", [amb]);
      sid = s.id; assert.equal(s.amount_kes, total);
      assert.equal((await as(db, user(admin), "select admin_prepare_statements($1) n", [lastMonth()]))[0].n, 0);   // running it again changes nothing
      assert.deepEqual((await as(db, user(amb), "select amount_kes, status from my_statements()")).map((r) => [r.amount_kes, r.status]), [[total, "prepared"]]);
    });
    it("approving is blocked while a changed payout number is on hold, and the change is flagged", async () => {
      await as(db, user(amb), "select set_ambassador_payout_phone('0799111222')");
      assert.equal((await flags("payout_number_changed")).length, 1);
      await rejects(as(db, user(admin), "select admin_approve_statement($1)", [sid]), /payout number changed recently/);
      await rejects(as(db, user(amb, "aal1"), "select set_ambassador_payout_phone('0799111333')"), /authenticator/);
      await sql(db, "update ambassadors set payout_hold_until = now() - interval '1 minute' where ambassador_id=$1", [amb]);     // 48 hours later
    });
    it("a payout number shared with another ambassador is flagged as high risk", async () => {
      const o = await ambassador("amb-dup@x.ke", "0711000060");
      await apply(o, "52345678", "A523456789B", "0799111222");                                           // the same payout number
      const f = await flags("shared_payout_number");
      assert.deepEqual({ sev: f[0].severity, subject: f[0].subject_id, other: f[0].related_id }, { sev: "high", subject: o, other: amb });
    });
    it("approve, then record the M-Pesa reference; the references are unique and the entries close", async () => {
      await rejects(as(db, user(admin), "select admin_mark_statement_paid($1,'MPESA12345')", [sid]), /Approve the statement first/);
      await as(db, user(admin), "select admin_approve_statement($1)", [sid]);
      assert.equal((await one(db, "select payout_phone p from commission_statements where id=$1", [sid])).p, "0799111222");
      await rejects(as(db, user(admin), "select admin_mark_statement_paid($1,'short')", [sid]), /full M-Pesa reference/);
      await as(db, user(admin), "select admin_mark_statement_paid($1,'qhx7k2m9ab')", [sid]);
      assert.equal((await one(db, "select status s from commission_statements where id=$1", [sid])).s, "paid");
      assert.equal((await sql(db, "select 1 from commission_entries where statement_id=$1 and status <> 'paid'", [sid])).length, 0);
      const m = (await as(db, user(amb), "select my_ambassador() m"))[0].m;
      assert.deepEqual({ paid: m.paidKes, accrued: m.accruedKes }, { paid: total, accrued: 0 });
      await rejects(as(db, user(admin), "select admin_void_statement($1,'oops, wrong one')", [sid]), /unpaid statement/);
    });
    it("a voided statement puts its commission back, and an unstatemented entry can be cancelled with a reason", async () => {
      const l = await landlord("later@x.ke", "0722300001", "Late Payer", code);
      await pays(l); await pay(l, "LATE-1", 1299);
      await sql(db, "update commission_entries set month = $1::date where landlord_id=$2", [lastMonth(), l]);
      await as(db, user(admin), "select admin_prepare_statements($1)", [lastMonth()]);
      const s2 = await one(db, "select id from commission_statements where ambassador_id=$1 and status='prepared'", [amb]);
      await as(db, user(admin), "select admin_void_statement($1,'Prepared by mistake')", [s2.id]);
      const e = await one(db, "select id, status from commission_entries where landlord_id=$1", [l]);
      assert.equal(e.status, "accrued");
      await rejects(as(db, user(admin), "select admin_cancel_commission($1,'x')", [e.id]), /short reason/);
      await as(db, user(admin), "select admin_cancel_commission($1,'Refunded in full')", [e.id]);
      assert.equal((await one(db, "select status s from commission_entries where id=$1", [e.id])).s, "cancelled");
    });
  });

  describe("what each person can see", () => {
    it("an ambassador sees only their own numbers; landlords and strangers see nothing", async () => {
      const other = await ambassador("amb-other@x.ke", "0711000070");
      const mine = await as(db, user(amb), "select count(*)::int n from commission_entries");
      assert.ok(mine[0].n > 0);
      assert.equal((await as(db, user(other), "select count(*)::int n from commission_entries"))[0].n, 0);
      assert.equal((await as(db, user(other), "select count(*)::int n from commission_statements"))[0].n, 0);
      await rejects(as(db, user(other), "select 1 from referrals"), /permission denied/);
      const l = await landlord("curious@x.ke", "0722400001", "Curious Landlord");
      await rejects(as(db, user(l), "select my_ambassador()"), /Not allowed/);
      assert.equal((await as(db, user(l), "select count(*)::int n from admin_ambassadors"))[0].n, 0);
      assert.ok((await as(db, user(admin), "select count(*)::int n from admin_ambassadors"))[0].n >= 3);
      await rejects(as(db, user(amb), "update ambassadors set status='active', code='HACKED1' where ambassador_id=$1", [other]), /permission denied/);
      await rejects(as(db, user(amb), "update commission_entries set amount_kes = 999999"), /permission denied/);
    });
    it("the nightly scan flags an ambassador whose referrals never add a house, and a payout number that belongs to a referral", async () => {
      const q = await ambassador("amb-idle@x.ke", "0711000080");
      await apply(q, "62345678", "A623456789B", "0711000081");
      const qc = await activate(q);
      for (let i = 0; i < 5; i++) await landlord(`idle${i}@x.ke`, `07225${String(i).padStart(5, "0")}`, `Idle ${i}`, qc);
      await sql(db, "update referrals set created_at = now() - interval '20 days' where ambassador_id=$1", [q]);
      const hit = await landlord("owner@x.ke", "0799888777", "Owner Phone", qc);
      await sql(db, "update ambassadors set payout_phone='0799888777' where ambassador_id=$1", [q]);
      const n = (await as(db, server, "select scan_risk_signals() n"))[0].n;
      assert.ok(n >= 2);
      assert.equal((await flags("idle_referrals")).filter((f) => f.subject_id === q).length, 1);
      const m = (await flags("payout_matches_referral")).find((f) => f.subject_id === q);
      assert.deepEqual({ sev: m.severity, related: m.related_id }, { sev: "high", related: hit });
      assert.equal((await as(db, server, "select scan_risk_signals() n"))[0].n, 0);                       // the same signals are not raised twice
      await rejects(as(db, user(admin), "select scan_risk_signals()"), /permission denied/);
    });
    it("five sign-ups in an hour raises a burst flag", async () => {
      const b = await ambassador("amb-burst@x.ke", "0711000090");
      await apply(b, "72345678", "A723456789B", "0711000091");
      const bc = await activate(b);
      for (let i = 0; i < 5; i++) await landlord(`burst${i}@x.ke`, `07226${String(i).padStart(5, "0")}`, `Burst ${i}`, bc);
      assert.equal((await flags("referral_burst")).filter((f) => f.subject_id === b).length, 1);
    });
  });
});
