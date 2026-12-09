-- 0070_account_settings: landlord Settings page (business name, recent account activity, closing an account).

alter table profiles add column if not exists business_name text check (business_name is null or char_length(business_name) between 2 and 120);

-- Name and business name are the only profile fields a person edits freely. Phone goes through set_my_phone (verified numbers stay locked),
-- and the login email is never editable here.
create or replace function update_my_profile(p_name text, p_business text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare n text := btrim(coalesce(p_name, '')); b text := nullif(btrim(coalesce(p_business, '')), '');
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  if char_length(n) < 2 or char_length(n) > 80 then raise exception 'Enter your full name (2 to 80 characters)'; end if;
  if b is not null and (char_length(b) < 2 or char_length(b) > 120) then raise exception 'Business name must be 2 to 120 characters'; end if;
  update profiles set full_name = n, business_name = b where id = auth.uid();
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'profile_updated', 'profile', auth.uid(), '{}');
end $$;

create or replace function my_profile_details() returns table (full_name text, business_name text, email text, phone text, phone_verified boolean, email_verified boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.full_name, p.business_name, p.email, p.phone, p.phone_verified, p.email_verified from profiles p where p.id = auth.uid();
$$;

-- The browser reports a successful password change; the server only writes the line for the signed-in person.
create or replace function record_my_password_change() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'password_changed', 'profile', auth.uid(), '{}');
end $$;

-- Only account-level events about the signed-in person, newest first. Nothing about other people or money.
create or replace function my_account_activity() returns table (at timestamptz, action text)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.at, a.action from audit_log a
   where a.actor = auth.uid() and a.entity = 'profile' and a.action in ('password_changed', 'profile_updated', 'account_deletion_requested')
   order by a.at desc limit 10;
$$;

-- What stops an account from being closed right now. An empty list means nothing does.
create or replace function account_deletion_blockers(p_user uuid) returns text[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r text[] := '{}';
begin
  if exists (select 1 from tenancies t join houses h on h.id = t.house_id where h.landlord_id = p_user and t.status <> 'ended') then
    r := r || 'You still have tenants. End every tenancy first.';
  end if;
  if exists (select 1 from payouts where landlord_id = p_user and status in ('scheduled', 'processing')) then
    r := r || 'A payout to you is still being processed.';
  end if;
  return r;
end $$;

create or replace function request_account_deletion() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'account_deletion_requested', 'profile', auth.uid(), '{}');
end $$;

revoke all on function update_my_profile(text, text), my_profile_details(), record_my_password_change(), my_account_activity(), request_account_deletion() from public, anon;
grant execute on function update_my_profile(text, text), my_profile_details(), record_my_password_change(), my_account_activity(), request_account_deletion() to authenticated;
revoke all on function account_deletion_blockers(uuid) from public, anon, authenticated;
grant execute on function account_deletion_blockers(uuid) to service_role;

-- ---------- Disconnecting a rent payment method from the Integrations page ----------
-- Only the landlord's own method details are removed. Money already collected is untouched, and anything still in flight blocks the removal.
-- If the removed method was the one tenants were paying through, the account falls back to 'bank_paybill' (manual confirmation), the one mode that is always
-- allowed. With no manual details saved, tenants see "not enabled yet" instead of paying into a method that no longer exists.
create or replace function disconnect_payment_method(p_kind text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a payment_accounts%rowtype;
begin
  if not landlord_active(auth.uid()) then raise exception 'Your account is not active'; end if;
  select * into a from payment_accounts where landlord_id = auth.uid() for update;
  if not found then raise exception 'Payment account not found'; end if;

  if p_kind = 'daraja' then
    if exists (select 1 from payment_attempts where landlord_id = auth.uid() and status = 'pending' and created_at > now() - interval '10 minutes') then
      raise exception 'A tenant payment is in progress. Try again in a few minutes.';
    end if;
    update payment_accounts
       set mode = case when mode = 'own' then 'bank_paybill' else mode end,
           shortcode = null, shortcode_kind = null, credentials_ciphertext = null, key_version = null,
           status = 'not_connected', failure_reason = null, last_verified_at = null
     where landlord_id = auth.uid();
  elsif p_kind = 'paystack' then
    if exists (select 1 from payouts where landlord_id = auth.uid() and status in ('scheduled', 'processing')) then
      raise exception 'A payout to you is still being processed. Disconnect after it arrives.';
    end if;
    delete from payout_destinations where landlord_id = auth.uid();
  elsif p_kind = 'manual' then
    if exists (select 1 from manual_rent_payment_claims where landlord_id = auth.uid() and status = 'pending') then
      raise exception 'Review pending manual payment claims first';
    end if;
    delete from manual_payment_methods where landlord_id = auth.uid();
  else
    raise exception 'Choose a payment method to disconnect';
  end if;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'payment_method_disconnected', 'payment_account', a.id, jsonb_build_object('method', p_kind));
end $$;
revoke all on function disconnect_payment_method(text) from public, anon;
grant execute on function disconnect_payment_method(text) to authenticated;
