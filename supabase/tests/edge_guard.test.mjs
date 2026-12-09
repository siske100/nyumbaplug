import assert from "node:assert/strict";
import { test } from "node:test";
import { as, freshDb } from "./helpers.mjs";

const svc = { role: "service_role" };
const hit = async (db, ip, limit = 3, key = "k1") =>
  (await as(db, svc, "select guard_hit('visit', $1, $2, $3, 60) as r", [key, ip, limit]))[0].r;

test("edge guard", async (t) => {
  const db = await freshDb();

  await t.test("requests inside the limit are allowed, the next one is blocked with a wait time", async () => {
    for (let i = 0; i < 3; i++) assert.equal((await hit(db, "ip-a")).decision, "allow");
    const over = await hit(db, "ip-a");
    assert.equal(over.decision, "block");
    assert.ok(over.retry_after >= 1 && over.retry_after <= 60);
  });

  await t.test("other addresses are not affected by someone else's burst", async () => {
    assert.equal((await hit(db, "ip-b", 3, "k2")).decision, "allow");
  });

  await t.test("repeat offenders earn a challenge, then a temporary block", async () => {
    for (let i = 0; i < 3; i++) { await hit(db, "ip-c", 1, "k3"); await hit(db, "ip-c", 1, "k3"); }
    const score = (await as(db, svc, "select guard_score('ip-c') as s"))[0].s;
    assert.ok(score >= 6, `score was ${score}`);
    await as(db, svc, "select guard_strike('ip-c', 8)");
    const blocked = await hit(db, "ip-c", 100, "fresh-key");
    assert.equal(blocked.decision, "block");
    assert.ok(blocked.retry_after > 600);
  });

  await t.test("a moderate score asks for a bot check instead of blocking", async () => {
    await as(db, svc, "select guard_strike('ip-d', 6)");
    assert.equal((await hit(db, "ip-d", 10, "k4")).decision, "challenge");
  });

  await t.test("a score fades with time", async () => {
    await as(db, svc, "select guard_strike('ip-e', 6)");
    await as(db, svc, "update ip_reputation set updated_at = now() - interval '30 minutes' where ip_hash = 'ip-e'");
    assert.equal((await as(db, svc, "select guard_score('ip-e') as s"))[0].s, 3);
  });

  await t.test("browsers cannot read or call any of it", async () => {
    await assert.rejects(as(db, { role: "anon" }, "select * from ip_reputation"));
    await assert.rejects(as(db, { role: "authenticated", uid: "11111111-1111-1111-1111-111111111111" }, "select guard_hit('x','y','z',1,60)"));
  });

  await t.test("cleanup removes old counters", async () => {
    await as(db, svc, "update edge_limits set window_start = now() - interval '3 days'");
    const removed = (await as(db, svc, "select guard_cleanup() as n"))[0].n;
    assert.ok(removed >= 1);
  });
});
