# Landlord demo

`/demo` lets a prospective landlord look around the landlord dashboard with made-up houses, tenants, visits, complaints and payments.

- It runs **entirely in the browser** (`apps/web/src/api/demo.ts`). It never calls the server, stores nothing, sends nothing, and the plan "payment" is pretend.
- It is switched on with a flag in `sessionStorage`, so it ends when the tab closes. An orange banner shows on every screen with "Create a free account" and "Exit demo".
- Parts the demo does not cover (posting a house, connecting a Paybill and similar) say so plainly.
- Because it has no server side, there is nothing to attack and no data to leak. Ambassadors can share `/demo` as a sales tool.
- Admins do not use it to look inside real accounts. Admins cannot read tenants, rent or complaints, by design.
