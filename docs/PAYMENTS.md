> **Superseded for new money by `docs/PAYSTACK.md`.** Platform-collection tenants now pay through Paystack and landlords are paid by Paystack Transfer. The Safaricom and Jenga sections below are history.

# Rent payments and landlord settlement

## How money moves

A landlord chooses **one** active way to receive rent. Tenants see and can use only that method, and every method accepts part payments and payments in advance (up to the outstanding balance plus twelve months of rent).

| Landlord choice | Who collects | How the landlord is paid |
| --- | --- | --- |
| **A. Platform payout** (recommended): phone, Paybill or Till | HousePlug Kenya (platform Paybill, M-Pesa prompt or Paybill) | Automatically by Safaricom **B2C** (phone) or **B2B** (Paybill / Till) from the platform shortcode |
| **C. Bank account** | HousePlug Kenya | Automatically by **Equity Jenga PesaLink** to the landlord's bank account |
| **B. Own Daraja** | The landlord's own Paybill, using the landlord's own credentials | Directly into the landlord's shortcode. The platform only records the payment from the callback and never holds it |
| **Manual confirmation** | The landlord's bank Paybill, or any Safaricom Paybill, with an account number | Directly to the landlord. The tenant pastes the M-Pesa message and the landlord confirms it |

Platform payout (A) and bank payout (C) share one payout destination: saving one replaces the other.

> **Compliance.** Choices A and C mean HousePlug Kenya receives and then disburses landlords' rent. Earlier versions of this app deliberately did not do that. Holding and sending other people's money can require authorisation from the Central Bank of Kenya (National Payment System Act). Get legal advice and confirm your licensing before enabling automatic payouts. Choices B and manual confirmation never touch the platform's account.

## Settlement rules (all enforced in the database)

- Money collected by the platform is recorded in an append-only ledger with `custody = 'platform'`. Rent paid to a landlord's own Paybill or confirmed manually has `custody = 'landlord'` and can **never** enter a payout.
- A confirmed payment must age `payout_hold_minutes` (default 15) before it can be paid out. A new payout destination waits `payout_destination_hold_hours` (default 24). Payouts below `payout_min_amount` (default KES 100) wait until they add up. Settings are edited on the admin Payouts page.
- A ledger entry can belong to only one non-failed payout, and a landlord has at most one open payout at a time. Large balances are split at the per-transaction ceiling (KES 150,000 for M-Pesa, KES 999,999 for bank).
- The dispatcher claims each payout with a row lock and a fresh attempt id. Two dispatchers can never send the same payout.
- **A request the provider refused is retried** with back-off (`payout_retry_minutes` x attempt number, `payout_max_attempts` tries). **A request whose outcome is unknown** (timeout, 5xx, no answer for `payout_stale_minutes`) is **never retried automatically**: it is flagged *Needs review* and a person checks the statement, then records the reference, sends it again, or marks it failed.
- A landlord is told "could not be paid" only when the provider said the destination itself was wrong. Problems on our side (no float, bad initiator credentials) are retried and then escalated to review, never blamed on the landlord. After an automatic failure the next try waits 1h, 2h, 4h ... up to 24h.
- Results are matched by the attempt id we generated. Duplicate callbacks are harmless. A different receipt arriving for an already-paid payout (an old attempt that succeeded after a retry) is recorded as a **duplicate settlement** in the audit log. Amounts reported by the provider that differ from the payout send it to review.
- Every step is written to an append-only event trail (`payout_events`, visible to admins). Credentials, keys and tokens are never logged.

## Switching it on safely

Nothing is sent unless the server setting `AUTO_PAYOUTS=true`. With it off, payouts still queue and an admin can record them by hand, exactly as before. Recommended order:

1. Deploy migrations `0049` and `0050` and the Edge Functions.
2. Set the secrets below, register the Paybill URLs, and test **everything in the Safaricom and Jenga sandboxes** with `AUTO_PAYOUTS=true`.
3. Go live with real credentials and a small first payout.

### Secrets

