import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, anon, sql, rejects, buildWorld } from "./helpers.mjs";

describe("chat: one continuous conversation per tenancy", () => {
  let db, w;
  before(async () => { db = await freshDb(); w = await buildWorld(db); });

  it("a tenant and their landlord can talk, and each message is tagged with a topic", async () => {
    await as(db, user(w.ta), "select chat_send($1,'maintenance','The tap in the kitchen is leaking')", [w.tA]);
    await as(db, user(w.la), "select chat_send($1,'maintenance','Plumber comes tomorrow morning')", [w.tA]);
    await as(db, user(w.ta), "select chat_send($1,'complaint','Noise after midnight on floor 2')", [w.tA]);
    const rows = await as(db, user(w.ta), "select topic, sender_role from chat_messages where tenancy_id=$1 order by id", [w.tA]);
    assert.deepEqual(rows.map((r) => r.topic), ["maintenance", "maintenance", "complaint"]);
    assert.deepEqual(rows.map((r) => r.sender_role), ["tenant", "landlord", "tenant"]);
  });

  it("outsiders cannot read, send into or mark someone else's conversation", async () => {
    assert.equal((await as(db, user(w.tb), "select * from chat_messages where tenancy_id=$1", [w.tA])).length, 0);
    assert.equal((await as(db, user(w.lb), "select * from chat_messages where tenancy_id=$1", [w.tA])).length, 0);
    await rejects(as(db, user(w.tb), "select chat_send($1,'general','hi')", [w.tA]), /Conversation not found/);
    await rejects(as(db, user(w.lb), "select chat_mark_read($1)", [w.tA]), /Conversation not found/);
    await rejects(as(db, anon, "select chat_send($1,'general','hi')", [w.tA]), /permission denied/);
    await rejects(as(db, user(w.ta), "insert into chat_messages(tenancy_id,sender_id,sender_role,topic,body) values ($1,$2,'tenant','general','x')", [w.tA, w.ta]), /permission denied/);
  });

  it("only the landlord posts notices, and bad input is refused", async () => {
    await rejects(as(db, user(w.ta), "select chat_send($1,'notice','Everyone pay me')", [w.tA]), /Only your landlord/);
    await rejects(as(db, user(w.ta), "select chat_send($1,'gossip','x')", [w.tA]), /Choose where/);
    await rejects(as(db, user(w.ta), "select chat_send($1,'general','   ')", [w.tA]), /Write a message/);
  });

  it("a property-wide maintenance update lands in every running tenancy of that property only", async () => {
    const n = (await as(db, user(w.la), "select chat_post_notice($1,'Water off Saturday 9am to 1pm') as n", [w.hA]))[0].n;
    assert.equal(n, 1);
    const mine = await as(db, user(w.ta), "select topic, body, broadcast from chat_messages where tenancy_id=$1 and body='Water off Saturday 9am to 1pm'", [w.tA]);
    assert.deepEqual(mine, [{ topic: "maintenance", body: "Water off Saturday 9am to 1pm", broadcast: true }]);
    assert.equal((await as(db, user(w.tb), "select * from chat_messages where body='Water off Saturday 9am to 1pm'")).length, 0);
    await rejects(as(db, user(w.lb), "select chat_post_notice($1,'x')", [w.hA]), /Property not found/);
    await rejects(as(db, user(w.ta), "select chat_post_notice($1,'x')", [w.hA]), /Not allowed/);
  });

  it("maintenance and complaints have separate thread previews and read counts", async () => {
    const before = (await as(db, user(w.la), "select * from chat_threads()"))[0];
    assert.equal(before.tenancy_id, w.tA);
    assert.equal(before.unread, 2);               // the leak report and the noise complaint
    const maintenance = (await as(db, user(w.la), "select * from chat_threads('maintenance')"))[0];
    const complaint = (await as(db, user(w.la), "select * from chat_threads('complaint')"))[0];
    assert.equal(maintenance.unread, 1);
    assert.equal(maintenance.last_topic, "maintenance");
    assert.equal(complaint.unread, 1);
    assert.equal(complaint.last_topic, "complaint");
    await as(db, user(w.la), "select chat_mark_read($1,'maintenance')", [w.tA]);
    assert.equal((await as(db, user(w.la), "select * from chat_threads('maintenance')"))[0].unread, 0);
    assert.equal((await as(db, user(w.la), "select * from chat_threads('complaint')"))[0].unread, 1);
    assert.equal((await as(db, user(w.ta), "select * from chat_threads('maintenance')"))[0].unread, 2); // landlord's reply and property update
    assert.equal((await as(db, user(w.tb), "select * from chat_threads()")).length, 1);
  });

  it("the other side gets an in-app notification that opens the right page", async () => {
    const t = await sql(db, "select href from app_notifications where user_id=$1 and dedupe_key like 'chat:%' order by id", [w.la]);
    assert.deepEqual(t.map((r) => r.href).sort(), ["/landlord/complaints", "/landlord/maintenance"]);
    const l = await sql(db, "select href from app_notifications where user_id=$1 and dedupe_key like 'chat:%' order by id", [w.ta]);
    assert.deepEqual(l.map((r) => r.href).sort(), ["/tenant/maintenance", "/tenant/maintenance"]);
  });

  it("no text message is queued any more", async () => {
    await sql(db, "select notify_enqueue('payout_paid','0711000001','x',null,null,'k1')");
    assert.equal((await sql(db, "select count(*)::int as n from notification_outbox where dedupe_key='k1'"))[0].n, 0);
  });
});
