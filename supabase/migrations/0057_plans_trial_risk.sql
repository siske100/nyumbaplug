-- 0057: three plans with hard house limits, a 14-day trial, one landlord account per person,
-- and risk flags that land on the admin dashboard.
--
-- "House" in a plan limit means a rentable unit (houses.total_units), the same count the old price used.
-- Starter and Standard are hard caps. Only Pro may go past its limit, at KES 25 for each extra house,
-- billed on the highest number of houses held during the period.

-- ---------- Plans (public prices; changed only by a migration) ----------
create table plans (
  code              text primary key check (code in ('starter','standard','pro')),
  name              text not null,
  price_kes         integer not null check (price_kes > 0),
  house_limit       integer not null check (house_limit > 0),
  extra_house_price integer check (extra_house_price is null or extra_house_price > 0),   -- null = hard cap
  sort              smallint not null unique
);
insert into plans(code, name, price_kes, house_limit, extra_house_price, sort) values
  ('starter',  'Starter',  499, 15, null, 1),
  ('standard', 'Standard', 999, 40, null, 2),
  ('pro',      'Pro',     1299, 60,   25, 3);
alter table plans enable row level security;
create policy plans_read on plans for select to anon, authenticated using (true);
grant select on plans to anon, authenticated;

create function trial_days() returns integer language sql immutable as $$ select 14 $$;

create function plan_price(p_plan text, p_units integer) returns integer language sql stable as $$
  select pl.price_kes + case when pl.extra_house_price is null then 0 else greatest(0, p_units - pl.house_limit) * pl.extra_house_price end
    from plans pl where pl.code = p_plan
$$;

-- ---------- Which plan each landlord is on ----------
create table landlord_plans (
  landlord_id       uuid primary key references profiles(id) on delete cascade,
  plan_code         text not null references plans(code),
  pending_plan_code text references plans(code),      -- a change waiting for payment or for the next renewal
  updated_at        timestamptz not null default now()
);
alter table landlord_plans enable row level security;
create policy landlord_plans_own on landlord_plans for select to authenticated using (landlord_id = auth.uid());
grant select on landlord_plans to authenticated;       -- writes happen only inside the functions below

-- Existing landlords start on the smallest plan that fits the houses they already have.
insert into landlord_plans(landlord_id, plan_code)
select p.id,
       coalesce((select pl.code from plans pl
                  where pl.house_limit >= coalesce((select sum(h.total_units) from houses h where h.landlord_id = p.id), 0)
                  order by pl.sort limit 1), 'pro')
  from profiles p where p.role = 'landlord'
on conflict do nothing;

alter table subscriptions add column is_trial boolean not null default false;
alter table subscriptions add column peak_units integer not null default 0;
update subscriptions set peak_units = units_billed;

-- ---------- Hard limit on houses, and the peak that Pro is billed on ----------
create function enforce_house_limit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare pl plans%rowtype; total int;
begin
  select p.* into pl from landlord_plans lp join plans p on p.code = lp.plan_code where lp.landlord_id = new.landlord_id;
  if not found then select * into pl from plans where code = 'starter'; end if;
  if pl.extra_house_price is not null then return new; end if;                  -- Pro may grow, and pays for it
  total := landlord_units(new.landlord_id) - case when tg_op = 'UPDATE' then old.total_units else 0 end + new.total_units;
  if total > pl.house_limit and (tg_op = 'INSERT' or new.total_units > old.total_units) then
    raise exception 'Your % plan allows up to % houses. Upgrade your plan to add more.', pl.name, pl.house_limit;
  end if;
  return new;
end $$;
create trigger houses_plan_limit before insert or update of total_units on houses for each row execute function enforce_house_limit();

create function track_peak_units() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update subscriptions set peak_units = greatest(peak_units, landlord_units(new.landlord_id)) where landlord_id = new.landlord_id;
  return null;
end $$;
create trigger houses_peak after insert or update of total_units on houses for each row execute function track_peak_units();