| Secret | Purpose |
| --- | --- |
| `PLATFORM_DARAJA_CONSUMER_KEY`, `_CONSUMER_SECRET`, `_SHORTCODE`, `_PASSKEY`, `PLATFORM_CALLBACK_TOKEN` | Platform Paybill (existing) |
| `AUTO_PAYOUTS` | `true` to send payouts automatically |
| `PAYOUT_CALLBACK_TOKEN` | Random secret placed at the end of the payout callback addresses |
| `PAYOUT_INITIATOR_NAME` | Daraja API initiator (operator) for B2C/B2B |
| `PAYOUT_SECURITY_CREDENTIAL` | The initiator password encrypted with Safaricom's certificate (see below). Alternatively `PAYOUT_INITIATOR_PASSWORD` plus `DARAJA_CERT_PEM` and the server encrypts it |
| `PAYOUT_SHORTCODE`, `PAYOUT_DARAJA_CONSUMER_KEY`, `PAYOUT_DARAJA_CONSUMER_SECRET` | Optional: default to the platform shortcode and app |
| `DARAJA_B2C_PATH`, `DARAJA_B2B_PATH` | Optional path overrides (defaults `/mpesa/b2c/v3/paymentrequest`, `/mpesa/b2b/v1/paymentrequest`) |
| `JENGA_API_KEY`, `JENGA_MERCHANT_CODE`, `JENGA_CONSUMER_SECRET`, `JENGA_SOURCE_ACCOUNT`, `JENGA_SOURCE_NAME`, `JENGA_PRIVATE_KEY_PEM` | Bank payouts. The key must be PKCS#8: `openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem`. Store newlines as `\n` |
| `JENGA_ENV`, `JENGA_AUTH_PATH`, `JENGA_PESALINK_PATH` | Optional overrides |

Create the SecurityCredential once on your own machine:

```
printf '%s' 'INITIATOR_PASSWORD' | openssl pkeyutl -encrypt -pubin \
  -inkey <(openssl x509 -in SafaricomCertificate.cer -pubkey -noout) -pkeyopt rsa_padding_mode:pkcs1 | base64 -w0
```

### Addresses to register

- Safaricom B2C/B2B result: `https://<project>.supabase.co/functions/v1/daraja-payout-result/<PAYOUT_CALLBACK_TOKEN>` (the timeout address is the same with `daraja-payout-timeout`; the server sends both with every request).
- Jenga callback (portal): `https://<project>.supabase.co/functions/v1/jenga-callback/<PAYOUT_CALLBACK_TOKEN>`.
- Platform Paybill C2B: run the `platform-register-c2b` function once (header `x-cron-secret`). It registers the validation and confirmation addresses and publishes the Paybill number to tenants.
- Scheduler: `supabase/cron.sql` runs the `payouts` job every 5 minutes (queue, send, flag quiet payouts).

## Collection details

### Platform collection (A and C)

1. The tenant pays any amount up to the limit, by M-Pesa prompt or from the M-Pesa menu to the platform Paybill with their tenancy code as the account number.
2. Prompts are credited only after the callback **and** a direct STK query agree. Paybill payments are validated by the database (known account, landlord on platform collection, amount within the limit) and recorded on confirmation; a payment the database refuses is held with a reason. Duplicate receipts are idempotent.
3. The payment ages, then the scheduled job queues and sends the payout.

### Own Daraja (B)

The landlord connects shortcode, consumer key and secret, and passkey. The server tests them, registers landlord-scoped C2B addresses, encrypts them, and uses them for that landlord's STK Push. No initiator credentials are needed: the platform only collects and never sends money from the landlord's Paybill. Own Daraja supports Paybill shortcodes only.

### Manual confirmation

1. The landlord saves a bank (its Paybill is filled in automatically) or a Safaricom Paybill, plus the account number tenants type and the account name.
2. The tenant pays from M-Pesa, enters the amount and pastes the confirmation message. The database reads the receipt code and amounts in the message: the entered amount must appear in it, and the same receipt cannot be submitted twice. The message is still only a **claim**.
3. One pending claim per tenancy. Only the owning landlord can review it. Confirming checks the limit and atomically creates one `manual_transfer` ledger entry; rejecting never credits rent. A rejected claim can be resubmitted.

## Verified in this repository, and not

Covered by automated tests: all database rules above (queueing, claiming, results, retries, review, duplicates, splitting, settings, Paybill and manual rules), the request builders, result parsers, error classification, dispatch, callbacks and the Jenga signing and request flow, using stand-ins for the providers.

**Not verified against the real providers.** The Safaricom and Jenga endpoint paths, field names, result codes and the Jenga signing string were written from their published shapes and must be proven in each provider's sandbox. The bank codes in migration `0049` must be checked against Jenga's bank list. Run a sandbox payout for every rail before going live.
