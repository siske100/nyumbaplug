# Edge security, bot control and traffic handling

This is the setup for protecting HousePlug Kenya from bots, floods and abusive traffic, and for keeping it
fast when more than a thousand landlords and tenants use it in a minute. It has three layers. Each layer is
described with what it covers and what it does not, so nobody assumes more protection than exists.

| Layer | Where it lives | Protects | Set up by |
|---|---|---|---|
| 1. Cloudflare in front of the website | Cloudflare dashboard | The web pages and scripts: floods, scrapers, known attack patterns | You (steps below) |
| 2. Cloudflare Turnstile | Browser plus Supabase Auth plus our functions | Sign-up, sign-in, password reset, invite joins, viewing requests | Keys and two settings (below) |
| 3. The request guard in our functions | `supabase/functions/_shared/guard.ts` and migration `0068` | Public and money-moving functions: per-device and per-address limits, address reputation, adaptive bot checks | Already in the code; deploy the migration |

**What Cloudflare in front of the site does not cover.** The browser talks to Supabase (`*.supabase.co`) for data,
sign-in and functions. That traffic does not pass through your Cloudflare zone, so your WAF rules cannot see it.
Supabase runs its own protection in front of that endpoint, and layers 2 and 3 are what we add on top. If you later
need your own WAF in front of the API, put a Cloudflare Worker in front of it as a reverse proxy on a subdomain.
That is a separate piece of work and is not assumed anywhere in this repo.

## 1. Cloudflare for the website

1. Add the domain to Cloudflare and switch the website's DNS record to proxied (orange cloud).
2. **SSL/TLS**: Full (strict), minimum TLS 1.2, Always Use HTTPS on. HSTS is already sent by `apps/web/public/_headers`.
3. **Security > WAF > Managed rules**: deploy the Cloudflare Managed Ruleset and the OWASP Core Ruleset.
4. **Security > Bots**: turn on Bot Fight Mode (Free plan) or Super Bot Fight Mode (Pro and above). Set "Definitely automated" to Managed Challenge. Keep "Verified bots" allowed so search engines still work.
5. **DDoS protection** is on by default. Leave sensitivity at the default and only tighten it during an attack.
6. **Custom rules** (Security > WAF > Custom rules), in this order:

   | # | Name | Expression | Action |
   |---|---|---|---|
   | 1 | Block odd methods | `http.request.method in {"TRACE" "TRACK" "CONNECT"}` | Block |
   | 2 | Challenge account pages from outside Kenya | `ip.src.country ne "KE" and http.request.uri.path in {"/sign-in" "/sign-up" "/forgot-password" "/reset-password" "/ambassadors/join"}` | Managed Challenge |
   | 3 | Challenge scanners | `http.request.uri.path contains "/.env" or http.request.uri.path contains "/wp-admin" or http.request.uri.path contains "/phpmyadmin" or http.request.uri.path contains ".git/"` | Block |
   | 4 | Challenge empty clients | `http.user_agent eq ""` | Managed Challenge |

   Rule 2 uses a challenge, not a block, because Kenyan landlords and tenants abroad are real users.
7. **Rate limiting rule** (Security > WAF > Rate limiting rules): the website is static, so this only stops floods and scrapers.
   Match all requests, count per IP, 300 requests per 10 seconds, action Managed Challenge, duration 10 minutes.
8. **Under Attack Mode** is the emergency switch (Security > Settings). Turn it on during a flood and off afterwards.
9. Caching is already correct: `/assets/*` is immutable for a year and the HTML is not cached.

## 2. Turnstile (the bot check)

1. Cloudflare dashboard > Turnstile > Add widget. Hostnames: your site. Mode: Managed.
2. Put the **site key** in the web build as `VITE_TURNSTILE_SITE_KEY`. The widget stays invisible unless Cloudflare wants more proof from a visitor.
3. Put the **secret key** in two places:
   - Supabase dashboard > Authentication > Attack Protection > Enable CAPTCHA, provider Turnstile. This makes Auth enforce it on sign-up, sign-in and password reset. In `config.toml` set `[auth.captcha] enabled = true` for local work.
   - `supabase secrets set TURNSTILE_SECRET_KEY=...` so our functions can verify it.
4. The CSP in `apps/web/public/_headers` already allows `challenges.cloudflare.com`.

Without a site key the widget renders nothing and the app works as before, so local development is unaffected.

## 3. The request guard

Deploy migration `0068_edge_guard.sql` and set `CODE_PEPPER` (already required). Schedule the hourly cleanup by running
`supabase/cron.sql` again (it now includes `guard-cleanup`).

How it decides, for each guarded function (the list and the numbers are in `ROUTE_RULES` in `guard.ts`):

* **Device first.** The browser sends a random id kept on the phone. One device gets a tight limit, for example 6 viewing requests in 10 minutes. This matters in Kenya, where many phones share one mobile-network address.
* **Address second.** The address gets a much looser limit, so a whole estate on one carrier address is not locked out because of one noisy phone. A client that sends no device id (a script) is held to the tight limit per address.
* **Reputation.** Going over a limit adds points to that address. Points fade by one every ten minutes. At 6 points the address is asked for the Turnstile check on its next request. At 12 points it is blocked for 15 minutes. A failed check adds points too.
* **Always-on checks** for the routes that send SMS or create accounts (viewing code, invite join), because those cost money when abused. These apply once the Turnstile secret is set.
* **The guard never takes the site down.** If the guard's database call fails, or Cloudflare cannot be reached, requests go through and the fault is logged.
* Browsers get plain messages: "Please wait 40 seconds and try again" for limits, and "Please complete the quick check" when a check is needed.

Provider callbacks (Daraja, Paystack, Jenga, Celcom, Telegram) are deliberately not guarded. They are verified by
secret or signature, and a challenge or limit would make a real payment fail. Never put Turnstile or rate limits on them.

## 4. Handling a thousand-plus users a minute

A thousand requests a minute is about 17 a second. The database layer handles that comfortably. What usually fails first
is outside our code, so check these before a launch or a busy rent week:

* **Email sending.** Supabase's built-in email sender allows only a handful of emails an hour. Add your own SMTP provider (Resend, Brevo, Postmark) under Authentication > SMTP, then raise `[auth.rate_limit] email_sent`. Without this, sign-up codes and password-reset codes stop arriving under load.
* **Auth limits.** `sign_in_sign_ups` and `token_verifications` in `config.toml` are per IP address per hour. Many phones share a carrier address, so keep these generous (they are set to 120).
* **Supabase compute size.** The free and small sizes are fine for a pilot. For rent day (the 1st to the 5th) move to at least Medium and check connection pooling.
* **Safaricom Daraja.** STK pushes are throttled per shortcode by Safaricom. A burst of tenants paying at once is limited there, not here. Our guard allows 6 prompts a minute per tenant so a double tap cannot create two prompts, and the database already reserves a pending payment against the balance.
* **Celcom SMS** sending speed and your credit balance.

Run the load test against a staging project, never production:

```
k6 run -e SUPABASE_URL=https://STAGING.supabase.co -e ANON_KEY=... -e TEST_EMAIL=... -e TEST_PASSWORD=... loadtest/k6-peak.js
```

It sends about 1,100 requests a minute for five minutes across browsing, sign-in and viewing requests, and fails if
more than 1% of requests error or the slowest 5% take longer than 1.5 seconds. Requests refused with 429 are counted
separately, because those are the guard working, not the system failing. To test sign-in at this volume, spread it over
several test accounts or raise `sign_in_sign_ups` on staging, otherwise Auth's per-address limit will stop the test first.
