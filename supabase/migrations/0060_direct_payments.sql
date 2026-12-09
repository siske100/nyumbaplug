-- 0060: money goes straight from tenant to landlord. The platform collects only its own subscription.
-- Two switches, both OFF until you have the licence or partner you need (ask a lawyer before turning either on):
--   platform_collection   - the platform receives rent and pays landlords out (the old "platform" rent mode)
--   marketplace_payments  - the platform receives viewing fees and marketer activation fees
-- With both off, a landlord can only collect rent on their own Paybill or by manual confirmation, and no admin touches rent.

insert into platform_settings(key, value) values ('platform_collection', 'off'), ('marketplace_payments', 'off') on conflict do nothing;

create or replace function apply_platform_setting(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text := trim(coalesce(p_value, '')); limit_max integer;
begin
  if p_key = 'platform_paybill' then
    if v !~ '^[0-9]{5,7}$' then raise exception 'Enter the 5 to 7 digit Paybill number'; end if;
  elsif p_key in ('payout_hold_minutes', 'payout_destination_hold_hours', 'payout_retry_minutes') then
    limit_max := case when p_key = 'payout_destination_hold_hours' then 168 else 1440 end;
    if v !~ '^[0-9]{1,4}$' or v::integer > limit_max then raise exception 'Enter a whole number in the allowed range'; end if;
  elsif p_key = 'payout_min_amount' then
    if v !~ '^[0-9]{1,5}$' or v::integer < 10 or v::integer > 10000 then raise exception 'The minimum payout must be between KES 10 and KES 10,000'; end if;
  elsif p_key = 'payout_max_attempts' then
    if v !~ '^[0-9]{1,2}$' or v::integer < 1 or v::integer > 10 then raise exception 'Attempts must be between 1 and 10'; end if;
  elsif p_key = 'payout_stale_minutes' then
    if v !~ '^[0-9]{2,4}$' or v::integer < 10 or v::integer > 1440 then raise exception 'Stale minutes must be between 10 and 1440'; end if;
  elsif p_key in ('fee_transfer_mpesa', 'fee_transfer_paybill', 'fee_transfer_till', 'fee_transfer_bank') then
    if v !~ '^[0-9]{1,3}$' or v::integer > 500 then raise exception 'Enter the transfer fee in whole shillings (0 to 500)'; end if;
  elsif p_key in ('platform_collection', 'marketplace_payments') then
    if v not in ('on', 'off') then raise exception 'Use on or off'; end if;
  else
    raise exception 'Unknown setting';
  end if;
  insert into platform_settings(key, value) values (p_key, v)
    on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create function platform_collection_on() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select value from platform_settings where key = 'platform_collection'), 'off') = 'on'
$$;
create function marketplace_payments_on() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select value from platform_settings where key = 'marketplace_payments'), 'off') = 'on'
$$;
revoke all on function platform_collection_on(), marketplace_payments_on() from public, anon, authenticated;
grant execute on function platform_collection_on(), marketplace_payments_on() to service_role;

-- Platform collection counts as ready only while its switch is on.
create or replace function platform_collection_ready(p_landlord uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select platform_collection_on()
     and exists (select 1 from payment_accounts pa join payout_destinations d on d.landlord_id = pa.landlord_id
                  where pa.landlord_id = p_landlord and pa.mode = 'platform') and landlord_active(p_landlord)
$$;

create or replace function tenant_payment_route()
returns payment_mode language sql stable security definer set search_path = public, pg_temp as $$
  select pa.mode
    from tenancies t
    join payment_accounts pa on pa.landlord_id = t.landlord_id
   where t.tenant_user_id = auth.uid() and t.status = 'active' and landlord_active(t.landlord_id)
     and (
       (pa.mode = 'platform' and platform_collection_on() and exists (select 1 from payout_destinations d where d.landlord_id = pa.landlord_id))
       or (pa.mode = 'own' and pa.status = 'connected' and pa.credentials_ciphertext is not null and pa.shortcode is not null)
       or (pa.mode = 'bank_paybill' and exists (select 1 from manual_payment_methods m where m.landlord_id = pa.landlord_id))
     )
   limit 1
$$;

-- New landlords start on a direct route (manual confirmation, which routes nothing until set up), and nobody can move onto platform collection while it is off.
create function payment_mode_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.mode = 'platform' and not platform_collection_on() then
    if tg_op = 'INSERT' then new.mode := 'bank_paybill';          -- direct, and nothing is routable until the landlord saves their details
    elsif old.mode <> 'platform' then raise exception 'Collecting rent through the platform is switched off. Use your own Paybill or manual confirmation.';
    end if;
  end if;
  return new;
end $$;
create trigger payment_accounts_mode_guard before insert or update of mode on payment_accounts for each row execute function payment_mode_guard();
revoke all on function payment_mode_guard() from public, anon, authenticated;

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
    if p_amount < 50 or p_amount > 10000 then raise exception 'Recharge between KES 50 and KES 10,000'; end if;
  elsif p_purpose = 'marketer_activation' then
    if not marketplace_payments_on() then raise exception 'Marketplace payments are switched off'; end if;
    if p.role <> 'marketer' or not p.email_verified or not p.phone_verified then raise exception 'Verify your email and phone first'; end if;
    if not exists (select 1 from marketplace_marketers where marketer_id = p_landlord and status = 'pending_activation') then
      raise exception 'This marketer account is already active or unavailable';
    end if;
    if p_reference is not null or p_amount <> 699 then raise exception 'Marketer activation costs KES 699'; end if;
  elsif p_purpose = 'viewing_fee' then
    if not marketplace_payments_on() then raise exception 'Marketplace payments are switched off'; end if;
    if p.role <> 'client' or not p.email_verified or not p.phone_verified then raise exception 'Verify your email and phone first'; end if;
    if p_reference is null then raise exception 'Choose a viewing booking'; end if;
    select * into booking from marketplace_bookings
     where id = p_reference and client_id = p_landlord and status = 'awaiting_payment'
     for update;
    if not found then raise exception 'Viewing booking not found or already paid'; end if;
    if booking.amount <> p_amount then raise exception 'Viewing fee has changed. Create a new booking'; end if;
    if booking.booking_phone <> p.phone then raise exception 'Verify the booking phone number first'; end if;
    if not marketplace_marketer_active(booking.marketer_id) then raise exception 'This listing is no longer available'; end if;
  else
    raise exception 'Unknown purchase';
  end if;

  insert into platform_attempts(landlord_id, purpose, amount, msisdn, checkout_request_id, merchant_request_id, reference_id)
    values (p_landlord, p_purpose, p_amount, p_msisdn, p_checkout, p_merchant, p_reference)
    returning id into aid;
  return aid;
end $$;

