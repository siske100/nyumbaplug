# Paystack: collection and landlord settlement

This replaces the platform Paybill and the Safaricom/Jenga payout rails for new money. Migration `0053_paystack_settlement.sql` and the `paystack-*` functions implement it.

## What each landlord can choose
| Choice | Tenant pays | Landlord is paid |
|---|---|---|
| **A. Paystack settlement** (`payment_accounts.mode = 'platform'`) | M-Pesa or bank card on Paystack's own page | Automatically, by Paystack Transfer, to an M-Pesa number, Paybill, Till or bank account |
| **B. Own Daraja** (`own`) | M-Pesa prompt to the landlord's own Paybill | Directly, by the tenant's payment. We only record it. |
| **C. Manual confirmation** (`bank_paybill`) | Pays the landlord's Paybill and pastes the M-Pesa message | Directly. The landlord confirms each claim. |

The platform Paybill and the platform M-Pesa prompt are **not** rent routes any more. A payment that still arrives on the platform Paybill is held (`unknown_account`), never credited.

## The money path (choice A)
1. Tenant picks an amount (part, full, or ahead, capped at balance plus 12 months). `paystack-init` asks the database (`start_paystack_rent_attempt`) which records an attempt first, then opens a Paystack checkout limited to `card` and `mobile_money`.
2. Paystack calls `paystack-webhook` (and the tenant's return page and a 5-minute reconcile job ask Paystack too). Nothing is credited until **Paystack is asked by reference**; the amount, currency and reference must match the attempt. `confirm_payment` credits once (ledger method `paystack`, custody `platform`).
3. After the hold (`payout_hold_minutes`) the payout job queues Paystack-held money only (`create_due_payouts`). Rent collected earlier through the platform Paybill is queued as a payout a person must send (rail `manual`, needs review) and is never mixed with Paystack money.
4. The dispatcher creates a Paystack transfer recipient from the **payout's own snapshot** of the destination (so a later change cannot redirect it), then sends one transfer whose reference is the attempt's UUID. A repeat can never send twice.
5. Paystack's `transfer.success | failed | reversed` webhook is only a hint. The server asks `GET /transfer/verify/:reference` and records Paystack's answer. A reconcile job asks about every transfer that has not reported back, so a missed webhook never strands money.

Recipient types: M-Pesa `mobile_money`/`MPESA`; Till `mobile_money_business`/`MPTILL`; Paybill `mobile_money_business`/`MPPAYBILL` (the landlord's account reference is sent as `account_reference`); bank `kepss` with the bank code taken from Paystack's own Kenyan bank list (`paystack-banks`).

## Fees: who pays and how it is shown
The **landlord pays Paystack's fees**; the tenant never does.
- The tenant pays exactly the amount they chose and is credited all of it toward rent. The Paystack page shows no extra charge.
- Paystack's real collection fee for each payment is read from Paystack when the payment is verified and stored beside the ledger entry (`ledger_fees`). The first value recorded is final.
- Each payout is: **rent collected - Paystack collection fees (rounded up to the shilling) - transfer fee = amount sent.** The transfer fee is set by the admin per payout type (`fee_transfer_mpesa`, `_paybill`, `_till`, `_bank`, in KES, Payouts page, Settings). Paystack does not expose its transfer fee in the API, so copy it from your Paystack pricing; it defaults to 0 until you do.
- Paystack money whose fee is not recorded yet is never paid out (a reconcile job fetches missing fees), so a missing fee can never become an overpayment.
- The landlord sees the breakdown on every payout, the Paystack fee on every payment, the same breakdown in the payout SMS, and a total of fees paid. `payouts.amount` is what is sent; `gross_amount`, `fee_collection` and `fee_transfer` explain it, and the database refuses a row where they do not add up.
- A payout whose fees would leave less than the minimum payout simply waits until the balance is larger.

## Failure handling
| What happened | Result |
|---|---|
| No settled Paystack balance yet | Payout waits (no attempt used). After 3 days a person is called. |
| Network error or Paystack 5xx while sending | Paystack is asked by reference: found = follow it, not found = safe retry. If it cannot be asked, a person decides. |
| Paystack says the account details are wrong | Payout fails, the money returns to the landlord's balance, the landlord gets an SMS. |
| Our key, OTP, or business-activation problem | Retried with backoff (1h, 2h, 4h ... 24h), then a person is called. |
| Transfer reversed after "success" | Payout becomes failed, money returns to the landlord's balance, audit entry `payout_reversed`. |

## Settings to make in Paystack (these are NOT in the code)
- **Turn off transfer OTP** (Settings, Preferences). With OTP on, every transfer waits for a code and the payout is flagged for review.
- Activate the business for **Transfers** (starter businesses cannot send third-party payouts).
- Webhook URL: `https://<project>.supabase.co/functions/v1/paystack-webhook/<PLATFORM_CALLBACK_TOKEN>`, with `charge.success` and `transfer.*` events.
- Settlement: transfers draw on the **available** balance. Card and M-Pesa money becomes available only after Paystack settles it, so set `payout_hold_minutes` to match (for example 1440).

## Secrets
`PAYSTACK_SECRET_KEY` (server only), `PAYSTACK_LIVE=true` in production (a test key is then refused), `PLATFORM_CALLBACK_TOKEN`, `APP_ORIGIN`, `AUTO_PAYOUTS=true` to send transfers. Deploy: `paystack-init`, `paystack-verify`, `paystack-banks`, `paystack-webhook` (`verify_jwt = false` only for the webhook, already in `config.toml`).

## Must be confirmed in the Paystack test environment before going live
These come from Paystack's documentation and were not exercised against Paystack itself:
1. Paybill and Till transfer accept the `account_reference` we send (landlord account for Paybill, a payout reference for Till).
2. The `kepss` bank list returns the fields we filter on (`code`, `name`, `type`, `currency`, `active`).
3. M-Pesa is the `mobile_money` checkout channel in your Paystack account.
4. Paystack returns `fees` on the verified transaction (we read it), and the transfer fee you enter matches what Paystack really charges.

## Business decisions still open
- **Your own fee.** The design deducts only Paystack's fees. If you also want a platform fee, it is one more line on the payout and one more column; say the word.
- **Compliance.** In this model HousePlug Kenya instructs payouts of landlords' money from its own Paystack balance. Confirm with a lawyer and Paystack that this is permitted for your business (Paystack split payments with subaccounts settle directly to the landlord and avoid holding money, but support for Kenyan M-Pesa, Paybill and Till settlement is not confirmed).
