-- 0059: the ambassador programme.
-- People who bring landlords onto the platform earn a share of what those landlords pay for their plan.
-- Becoming one takes two admin steps: verify the person, then authorize them. Every ambassador signs in with an
-- authenticator code, sees only their own numbers, and earns nothing on free trials, only on cleared plan payments.

create type ambassador_status as enum ('applied', 'verified', 'active', 'suspended', 'terminated');

create table ambassadors (
  ambassador_id     uuid primary key references profiles(id) on delete cascade,
  status            ambassador_status not null default 'applied',
  code              text unique check (code is null or code ~ '^[A-Z0-9]{6,10}$'),
  national_id       text check (national_id is null or national_id ~ '^[0-9]{7,8}$'),
  kra_pin           text check (kra_pin is null or kra_pin ~ '^[A-Z][0-9]{9}[A-Z]$'),
  area              text check (area is null or char_length(area) between 2 and 80),
  id_front_path     text,
  id_back_path      text,
  payout_phone      text check (payout_phone is null or payout_phone ~ '^(07|01)[0-9]{8}$'),
  payout_hold_until timestamptz,                       -- a changed payout number cannot be paid to for 48 hours
  agreed_at         timestamptz,
  submitted_at      timestamptz,
  review_note       text,
  verified_by       uuid references profiles(id),
  verified_at       timestamptz,
  authorized_by     uuid references profiles(id),
  authorized_at     timestamptz,
  suspended_reason  text,
  created_at        timestamptz not null default now()
);
alter table ambassadors enable row level security;
create policy ambassadors_own on ambassadors for select to authenticated using (ambassador_id = auth.uid());
grant select on ambassadors to authenticated;

-- A landlord belongs to the ambassador whose code was used at sign-up. It is set once and never moves.
create table referrals (
  landlord_id   uuid primary key references profiles(id) on delete cascade,
  ambassador_id uuid not null references ambassadors(ambassador_id),
  code          text not null,
  voided_at     timestamptz,
  void_reason   text,
  created_at    timestamptz not null default now()
);
create index referrals_ambassador on referrals (ambassador_id);
alter table referrals enable row level security;

create table commission_statements (
  id            uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references ambassadors(ambassador_id),
  period_month  date not null,
  amount_kes    integer not null check (amount_kes > 0),
  entries       integer not null check (entries > 0),
  status        text not null default 'prepared' check (status in ('prepared', 'approved', 'paid', 'void')),
  payout_phone  text,
  approved_by   uuid references profiles(id),
  approved_at   timestamptz,
  paid_by       uuid references profiles(id),
  paid_at       timestamptz,
  mpesa_ref     text unique check (mpesa_ref is null or char_length(mpesa_ref) >= 8),
  void_reason   text,
  created_at    timestamptz not null default now()
);
alter table commission_statements enable row level security;
create policy statements_own on commission_statements for select to authenticated using (ambassador_id = auth.uid());
grant select on commission_statements to authenticated;

create table commission_entries (
  id            uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references ambassadors(ambassador_id),
  landlord_id   uuid not null,
  payment_id    uuid not null unique references subscription_payments(id),
  base_kes      integer not null check (base_kes > 0),
  rate_bp       integer not null check (rate_bp between 1 and 3000),
  amount_kes    integer not null check (amount_kes >= 0),
  month         date not null,
  status        text not null default 'accrued' check (status in ('accrued', 'statemented', 'paid', 'cancelled')),
  statement_id  uuid references commission_statements(id),
  cancel_reason text,
  created_at    timestamptz not null default now()
);
create index commission_entries_ambassador on commission_entries (ambassador_id, status);
alter table commission_entries enable row level security;
create policy entries_own on commission_entries for select to authenticated using (ambassador_id = auth.uid());
grant select on commission_entries to authenticated;

-- ---------- Their documents go in the same private bucket, in their own folder ----------
create policy ambassador_docs_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'kyc-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (select 1 from public.profiles p join public.ambassadors a on a.ambassador_id = p.id
               where p.id = auth.uid() and p.role = 'ambassador' and a.status = 'applied')
  and (select count(*) from storage.objects o where o.bucket_id = 'kyc-documents' and (storage.foldername(o.name))[1] = auth.uid()::text) < 6
);

