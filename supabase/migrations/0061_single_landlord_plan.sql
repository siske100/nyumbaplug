-- 0061: one plan for every landlord: KES 1,299/month for 60 houses, then KES 25 per extra house.
update landlord_plans
   set plan_code = 'pro', pending_plan_code = null, updated_at = now();

delete from plans where code in ('starter', 'standard');
update plans set name = 'Landlord', sort = 1 where code = 'pro';

alter table plans drop constraint plans_code_check;
alter table plans add constraint plans_single_landlord_plan check (code = 'pro');

-- Landlords always get the one plan; client-supplied signup metadata cannot select pricing.
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'requested_role';
  r app_role;
  ph text := regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '[\s-]', '', 'g');
  google_signup boolean := coalesce(new.raw_app_meta_data ->> 'provider', '') = 'google';
  ref_code text := nullif(upper(trim(coalesce(new.raw_user_meta_data ->> 'ref', ''))), '');
begin
  if new.raw_app_meta_data ->> 'invited_role' = 'caretaker' then
    raise exception 'Caretaker accounts are no longer supported';
  end if;
  if new.raw_app_meta_data ? 'invited_role' then
    r := (new.raw_app_meta_data ->> 'invited_role')::app_role;
  elsif requested_role in ('marketer', 'client', 'ambassador') then
    r := requested_role::app_role;
  else
    r := 'landlord';
  end if;

  ph := regexp_replace(regexp_replace(ph, '^\+254', '0'), '^254', '0');
  if ph !~ '^(07|01)[0-9]{8}$' then ph := null; end if;
  insert into profiles(id, role, email, full_name, phone, landlord_state, email_verified)
  values (new.id, r, new.email, nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''), ph,
          case when r = 'landlord' then
            (case when google_signup then
              case when ph is null then 'pending_phone' else 'pending_kyc' end
             else 'pending_email' end)::landlord_state
          end,
          coalesce(new.raw_app_meta_data ->> 'provider' = 'google', false));

  if r = 'landlord' then
    insert into sms_wallets(landlord_id) values (new.id);
    insert into payment_accounts(landlord_id) values (new.id);
    insert into landlord_plans(landlord_id, plan_code) values (new.id, 'pro');
    if ref_code is not null then perform record_referral(new.id, ref_code, ph); end if;
  elsif r = 'marketer' then
    insert into marketplace_marketers(marketer_id) values (new.id);
  elsif r = 'ambassador' then
    insert into ambassadors(ambassador_id) values (new.id);
  end if;
  return new;
end $$;

-- There are no hard caps; the subscription charge is based on the monthly peak instead.
create or replace function enforce_house_limit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return new;
end $$;

create or replace view admin_landlord_overview as
select p.id as landlord_id, p.full_name, p.email, p.phone, p.landlord_state,
       u.units, plan_price(coalesce(lp.pending_plan_code, lp.plan_code, 'pro'), greatest(u.units, coalesce(s.peak_units, 0))) as monthly_price,
       s.period_end, (s.period_end - current_date) as days_left, w.balance_kes as sms_balance,
       s.status as sub_status, s.suspended_reason,
       (select max(r.created_at) from subscription_reminders r where r.landlord_id = p.id and r.status = 'sent') as last_reminder_at,
       coalesce(lp.plan_code, 'pro') as plan_code, coalesce(s.is_trial, false) as is_trial
from profiles p
left join subscriptions s on s.landlord_id = p.id
left join landlord_plans lp on lp.landlord_id = p.id
left join sms_wallets w on w.landlord_id = p.id
cross join lateral (select coalesce(sum(h.total_units), 0)::int as units from houses h where h.landlord_id = p.id) u
where p.role = 'landlord' and is_admin();
