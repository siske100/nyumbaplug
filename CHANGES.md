# December 2026: in-app chat, no outgoing SMS, new About page and footer

- **One chat per tenant.** Maintenance, Complaints and Notices (landlord and tenant) are three views of the same continuous conversation. Each page opens the chat with its own topic selected and tags what is sent there. A landlord can post a notice to one tenant or to everyone in a property. Migration `0071_in_app_chat.sql` creates `chat_messages`, copies the old complaints and notices into it, and the old tables are left untouched.
- **No SMS or WhatsApp messaging.** The landlord Messaging page, the admin SMS credit page and the `sms-broadcast` and `sms-delivery-report` functions are gone. The text outbox no longer queues anything. Rent and subscription reminders, payouts and chat arrive as in-app notifications.
- **Reawap for new-landlord codes only.** `phone-code-send` sends the one-time code as a WhatsApp message. Set the secret `REAWAP_API_KEY`.
- **Platform notices** from the admin moved to `/landlord/updates` (Platform updates).
- **About page** is a plain top-to-bottom flow with photo slots (`public/about/`, see `ABOUT_PHOTOS` in `pages/storyConfig.ts`). Nothing is pinned, so nothing overlaps.
- **Footer** is animated and lists call, WhatsApp and SMS on 0142719885 and the five social pages (`config/site.ts`).
- **Home page** shows 6 houses per page on every device, with compact cards and Previous / numbers / Next.
- Navigation and the pages above carry no icons.

# Phone-first workspaces, password reset, email code entry and edge protection

After unzipping run `npm install`, apply the new migration (`supabase db push`, adds `0068_edge_guard.sql`), then `npm run build`.
Then follow the new items in `docs/LAUNCH-CHECKLIST.md` (your own email sender, Turnstile keys, Cloudflare).

## Tenant, landlord, admin and ambassador pages on phones
- Pages are built phone-first and grow to tablet and desktop. Nothing scrolls sideways at 320px (checked on every page).
- Bottom tab bar on phones (Home, Pay or Houses, and so on, plus More). The top bar no longer crowds the page title; the theme switch moved into More.
- Each page leads with its main number. Related figures sit in one ruled strip (`components/dash/Figures.tsx`) instead of a row of boxes, and amounts no longer wrap.
- Tables turn into labelled rows on phones (`hp-rtable`). Long settings forms fold away. Donut charts on the overviews became simple meters.
- Rebuilt: tenant Dashboard and Payments, landlord Overview and Tenants, admin Overview, ambassador figures. Icon tiles are gone from the logged-in pages.
- Surfaces are flat and ruled instead of blurred glass: cheaper to paint on mid-range phones, calmer to read. The background glows are removed.
- Scroll reveal (once, only for blocks below the fold, respects reduced motion), hover feedback only on devices that can hover, press feedback on touch, and a back-to-top button on every page.
- An error boundary keeps one broken screen from blanking the app, and an offline notice appears when the connection drops.

## Forgot password
- `/forgot-password` and `/reset-password`: request, 6-digit code (or the link in the same email), new password, other devices signed out.
- The answer is the same whether or not the email has an account. Limits and failures show plain messages.
- New email template `supabase/templates/recovery.html` and matching `config.toml` entries.

## Email code entry (first-time landlords)
- `components/ui/OtpField.tsx`: six animated cells over one real input. Auto-submits on the sixth digit, shakes and clears on a wrong code, shows checking and accepted states, accepts paste, iPhone code suggestions and a paste-from-clipboard button.
- Used for landlord sign-up confirmation and for password reset.

## Bot control, abuse limits and failure handling
- Turnstile widget (invisible unless needed) on sign-in, sign-up, reset, invite join and viewing requests. Auth enforces it once enabled; our functions verify it too.
- Request guard for public and money-moving functions (`_shared/guard.ts`, migration `0068`): per-device and per-address limits, a fading reputation per address, and a bot check only when an address looks suspicious. It fails open, so it can never take the site down.
- Browser sends a device id so many phones on one carrier address are not locked out together.
- Retries: refusals (429, 428) are never retried, retries are spread out, and writes fail fast when offline instead of waiting silently.
- `docs/EDGE-SECURITY.md` has the Cloudflare rules, the Turnstile setup and what each layer does and does not cover. `loadtest/k6-peak.js` is the 1,000+ a minute check for staging.

## Copy
- Sign-in hero, sign-up hero and the public home hero were rewritten in plain language. Marketing slogans and icon rows were removed.

