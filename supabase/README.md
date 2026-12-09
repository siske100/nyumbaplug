# Database and server functions

Project **hostel-new**, ref `gzhyorqbpvpoevaeiuvz`.

Apply migrations in filename order, then run `seed/seed.sql` once. Migrations `0018` and `0019` are historical. Tenant rent collected by the platform uses Paystack; the platform Paybill is not a rent-payment route. Automatic landlord payouts use Paystack Transfers and require a live Paystack key, an enabled payout destination, available Paystack balance, and `AUTO_PAYOUTS=true`. That switch applies to all supported destinations, not only bank accounts. Review pending migrations before applying them to a hosted project.

## Set up, in this order
1. **Link and apply the database**
   ```bash
   supabase login
   supabase link --project-ref gzhyorqbpvpoevaeiuvz
   supabase db push
   ```
   Then run `supabase/seed/seed.sql` in the SQL editor (47 counties and starter towns). Add more towns from the SQL editor or an admin tool as you need them.
2. **Auth** (Dashboard > Authentication)
   - Email provider: **Confirm email** on, minimum password length **10**.
   - Email template "Confirm signup": paste `supabase/templates/confirmation.html` (it shows the 6-digit code).
   - Google provider: client ID and secret from Google Cloud Console. In Google add `https://gzhyorqbpvpoevaeiuvz.supabase.co/auth/v1/callback` as an authorised redirect address.
   - URL Configuration: Site URL is your live address. Add `http://localhost:5173` while testing.
   - **Multi-factor:** make sure authenticator-app (TOTP) factors are enabled. Admin access needs one.
   - Built-in email is for testing only (a few emails an hour). Add your own SMTP before launch.