-- ---------- Small helpers ----------
create function new_ambassador_code() returns text language plpgsql volatile set search_path = public, pg_temp as $$
declare alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := '';
    for i in 1..7 loop c := c || substr(alphabet, 1 + floor(random() * 32)::int, 1); end loop;
    exit when not exists (select 1 from ambassadors where code = c);
  end loop;
  return c;
end $$;

-- 6% up to 19 active clients, 7% from 20, 8% from 50, 10% from 100 (basis points).
create function ambassador_rate_bp(p_clients integer) returns integer language sql immutable as $$
  select case when p_clients >= 100 then 1000 when p_clients >= 50 then 800 when p_clients >= 20 then 700 else 600 end
$$;

-- Clients who paid in the 35 days before a moment, counted for the month's rate.
create function ambassador_active_clients(p_ambassador uuid, p_at timestamptz) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(distinct r.landlord_id)::int
    from referrals r join subscription_payments sp on sp.landlord_id = r.landlord_id
   where r.ambassador_id = p_ambassador and r.voided_at is null
     and sp.paid_at >= p_at - interval '35 days' and sp.paid_at < p_at
$$;

-- The signed-in ambassador, with the authenticator check every ambassador call needs.
create function ambassador_session(p_need_active boolean default false) returns ambassadors
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype;
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then raise exception 'Confirm with your authenticator app first'; end if;
  select x.* into a from ambassadors x join profiles p on p.id = x.ambassador_id where x.ambassador_id = auth.uid() and p.role = 'ambassador';
  if not found then raise exception 'Not allowed'; end if;
  if p_need_active and a.status <> 'active' then raise exception 'Your ambassador account is not active'; end if;
  return a;
end $$;

