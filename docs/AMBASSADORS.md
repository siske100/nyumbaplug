# Ambassador programme (migrations 0058 and 0059)

Ambassadors bring landlords onto the platform and earn a share of what those landlords pay for their plan.

## Life of an ambassador
1. **Sign up** at `/ambassadors/join` (email code, then an authenticator app is required).
2. **Apply** from their dashboard: national ID, KRA PIN, area, M-Pesa number in their own name, both sides of the ID, and the accepted agreement. Documents go to the private `kyc-documents` bucket, in their own folder.
3. **Admin verifies**, then **admin authorizes** (admin > Ambassadors). Authorization issues a 7-character code. With two or more admins, the same admin cannot do both steps. With one admin they can.
4. **Share** `/sign-up?ref=CODE`. A landlord who signs up with the code is attached to the ambassador once and never moves.
5. **Earn.** When the landlord's plan payment clears, a commission entry is created automatically.
6. **Statements.** On the 1st (cron `commission-statements`, or admin > Ambassadors > Prepare statements) all accrued commission for finished months becomes one statement per ambassador. An admin **approves** it, sends the M-Pesa payment, then **records the reference**. Nothing is paid by the system itself.

## Commission rules (all enforced in the database)
- Nothing on free trials. Only on cleared plan payments (`subscription_payments`), upgrades included.
- Rate by active paying clients at the start of the payment's month (a client is active if they paid in the previous 35 days): 6% under 20, 7% from 20, 8% from 50, 10% from 100.
- Rounded to the nearest shilling. No minimum payout.
- A suspended or ended ambassador earns nothing new. Commission already earned stays and can be cancelled only by an admin, with a reason, before it is on a statement.

## Safeguards
- Every ambassador call needs the authenticator code (aal2).
- Ambassadors see only their own numbers, masked landlord names (e.g. "Wanjiku K."), plan and stage. Never emails, phones, tenants or rent.
- A changed payout number is flagged, and payouts to it wait 48 hours.
- With two or more admins, nobody approves payouts to an ambassador they authorized.
- Every admin action is in the audit log. Statements and entries cannot be edited from the browser.

## Fraud signals (admin > Risk)
`self_referral` (same phone at sign-up, or same ID/KRA as the referred landlord, which also voids the referral), `referral_burst` (5 sign-ups in an hour), `idle_referrals` (5+ referrals older than 14 days that never add a house or pay), `payout_number_changed`, `shared_payout_number`, `payout_matches_referral`, `duplicate_identity`, `trial_reuse`, `payment_held` (rent that could not be matched, daily). The scan runs nightly (`risk-scan`).

## To do before launch
- Have a lawyer review the agreement text in `apps/web/src/pages/ambassador/agreement.ts`.
- Ask an accountant about withholding tax on commissions and whether plan prices include VAT. Commission is currently on the amount paid.
- Schedule the two new jobs from `supabase/cron.sql`.