3. **Secrets for the server functions.** Never put these in the web app.
   ```bash
   supabase secrets set \
     CODE_PEPPER=$(openssl rand -hex 32) \
     CREDENTIALS_KEY=$(openssl rand -base64 32) \
     CRON_SECRET=$(openssl rand -hex 24) \
     APP_ORIGIN=http://localhost:5173 \
     DARAJA_ENV=sandbox \
     PLATFORM_DARAJA_CONSUMER_KEY=... PLATFORM_DARAJA_CONSUMER_SECRET=... \
     PLATFORM_DARAJA_SHORTCODE=... PLATFORM_DARAJA_PASSKEY=...
   ```
   Keep a safe copy of `CODE_PEPPER` and `CREDENTIALS_KEY`: losing the credentials key makes saved landlord Daraja details unreadable, and changing the pepper invalidates open invite links.
   For production Paystack, add `PAYSTACK_SECRET_KEY` directly in Dashboard > Edge Functions > Secrets. Use a live secret key; never put it in the web app, source control, or chat. Keep `PAYSTACK_LIVE=true` so the server refuses test keys. Paystack must have Transfers enabled and sufficient available balance for payouts. Bank payouts use Paystack's Kenyan bank list and `kepss` transfer route.
   `AUTO_PAYOUTS=true` enables automatic payouts to every supported saved destination (M-Pesa, Till, Paybill, and bank); it is not a bank-only switch. Confirm Paystack transfer settings, balance, and recipient details before enabling it. Transfers requiring an OTP are flagged for review rather than completed automatically.
   **New-landlord verification codes need only a Reawap key.** Codes are sent as WhatsApp messages through Reawap (https://reawap.com/docs). Link the WhatsApp number in Reawap, create an API key (it starts with `rw_live_`) and set it as an Edge Function secret. Nothing else is sent outside the app: reminders, payout news and chat are in-app notifications. For local development only, `OTP_PROVIDER=console` prints the code instead of sending it.
   ```bash
   supabase secrets set REAWAP_API_KEY=rw_live_...
   ```
   **Admin Telegram:** create a bot and a private admin-only chat (a private group may be used if every member is an authorized admin). Store `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_ADMIN_CHAT_ID` as Edge Function secrets; never add them to the website environment, source control, or chat. `TELEGRAM_CHAT_ID` remains a supported fallback for the existing alert sender. The webhook secret must be 1–256 characters using Telegram's allowed letters, digits, `_` or `-`. Alerts for support include the landlord's name, ticket ID, and message (shortened if needed), so keep this chat restricted. Other alerts contain generic summaries and admin links, not identity documents or payment details. The scheduled sender checks the durable outbox every minute and retries transient failures.
   ```bash
   supabase secrets set TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... TELEGRAM_ADMIN_CHAT_ID=...
   ```
   Deploy `telegram-webhook` and `telegram-link`, then register `https://gzhyorqbpvpoevaeiuvz.supabase.co/functions/v1/telegram-webhook` with the bot's `setWebhook` API and pass the same `TELEGRAM_WEBHOOK_SECRET` as Telegram's `secret_token`. Keep the bot token and webhook secret in your secret manager while registering the webhook; do not paste real values into source files or chat.
   Admins link their Telegram accounts from **Admin → Support** after completing the authenticator check. Generate a one-time code and send `/link CODE` to the bot in a private message; it expires after 10 minutes. `/start` and `/help` show the support commands. In the configured admin chat, `/support` lists open conversations, `/support TICKET-ID` shows recent history, `/reply TICKET-ID MESSAGE` replies in the existing support thread, and `/resolve` or `/reopen` updates its status. An admin can also reply directly to a support alert. Replies are saved to the same conversation and shown to the landlord in NyumbaPlug. Telegram update IDs are deduplicated and bot actions are audited against the linked admin account.
   For phone pop-up reminders, generate a VAPID key pair with `npx web-push generate-vapid-keys`. Set the returned `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and a contact `WEB_PUSH_SUBJECT` (for example `mailto:support@example.com`) as Supabase function secrets. Set the same generated public key (a base64url-encoded 65-byte uncompressed P-256 key, not the private key or a PEM value) as `VITE_WEB_PUSH_PUBLIC_KEY` in the website build environment. The public key is safe to expose; never put the private key in a `VITE_` variable. Users must enable notifications on their device. iPhone users must add the site to their Home Screen.
   Your Daraja app (developer.safaricom.co.ke) provides credentials for landlords who collect rent through their own Safaricom account. The platform Paybill is for platform revenue, not tenant rent. Start in the sandbox (`DARAJA_ENV=sandbox`); use `production` only after Safaricom approves the account.
4. **Deploy the functions**
   ```bash
   supabase functions deploy phone-code-send phone-code-verify email-verified-sync admin-send-reminder daraja-stk platform-pay \
     paystack-init paystack-verify paystack-banks paystack-webhook \
     daraja-stk-callback daraja-c2b-validate daraja-c2b-confirm payments-connect \
     telegram-webhook telegram-link visit-code-send visit-request \
     invite-create invite-lookup invite-accept cron
   ```
5. **Schedule the jobs:** run `supabase/cron.sql` once in the SQL editor, replacing `PASTE_CRON_SECRET` with the `CRON_SECRET` Edge Function secret. Re-run it after adding or changing scheduled tasks; it registers the admin Telegram alert sender to run every minute. The payout job runs every five minutes, queues eligible balances after the configured payment and destination safety holds, and dispatches automatically when `AUTO_PAYOUTS=true`. Old rent collected through the platform Paybill is not in Paystack's balance and remains for manual settlement.
6. **Web app:** copy `apps/web/.env.example` to `apps/web/.env`, paste the **anon** key (Project Settings > API), then `npm run dev`.

## Make yourself the admin
Sign up as a landlord normally (so your email is confirmed), then in the SQL editor:
```sql
update public.profiles set role = 'admin', landlord_state = null where email = 'you@example.com';
delete from public.sms_wallets where landlord_id = (select id from public.profiles where email = 'you@example.com');
delete from public.payment_accounts where landlord_id = (select id from public.profiles where email = 'you@example.com');
```
Sign in at `/sign-in`. The first time, you set up an authenticator app. After that every admin sign-in asks for a code, and the database refuses admin actions without it.

## Test it end to end (sandbox, free)
1. Sign up as a landlord and confirm the email code. Landlords add a phone number for M-Pesa prompts but do not verify it with an SMS code.
2. Upload an ID and KRA PIN. In `/admin`, approve it. The landlord's 14-day free trial starts and the account is active. (If the person already had a trial, they see "pay your first month" instead.)
3. Pay with the Daraja sandbox (the sandbox accepts a test phone number). Landlord becomes active.
4. Post a house with 3 photos. Open it on the public site. Request a viewing as a visitor (no phone code required), then contact the visitor and schedule it in `/admin`.
5. Add a tenant, send the invite, open the link, create the tenant login, confirm the phone, and test rent by the landlord's selected payment route.
6. Watch the ledger, the payment text, the reminders (run the `cron` function by hand with task `reminders`) and the admin pages.

## Tests
`npm test` runs 202 tests: 20 shared rules, 136 database tests (PGlite with a stand-in for Supabase's own parts), and 46 server-function tests (Deno). Database test files run one at a time to keep PGlite within memory limits. Before launch, run the database checks once on a real Supabase stack as well.

## Rules for every new migration
1. New table: enable row-level security and grant only the columns a browser needs.
2. New function: `revoke all ... from public, anon, authenticated`, then grant to exactly who needs it. A test fails if one becomes callable by accident.
3. Anything `security definer` must set `search_path` and check who is calling.
4. Money tables are append-only. Fix mistakes with a reversal, never an edit.
