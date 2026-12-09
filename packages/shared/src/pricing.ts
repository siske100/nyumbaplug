// Plans and prices. The database table `plans` and the function plan_price are the source of truth;
// this mirrors them for display and a test keeps the two in step.
// A "house" in a limit is a rentable unit. The single landlord plan charges for each unit above its limit.
export type PlanCode = "pro";
export interface Plan { code: PlanCode; name: string; price: number; houseLimit: number; extraHousePrice: number | null }

export const PLANS: readonly Plan[] = [
  { code: "pro", name: "Landlord", price: 1299, houseLimit: 60, extraHousePrice: 25 },
];
export const TRIAL_DAYS = 14;
export const DEFAULT_PLAN: PlanCode = "pro";

export const isPlanCode = (v: unknown): v is PlanCode => PLANS.some((p) => p.code === v);
export const planByCode = (code: PlanCode): Plan => PLANS.find((p) => p.code === code) as Plan;

/** Monthly price for the single plan at a number of houses. */
export function planPrice(code: PlanCode, units: number): number {
  const p = planByCode(code);
  return p.price + (p.extraHousePrice === null ? 0 : Math.max(0, units - p.houseLimit) * p.extraHousePrice);
}

/** The plan permits any number of houses and charges for units above its included limit. */
export const planFits = (code: PlanCode, units: number): boolean => {
  const p = planByCode(code);
  return p.extraHousePrice !== null || units <= p.houseLimit;
};

/** The only landlord plan. */
export function cheapestPlanFor(units: number): Plan {
  const fits = PLANS.filter((p) => planFits(p.code, units)).sort((a, b) => planPrice(a.code, units) - planPrice(b.code, units));
  return fits[0] ?? planByCode("pro");
}

/** "Landlord, 65 houses: 1,299 + 5 × 25 = 1,424" */
export function priceFormula(code: PlanCode, units: number): string {
  const p = planByCode(code);
  const n = (v: number) => v.toLocaleString("en-KE");
  const noun = units === 1 ? "house" : "houses";
  const extra = p.extraHousePrice === null ? 0 : Math.max(0, units - p.houseLimit);
  return extra > 0
    ? `${p.name}, ${units} ${noun}: ${n(p.price)} + ${extra} × ${p.extraHousePrice} = ${n(planPrice(code, units))}`
    : `${p.name}, ${units} ${noun} (up to ${p.houseLimit}): ${n(p.price)}`;
}
