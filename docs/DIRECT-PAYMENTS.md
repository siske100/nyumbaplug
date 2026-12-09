# Direct payments (migration 0060)

Rent goes from tenant to landlord. The platform collects only its own plan subscription.

Two switches in `platform_settings`, both **off** at launch:

| Switch | Off means |
|---|---|
| `platform_collection` | Landlords cannot move onto platform collection. Tenants get no platform route. C2B on the platform Paybill is refused. New landlords start on manual confirmation, which routes nothing until they save their payment details. |
| `marketplace_payments` | Viewing fees and marketer activation fees cannot be started. |

What is live with both off: a landlord's **own Daraja Paybill** (money never touches the platform) and **manual confirmation** (the landlord confirms receipt).

Only an admin can change a switch (`admin_set_platform_setting`), and every change is audited. Do not turn either on until a lawyer or the Central Bank confirms what authorisation you need to hold other people's money. The code and tests for both paths are kept.

Existing landlords already on platform collection stop being routable when the switch is off, so move them to a direct route first.
