-- 0050_manual_paybill_and_flexible_c2b
--   1. Manual confirmation can now point tenants at a BANK PAYBILL (bank + account number) or any SAFARICOM PAYBILL (+ account number).
--      The tenant pays from M-Pesa, pastes the confirmation message, the landlord confirms, and the ledger updates.
--   2. Paybill (C2B) payments, to the platform Paybill or a landlord's own, accept part payments and payments in advance
--      (up to the outstanding balance plus twelve months of rent), exactly like M-Pesa prompts already do.
--   3. The platform Paybill is a rent route again for landlords on platform collection (their money is paid out automatically).

-- ---------- 1. how much a tenancy may still pay ----------
create function rent_payment_limit(p_tenancy uuid, p_exclude_attempt uuid default null) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select (coalesce(current_balance(t.id), 0) + 12 * t.rent_amount
          - coalesce((select sum(a.expected_amount) from payment_attempts a where a.tenancy_id = t.id and a.status = 'pending' and a.id is distinct from p_exclude_attempt), 0)
          - coalesce((select sum(c.amount) from manual_rent_payment_claims c where c.tenancy_id = t.id and c.status = 'pending'), 0))::integer
    from tenancies t where t.id = p_tenancy
$$;
revoke all on function rent_payment_limit(uuid, uuid) from public, anon, authenticated;
grant execute on function rent_payment_limit(uuid, uuid) to service_role;

-- ---------- 2. manual payment details a landlord shows to tenants ----------
create table manual_payment_methods (
  landlord_id    uuid primary key references profiles(id) on delete cascade,
  kind           text not null check (kind in ('bank_paybill', 'safaricom_paybill')),
  bank_id        bigint references banks(id),
  paybill        text not null check (paybill ~ '^[0-9]{5,7}$'),
  account_number text not null check (account_number ~ '^[A-Za-z0-9 ._-]{1,40}$'),
  account_name   text not null check (char_length(trim(account_name)) between 2 and 120),
  display_name   text check (display_name is null or char_length(trim(display_name)) between 2 and 80),
  updated_at     timestamptz not null default now(),
  check ((kind = 'bank_paybill') = (bank_id is not null))
);
create trigger manual_payment_methods_updated before update on manual_payment_methods for each row execute function set_updated_at();
alter table manual_payment_methods enable row level security;
create policy manual_methods_read on manual_payment_methods for select to authenticated using (landlord_id = auth.uid());
revoke all on manual_payment_methods from public, anon, authenticated;
grant select on manual_payment_methods to authenticated;

-- Existing manual bank details become bank-Paybill details.
insert into manual_payment_methods(landlord_id, kind, bank_id, paybill, account_number, account_name)
select lba.landlord_id, 'bank_paybill', lba.bank_id, b.paybill, lba.account_number, trim(lba.account_name)
  from landlord_bank_accounts lba join banks b on b.id = lba.bank_id
 where lba.account_number ~ '^[A-Za-z0-9 ._-]{1,40}$' and char_length(trim(coalesce(lba.account_name, ''))) between 2 and 120
on conflict (landlord_id) do nothing;

-- When a bank changes its Paybill the stored copy follows it.
create function sync_manual_bank_paybill() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.paybill is distinct from new.paybill then
    update manual_payment_methods set paybill = new.paybill where bank_id = new.id;
  end if;
  return null;
end $$;
create trigger banks_sync_manual_paybill after update of paybill on banks for each row execute function sync_manual_bank_paybill();

create function save_manual_payment_method(
  p_kind text, p_bank_id bigint, p_paybill text, p_account_number text, p_account_name text, p_display_name text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare resolved_paybill text; acct text := trim(coalesce(p_account_number, '')); nm text := trim(coalesce(p_account_name, '')); dn text := nullif(trim(coalesce(p_display_name, '')), '');
begin
  if not landlord_active(auth.uid()) then raise exception 'Your account is not active'; end if;
  if p_kind = 'bank_paybill' then
    select paybill into resolved_paybill from banks where id = p_bank_id and active;
    if resolved_paybill is null then raise exception 'Select an available bank'; end if;
  elsif p_kind = 'safaricom_paybill' then
    if coalesce(p_paybill, '') !~ '^[0-9]{5,7}$' then raise exception 'Enter the 5 to 7 digit Paybill number'; end if;
    resolved_paybill := p_paybill; p_bank_id := null;
  else
    raise exception 'Choose a bank Paybill or a Safaricom Paybill';
  end if;
  if acct !~ '^[A-Za-z0-9 ._-]{1,40}$' then raise exception 'Enter the account number tenants must use (letters, digits, spaces, . _ -)'; end if;
  if char_length(nm) not between 2 and 120 then raise exception 'Enter the account name tenants will see on the M-Pesa confirmation'; end if;
  if dn is not null and char_length(dn) not between 2 and 80 then raise exception 'The label must be 2 to 80 characters'; end if;

  perform 1 from payment_accounts where landlord_id = auth.uid() for update;
  if not found then raise exception 'Payment account not found'; end if;
  if exists (select 1 from manual_rent_payment_claims where landlord_id = auth.uid() and status = 'pending') then
    raise exception 'Review pending manual payment claims before changing payment details';
  end if;

  insert into manual_payment_methods(landlord_id, kind, bank_id, paybill, account_number, account_name, display_name)
    values (auth.uid(), p_kind, p_bank_id, resolved_paybill, acct, nm, dn)
  on conflict (landlord_id) do update
    set kind = excluded.kind, bank_id = excluded.bank_id, paybill = excluded.paybill,
        account_number = excluded.account_number, account_name = excluded.account_name, display_name = excluded.display_name;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'manual_payment_method_saved', 'manual_payment_method', auth.uid(), jsonb_build_object('kind', p_kind));
