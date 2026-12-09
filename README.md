# HousePlug Kenya

HousePlug Kenya helps people find rental homes, book viewings, and manage properties across Kenya.

## Project

- `apps/web` — React + TypeScript website for public listings, landlords, tenants, and administrators.
- `packages/shared` — rules shared by the website and Supabase functions.
- `supabase` — database migrations, Edge Functions, scheduled jobs, and tests.
- `docs` — architecture, security, payment, and launch guidance.

## What is in it
- Public listings and viewing requests; landlord, tenant and admin dashboards.
- One landlord plan at KES 1,299/month for up to 60 houses, then KES 25 per extra house, with a 14-day free trial: [docs/PLANS-AND-TRIAL.md](./docs/PLANS-AND-TRIAL.md).
- Ambassadors with their own portal, tiered commission and monthly statements: [docs/AMBASSADORS.md](./docs/AMBASSADORS.md).
- Risk flags and an admin Risk page for suspicious activity.
- Direct tenant-to-landlord rent only until you are licensed to hold money: [docs/DIRECT-PAYMENTS.md](./docs/DIRECT-PAYMENTS.md).
- A safe, in-browser landlord demo at `/demo`: [docs/DEMO.md](./docs/DEMO.md).

The website uses Supabase for its backend, M-Pesa Daraja for supported payments, and Celcom for SMS.

## Run locally

```bash
npm install
npm run dev
npm test
npm run build
```

Configure `apps/web/.env` to connect to Supabase. Without backend settings, the app uses a limited development stand-in. See [supabase/README.md](./supabase/README.md) for backend setup, then [docs/LAUNCH-CHECKLIST.md](./docs/LAUNCH-CHECKLIST.md) before deployment.

## Install on mobile

On a supported browser, open the deployed HTTPS site and choose **Install app** or **Add to Home Screen**. The service worker caches the app shell and static assets for offline launch; account data and API requests are not cached and still require an internet connection.
