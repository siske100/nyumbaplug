# Before real money and real people

Everything below needs a live account, so it could not be proved in the build environment. Do it once, in order.

## Added with plans, trial, ambassadors and direct payments
- [ ] Apply migrations 0057 to 0061 in order. Check `select * from plans;` shows only the Landlord plan at KES 1,299 for up to 60 houses, plus KES 25 per extra house.
- [ ] Keep `platform_collection` and `marketplace_payments` **off** (docs/DIRECT-PAYMENTS.md). Keep `AUTO_PAYOUTS` off.
- [ ] Run `supabase/cron.sql` again so the `risk-scan` and `commission-statements` jobs exist, and deploy the `cron` function.
- [ ] Back up the database including the private identity key (`app_secrets`). Without it, trial checks restart from zero.
- [ ] Sign up a test ambassador end to end: authenticator, application, verify, authorize, a referred landlord, a payment, a statement, approval, payment record.
- [ ] Open /admin/risk and /admin/ambassadors on a phone and a laptop.
- [ ] Have a lawyer review the ambassador agreement, and an accountant confirm VAT, eTIMS invoices and withholding tax.
- [ ] Encrypt national ID and KRA PIN columns (`kyc_submissions`, `ambassadors`) before launch. They are protected by access rules but stored as plain text.
- [ ] Turn on the bot check and edge protection: follow `docs/EDGE-SECURITY.md` (Cloudflare in front of the site, Turnstile keys, Supabase CAPTCHA, `supabase db push` for `0068_edge_guard.sql`, re-run `supabase/cron.sql`).
- [ ] **Your own email sender (SMTP).** Supabase's built-in sender allows only a few emails an hour, so sign-up codes and password-reset codes will fail under real traffic. Add Resend, Brevo or Postmark under Authentication > SMTP before launch.
- [ ] Paste `supabase/templates/recovery.html` into Authentication > Email Templates > Reset Password (the code and the link both come from `{{ .Token }}` and `{{ .ConfirmationURL }}`), and add `https://YOUR-SITE/reset-password` to the redirect URLs.
- [ ] Run the load test in `loadtest/k6-peak.js` against staging and read the result against the thresholds in `docs/EDGE-SECURITY.md`.
- [ ] Try forgot password end to end on a phone: request, code arrives, code accepted, new password, sign in, and check that another signed-in device is signed out.
- [ ] Try `/demo` on a phone.

## Must confirm with the providers
- [ ] **Reawap WhatsApp codes:** set `REAWAP_API_KEY` (secret), link the WhatsApp number in Reawap, and register a test landlord with your own number to confirm the code arrives. This is the only message sent outside the app.
- [ ] **Browser reminders:** configure `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` as function secrets, and the matching `VITE_WEB_PUSH_PUBLIC_KEY` in the website build. Test the dashboard inbox and an opted-in phone notification for both a landlord and a tenant; on iPhone, install the site to the Home Screen first.
- [ ] **Safaricom Daraja:** apply for live access to each landlord-owned Paybill integration. In the sandbox, test STK prompt, success callback, cancelled prompt, timeout, landlord-scoped C2B validation, and wrong amounts. The platform Paybill is only for HousePlug Kenya purchases.
- [ ] **Bank / aggregator settlement:** do not enable until the provider confirms in writing that the integration can collect for multiple independent landlords and settle each tenant payment directly to the correct landlord bank account.
- [ ] Confirm the **C2B register-URL** endpoint version and the **STK status check** behaviour against Safaricom's current documentation (`functions/_shared/daraja.ts`).
- [ ] Ask Safaricom to enable **external validation** on the Paybill, so wrong manual amounts are refused up front. Without it, wrong amounts are still held safely, not credited.
- [ ] Optional but recommended: set `DARAJA_ALLOWED_IPS`-style filtering at your host or firewall to Safaricom's published callback addresses. The app already refuses callbacks it cannot confirm with Safaricom.
- [ ] Landlords upload their own tenancy agreements for tenants. Have a lawyer review the agreement landlords use, the terms of use and a privacy notice. Register under the Kenya Data Protection Act.

## Must verify on a real Supabase stack
- [ ] Run `npm run test:db` against the real stack (`supabase start`) or a staging project.
- [ ] Sign-up email code, Google sign-in, authenticator setup for the admin, private document storage, signed links.
- [ ] Confirm uploaded ID files cannot be opened by anyone but the owner and an admin.
- [ ] Turn on **backups** and do one test restore. Turn on error monitoring.

## Security basics
- [ ] Production `APP_ORIGIN` set to your real address. `DARAJA_ENV=production`. `REAWAP_API_KEY` set.
- [ ] The web push public key is configured in the website build and matches the Supabase VAPID public key. Keep the VAPID private key only in Supabase secrets.
- [ ] Your own SMTP provider for emails.
- [ ] Back up `CODE_PEPPER` and `CREDENTIALS_KEY` somewhere safe.
- [ ] A second admin account with an authenticator, so you are not the only one who can approve landlords.
- [ ] Rotate every secret that was ever pasted into a chat or document.

## Known limits (by design, for now)
- Platform collection and automatic payouts are available (see docs/PAYMENTS.md). Before setting AUTO_PAYOUTS=true: confirm licensing with a lawyer, complete a sandbox payout on every rail (B2C, B2B Paybill, B2B Till, Jenga bank), register the payout and Jenga callback addresses, run platform-register-c2b once, and confirm Jenga bank codes.
- Current direct-rent support is one landlord-owned Daraja Paybill per landlord; Till and multiple simultaneous methods are not yet supported.
- Tenants sign in with email and password. Google is for landlords.
- A payment found by the status check (not the callback) carries a clearly marked `STKQ-` reference instead of the M-Pesa receipt number.
- Photos are stripped and shrunk in the browser. A modified browser could upload an unstripped photo.
- English only.


## Direct-to-landlord rent settlement cutover (2026-11-02)

> Historical. Migrations 0049 and 0050 later added platform collection with payouts and manual confirmation. Use docs/PAYMENTS.md for what is current. Items below that say "only" or "fails closed" describe the landlord's own-Daraja route.

- [ ] Schedule the `reconcile` and `payouts` jobs from `supabase/cron.sql` (paste the real CRON_SECRET first). Without `reconcile`, a prompt whose status check is not yet final stays unpaid.
- [ ] Reconnecting a landlord Paybill is safe: registering the same C2B addresses twice is now accepted.

- [ ] Apply migration `0030_direct_landlord_rent_only.sql` before deploying the matching Edge Functions and web app.
- [ ] Verify a landlord-owned Daraja Paybill can connect and is set to `own` automatically after credential verification.
- [ ] Verify a tenant prompt settles to that landlord's Paybill and the landlord-specific callback confirms it.
- [ ] Verify no tenant rent attempt can use the platform token/Paybill, including C2B validation and confirmation.
- [ ] Verify disconnected, failed, missing, or undecryptable landlord credentials fail closed.
- [ ] Verify old pending platform/bank rent attempts are failed and cannot be reconciled or credited.
- [ ] Verify subscriptions and SMS-credit purchases still use the platform Paybill.
- [ ] Do not enable bank, KCB Buni, Equity Jenga, PesaLink, Till, or any additional method until direct-to-landlord settlement is confirmed with the provider and live-tested.
- [ ] Current limitation: one landlord-owned Daraja Paybill is supported; multiple simultaneous payment methods are not implemented in this release.