-- ---------- The amount a landlord owes right now ----------
-- 'renewal': the plan's price, plus Pro's extra houses (highest count this period).
-- 'upgrade': mid-period move to a dearer plan; the difference for the days left, rounded up.
create function subscription_quote(p_landlord uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare lp landlord_plans%rowtype; cur plans%rowtype; tgt plans%rowtype; s subscriptions%rowtype; has_s boolean;
        units int; peak int; amt int; kind text; days_left int;
begin
  select * into lp from landlord_plans where landlord_id = p_landlord;
  if not found then raise exception 'Landlord not found'; end if;
  select * into cur from plans where code = lp.plan_code;
  select * into tgt from plans where code = coalesce(lp.pending_plan_code, lp.plan_code);
  select * into s from subscriptions where landlord_id = p_landlord;
  has_s := found;
  units := landlord_units(p_landlord);
  peak := greatest(units, case when has_s then s.peak_units else 0 end);
  if has_s and s.status = 'active' and not s.is_trial and s.period_end >= current_date and tgt.price_kes > cur.price_kes then
    days_left := greatest(1, least(30, s.period_end - current_date));
    amt := ceil((tgt.price_kes - cur.price_kes) * days_left / 30.0)::int;
    kind := 'upgrade';
  else
    amt := plan_price(tgt.code, peak);
    kind := 'renewal';
  end if;
  return jsonb_build_object('kind', kind, 'plan', tgt.code, 'amount', amt, 'units', units,
    'extra_units', case when tgt.extra_house_price is null then 0 else greatest(0, peak - tgt.house_limit) end);
end $$;

create function my_subscription_quote() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select subscription_quote(auth.uid())
$$;

-- A landlord picks or changes plan. Before the first payment, or during the trial, it takes effect at once.
-- After that an upgrade waits for its prorated payment and a downgrade waits for the next renewal.
create function choose_plan(p_plan text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare lp landlord_plans%rowtype; cur plans%rowtype; tgt plans%rowtype; s subscriptions%rowtype; has_s boolean; units int; st landlord_state;
begin
  select landlord_state into st from profiles where id = auth.uid() and role = 'landlord';
  if not found then raise exception 'Not allowed'; end if;
  if st = 'suspended' then raise exception 'Your account is suspended. Call customer care on 0799326074'; end if;
  select * into lp from landlord_plans where landlord_id = auth.uid();
  if not found then raise exception 'Not allowed'; end if;
  select * into tgt from plans where code = p_plan;
  if not found then raise exception 'Unknown plan'; end if;
  select * into cur from plans where code = lp.plan_code;
  units := landlord_units(auth.uid());
  if tgt.extra_house_price is null and units > tgt.house_limit then
    raise exception 'You have % houses. % allows up to %. Remove houses or choose a larger plan', units, tgt.name, tgt.house_limit;
  end if;
  select * into s from subscriptions where landlord_id = auth.uid();
  has_s := found;
  if not has_s or s.is_trial or s.status <> 'active' or s.period_end < current_date then
    update landlord_plans set plan_code = tgt.code, pending_plan_code = null, updated_at = now() where landlord_id = auth.uid();
  elsif tgt.code = cur.code then
    update landlord_plans set pending_plan_code = null, updated_at = now() where landlord_id = auth.uid();
  else
    update landlord_plans set pending_plan_code = tgt.code, updated_at = now() where landlord_id = auth.uid();
  end if;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'plan_chosen', 'subscription', auth.uid(), jsonb_build_object('plan', tgt.code, 'from', cur.code));
end $$;

-- ---------- Risk flags: signals the admin can monitor, suspend on, or dismiss ----------
create table risk_flags (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (char_length(kind) between 3 and 60),
  severity     text not null check (severity in ('low','medium','high')),
  subject_kind text not null check (subject_kind in ('landlord','ambassador','tenant','admin','system')),
  subject_id   uuid,
  related_id   uuid,
  detail       jsonb not null default '{}',
  created_at   timestamptz not null default now()
);
create unique index risk_flags_once on risk_flags (kind, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(related_id, '00000000-0000-0000-0000-000000000000'::uuid));
select make_append_only('risk_flags');

create table risk_flag_actions (
  id      bigint generated always as identity primary key,
  flag_id uuid not null references risk_flags(id),
  action  text not null check (action in ('monitor','suspend','dismiss','reopen')),
  note    text not null check (char_length(trim(note)) >= 5),
  actor   uuid not null,
  at      timestamptz not null default now()
);
select make_append_only('risk_flag_actions');
alter table risk_flags enable row level security;
alter table risk_flag_actions enable row level security;
create policy risk_flags_admin on risk_flags for select to authenticated using (is_admin());
create policy risk_flag_actions_admin on risk_flag_actions for select to authenticated using (is_admin());
grant select on risk_flags, risk_flag_actions to authenticated;

create function raise_risk_flag(p_kind text, p_severity text, p_subject_kind text, p_subject uuid, p_related uuid default null, p_detail jsonb default '{}')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare fid uuid;
begin
  insert into risk_flags(kind, severity, subject_kind, subject_id, related_id, detail)
    values (p_kind, p_severity, p_subject_kind, p_subject, p_related, p_detail)
  on conflict do nothing returning id into fid;
  return fid;
end $$;

create view admin_risk_flags as
select f.id, f.kind, f.severity, f.subject_kind, f.subject_id, f.related_id, f.detail, f.created_at,
       coalesce(case a.action when 'monitor' then 'monitoring' when 'suspend' then 'suspended' when 'dismiss' then 'dismissed' else 'open' end, 'open') as status,
       a.note as last_note, a.at as last_action_at,
       sp.full_name as subject_name, sp.email as subject_email, rp.full_name as related_name
  from risk_flags f
  left join lateral (select x.action, x.note, x.at from risk_flag_actions x where x.flag_id = f.id order by x.id desc limit 1) a on true
  left join profiles sp on sp.id = f.subject_id
  left join profiles rp on rp.id = f.related_id
 where is_admin();
grant select on admin_risk_flags to authenticated;

create function admin_review_flag(p_flag uuid, p_action text, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f risk_flags%rowtype;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if p_action not in ('monitor','suspend','dismiss','reopen') then raise exception 'Unknown action'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'Write a short note on why'; end if;
  select * into f from risk_flags where id = p_flag;
  if not found then raise exception 'Flag not found'; end if;
  if p_action = 'suspend' then
    if f.subject_kind <> 'landlord' then raise exception 'Only landlords can be suspended from here'; end if;
    perform admin_suspend_landlord(f.subject_id, p_note);
  end if;
  insert into risk_flag_actions(flag_id, action, note, actor) values (p_flag, p_action, trim(p_note), auth.uid());
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'risk_flag_' || p_action, 'risk_flag', p_flag, jsonb_build_object('kind', f.kind, 'subject', f.subject_id));
end $$;

-- ---------- One person, one landlord account, one trial ----------
-- A private key kept only inside the database turns ID, KRA PIN and phone into hashes for trial_claims.
-- Claims outlive an account on purpose: they stop the same person claiming a second trial.
create table app_secrets (name text primary key, value text not null);
alter table app_secrets enable row level security;
revoke all on app_secrets from public, anon, authenticated, service_role;
insert into app_secrets(name, value) values ('identity_pepper', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

create function identity_hash(p_kind text, p_value text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select encode(sha256(convert_to((select value from app_secrets where name = 'identity_pepper') || ':' || p_kind || ':' || upper(trim(p_value)), 'utf8')), 'hex')
$$;

create table trial_claims (
  id         uuid primary key default gen_random_uuid(),
  landlord_id uuid not null,                                  -- no foreign key: the claim must survive the account
  kind       text not null check (kind in ('national_id','kra_pin','phone')),
  value_hash text not null,
  created_at timestamptz not null default now(),
  unique (kind, value_hash)
);
alter table trial_claims enable row level security;
select make_append_only('trial_claims');

create function kyc_duplicate_of(p_landlord uuid, p_national_id text, p_kra_pin text, p_only_approved boolean) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select k.landlord_id from kyc_submissions k
   where k.landlord_id <> p_landlord
     and (k.national_id = p_national_id or k.kra_pin = upper(trim(p_kra_pin)))
     and (k.status = 'approved' or (not p_only_approved and k.status = 'pending'))
   limit 1
$$;

-- Starts the 14 days once a landlord is verified. Returns false (and raises a flag) when this person already had a trial.
create function start_trial(p_landlord uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare p profiles%rowtype; k kyc_submissions%rowtype; clash record; units int;
begin
  select * into p from profiles where id = p_landlord and role = 'landlord' and landlord_state = 'kyc_approved';
  if not found then return false; end if;
  if exists (select 1 from subscriptions where landlord_id = p_landlord) then return false; end if;
  select * into k from kyc_submissions where landlord_id = p_landlord and status = 'approved' order by created_at desc limit 1;
  if not found then return false; end if;

  select tc.landlord_id as other_id, array_agg(tc.kind) as matched into clash
    from trial_claims tc
   where tc.landlord_id <> p_landlord
     and ((tc.kind = 'national_id' and tc.value_hash = identity_hash('national_id', k.national_id))
       or (tc.kind = 'kra_pin'     and tc.value_hash = identity_hash('kra_pin', k.kra_pin))
       or (tc.kind = 'phone'       and p.phone is not null and tc.value_hash = identity_hash('phone', p.phone)))
   group by tc.landlord_id limit 1;
  if found then
    perform raise_risk_flag('trial_reuse', 'medium', 'landlord', p_landlord, clash.other_id, jsonb_build_object('matched', clash.matched));
    return false;
  end if;

  insert into trial_claims(landlord_id, kind, value_hash) values
    (p_landlord, 'national_id', identity_hash('national_id', k.national_id)),
    (p_landlord, 'kra_pin',     identity_hash('kra_pin', k.kra_pin))
  on conflict do nothing;
  if p.phone is not null then
    insert into trial_claims(landlord_id, kind, value_hash) values (p_landlord, 'phone', identity_hash('phone', p.phone)) on conflict do nothing;
  end if;

  units := landlord_units(p_landlord);
  insert into subscriptions(landlord_id, period_start, period_end, units_billed, amount_kes, status, is_trial, peak_units)
    values (p_landlord, current_date, current_date + trial_days(), units, 0, 'active', true, units);
  update profiles set landlord_state = 'active' where id = p_landlord;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'trial_started', 'subscription', p_landlord, jsonb_build_object('days', trial_days()));
  return true;
end $$;

-- ---------- Sign-up remembers the plan the person picked (a preference, never a privilege) ----------
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'requested_role';
  r app_role;
  ph text := regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '[\s-]', '', 'g');
  google_signup boolean := coalesce(new.raw_app_meta_data ->> 'provider', '') = 'google';
  plan_choice text := coalesce((select code from plans where code = new.raw_user_meta_data ->> 'plan'), 'starter');
begin
  if new.raw_app_meta_data ->> 'invited_role' = 'caretaker' then
    raise exception 'Caretaker accounts are no longer supported';
  end if;
  if new.raw_app_meta_data ? 'invited_role' then
    r := (new.raw_app_meta_data ->> 'invited_role')::app_role;
  elsif requested_role in ('marketer','client') then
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
  elsif r = 'marketer' then
    insert into marketplace_marketers(marketer_id) values (new.id);
  end if;
  return new;
end $$;

-- ---------- KYC: flag a second account on the same ID, block approving it, and start the trial on approval ----------
create or replace function submit_kyc(p_national_id text, p_kra_pin text, p_front text, p_back text, p_kra text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare st landlord_state; n int; new_id uuid; dup uuid;
begin
  select landlord_state into st from profiles where id = auth.uid() and role = 'landlord';
  if st is distinct from 'pending_kyc' then raise exception 'Documents cannot be submitted right now'; end if;
  select count(*) into n from kyc_submissions where landlord_id = auth.uid();
  if n >= 3 then raise exception 'Maximum attempts reached. Contact support'; end if;
  insert into kyc_submissions(landlord_id, national_id, kra_pin, id_front_path, id_back_path, kra_path, attempt)
    values (auth.uid(), p_national_id, upper(trim(p_kra_pin)), p_front, p_back, p_kra, n + 1) returning id into new_id;
  update profiles set landlord_state = 'kyc_submitted' where id = auth.uid();
  dup := kyc_duplicate_of(auth.uid(), p_national_id, p_kra_pin, false);
  if dup is not null then
    perform raise_risk_flag('duplicate_identity', 'high', 'landlord', auth.uid(), dup, jsonb_build_object('submission', new_id));
  end if;
  return new_id;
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
  if p_approve then perform start_trial(k.landlord_id); end if;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), case when p_approve then 'kyc_approved' else 'kyc_rejected' end, 'kyc', k.landlord_id, jsonb_build_object('reason', p_reason));
end $$;

-- ---------- Paying: the database decides the amount ----------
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
    if p.role <> 'marketer' or not p.email_verified or not p.phone_verified then raise exception 'Verify your email and phone first'; end if;
    if not exists (select 1 from marketplace_marketers where marketer_id = p_landlord and status = 'pending_activation') then
      raise exception 'This marketer account is already active or unavailable';
    end if;
    if p_reference is not null or p_amount <> 699 then raise exception 'Marketer activation costs KES 699'; end if;
  elsif p_purpose = 'viewing_fee' then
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

create or replace function activate_subscription(p_landlord uuid, p_ref text, p_amount integer, p_actor uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare p profiles%rowtype; q jsonb; s subscriptions%rowtype; has_s boolean; start_on date; units int; np plans%rowtype; price int;
begin
  if exists (select 1 from subscription_payments where provider_ref = p_ref) then return; end if;   -- idempotent
  select * into p from profiles where id = p_landlord and role = 'landlord';
  if not found then raise exception 'Landlord not found'; end if;
  if p.landlord_state not in ('kyc_approved','active','expired','suspended') then
    raise exception 'Complete verification before paying the subscription';
  end if;
  q := subscription_quote(p_landlord);
  price := (q ->> 'amount')::int;
  if p_amount < price then raise exception 'Amount is below the price of %', price; end if;
  units := landlord_units(p_landlord);
  select * into np from plans where code = q ->> 'plan';
  select * into s from subscriptions where landlord_id = p_landlord;
  has_s := found;

  if q ->> 'kind' = 'upgrade' then
    -- the period stays as it is; only the plan changes
    update landlord_plans set plan_code = np.code, pending_plan_code = null, updated_at = now() where landlord_id = p_landlord;
    update subscriptions set updated_at = now() where landlord_id = p_landlord;
  else
    if np.extra_house_price is null and units > np.house_limit then
      raise exception 'You have % houses. % allows up to %. Choose a larger plan', units, np.name, np.house_limit;
    end if;
    update landlord_plans set plan_code = np.code, pending_plan_code = null, updated_at = now() where landlord_id = p_landlord;
    -- paying during a trial (or early) starts the paid month when the current period ends
    start_on := case when has_s and p.landlord_state = 'active' then greatest(s.period_end, current_date) else current_date end;
    insert into subscriptions(landlord_id, period_start, period_end, units_billed, amount_kes, status, is_trial, peak_units)
      values (p_landlord, start_on, start_on + 30, greatest(units, case when has_s then s.peak_units else 0 end), price, 'active', false, units)
    on conflict (landlord_id) do update
      set period_start = excluded.period_start, period_end = excluded.period_end, units_billed = excluded.units_billed,
          amount_kes = excluded.amount_kes, status = 'active', is_trial = false, peak_units = excluded.peak_units,
          suspended_reason = null, updated_at = now();
  end if;
  insert into subscription_payments(landlord_id, amount_kes, provider_ref, recorded_by) values (p_landlord, p_amount, p_ref, p_actor);
  update profiles set landlord_state = 'active' where id = p_landlord;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (coalesce(p_actor, auth.uid()), 'subscription_activated', 'subscription', p_landlord,
            jsonb_build_object('ref', p_ref, 'amount', p_amount, 'units', units, 'plan', np.code, 'kind', q ->> 'kind'));
end $$;

-- ---------- Admin overview now shows the plan and trial; the old single price function goes ----------
create or replace view admin_landlord_overview as
select p.id as landlord_id, p.full_name, p.email, p.phone, p.landlord_state,
       u.units, plan_price(coalesce(lp.pending_plan_code, lp.plan_code, 'starter'), greatest(u.units, coalesce(s.peak_units, 0))) as monthly_price,
       s.period_end, (s.period_end - current_date) as days_left, w.balance_kes as sms_balance,
       s.status as sub_status, s.suspended_reason,
       (select max(r.created_at) from subscription_reminders r where r.landlord_id = p.id and r.status = 'sent') as last_reminder_at,
       coalesce(lp.plan_code, 'starter') as plan_code, coalesce(s.is_trial, false) as is_trial
from profiles p
left join subscriptions s on s.landlord_id = p.id
left join landlord_plans lp on lp.landlord_id = p.id
left join sms_wallets w on w.landlord_id = p.id
cross join lateral (select coalesce(sum(h.total_units), 0)::int as units from houses h where h.landlord_id = p.id) u
where p.role = 'landlord' and is_admin();
-- The admin's payment reminder quotes the landlord's real current amount.
create or replace function claim_subscription_reminder(p_admin uuid, p_landlord uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p profiles%rowtype; s subscriptions%rowtype; rid uuid; days int;
begin
  select * into p from profiles where id = p_landlord and role = 'landlord';
  if not found then raise exception 'Landlord not found'; end if;
  if p.landlord_state not in ('active','expired') then raise exception 'Reminders are only for active or expired accounts'; end if;
  if p.phone is null or not p.email_verified then raise exception 'This landlord has no verified email or phone number'; end if;
  if exists (select 1 from subscription_reminders where landlord_id = p_landlord and status in ('sending','sent') and created_at > now() - interval '24 hours') then
    raise exception 'A reminder was already sent in the last 24 hours';
  end if;
  select * into s from subscriptions where landlord_id = p_landlord;
  days := case when found then s.period_end - current_date else 0 end;
  insert into subscription_reminders(landlord_id, sent_by) values (p_landlord, p_admin) returning id into rid;
  return jsonb_build_object('reminder_id', rid, 'name', p.full_name, 'phone', p.phone, 'price', (subscription_quote(p_landlord) ->> 'amount')::int, 'days_left', days, 'state', p.landlord_state);
end $$;

drop function price_for_units(integer);

-- ---------- Who may call what ----------
revoke all on function enforce_house_limit(), track_peak_units(), subscription_quote(uuid), raise_risk_flag(text, text, text, uuid, uuid, jsonb),
  identity_hash(text, text), kyc_duplicate_of(uuid, text, text, boolean), start_trial(uuid), trial_days() from public, anon, authenticated;
grant execute on function plan_price(text, integer) to anon, authenticated;
grant execute on function my_subscription_quote(), choose_plan(text), admin_review_flag(uuid, text, text) to authenticated;
grant execute on function subscription_quote(uuid), raise_risk_flag(text, text, text, uuid, uuid, jsonb), trial_days() to service_role;
