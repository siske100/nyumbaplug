import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { freshDb } from "../../../supabase/tests/helpers.mjs";
import { PLANS, planPrice, planFits, cheapestPlanFor, priceFormula } from "../src/pricing.ts";

describe("pricing", () => {
  it("matches the single landlord plan", () => {
    assert.deepEqual(PLANS.map((p) => [p.code, p.price, p.houseLimit, p.extraHousePrice]),
      [["pro", 1299, 60, 25]]);
  });
  it("charges KES 1,299 up to 60 houses, then KES 25 per extra house", () => {
    assert.equal(planPrice("pro", 60), 1299); assert.equal(planPrice("pro", 61), 1324); assert.equal(planPrice("pro", 100), 2299);
  });
  it("allows extra houses and calculates the additional charge", () => {
    assert.equal(planFits("pro", 60), true); assert.equal(planFits("pro", 61), true);
    assert.equal(planFits("pro", 500), true);
  });
  it("returns the only plan regardless of house count", () => {
    assert.equal(cheapestPlanFor(0).code, "pro"); assert.equal(cheapestPlanFor(500).code, "pro");
  });
  it("explains the sum in words", () => {
    assert.equal(priceFormula("pro", 65), "Landlord, 65 houses: 1,299 + 5 × 25 = 1,424");
    assert.equal(priceFormula("pro", 8), "Landlord, 8 houses (up to 60): 1,299");
  });
  it("the screen and the database always agree", async () => {
    const db = await freshDb();
    const rows = (await db.query("select code, name, price_kes, house_limit, extra_house_price from plans order by sort")).rows;
    assert.deepEqual(rows.map((r) => [r.code, r.name, r.price_kes, r.house_limit, r.extra_house_price]), PLANS.map((p) => [p.code, p.name, p.price, p.houseLimit, p.extraHousePrice]));
    for (const p of PLANS) for (const u of [0, 1, 15, 16, 40, 41, 60, 61, 99, 250]) {
      const [{ v }] = (await db.query("select plan_price($1, $2) v", [p.code, u])).rows;
      assert.equal(v, planPrice(p.code, u), `${p.code} at ${u}`);
    }
  });
});