## Known limits
- The WAF and DDoS rules live in Cloudflare, not in this repo; the guide lists them. Cloudflare in front of the website does not see traffic to Supabase.
- Tenants are created with their email already marked confirmed, so a mistyped tenant email would receive that tenant's reset codes. Consider a one-time email check for tenants.
- The tenant Notices, Complaints and landlord Notices, Documents and Support pages kept their existing layout; they already fit on a phone.

---

# Dashboard redesign and fixes

After unzipping, run `npm install` (it adds `framer-motion`), apply the new migration (`supabase db push`, adds `0063_sms_recovery.sql`), then `npm run build`.

## Design system
- `apps/web/src/styles/dashboard.css`: one token layer (`--hp-*`) for light and dark glass. Older pages follow the theme because the Tailwind colour variables they use are re-pointed per theme.
- `lib/theme.tsx` + `components/dash/ThemeToggle.tsx`: light / match device / dark, remembered per browser, follows the system by default.
- `components/dash/`: `charts.tsx` (animated SVG area, bar, donut, ring, sparkline, meter; no chart library), `StatCard`, `Section`/`Hero`, `motion.tsx` (stagger, page transition, count-up).
- `AppShell`: glass sidebar with a sliding active pill, animated mobile drawer, theme toggle, animated notifications dropdown.
- Rebuilt pages: admin Overview, landlord Overview, ambassador Overview / Earnings / Referrals, tenant Dashboard. Every other page picks up the glass cards, controls, chips and theme automatically.

## Fixes
- Idle sign-out was 60 seconds; now 30 minutes (`VITE_IDLE_SIGNOUT_MINUTES`, 0 = off).
- `.px-1/.px-2/.px-3` CSS classes overrode Tailwind padding utilities and moved buttons with the cursor in hero panels; renamed to `.parallax-*`.
- All dashboard cards were forced square (`border-radius: 0 !important`); scoped to public pages only.
- Public header styles leaked onto the dashboard top bar; scoped.
- Removed ~100 dead/duplicate dashboard CSS rules from `index.css`.
- "NyumbaPlug" appeared in the tenant invite WhatsApp text, the tenant rent-reminder SMS and notices; now HousePlug.
- Demo banner overlapped the sticky top bar.
- Landlord nav was missing Plan and Help & support; admin Ambassadors and Notices shared one icon.
- Leftover wine/orange colours (Tenant profile buttons, Viewings button, checkbox accent).
- Tenant page showed "could not find your tenancy" for network errors; now shows the error. The paybill claim label text was run together.
- Charts used light-theme colours on dark surfaces.

## SMS (Celcom)
Needs only `CELCOM_API_KEY`, `CELCOM_PARTNER_ID`, `CELCOM_SHORTCODE` (supabase secrets). URL and provider default to Celcom.
- Missing settings now give a clear "SMS is not set up yet" message before anyone is charged, and cron jobs for payments/payouts are no longer affected.
- Celcom response parsing is tolerant of both documented shapes.
- Phone numbers accept 07…, +254… and 254… forms.
- Broadcast billing used `length / 160`; it now uses the same segment counter as the screen.
- Delivery reports accept Celcom's own field names and a `?token=` URL (Celcom cannot send custom headers).
- Messages stranded in "sending" by a crashed run are re-claimed after 15 minutes (migration 0063, with a test).

## Settings, Integrations, tenant method choice, story pages

- Landlord Settings (`/landlord/settings`): profile and business name, browser notifications, password (hidden for Google sign-ins), security (this device, recent account activity), delete account. The login email is never editable; a verified phone is locked. Migration `0070_account_settings.sql`, function `account-delete`.
- Integrations page rebuilt: Daraja, Manual M-Pesa and Paystack cards with status, Disconnect (`disconnect_payment_method`), payment overview and recent transactions. Partner logos in `components/brand/Logos.tsx` are stand-ins: replace with the official brand files.
- Tenant rent page: with Paystack the tenant picks M-Pesa or card (`paystack-init` accepts `channel`); Daraja stays an M-Pesa prompt; manual stays a pasted message.
- About, Privacy, Terms and the new Why we ask page (`/why-we-ask`) are scroll-told: CSS 3D houses, a sample-data dashboard tour, photo slots (`public/story/*.jpg`, see `pages/storyConfig.ts`).
- Known, unrelated: 6 DB tests (codes, direct_payments, features) already failed before these changes.
