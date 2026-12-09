import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, anon, server, sql, rejects, buildWorld } from "./helpers.mjs";

describe("notifications: the text queue is closed to everyone but the server, and sends nothing", () => {
  let db, w, hBig, n = 0;
  before(async () => {
    db = await freshDb(); w = await buildWorld(db); await sql(db, "update landlord_plans set plan_code='pro'");
    await sql(db, "update profiles set phone='0711000001', full_name='Wanjiku Kamau' where id=$1", [w.la]);
    await sql(db, "insert into payout_destinations(landlord_id,kind,destination) values ($1,'mpesa_phone','0711000001')", [w.la]);
    await sql(db, "update payout_destinations set updated_at = now() - interval '2 days'");
    hBig = (await sql(db, `insert into houses(landlord_id,title,county_id,town_id,house_type,rent_amount,deposit_amount,total_units,vacant_units)
      values ($1,'Big',39,(select id from towns where name='Bungoma Town'),'Bedsitter',6500,6500,50,50) returning id`, [w.la]))[0].id;
  });
  const outbox = (kind) => sql(db, "select * from notification_outbox where kind=$1 order by created_at", [kind]);
  const tenancy = async () => {
    n++;
    const t = (await as(db, user(w.la), `insert into tenancies(landlord_id,house_id,unit_label,tenant_name,tenant_phone,emergency_name,emergency_phone,emergency_relationship,rent_amount,deposit_amount,due_day)
      values ($1,$2,'N${n}','Brian Otieno','07119${String(n).padStart(5, "0")}','Emma','07229${String(n).padStart(5, "0")}','mum',6500,6500,5) returning id`, [w.la, hBig]))[0].id;
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,10,6500)", [t, w.la]);
    return t;
  };

  it("nobody but the server can read or run the outbox", async () => {
    await rejects(as(db, user(w.la), "select * from notification_outbox"), /permission denied/);
    await rejects(as(db, anon, "select * from notification_outbox"), /permission denied/);
    for (const fn of ["outbox_claim(10)", "outbox_mark('" + crypto.randomUUID() + "','sent')", "notify_enqueue('payout_paid','0711000001','x',null,null,'k')", "sms_charge('" + w.la + "','visit_notice','0711000001','x',1,null)"]) {
      await rejects(as(db, user(w.la), `select * from ${fn}`), /permission denied/);
      await rejects(as(db, anon, `select * from ${fn}`), /permission denied/);
    }
  });
  it("management notices target one landlord or every landlord and cannot be sent by landlords", async () => {
    await rejects(as(db, user(w.la), "select admin_send_management_notice($1,'Service update','Please review the changes.')", [w.lb]), /Not allowed/);
    assert.equal((await as(db, user(w.admin), "select admin_send_management_notice($1,'Service update','Please review the changes.') sent", [w.la]))[0].sent, 1);
    assert.equal((await as(db, user(w.la), "select title from management_notices")).length, 1);
    assert.equal((await as(db, user(w.lb), "select title from management_notices")).length, 0);
    const [notification] = await as(db, user(w.la), "select title, href from app_notifications where user_id=$1 and dedupe_key like 'management-notice:%'", [w.la]);
    assert.equal(notification.title, "Service update");
    assert.equal(notification.href, "/landlord/updates");

    assert.equal((await as(db, user(w.admin), "select admin_send_management_notice(null,'Platform notice','Scheduled maintenance is coming.') sent"))[0].sent, 2);
    assert.equal((await as(db, user(w.la), "select title from management_notices")).length, 2);
    assert.equal((await as(db, user(w.lb), "select title from management_notices")).length, 1);
  });
  it("rent reminders create private inbox items for the landlord and signed-in tenant once per trigger", async () => {
    const t = await tenancy();
    await sql(db, "update tenancies set tenant_user_id=$1 where id=$2", [w.ta, t]);
    await sql(db, "insert into charges(tenancy_id,landlord_id,period_year,period_month,amount) values ($1,$2,2026,11,6500)", [t, w.la]);
    await sql(db, "insert into reminder_schedules(landlord_id,triggers) values ($1,array['2d'])", [w.la]);

    assert.equal((await as(db, server, "select create_due_rent_notifications('2026-11-03') n"))[0].n, 2);
    assert.equal((await as(db, server, "select create_due_rent_notifications('2026-11-03') n"))[0].n, 0);

    const landlordItems = await as(db, user(w.la), "select title, body, href from app_notifications where user_id=$1 and title='Rent reminder'", [w.la]);
    const tenantItems = await as(db, user(w.ta), "select title, body, href from app_notifications where user_id=$1 and title like 'Rent due%'", [w.ta]);
    assert.equal(landlordItems.length, 1);
    assert.match(landlordItems[0].body, /KES 13000 outstanding; rent is in 2 days/);
    assert.equal(landlordItems[0].href, "/landlord/accounting");
    assert.equal(tenantItems.length, 1);
    assert.match(tenantItems[0].title, /Rent due in 2 days/);
    assert.equal(tenantItems[0].href, "/tenant/payments");
    assert.equal((await as(db, user(w.tb), "select * from app_notifications")).length, 0);
    await rejects(as(db, user(w.ta), "insert into app_notifications(user_id,title,body,href,dedupe_key) values ($1,'x','y','/tenant','fake')", [w.ta]), /permission denied/);
    await rejects(as(db, user(w.ta), "select notifications_claim_push(10)"), /permission denied/);
  });

  it("a landlord can notify only their joined tenant when preparing a manual rent reminder", async () => {
    const t = await tenancy();
    await sql(db, "update tenancies set tenant_user_id=$1 where id=$2", [w.tb, t]);

    assert.equal((await as(db, user(w.la), "select send_tenant_rent_reminder($1) notified", [t]))[0].notified, true);
    const [item] = await as(db, user(w.tb), "select title, body, href, push_status from app_notifications where user_id=$1 and title='Rent payment reminder'", [w.tb]);
    assert.equal(item.title, "Rent payment reminder");
    assert.match(item.body, /KES 6500 is due on the 5/);
    assert.equal(item.href, "/tenant/payments");
    assert.equal(item.push_status, "pending");
    await rejects(as(db, user(w.lb), "select send_tenant_rent_reminder($1)", [t]), /Tenant not found/);
    await rejects(as(db, user(w.tb), "select send_tenant_rent_reminder($1)", [t]), /Not allowed/);
  });

  it("does not create an app notification for a tenant without an account", async () => {
    const t = await tenancy();
    const before = (await sql(db, "select count(*)::int n from app_notifications"))[0].n;
    assert.equal((await as(db, user(w.la), "select send_tenant_rent_reminder($1) notified", [t]))[0].notified, false);
    assert.equal((await sql(db, "select count(*)::int n from app_notifications"))[0].n, before);
  });

  it("phone push subscriptions are private and only queued for users who opted in", async () => {
    await sql(db, "update app_notifications set push_status='sent' where push_status='pending'");
    await as(db, user(w.ta), "select save_push_subscription('https://fcm.googleapis.com/fcm/send/test',repeat('a',87),repeat('b',22))");
    await as(db, server, "insert into app_notifications(user_id,title,body,href,dedupe_key) values ($1,'Test reminder','Rent due soon','/tenant','push-test')", [w.ta]);
    assert.equal((await as(db, user(w.ta), "select has_my_push_subscription('https://fcm.googleapis.com/fcm/send/test') ok"))[0].ok, true);
    assert.equal((await as(db, user(w.tb), "select has_my_push_subscription('https://fcm.googleapis.com/fcm/send/test') ok"))[0].ok, false);
    await rejects(as(db, user(w.ta), "select * from push_subscriptions"), /permission denied/);
    await rejects(as(db, anon, "select save_push_subscription('https://fcm.googleapis.com/fcm/send/test',repeat('a',87),repeat('b',22))"), /permission denied/);

    const batch = await as(db, server, "select * from notifications_claim_push(10)");
    assert.equal(batch.length, 1);
    assert.equal(batch[0].user_id, w.ta);
    assert.equal((await as(db, server, "select * from notifications_push_subscriptions(array[$1]::uuid[])", [w.ta])).length, 1);
    await as(db, server, "select notifications_mark_push($1,true)", [batch[0].id]);
    assert.equal((await as(db, server, "select * from notifications_claim_push(10)")).length, 0);
  });
});
