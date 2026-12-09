-- 0064_sms_resale: fixed landlord packages and Celcom inventory protection.

create or replace function sms_recharge(p_landlord uuid, p_amount numeric, p_ref text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_amount not in (100, 200, 500, 1000) then
    raise exception 'Choose an SMS package: KES 100, 200, 500 or 1000';
  end if;
  if exists (select 1 from sms_recharges where provider_ref = p_ref) then return; end if;
  insert into sms_recharges(landlord_id, amount_kes, provider_ref)
    values (p_landlord, p_amount, p_ref);
  update sms_wallets set balance_kes = balance_kes + p_amount, updated_at = now()
    where landlord_id = p_landlord;
end $$;

create or replace function start_platform_attempt(
  p_landlord uuid, p_purpose text, p_amount integer, p_msisdn text,
  p_checkout text, p_merchant text, p_reference uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare p profiles%rowtype; expected int; aid uuid; booking marketplace_bookings%rowtype;
begin
  select * into p from profiles where id = p_landlord;
  if not found then raise exception 'Account not found'; end if;
  if (select count(*) from platform_attempts where landlord_id = p_landlord and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many payment attempts. Try again in an hour';
  end if;

  if p_purpose = 'subscription' then
    if p.role <> 'landlord' then raise exception 'Not allowed'; end if;
    if p.landlord_state = 'suspended' then raise exception 'Your account is suspended. Call customer care on 0799326074'; end if;
    if p.landlord_state not in ('kyc_approved','active','expired') then raise exception 'Complete verification before paying'; end if;
    expected := (subscription_quote(p_landlord) ->> 'amount')::int;
    if p_amount <> expected then raise exception 'The subscription is KES %', expected; end if;
  elsif p_purpose = 'sms_recharge' then
    if p.role <> 'landlord' or p.landlord_state <> 'active' then raise exception 'Your account is not active'; end if;
    if p_amount not in (100, 200, 500, 1000) then
      raise exception 'Choose an SMS package: KES 100, 200, 500 or 1000';
    end if;
  elsif p_purpose = 'marketer_activation' then
    if not marketplace_payments_on() then raise exception 'Marketplace payments are switched off'; end if;
    if p.role <> 'marketer' or not p.email_verified or not p.phone_verified then raise exception 'Verify your email and phone first'; end if;
    if not exists (select 1 from marketplace_marketers where marketer_id = p_landlord and status = 'pending_activation') then
      raise exception 'This marketer account is already active or unavailable';
    end if;
    if p_reference is not null or p_amount <> 699 then raise exception 'Marketer activation costs KES 699'; end if;
  elsif p_purpose = 'viewing_fee' then
    if p.role <> 'client' then raise exception 'Sign in as a marketplace client'; end if;
    if p_reference is null or not exists (select 1 from marketplace_bookings where id = p_reference and client_id = p_landlord) then
      raise exception 'Viewing booking not found';
    end if;
    select * into booking from marketplace_bookings where id = p_reference and client_id = p_landlord;
    if booking.status <> 'pending_payment' then raise exception 'This viewing is already paid or unavailable'; end if;
    if p_amount <> booking.platform_fee then raise exception 'The viewing fee is KES %', booking.platform_fee; end if;
  else
    raise exception 'Unknown purchase';
  end if;

  insert into platform_attempts(landlord_id, purpose, amount, msisdn, checkout_request_id, merchant_request_id, reference_id)
    values (p_landlord, p_purpose, p_amount, p_msisdn, p_checkout, p_merchant, p_reference)
  returning id into aid;
  return aid;
end $$;

create or replace function sms_charge(p_landlord uuid, p_template text, p_recipient text, p_body text, p_segments integer, p_tenancy uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare cost numeric(10,2) := 0.90; mid uuid; platform_remaining numeric(10,2);
begin
  if not landlord_active(p_landlord) then raise exception 'Your account is not active'; end if;
  if p_template is null or p_template not in ('rent_reminder','arrears','broadcast','payment_confirmed','visit_notice')
     or coalesce(p_recipient, '') !~ '^(07|01)[0-9]{8}$' or char_length(coalesce(p_body, '')) not between 1 and 1000
     or coalesce(p_segments, 0) < 1 then raise exception 'Invalid SMS message'; end if;
  if p_tenancy is not null and not exists (
    select 1 from tenancies where id = p_tenancy and landlord_id = p_landlord
  ) then raise exception 'Tenant not found'; end if;

  select coalesce(sum(amount_kes) filter (where kind = 'topup'), 0)
       - coalesce(sum(amount_kes) filter (where kind = 'usage'), 0)
    into platform_remaining
    from celcom_ledger;

  if platform_remaining < p_segments * 0.25 then
    insert into sms_messages(landlord_id, tenancy_id, template, recipient, body, segments, cost_kes, status)
      values (p_landlord, p_tenancy, p_template, p_recipient, p_body, p_segments, 0, 'paused_insufficient_balance')
    returning id into mid;
    return mid;
  end if;

  update sms_wallets set balance_kes = balance_kes - cost, updated_at = now()
   where landlord_id = p_landlord and balance_kes >= cost;
  if found then
    insert into sms_messages(landlord_id, tenancy_id, template, recipient, body, segments, cost_kes, status)
      values (p_landlord, p_tenancy, p_template, p_recipient, p_body, p_segments, cost, 'queued') returning id into mid;
  else
    insert into sms_messages(landlord_id, tenancy_id, template, recipient, body, segments, cost_kes, status)
      values (p_landlord, p_tenancy, p_template, p_recipient, p_body, p_segments, 0, 'paused_insufficient_balance') returning id into mid;
  end if;
  return mid;
end $$;

create or replace function sms_mark_status(p_message uuid, p_status text, p_provider_id text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare m sms_messages%rowtype;
begin
  select * into m from sms_messages where id = p_message for update;
  if not found or m.status not in ('queued','sending','sent') or p_status not in ('sent','delivered','failed') then return; end if;
  update sms_messages
     set status = p_status, provider_msg_id = coalesce(p_provider_id, provider_msg_id), claimed_at = null
   where id = m.id;
  if p_status = 'sent' then
    perform celcom_record_usage(m.segments, 'landlord_sms');
  end if;
end $$;

create or replace view admin_celcom_topups as
select id, amount_kes, purpose, ref, created_by, created_at
from celcom_ledger
where is_admin() and kind = 'topup'
order by created_at desc;

grant select on admin_celcom_topups to authenticated;
