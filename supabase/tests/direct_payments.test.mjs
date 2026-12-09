import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, server, sql, rejects, buildWorld } from "./helpers.mjs";

const one = async (db, text, params) => (await sql(db, text, params))[0];

describe("direct payments only, until the platform is licensed to hold money", () => {
  let db, w;
  before(async () => { db = await freshDb({ directOnly: true }); w = await buildWorld(db); });

  it("ships with platform collection and marketplace payments switched off", async () => {
    const s = Object.fromEntries((await sql(db, "select key, value from platform_settings where key in ('platform_collection','marketplace_payments')")).map((r) => [r.key, r.value]));
    assert.deepEqual(s, { platform_collection: "off", marketplace_payments: "off" });
  });
  it("a new landlord starts on a direct route (manual confirmation), not on platform collection", async () => {
    assert.equal((await one(db, "select mode::text m from payment_accounts where landlord_id=$1", [w.la])).m, "bank_paybill");
  });
  it("nobody can move onto platform collection while it is off", async () => {
    await as(db, user(w.la), "select save_payout_destination('mpesa_phone','0711000001')").catch(() => {});
    await rejects(as(db, user(w.la), "select set_payment_mode('platform')"), /switched off/);
    await rejects(sql(db, "update payment_accounts set mode='platform' where landlord_id=$1", [w.la]), /switched off/);
    assert.equal((await as(db, server, "select platform_collection_ready($1) r", [w.la]))[0].r, false);
  });
  it("viewing fees and marketer activation cannot be started", async () => {
    for (const purpose of ["marketer_activation", "viewing_fee"])
      await rejects(as(db, server, "select start_platform_attempt($1,$2,699,'0712345678','co','m')", [w.la, purpose]), /Marketplace payments are switched off|Not allowed|Verify|already|Choose/);
    // the subscription, which is the platform's own money, still works
    const q = (await as(db, user(w.la), "select my_subscription_quote() q"))[0].q;
    await as(db, server, "select start_platform_attempt($1,'subscription',$2,'0712345678','co-sub','m-sub')", [w.la, q.amount]);
  });
  it("only an admin can change the switches, and only to on or off", async () => {
    await rejects(as(db, user(w.la), "select admin_set_platform_setting('platform_collection','on')"), /Not allowed|permission denied/);
    await rejects(as(db, user(w.admin), "select admin_set_platform_setting('platform_collection','maybe')"), /on or off/);
    await as(db, user(w.admin), "select admin_set_platform_setting('platform_collection','on')");
    await as(db, user(w.la), "select set_payment_mode('platform')").catch((e) => { throw e; });
    assert.equal((await as(db, server, "select platform_collection_ready($1) r", [w.la]))[0].r, true);
    await as(db, user(w.admin), "select admin_set_platform_setting('platform_collection','off')");
    assert.equal((await as(db, server, "select platform_collection_ready($1) r", [w.la]))[0].r, false);   // switching it off stops it everywhere at once
    assert.ok((await sql(db, "select 1 from audit_log where action='platform_setting_changed' and detail->>'key'='platform_collection'")).length >= 2);
  });
});