create function referral_stage(p_landlord uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p.landlord_state in ('pending_email', 'pending_phone', 'pending_kyc', 'kyc_submitted') then 'setting_up'
    when p.landlord_state = 'suspended' then 'lapsed'
    when s.landlord_id is null then 'verified'
    when s.is_trial and s.period_end >= current_date then 'trial'
    when exists (select 1 from subscription_payments x where x.landlord_id = p.id) and s.period_end >= current_date then 'paying'
    when exists (select 1 from subscription_payments x where x.landlord_id = p.id) then 'lapsed'
    else 'trial_ended' end
  from profiles p left join subscriptions s on s.landlord_id = p.id where p.id = p_landlord
$$;

-- A payout number is suspicious when another ambassador uses it or a landlord they referred owns it.
create function check_payout_phone(p_ambassador uuid, p_phone text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare other uuid; lord uuid;
begin
  select ambassador_id into other from ambassadors where payout_phone = p_phone and ambassador_id <> p_ambassador limit 1;
  if other is not null then perform raise_risk_flag('shared_payout_number', 'high', 'ambassador', p_ambassador, other, '{}'); end if;
  select r.landlord_id into lord from referrals r join profiles p on p.id = r.landlord_id
   where r.ambassador_id = p_ambassador and r.voided_at is null and p.phone = p_phone limit 1;
  if lord is not null then perform raise_risk_flag('payout_matches_referral', 'high', 'ambassador', p_ambassador, lord, '{}'); end if;
end $$;

-- ---------- Sign-up: ambassadors can register, and a landlord can arrive with a code ----------
create function record_referral(p_landlord uuid, p_code text, p_phone text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a record;
begin
  select x.ambassador_id, x.payout_phone, pr.phone into a
    from ambassadors x join profiles pr on pr.id = x.ambassador_id where x.code = p_code and x.status = 'active';
  if not found then return; end if;                                      -- an unknown or inactive code is simply ignored
  if p_phone is not null and p_phone in (coalesce(a.phone, ''), coalesce(a.payout_phone, '')) then
    perform raise_risk_flag('self_referral', 'high', 'ambassador', a.ambassador_id, p_landlord, jsonb_build_object('reason', 'same phone number'));
    return;
  end if;
  insert into referrals(landlord_id, ambassador_id, code) values (p_landlord, a.ambassador_id, p_code) on conflict do nothing;
  if (select count(*) from referrals where ambassador_id = a.ambassador_id and created_at > now() - interval '1 hour') >= 5 then
    perform raise_risk_flag('referral_burst', 'medium', 'ambassador', a.ambassador_id, md5(clock_timestamp()::text)::uuid, '{}');
  end if;
end $$;

create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'requested_role';
  r app_role;
  ph text := regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '[\s-]', '', 'g');
  google_signup boolean := coalesce(new.raw_app_meta_data ->> 'provider', '') = 'google';
  plan_choice text := coalesce((select code from plans where code = new.raw_user_meta_data ->> 'plan'), 'starter');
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
    insert into landlord_plans(landlord_id, plan_code) values (new.id, plan_choice);
    if ref_code is not null then perform record_referral(new.id, ref_code, ph); end if;
  elsif r = 'marketer' then
    insert into marketplace_marketers(marketer_id) values (new.id);
  elsif r = 'ambassador' then
    insert into ambassadors(ambassador_id) values (new.id);
  end if;
  return new;
end $$;

-- ---------- KYC approval also checks that a referral is not the ambassador referring themselves ----------
create function void_referral_if_self(p_landlord uuid, p_national_id text, p_kra_pin text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r referrals%rowtype; a ambassadors%rowtype;
begin
  select * into r from referrals where landlord_id = p_landlord and voided_at is null;
  if not found then return; end if;
  select * into a from ambassadors where ambassador_id = r.ambassador_id;
  if a.national_id = p_national_id or a.kra_pin = upper(trim(p_kra_pin)) then
    update referrals set voided_at = now(), void_reason = 'Same ID or KRA PIN as the ambassador' where landlord_id = p_landlord;
    perform raise_risk_flag('self_referral', 'high', 'ambassador', a.ambassador_id, p_landlord, jsonb_build_object('reason', 'same identity documents'));
  end if;
end $$;

create or replace function review_kyc(p_submission uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare k kyc_submissions%rowtype;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  select * into k from kyc_submissions where id = p_submission and status = 'pending' for update;
  if not found then raise exception 'Submission not found'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject'; end if;
  if p_approve and kyc_duplicate_of(k.landlord_id, k.national_id, k.kra_pin, true) is not null then
    raise exception 'This ID or KRA PIN already belongs to another landlord account. Check the Risk page before approving.';
  end if;
  update kyc_submissions set status = case when p_approve then 'approved'::kyc_status else 'rejected'::kyc_status end,
         reject_reason = case when p_approve then null else p_reason end, reviewed_by = auth.uid(), reviewed_at = now() where id = k.id;
  update profiles set landlord_state = case when p_approve then 'kyc_approved'::landlord_state else 'pending_kyc'::landlord_state end where id = k.landlord_id;
  if p_approve then
    perform void_referral_if_self(k.landlord_id, k.national_id, k.kra_pin);
    perform start_trial(k.landlord_id);
  end if;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), case when p_approve then 'kyc_approved' else 'kyc_rejected' end, 'kyc', k.landlord_id, jsonb_build_object('reason', p_reason));
end $$;

-- ---------- Commission accrues by itself when a referred landlord's plan payment clears ----------
create function accrue_commission() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare ref referrals%rowtype; a ambassadors%rowtype; m date; bp int;
begin
  select * into ref from referrals where landlord_id = new.landlord_id and voided_at is null;
  if not found then return null; end if;
  select * into a from ambassadors where ambassador_id = ref.ambassador_id;
  if a.status <> 'active' then return null; end if;
  m := date_trunc('month', new.paid_at at time zone 'Africa/Nairobi')::date;
  bp := ambassador_rate_bp(ambassador_active_clients(a.ambassador_id, m::timestamp at time zone 'Africa/Nairobi'));
  insert into commission_entries(ambassador_id, landlord_id, payment_id, base_kes, rate_bp, amount_kes, month)
    values (a.ambassador_id, new.landlord_id, new.id, new.amount_kes, bp, round(new.amount_kes * bp / 10000.0)::int, m);
  return null;
end $$;
create trigger subscription_payments_commission after insert on subscription_payments for each row execute function accrue_commission();

-- ---------- What an ambassador sees (only their own, masked names, and only with the authenticator code) ----------
create function submit_ambassador_application(p_national_id text, p_kra_pin text, p_area text, p_payout_phone text, p_front text, p_back text, p_agree boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype; pr profiles%rowtype; ph text; dup uuid; kra text := upper(trim(coalesce(p_kra_pin, '')));
begin
  a := ambassador_session();
  if a.status <> 'applied' then raise exception 'Your application has already been reviewed'; end if;
  if a.submitted_at is not null then raise exception 'Your application is waiting for review'; end if;
  select * into pr from profiles where id = auth.uid();
  if not pr.email_verified then raise exception 'Confirm your email first'; end if;
  if not coalesce(p_agree, false) then raise exception 'Accept the ambassador agreement to continue'; end if;
  ph := regexp_replace(regexp_replace(regexp_replace(coalesce(p_payout_phone, ''), '[\s-]', '', 'g'), '^\+254', '0'), '^254', '0');
  if ph !~ '^(07|01)[0-9]{8}$' then raise exception 'Enter a valid M-Pesa number'; end if;
  if coalesce(p_national_id, '') !~ '^[0-9]{7,8}$' then raise exception 'Enter your national ID number'; end if;
  if kra !~ '^[A-Z][0-9]{9}[A-Z]$' then raise exception 'Enter a valid KRA PIN'; end if;
  if char_length(trim(coalesce(p_area, ''))) < 2 then raise exception 'Say where you will work'; end if;
  if p_front is null or p_back is null or split_part(p_front, '/', 1) <> auth.uid()::text or split_part(p_back, '/', 1) <> auth.uid()::text then
    raise exception 'Upload both sides of your ID';
  end if;
  update ambassadors set national_id = p_national_id, kra_pin = kra, area = trim(p_area), payout_phone = ph,
         id_front_path = p_front, id_back_path = p_back, agreed_at = now(), submitted_at = now(), review_note = null
   where ambassador_id = auth.uid();
  dup := kyc_duplicate_of(auth.uid(), p_national_id, kra, false);
  if dup is null then
    select ambassador_id into dup from ambassadors where ambassador_id <> auth.uid() and (national_id = p_national_id or kra_pin = kra) limit 1;
  end if;
  if dup is not null then perform raise_risk_flag('duplicate_identity', 'high', 'ambassador', auth.uid(), dup, '{}'); end if;
  perform check_payout_phone(auth.uid(), ph);
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_applied', 'ambassador', auth.uid(), '{}');
end $$;

-- Changing where commission is paid is the most useful thing a thief or a cheat can do, so it waits 48 hours and is flagged.
create function set_ambassador_payout_phone(p_phone text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype; ph text;
begin
  a := ambassador_session();
  ph := regexp_replace(regexp_replace(regexp_replace(coalesce(p_phone, ''), '[\s-]', '', 'g'), '^\+254', '0'), '^254', '0');
  if ph !~ '^(07|01)[0-9]{8}$' then raise exception 'Enter a valid M-Pesa number'; end if;
  if ph = a.payout_phone then return; end if;
  if a.status = 'applied' then
    update ambassadors set payout_phone = ph where ambassador_id = a.ambassador_id;
  else
    update ambassadors set payout_phone = ph, payout_hold_until = now() + interval '48 hours' where ambassador_id = a.ambassador_id;
    perform raise_risk_flag('payout_number_changed', 'medium', 'ambassador', a.ambassador_id, md5(clock_timestamp()::text)::uuid, '{}');
  end if;
  perform check_payout_phone(a.ambassador_id, ph);
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_payout_phone_changed', 'ambassador', a.ambassador_id, '{}');
end $$;

create function my_ambassador() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype; clients int; nxt int;
begin
  a := ambassador_session();
  clients := ambassador_active_clients(a.ambassador_id, now());
  nxt := case when clients < 20 then 20 when clients < 50 then 50 when clients < 100 then 100 end;
  return jsonb_build_object(
    'status', a.status, 'code', a.code, 'area', a.area, 'payoutPhone', a.payout_phone, 'payoutHoldUntil', a.payout_hold_until,
    'submitted', a.submitted_at is not null, 'reviewNote', a.review_note, 'suspendedReason', a.suspended_reason,
    'activeClients', clients, 'rateBp', ambassador_rate_bp(clients), 'nextTierAt', nxt, 'nextTierRateBp', case when nxt is null then null else ambassador_rate_bp(nxt) end,
    'funnel', (select jsonb_build_object(
        'signedUp', count(*), 'settingUp', count(*) filter (where s = 'setting_up'), 'verified', count(*) filter (where s = 'verified'),
        'trial', count(*) filter (where s = 'trial'), 'paying', count(*) filter (where s = 'paying'),
        'lapsed', count(*) filter (where s in ('lapsed', 'trial_ended')))
        from (select referral_stage(r.landlord_id) s from referrals r where r.ambassador_id = a.ambassador_id and r.voided_at is null) x),
    'accruedKes', coalesce((select sum(amount_kes) from commission_entries where ambassador_id = a.ambassador_id and status = 'accrued'), 0),
    'preparedKes', coalesce((select sum(amount_kes) from commission_entries where ambassador_id = a.ambassador_id and status = 'statemented'), 0),
    'paidKes', coalesce((select sum(amount_kes) from commission_entries where ambassador_id = a.ambassador_id and status = 'paid'), 0),
    'thisMonthKes', coalesce((select sum(amount_kes) from commission_entries where ambassador_id = a.ambassador_id and status <> 'cancelled'
                               and month = date_trunc('month', now() at time zone 'Africa/Nairobi')::date), 0));
end $$;

create function my_referrals() returns table (masked_name text, plan_code text, stage text, since date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype;
begin
  a := ambassador_session();
  return query
    select initcap(split_part(coalesce(p.full_name, 'Landlord'), ' ', 1))
             || coalesce(' ' || upper(left(nullif(split_part(coalesce(p.full_name, ''), ' ', 2), ''), 1)) || '.', ''),
           coalesce(lp.plan_code, 'starter'), referral_stage(r.landlord_id), r.created_at::date
      from referrals r join profiles p on p.id = r.landlord_id left join landlord_plans lp on lp.landlord_id = r.landlord_id
     where r.ambassador_id = a.ambassador_id and r.voided_at is null
     order by r.created_at desc limit 500;
end $$;

create function my_statements() returns table (id uuid, period_month date, amount_kes integer, entries integer, status text, mpesa_ref text, paid_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype;
begin
  a := ambassador_session();
  return query select s.id, s.period_month, s.amount_kes, s.entries, s.status, s.mpesa_ref, s.paid_at
                 from commission_statements s where s.ambassador_id = a.ambassador_id and s.status <> 'void' order by s.created_at desc limit 60;
end $$;

create function my_commissions(p_limit integer default 50) returns table (month date, masked_name text, base_kes integer, rate_bp integer, amount_kes integer, status text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype;
begin
  a := ambassador_session();
  return query
    select e.month,
           initcap(split_part(coalesce(p.full_name, 'Landlord'), ' ', 1))
             || coalesce(' ' || upper(left(nullif(split_part(coalesce(p.full_name, ''), ' ', 2), ''), 1)) || '.', ''),
           e.base_kes, e.rate_bp, e.amount_kes, e.status
      from commission_entries e left join profiles p on p.id = e.landlord_id
     where e.ambassador_id = a.ambassador_id order by e.created_at desc limit least(greatest(p_limit, 1), 200);
end $$;

-- ---------- What the admin sees and does ----------
create view admin_ambassadors as
select a.ambassador_id as id, p.full_name, p.email, p.phone, a.status, a.code, a.area, a.national_id, a.kra_pin, a.payout_phone, a.payout_hold_until,
       a.id_front_path, a.id_back_path, a.submitted_at, a.verified_at, a.authorized_at, a.suspended_reason, a.review_note, a.created_at,
       (select count(*) from referrals r where r.ambassador_id = a.ambassador_id and r.voided_at is null)::int as referrals,
       (select count(distinct r.landlord_id) from referrals r join subscription_payments sp on sp.landlord_id = r.landlord_id
         where r.ambassador_id = a.ambassador_id and r.voided_at is null and sp.paid_at >= now() - interval '35 days')::int as active_clients,
       coalesce((select sum(c.amount_kes) from commission_entries c where c.ambassador_id = a.ambassador_id and c.status = 'accrued'), 0)::int as accrued_kes,
       coalesce((select sum(c.amount_kes) from commission_entries c where c.ambassador_id = a.ambassador_id and c.status = 'paid'), 0)::int as paid_kes
  from ambassadors a join profiles p on p.id = a.ambassador_id
 where is_admin();
grant select on admin_ambassadors to authenticated;

create view admin_commission_statements as
select s.id, s.ambassador_id, p.full_name, a.status as ambassador_status, a.payout_phone as current_payout_phone, a.payout_hold_until,
       s.period_month, s.amount_kes, s.entries, s.status, s.payout_phone, s.approved_at, s.paid_at, s.mpesa_ref, s.void_reason, s.created_at
  from commission_statements s join ambassadors a on a.ambassador_id = s.ambassador_id join profiles p on p.id = s.ambassador_id
 where is_admin();
grant select on admin_commission_statements to authenticated;

create function more_than_one_admin() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (select count(*) from profiles where role = 'admin') > 1
$$;

create function admin_verify_ambassador(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  update ambassadors set status = 'verified', verified_by = auth.uid(), verified_at = now(), review_note = nullif(trim(coalesce(p_note, '')), '')
   where ambassador_id = p_id and status = 'applied' and submitted_at is not null;
  if not found then raise exception 'There is no submitted application to verify'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_verified', 'ambassador', p_id, jsonb_build_object('note', p_note));
end $$;

create function admin_return_application(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Tell them what to fix'; end if;
  update ambassadors set submitted_at = null, review_note = trim(p_reason) where ambassador_id = p_id and status = 'applied' and submitted_at is not null;
  if not found then raise exception 'There is no submitted application to return'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_returned', 'ambassador', p_id, jsonb_build_object('reason', p_reason));
end $$;

create function admin_authorize_ambassador(p_id uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare a ambassadors%rowtype; c text;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  select * into a from ambassadors where ambassador_id = p_id and status = 'verified' for update;
  if not found then raise exception 'Verify the application first'; end if;
  if more_than_one_admin() and a.verified_by = auth.uid() then raise exception 'A different admin must authorize this ambassador'; end if;
  c := new_ambassador_code();
  update ambassadors set status = 'active', code = c, authorized_by = auth.uid(), authorized_at = now() where ambassador_id = p_id;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_authorized', 'ambassador', p_id, jsonb_build_object('code', c));
  return c;
end $$;

create function admin_suspend_ambassador(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a short reason'; end if;
  update ambassadors set status = 'suspended', suspended_reason = trim(p_reason) where ambassador_id = p_id and status = 'active';
  if not found then raise exception 'Only an active ambassador can be suspended'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_suspended', 'ambassador', p_id, jsonb_build_object('reason', p_reason));
end $$;

create function admin_reinstate_ambassador(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  update ambassadors set status = 'active', suspended_reason = null where ambassador_id = p_id and status = 'suspended';
  if not found then raise exception 'Only a suspended ambassador can be reinstated'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_reinstated', 'ambassador', p_id, '{}');
end $$;

create function admin_terminate_ambassador(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a short reason'; end if;
  update ambassadors set status = 'terminated', suspended_reason = trim(p_reason) where ambassador_id = p_id and status <> 'terminated';
  if not found then raise exception 'Ambassador not found'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'ambassador_terminated', 'ambassador', p_id, jsonb_build_object('reason', p_reason));
end $$;

-- Statements: all accrued commission up to and including a finished month, one statement per ambassador.
create function prepare_commission_statements(p_month date) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; sid uuid; total int; cnt int; n int := 0;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date then raise exception 'Give the first day of a month'; end if;
  if p_month >= date_trunc('month', now() at time zone 'Africa/Nairobi')::date then raise exception 'Statements are made after the month has ended'; end if;
  for r in select e.ambassador_id from commission_entries e join ambassadors a on a.ambassador_id = e.ambassador_id
            where e.status = 'accrued' and e.month <= p_month and a.status = 'active' group by e.ambassador_id loop
    select coalesce(sum(amount_kes), 0), count(*) into total, cnt from commission_entries
     where ambassador_id = r.ambassador_id and status = 'accrued' and month <= p_month;
    if total <= 0 then continue; end if;
    insert into commission_statements(ambassador_id, period_month, amount_kes, entries) values (r.ambassador_id, p_month, total, cnt) returning id into sid;
    update commission_entries set status = 'statemented', statement_id = sid where ambassador_id = r.ambassador_id and status = 'accrued' and month <= p_month;
    n := n + 1;
  end loop;
  return n;
end $$;

create function admin_prepare_statements(p_month date) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  n := prepare_commission_statements(p_month);
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'commission_statements_prepared', 'commission', null, jsonb_build_object('month', p_month, 'count', n));
  return n;
end $$;

create function admin_approve_statement(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s commission_statements%rowtype; a ambassadors%rowtype;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  select * into s from commission_statements where id = p_id and status = 'prepared' for update;
  if not found then raise exception 'Statement not found'; end if;
  select * into a from ambassadors where ambassador_id = s.ambassador_id;
  if a.status <> 'active' then raise exception 'This ambassador is not active'; end if;
  if a.payout_phone is null then raise exception 'This ambassador has no payout number'; end if;
  if a.payout_hold_until is not null and a.payout_hold_until > now() then
    raise exception 'The payout number changed recently. Payouts wait until %', to_char(a.payout_hold_until at time zone 'Africa/Nairobi', 'DD Mon HH24:MI');
  end if;
  if more_than_one_admin() and a.authorized_by = auth.uid() then raise exception 'Another admin must approve payouts to an ambassador you authorized'; end if;
  update commission_statements set status = 'approved', approved_by = auth.uid(), approved_at = now(), payout_phone = a.payout_phone where id = p_id;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'commission_statement_approved', 'commission', p_id, jsonb_build_object('amount', s.amount_kes));
end $$;

create function admin_mark_statement_paid(p_id uuid, p_ref text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s commission_statements%rowtype; ref text := upper(trim(coalesce(p_ref, '')));
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(ref) < 8 then raise exception 'Enter the full M-Pesa reference'; end if;
  select * into s from commission_statements where id = p_id and status = 'approved' for update;
  if not found then raise exception 'Approve the statement first'; end if;
  if exists (select 1 from commission_statements where mpesa_ref = ref) then raise exception 'That M-Pesa reference is already used'; end if;
  update commission_statements set status = 'paid', paid_by = auth.uid(), paid_at = now(), mpesa_ref = ref where id = p_id;
  update commission_entries set status = 'paid' where statement_id = p_id and status = 'statemented';
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'commission_statement_paid', 'commission', p_id, jsonb_build_object('ref', ref, 'amount', s.amount_kes));
end $$;

create function admin_void_statement(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a short reason'; end if;
  update commission_statements set status = 'void', void_reason = trim(p_reason) where id = p_id and status in ('prepared', 'approved');
  if not found then raise exception 'Only an unpaid statement can be voided'; end if;
  update commission_entries set status = 'accrued', statement_id = null where statement_id = p_id and status = 'statemented';
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'commission_statement_voided', 'commission', p_id, jsonb_build_object('reason', p_reason));
end $$;

create function admin_cancel_commission(p_entry uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a short reason'; end if;
  update commission_entries set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_entry and status = 'accrued';
  if not found then raise exception 'Only commission that is not yet on a statement can be cancelled'; end if;
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'commission_cancelled', 'commission', p_entry, jsonb_build_object('reason', p_reason));
end $$;

-- ---------- The nightly scan: patterns that only show up across many rows ----------
create function scan_risk_signals() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; fid uuid; n int := 0; held int;
begin
  -- An ambassador whose referrals never add a house or pay: five or more, each older than two weeks.
  for r in select a.ambassador_id from ambassadors a where a.status = 'active' and (
             select count(*) from referrals x where x.ambassador_id = a.ambassador_id and x.voided_at is null and x.created_at < now() - interval '14 days'
                and not exists (select 1 from houses h where h.landlord_id = x.landlord_id)
                and not exists (select 1 from subscription_payments sp where sp.landlord_id = x.landlord_id)) >= 5 loop
    fid := raise_risk_flag('idle_referrals', 'medium', 'ambassador', r.ambassador_id, null, '{}');
    if fid is not null then n := n + 1; end if;
  end loop;
  -- A payout number that belongs to someone the ambassador referred.
  for r in select a.ambassador_id, x.landlord_id from ambassadors a
             join referrals x on x.ambassador_id = a.ambassador_id and x.voided_at is null
             join profiles p on p.id = x.landlord_id where a.payout_phone is not null and p.phone = a.payout_phone loop
    fid := raise_risk_flag('payout_matches_referral', 'high', 'ambassador', r.ambassador_id, r.landlord_id, '{}');
    if fid is not null then n := n + 1; end if;
  end loop;
  -- Rent that arrived but could not be matched (wrong account or amount), once a day.
  select count(*) into held from held_payments where created_at > now() - interval '1 day' and resolved_at is null;
  if held > 0 then
    fid := raise_risk_flag('payment_held', 'medium', 'system', null, md5(current_date::text)::uuid, jsonb_build_object('count', held));
    if fid is not null then n := n + 1; end if;
  end if;
  return n;
end $$;

-- ---------- Who may call what ----------
revoke all on function new_ambassador_code(), ambassador_rate_bp(integer), ambassador_active_clients(uuid, timestamptz), ambassador_session(boolean),
  referral_stage(uuid), check_payout_phone(uuid, text), record_referral(uuid, text, text), void_referral_if_self(uuid, text, text), accrue_commission(),
  more_than_one_admin(), prepare_commission_statements(date), scan_risk_signals() from public, anon, authenticated;
grant execute on function prepare_commission_statements(date), scan_risk_signals() to service_role;
revoke all on function submit_ambassador_application(text, text, text, text, text, text, boolean), set_ambassador_payout_phone(text), my_ambassador(),
  my_referrals(), my_statements(), my_commissions(integer),
  admin_verify_ambassador(uuid, text), admin_return_application(uuid, text), admin_authorize_ambassador(uuid), admin_suspend_ambassador(uuid, text),
  admin_reinstate_ambassador(uuid), admin_terminate_ambassador(uuid, text), admin_prepare_statements(date), admin_approve_statement(uuid),
  admin_mark_statement_paid(uuid, text), admin_void_statement(uuid, text), admin_cancel_commission(uuid, text) from public, anon;
grant execute on function submit_ambassador_application(text, text, text, text, text, text, boolean), set_ambassador_payout_phone(text), my_ambassador(),
  my_referrals(), my_statements(), my_commissions(integer),
  admin_verify_ambassador(uuid, text), admin_return_application(uuid, text), admin_authorize_ambassador(uuid), admin_suspend_ambassador(uuid, text),
  admin_reinstate_ambassador(uuid), admin_terminate_ambassador(uuid, text), admin_prepare_statements(date), admin_approve_statement(uuid),
  admin_mark_statement_paid(uuid, text), admin_void_statement(uuid, text), admin_cancel_commission(uuid, text) to authenticated;
