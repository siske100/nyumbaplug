import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { freshDb, as, user, sql, buildWorld, mkUser, server } from "./helpers.mjs";

describe("admin Telegram alert outbox", () => {
  it("queues all configured admin attention events without copying sensitive details", async () => {
    const db = await freshDb();
    const world = await buildWorld(db);
    const ambassador = await mkUser(db, "ambassador-alert@x.ke", { meta: { requested_role: "ambassador" } });

    await sql(db,
      `insert into kyc_submissions(landlord_id, national_id, kra_pin, id_front_path, id_back_path, kra_path, attempt)
       values ($1, '12345678', 'A123456789B', $1::uuid::text || '/front.jpg', $1::uuid::text || '/back.jpg', $1::uuid::text || '/kra.jpg', 1)`, [world.la]);
    await sql(db, "insert into risk_flags(kind, severity, subject_kind, subject_id, detail) values ('test_alert', 'high', 'landlord', $1, '{\"private\":\"do not send\"}')", [world.la]);
    await as(db, user(world.la), "select submit_support_request('Private account details should never appear in Telegram')");
    await sql(db, "update ambassadors set submitted_at = now() where ambassador_id = $1", [ambassador]);
    await sql(db,
      "insert into manual_rent_payment_claims(tenancy_id, landlord_id, amount, transaction_message) values ($1, $2, 6500, 'Private M-Pesa transaction details')",
      [world.tA, world.la]);
    const [{ id: reviewPayout }] = await sql(db,
      "insert into payouts(landlord_id, amount, destination_kind, destination, needs_review) values ($1, 1000, 'mpesa_phone', '0711000001', true) returning id",
      [world.la]);
    await sql(db, "insert into payouts(landlord_id, amount, destination_kind, destination, status) values ($1, 1000, 'mpesa_phone', '0711000001', 'failed')", [world.lb]);
    await sql(db,
      "insert into commission_statements(ambassador_id, period_month, amount_kes, entries) values ($1, '2026-11-01', 100, 1)",
      [ambassador]);

    const alerts = await as(db, { role: "service_role" }, "select * from admin_telegram_claim(100)");
    assert.equal(alerts.length, 8);
    assert.deepEqual(new Set(alerts.map((alert) => alert.title)), new Set([
      "KYC documents submitted",
      "Risk flag raised",
      "New support message",
      "Ambassador application submitted",
      "Manual rent payment claim",
      "Payout needs review",
      "Payout failed",
      "Commission statements ready",
    ]));
    assert.ok(alerts.every((alert) => alert.href.startsWith("/admin")));
    assert.ok(!JSON.stringify(alerts).includes("Private"));
    assert.ok(alerts.some((alert) => alert.id && alert.title === "Payout needs review"));
    assert.ok(reviewPayout);
    const supportAlert = alerts.find((alert) => alert.title === "New support message");
    assert.ok(supportAlert);
    const context = await as(db, server,
      "select request_id, landlord_name, body from admin_telegram_support_context($1)", [supportAlert.entity_id]);
    assert.equal(context[0]?.body, "Private account details should never appear in Telegram");
    assert.ok(!JSON.stringify(alerts).includes(context[0]?.body));
    await as(db, server, "select admin_telegram_mark($1, true, null, -1001, 44)", [supportAlert.id]);
    const [{ request_id: supportRequestId }] = await as(db, server,
      "select request_id from support_messages where id=$1", [supportAlert.entity_id]);
    assert.deepEqual(await as(db, server,
      "select admin_telegram_support_for_reply(-1001, 44) request_id"), [{ request_id: supportRequestId }]);
    await assert.rejects(() => as(db, user(world.admin),
      "select * from admin_telegram_support_context($1)", [supportAlert.entity_id]), /permission denied/);
    await assert.rejects(() => as(db, user(world.admin), "select * from admin_telegram_outbox"), /permission denied/);
    await db.close();
  });
});
