# Plans, free trial, and risk flags (migration 0057)

## Plans
A "house" in a limit means a rentable unit (`houses.total_units`).

| Plan | Price (KES / month) | Included houses | Extra houses |
|---|---|---|---|
| Landlord | 1,299 | up to 60 | KES 25 each, billed on the highest count held in the month |

- The single price lives in the `plans` table and `packages/shared/src/pricing.ts`. A test keeps the two identical. Change both in the same commit, through a migration.
- The plan has no house cap; each house beyond 60 costs KES 25 per month.
- Landlords do not choose a plan at sign-up or later. Every landlord account uses the same plan.
- The amount due is always decided by the database (`subscription_quote`). The pay button only sends what the database quoted.

## Free trial (14 days)
- Starts automatically when an admin approves a landlord's documents. The account becomes active with `subscriptions.is_trial = true`.
- Paying during the trial starts the paid month when the trial ends, so no trial days are lost.
- When it ends, the normal expiry job locks the account like any other lapsed subscription.
- One trial per person. The national ID, KRA PIN and phone number are stored only as keyed hashes in `trial_claims`, which survive account deletion on purpose. The key is generated inside the database (`app_secrets`, readable by nobody), so keep database backups and do not recreate the database without restoring it.
- A repeat attempt gets no trial, must pay to begin, and raises a `trial_reuse` flag.

## One landlord account per person
- When documents are submitted with an ID or KRA PIN already used by another landlord, a `duplicate_identity` (high) flag is raised.
- `review_kyc` refuses to approve it, with a message pointing the admin to the Risk page.

## Risk flags (admin > Risk)
- Raised by the server through `raise_risk_flag`. Browsers cannot raise them.
- An admin can monitor, suspend (landlords only), dismiss or reopen, always with a written reason. Every step is kept in `risk_flag_actions` and the audit log. Flags and actions cannot be edited or deleted.
- Flag kinds today: `trial_reuse`, `duplicate_identity`. The ambassador step adds self-referral, signup bursts and payout-number changes.

## Operating notes
- Existing landlords are moved to the single plan by migration 0061. Their next renewal is calculated using the single-plan price and their highest house count in the billing period.
- Expired accounts are still locked as before (no read-only grace period yet).
- Tests: `npm run test:shared`, `npm run test:db`, `npm run test:e2e`. The Deno function tests were not changed.
