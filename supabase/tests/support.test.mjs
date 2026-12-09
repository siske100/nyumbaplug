import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, anon, sql, rejects, buildWorld } from "./helpers.mjs";

describe("platform support requests", () => {
  let db, world;
  before(async () => { db = await freshDb(); world = await buildWorld(db); });

  it("landlords can submit a plain issue and see only their own requests", async () => {
    await rejects(as(db, user(world.la), "select submit_support_request('too short')"), /10 to 5000 characters/);
    await as(db, user(world.la), "select submit_support_request('The payment page is not loading for me')");
    const mine = await as(db, user(world.la), "select message, status from support_requests");
    assert.deepEqual(mine, [{ message: "The payment page is not loading for me", status: "open" }]);
    assert.deepEqual(await as(db, user(world.lb), "select id from support_requests"), []);
    await rejects(as(db, anon, "select id from support_requests"), /permission denied/);
    await rejects(as(db, user(world.la),
      "insert into support_requests(user_id, message) values ($1, 'A user cannot insert support requests directly')", [world.ta]), /permission denied/);
  });

  it("only admins can review submitted issues and change their status", async () => {
    await as(db, user(world.la), "select submit_support_request('I cannot upload a property photo')");
    const rows = await as(db, user(world.admin), "select id, full_name, role, message, status from admin_support_requests()");
    const request = rows.find((row) => row.message === "I cannot upload a property photo");
    assert.deepEqual(request, {
      id: request.id, full_name: "Account", role: "landlord",
      message: "I cannot upload a property photo", status: "open",
    });
    await rejects(as(db, user(world.la), "select * from admin_support_requests()"), /Not allowed/);
    await rejects(as(db, user(world.la), "select admin_update_support_request($1,'resolved')", [request.id]), /Not allowed/);
    await as(db, user(world.admin), "select admin_update_support_request($1,'resolved')", [request.id]);
    assert.deepEqual(await as(db, user(world.la), "select status from support_requests where id=$1", [request.id]), [{ status: "resolved" }]);
    await rejects(as(db, user(world.admin), "select admin_update_support_request($1,'invalid')", [request.id]), /Invalid support request status/);
  });

  it("keeps a multi-message thread private to its landlord and reopens resolved requests on landlord replies", async () => {
    const [{ id }] = await as(db, user(world.la),
      "select submit_support_request('The payment page is not loading for me') id");
    await as(db, user(world.admin), "select admin_reply_support_request($1, 'Please try again now')", [id]);

    await as(db, user(world.la), "select admin_update_support_request($1, 'resolved')", [id]).then(
      () => assert.fail("landlords cannot change support status"),
      (error) => assert.match(error.message, /Not allowed/),
    );
    await as(db, user(world.admin), "select admin_update_support_request($1, 'resolved')", [id]);
    await as(db, user(world.la), "select submit_support_message($1, 'It is still not working')", [id]);

    const status = await as(db, user(world.la), "select status from support_requests where id=$1", [id]);
    assert.deepEqual(status, [{ status: "open" }]);
    const thread = await as(db, user(world.la),
      "select author_role, body from support_request_messages($1) order by created_at", [id]);
    assert.deepEqual(thread.map((row) => [row.author_role, row.body]), [
      ["landlord", "The payment page is not loading for me"],
      ["admin", "Please try again now"],
      ["landlord", "It is still not working"],
    ]);
    assert.deepEqual(await as(db, user(world.lb), "select * from support_request_messages($1)", [id]), []);
    assert.deepEqual(await as(db, user(world.la),
      "select title, href from app_notifications where user_id=$1 and dedupe_key like 'support-reply:%'", [world.la]),
    [{ title: "Support team replied", href: "/landlord/support" }]);
  });

  it("does not send support alerts for messages without the landlord as author", async () => {
    const [{ id }] = await as(db, user(world.la),
      "select submit_support_request('Please check my subscription status') id");
    const before = (await sql(db,
      "select count(*)::int count from admin_telegram_outbox where event_type = 'support_request'"))[0].count;
    await sql(db,
      "insert into support_messages(request_id, author_id, body) values ($1, null, 'Message without a verified author')", [id]);
    const after = (await sql(db,
      "select count(*)::int count from admin_telegram_outbox where event_type = 'support_request'"))[0].count;
    assert.equal(after, before);
  });

  it("lets a linked Telegram admin reply to the matching support request once", async () => {
    const [{ id }] = await as(db, user(world.la),
      "select submit_support_request('Please check my subscription status') id");
    await as(db, { role: "service_role" },
      "select admin_telegram_issue_link_token($1, $2)", [world.admin, "a".repeat(64)]);
    await as(db, { role: "service_role" },
      "select admin_telegram_claim_link(7001, $1)", ["a".repeat(64)]);
    assert.deepEqual(await as(db, { role: "service_role" },
      "select admin_telegram_authorized(7001) authorized"), [{ authorized: true }]);

    await as(db, { role: "service_role" },
      "select admin_telegram_support_reply(7001, $1, 'I have checked this for you', 9001)", [id]);
    await as(db, { role: "service_role" },
      "select admin_telegram_support_reply(7001, $1, 'I have checked this for you', 9001)", [id]);
    const thread = await as(db, user(world.la),
      "select body, source, telegram_update_id from support_messages where request_id=$1 order by created_at", [id]);
    assert.deepEqual(thread.map((row) => row.source), ["website", "telegram"]);
    assert.equal(String(thread[1]?.telegram_update_id), "9001");
    assert.equal(thread[1]?.body, "I have checked this for you");
    assert.equal(await as(db, user(world.la),
      "select count(*)::int count from app_notifications where user_id=$1 and dedupe_key like 'support-reply:%'", [world.la])
      .then((rows) => rows[0]?.count), 2);
    await rejects(as(db, user(world.la),
      "select admin_telegram_support_reply(7001, $1, 'not allowed', 9002)", [id]), /permission denied/);
  });

  it("tenants raise concerns through landlord complaints, not platform support", async () => {
    await rejects(as(db, user(world.ta),
      "select submit_support_request('The payment page is not loading for me')"), /raise concerns to their landlord/);
    const [{ id }] = await as(db, user(world.ta),
      "insert into complaints(tenancy_id, category, title) values ($1, 'Other', 'Repair needed') returning id", [world.tA]);
    await as(db, user(world.ta),
      "insert into complaint_messages(complaint_id, author_id, body) values ($1, $2, 'The kitchen tap is leaking')", [id, world.ta]);
    assert.deepEqual(await as(db, user(world.la),
      "select c.title, m.body from complaints c join complaint_messages m on m.complaint_id = c.id where c.id = $1", [id]),
    [{ title: "Repair needed", body: "The kitchen tap is leaking" }]);
    assert.deepEqual(await as(db, user(world.admin), "select id from complaints where id = $1", [id]), []);
  });
});