end $$;
revoke all on function save_manual_payment_method(text, bigint, text, text, text, text) from public, anon;
grant execute on function save_manual_payment_method(text, bigint, text, text, text, text) to authenticated;

-- The older bank-only entry point keeps working and now writes the same record.
create or replace function save_landlord_manual_bank_account(p_bank_id bigint, p_account_number text, p_account_name text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_account_number is null or p_account_number !~ '^[0-9]{1,40}$' then
    raise exception 'Enter an account number containing 1 to 40 digits';
  end if;
  perform save_manual_payment_method('bank_paybill', p_bank_id, null, p_account_number, p_account_name, null);
end $$;
revoke all on function save_landlord_manual_bank_account(bigint, text, text) from public, anon;
grant execute on function save_landlord_manual_bank_account(bigint, text, text) to authenticated;

create function tenant_manual_payment_details()
returns table (kind text, bank_name text, paybill text, account_number text, account_name text, display_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.kind, b.name, m.paybill, m.account_number, m.account_name, m.display_name
    from tenancies t
    join payment_accounts pa on pa.landlord_id = t.landlord_id and pa.mode = 'bank_paybill'
    join manual_payment_methods m on m.landlord_id = t.landlord_id
    left join banks b on b.id = m.bank_id
   where t.tenant_user_id = auth.uid() and t.status = 'active' and landlord_active(t.landlord_id)
   limit 1
$$;
revoke all on function tenant_manual_payment_details() from public, anon;
grant execute on function tenant_manual_payment_details() to authenticated;

create or replace function tenant_manual_bank_details()
returns table (bank_name text, account_number text, account_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(d.bank_name, d.display_name, 'Safaricom Paybill ' || d.paybill), d.account_number, d.account_name
    from tenant_manual_payment_details() d
$$;
revoke all on function tenant_manual_bank_details() from public, anon;
grant execute on function tenant_manual_bank_details() to authenticated;

-- ---------- 3. claims keep what the tenant was told and the receipt in the pasted message ----------
alter table manual_rent_payment_claims
  add column receipt_code text,
  add column method_snapshot jsonb;
create unique index manual_claims_receipt_unique on manual_rent_payment_claims(receipt_code)
  where receipt_code is not null and status in ('pending', 'received');

create or replace function submit_manual_rent_payment(p_amount integer, p_message text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t tenancies%rowtype; a payment_accounts%rowtype; m manual_payment_methods%rowtype; claim_id uuid;
  msg text := trim(coalesce(p_message, '')); receipt text; amounts numeric[]; bank_label text;
begin
  select * into t from tenancies where tenant_user_id = auth.uid() and status = 'active' for update;
  if not found then raise exception 'Active tenancy not found'; end if;
  if not landlord_active(t.landlord_id) then raise exception 'Your landlord account is not active'; end if;
  select * into a from payment_accounts where landlord_id = t.landlord_id for share;
  if not found or a.mode <> 'bank_paybill' then raise exception 'Manual payment confirmation is not the selected rent payment method'; end if;
  select * into m from manual_payment_methods where landlord_id = t.landlord_id;
  if not found then raise exception 'The landlord has not set up payment details'; end if;
  if char_length(msg) not between 10 and 2000 then raise exception 'Paste the full M-Pesa confirmation message'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a positive payment amount'; end if;
  if p_amount > rent_payment_limit(t.id) then
    raise exception 'The maximum payment is your outstanding balance plus twelve months of rent';
  end if;
  if exists (select 1 from manual_rent_payment_claims where tenancy_id = t.id and status = 'pending') then
    raise exception 'Your previous payment is still waiting for landlord review';
  end if;

  -- Best-effort reading of the pasted message. It is still only a claim; the landlord checks the real money.
  select (regexp_match(upper(msg), '(?:^|[^A-Z0-9])([A-Z0-9]{10})\s+CONFIRMED'))[1] into receipt;
  select array_agg(replace(x[1], ',', '')::numeric) into amounts
    from regexp_matches(msg, '(?:ksh|kes)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)', 'gi') as x;
  if amounts is not null and not exists (select 1 from unnest(amounts) v where ceil(v) = p_amount or v = p_amount) then
    raise exception 'We could not find KES % in that message. Check the amount, or paste the full confirmation message', p_amount;
  end if;
  if receipt is not null and (
       exists (select 1 from manual_rent_payment_claims where receipt_code = receipt and status in ('pending', 'received'))
    or exists (select 1 from ledger_entries where provider_ref = receipt)) then
    raise exception 'This M-Pesa message has already been submitted';
  end if;

  select name into bank_label from banks where id = m.bank_id;
  insert into manual_rent_payment_claims (tenancy_id, landlord_id, amount, transaction_message, receipt_code, method_snapshot)
    values (t.id, t.landlord_id, p_amount, msg, receipt,
            jsonb_build_object('kind', m.kind, 'bank', bank_label, 'paybill', m.paybill, 'account', m.account_number, 'name', m.account_name))
    returning id into claim_id;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'manual_rent_payment_submitted', 'manual_rent_payment_claim', claim_id, jsonb_build_object('amount', p_amount, 'tenancy_id', t.id));
  return claim_id;
end $$;
revoke all on function submit_manual_rent_payment(integer, text) from public, anon;
grant execute on function submit_manual_rent_payment(integer, text) to authenticated;

-- ---------- 4. choosing and routing ----------
create or replace function set_payment_mode(p_mode payment_mode) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a payment_accounts%rowtype;
begin
  if not landlord_active(auth.uid()) then raise exception 'Your account is not active'; end if;
  select * into a from payment_accounts where landlord_id = auth.uid() for update;
  if not found then raise exception 'Payment account not found'; end if;
  if p_mode = 'platform' then
    if not exists (select 1 from payout_destinations where landlord_id = auth.uid()) then
      raise exception 'Add where you want to be paid first (M-Pesa phone, Till, Paybill or bank account)';
    end if;
  elsif p_mode = 'own' then
    if a.status <> 'connected' or a.shortcode is null or a.credentials_ciphertext is null then
      raise exception 'Connect and verify your own Daraja Paybill first';
    end if;
  elsif p_mode = 'bank_paybill' then
    if not exists (select 1 from manual_payment_methods where landlord_id = auth.uid()) then
      raise exception 'Save your payment details first: the Paybill, account number and account holder name tenants should use';
    end if;
  else
    raise exception 'Choose a valid rent payment method';
  end if;
  if p_mode <> 'bank_paybill' and exists (select 1 from manual_rent_payment_claims where landlord_id = auth.uid() and status = 'pending') then
    raise exception 'Review pending manual payment claims before changing payment method';
  end if;
  update payment_accounts set mode = p_mode where landlord_id = auth.uid();
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'payment_mode_changed', 'payment_account', a.id, jsonb_build_object('mode', p_mode));
end $$;
revoke all on function set_payment_mode(payment_mode) from public, anon;
grant execute on function set_payment_mode(payment_mode) to authenticated;

create or replace function tenant_payment_route()
returns payment_mode language sql stable security definer set search_path = public, pg_temp as $$
  select pa.mode
    from tenancies t
    join payment_accounts pa on pa.landlord_id = t.landlord_id
   where t.tenant_user_id = auth.uid() and t.status = 'active' and landlord_active(t.landlord_id)
     and (
       (pa.mode = 'platform' and exists (select 1 from payout_destinations d where d.landlord_id = pa.landlord_id))
       or (pa.mode = 'own' and pa.status = 'connected' and pa.credentials_ciphertext is not null and pa.shortcode is not null)
       or (pa.mode = 'bank_paybill' and exists (select 1 from manual_payment_methods m where m.landlord_id = pa.landlord_id))
     )
   limit 1
$$;
revoke all on function tenant_payment_route() from public, anon;
grant execute on function tenant_payment_route() to authenticated;

-- ---------- 5. Paybill (C2B): part payments and advance payments ----------
-- p_landlord null  = the platform Paybill (landlords on platform collection; paid out automatically)
-- p_landlord set   = that landlord's own Paybill (landlords on their own Daraja)
create or replace function validate_c2b(p_bill_ref text, p_amount integer, p_landlord uuid default null)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; m payment_mode; ready boolean;
begin
  select * into t from tenancies where tenancy_code = upper(trim(p_bill_ref)) and status <> 'ended';
  if not found or not landlord_active(t.landlord_id) then return 'unknown_account'; end if;
  if p_landlord is not null and t.landlord_id <> p_landlord then return 'unknown_account'; end if;
  select mode into m from payment_accounts where landlord_id = t.landlord_id;
  ready := case when p_landlord is null then m = 'platform' and platform_collection_ready(t.landlord_id)
                else m = 'own' and exists (select 1 from payment_accounts where landlord_id = p_landlord and status = 'connected' and credentials_ciphertext is not null) end;
  if not coalesce(ready, false) then return 'unknown_account'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > rent_payment_limit(t.id) then return 'amount_mismatch'; end if;
  return 'ok';
end $$;

create or replace function record_c2b_payment(p_bill_ref text, p_amount integer, p_receipt text, p_msisdn text, p_landlord uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; existing uuid; new_id uuid; m payment_mode; ready boolean; custody_value text; held_reason text;
begin
  select id into existing from ledger_entries where provider_ref = p_receipt;
  if found then return existing; end if;
  if exists (select 1 from held_payments where provider_ref = p_receipt) then return null; end if;
  custody_value := case when p_landlord is null then 'platform' else 'landlord' end;
  select * into t from tenancies where tenancy_code = upper(trim(p_bill_ref)) and status <> 'ended';
  if not found or not landlord_active(t.landlord_id) then
    if p_landlord is not null then return null; end if;
    insert into held_payments(provider_ref, bill_ref, amount, msisdn, reason, custody)
      values (p_receipt, left(p_bill_ref, 40), p_amount, p_msisdn, 'unknown_account', custody_value)
      on conflict (provider_ref) do nothing;
    return null;
  end if;
  if p_landlord is not null and t.landlord_id <> p_landlord then return null; end if;
  select mode into m from payment_accounts where landlord_id = t.landlord_id;
  ready := case when p_landlord is null then m = 'platform' and platform_collection_ready(t.landlord_id)
                else m = 'own' and exists (select 1 from payment_accounts where landlord_id = p_landlord and status = 'connected' and credentials_ciphertext is not null) end;
  held_reason := case when not coalesce(ready, false) then 'unknown_account'
                      when p_amount <= 0 or p_amount > rent_payment_limit(t.id) then 'advance_limit' end;
  if held_reason is not null then
    insert into held_payments(provider_ref, bill_ref, amount, msisdn, reason, landlord_id, tenancy_id, custody)
      values (p_receipt, t.tenancy_code, p_amount, p_msisdn, held_reason, t.landlord_id, t.id, custody_value)
      on conflict (provider_ref) do nothing;
    return null;
  end if;
  insert into ledger_entries(tenancy_id, landlord_id, kind, bucket, amount, method, provider_ref, msisdn, custody)
    values (t.id, t.landlord_id, 'rent_payment', 'rent', p_amount, 'c2b', p_receipt, p_msisdn, custody_value)
    returning id into new_id;
  return new_id;
end $$;
revoke all on function validate_c2b(text, integer, uuid), record_c2b_payment(text, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function validate_c2b(text, integer, uuid), record_c2b_payment(text, integer, text, text, uuid) to service_role;

-- ---------- 6. the landlord's text no longer says "bank account": the payment may be to a Safaricom Paybill ----------
create or replace function claims_notify() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; t tenancies%rowtype;
begin
  select * into l from profiles where id = new.landlord_id;
  select * into t from tenancies where id = new.tenancy_id;
  if tg_op = 'INSERT' then
    perform notify_enqueue('claim_submitted', l.phone,
      format('Hello %s, %s says they paid KES %s to you. Open Payments in the app, check your account and confirm.', first_name_of(l.full_name), first_name_of(t.tenant_name), new.amount),
      null, null, 'claim_submitted:' || new.id);
  elsif new.status = 'received' and old.status = 'pending' then
    perform notify_enqueue('claim_received', t.tenant_phone,
      format('Hello %s, your landlord confirmed your payment of KES %s. Thank you.', first_name_of(t.tenant_name), new.amount),
      new.landlord_id, new.tenancy_id, 'claim_received:' || new.id);
  elsif new.status = 'rejected' and old.status = 'pending' then
    perform notify_enqueue('claim_rejected', t.tenant_phone,
      format('Hello %s, your landlord could not confirm your payment of KES %s. Please contact your landlord.', first_name_of(t.tenant_name), new.amount),
      new.landlord_id, new.tenancy_id, 'claim_rejected:' || new.id);
  end if;
  return null;
end $$;
