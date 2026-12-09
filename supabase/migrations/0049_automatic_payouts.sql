-- 0049_automatic_payouts: automatic settlement of platform-collected rent to landlords.
--
-- Platform collection (payment_accounts.mode = 'platform') already records every confirmed rent payment in the ledger with
-- custody = 'platform' and queues payouts. Until now an admin sent each payout by hand. This migration adds everything the
-- server needs to send them automatically:
--   * three Safaricom rails (B2C to a phone, B2B to a Paybill, B2B to a Till) plus bank payouts through Equity Jenga (PesaLink),
--   * a dispatcher that claims queued payouts safely (no payout is ever sent twice),
--   * result / timeout handling, retries with back-off, and a "needs review" state for anything whose outcome is unknown,
--   * an append-only event trail and settings an admin can tune.
-- The money rules stay in the database: a payout is built from ledger entries that can belong to only one non-failed payout.

-- ---------- 1. settings ----------
create table platform_settings (
  key        text primary key check (key ~ '^[a-z_]{3,40}$'),
  value      text not null check (char_length(value) <= 200),
  updated_at timestamptz not null default now()
);
alter table platform_settings enable row level security;
revoke all on platform_settings from public, anon, authenticated;

insert into platform_settings(key, value) values
  ('payout_hold_minutes', '15'),            -- a confirmed payment waits this long before it can be paid out
  ('payout_min_amount', '100'),             -- smallest automatic payout, in KES
  ('payout_destination_hold_hours', '24'),  -- wait after a landlord changes where they are paid (account-takeover protection)
  ('payout_max_attempts', '3'),             -- automatic send attempts before a human has to look
  ('payout_stale_minutes', '45'),           -- a sent payout with no result after this long is flagged for review
  ('payout_retry_minutes', '10');           -- back-off between attempts (multiplied by the attempt number)

create function platform_setting_int(p_key text, p_default integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select case when value ~ '^[0-9]{1,9}$' then value::integer end from platform_settings where key = p_key), p_default)
$$;

create function platform_setting_text(p_key text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select value from platform_settings where key = p_key
$$;

-- Validated writer used by the admin screen and by server functions.
create function apply_platform_setting(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text := trim(coalesce(p_value, '')); limit_max integer;
begin
  if p_key = 'platform_paybill' then
    if v !~ '^[0-9]{5,7}$' then raise exception 'Enter the 5 to 7 digit Paybill number'; end if;
  elsif p_key in ('payout_hold_minutes', 'payout_destination_hold_hours', 'payout_retry_minutes') then
    limit_max := case when p_key = 'payout_destination_hold_hours' then 168 else 1440 end;
    if v !~ '^[0-9]{1,4}$' or v::integer > limit_max then
      raise exception 'Enter a whole number in the allowed range';
    end if;
  elsif p_key = 'payout_min_amount' then
    if v !~ '^[0-9]{1,5}$' or v::integer < 10 or v::integer > 10000 then raise exception 'The minimum payout must be between KES 10 and KES 10,000'; end if;
  elsif p_key = 'payout_max_attempts' then
    if v !~ '^[0-9]{1,2}$' or v::integer < 1 or v::integer > 10 then raise exception 'Attempts must be between 1 and 10'; end if;
  elsif p_key = 'payout_stale_minutes' then
    if v !~ '^[0-9]{2,4}$' or v::integer < 10 or v::integer > 1440 then raise exception 'Stale minutes must be between 10 and 1440'; end if;
  else
    raise exception 'Unknown setting';
  end if;
  insert into platform_settings(key, value) values (p_key, v)
    on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create function admin_set_platform_setting(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  perform apply_platform_setting(p_key, p_value);
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (auth.uid(), 'platform_setting_changed', 'platform_setting', null, jsonb_build_object('key', p_key, 'value', trim(p_value)));
end $$;

create function admin_platform_settings() returns table (key text, value text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  return query select s.key, s.value from platform_settings s order by s.key;
end $$;

-- The platform Paybill is not secret: tenants need it to pay from the M-Pesa menu.
create function platform_paybill() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select value from platform_settings where key = 'platform_paybill'
$$;

revoke all on function platform_setting_int(text, integer), platform_setting_text(text), apply_platform_setting(text, text) from public, anon, authenticated;
grant execute on function platform_setting_int(text, integer), platform_setting_text(text), apply_platform_setting(text, text) to service_role;
revoke all on function admin_set_platform_setting(text, text), admin_platform_settings(), platform_paybill() from public, anon;
grant execute on function admin_set_platform_setting(text, text), admin_platform_settings(), platform_paybill() to authenticated;

-- ---------- 2. banks that can receive payouts ----------
-- bank_code is the CBK / PesaLink bank code Equity Jenga expects. A bank with no code cannot be chosen for automatic payouts.
-- CONFIRM each code against Jenga's current bank list before going live.
alter table banks add column bank_code text check (bank_code is null or bank_code ~ '^[0-9]{2,3}$');
update banks set bank_code = v.code
  from (values ('KCB', '01'), ('Standard Chartered', '02'), ('Absa Kenya', '03'), ('NCBA', '07'), ('Co-operative Bank', '11'),
               ('National Bank (KCB Group)', '12'), ('Stanbic Bank', '31'), ('I&M Bank', '57'), ('DTB', '63'),
               ('Equity Bank', '68'), ('Family Bank', '70')) as v(name, code)
 where banks.name = v.name;

-- ---------- 3. where a landlord is paid: now also a bank account ----------
alter table payout_destinations
  add column bank_id bigint references banks(id),
  add column account_name text check (account_name is null or char_length(trim(account_name)) between 2 and 120);

alter table payout_destinations drop constraint payout_destinations_kind_check;
alter table payout_destinations drop constraint payout_destinations_shape_check;
alter table payout_destinations
  add constraint payout_destinations_kind_check check (kind in ('mpesa_phone', 'till', 'paybill', 'bank')),
  add constraint payout_destinations_shape_check check (
       (kind = 'mpesa_phone' and destination ~ '^(07|01)[0-9]{8}$' and account_ref is null and bank_id is null and account_name is null)
    or (kind = 'till'        and destination ~ '^[0-9]{5,7}$'      and account_ref is null and bank_id is null and account_name is null)
    or (kind = 'paybill'     and destination ~ '^[0-9]{5,7}$'      and coalesce(account_ref ~ '^[A-Za-z0-9 ._-]{1,40}$', false) and bank_id is null and account_name is null)
    or (kind = 'bank'        and destination ~ '^[0-9]{5,20}$'     and account_ref is null and bank_id is not null and account_name is not null)
  ) not valid;

create or replace function payout_destination_touch() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then          -- a browser can never choose its own change time
    if tg_op = 'INSERT' or (new.kind, new.destination, new.account_ref, new.bank_id, new.account_name)
                           is distinct from (old.kind, old.destination, old.account_ref, old.bank_id, old.account_name) then
      new.updated_at := now();
    else
      new.updated_at := old.updated_at;
    end if;
  end if;
  return new;
end $$;

create or replace function payout_destination_audit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' or (new.kind, new.destination, new.account_ref, new.bank_id, new.account_name)
                         is distinct from (old.kind, old.destination, old.account_ref, old.bank_id, old.account_name) then
    insert into audit_log(actor, action, entity, entity_id, detail)
      values (coalesce(auth.uid(), new.landlord_id), 'payout_destination_changed', 'payout_destination', new.landlord_id, jsonb_build_object('kind', new.kind));
  end if;
  return null;
end $$;

drop function if exists save_payout_destination(text, text, text);
create function save_payout_destination(
  p_kind text, p_destination text, p_account_ref text default null, p_bank_id bigint default null, p_account_name text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare landlord uuid := auth.uid(); name_clean text := nullif(trim(coalesce(p_account_name, '')), '');
begin
  if landlord is null or not landlord_active(landlord) then raise exception 'Your landlord account is not active'; end if;
  if p_destination is null then raise exception 'Enter a payout destination'; end if;

  if p_kind = 'mpesa_phone' then
    if p_destination !~ '^(07|01)[0-9]{8}$' or p_account_ref is not null then raise exception 'Check the Safaricom M-Pesa phone number'; end if;
    p_bank_id := null; name_clean := null;
  elsif p_kind in ('till', 'paybill') then
    if p_destination !~ '^[0-9]{5,7}$' then raise exception 'Enter a 5 to 7 digit Safaricom Till or Paybill number'; end if;
    if p_kind = 'paybill' and coalesce(p_account_ref, '') !~ '^[A-Za-z0-9 ._-]{1,40}$' then raise exception 'Enter the account reference used for this Paybill'; end if;
    if p_kind = 'till' and p_account_ref is not null then raise exception 'A Till does not use a Paybill account reference'; end if;
    p_bank_id := null; name_clean := null;
  elsif p_kind = 'bank' then
    if p_destination !~ '^[0-9]{5,20}$' then raise exception 'Enter the bank account number (5 to 20 digits)'; end if;
    if p_account_ref is not null then raise exception 'A bank account does not use an account reference'; end if;
    if not exists (select 1 from banks where id = p_bank_id and active and bank_code is not null) then
      raise exception 'Choose a bank that supports automatic payouts';
    end if;
    if name_clean is null or char_length(name_clean) not between 2 and 120 then raise exception 'Enter the account holder name exactly as the bank has it'; end if;
  else
    raise exception 'Choose a Safaricom M-Pesa phone, Till, Paybill or a bank account';
  end if;

  insert into payout_destinations(landlord_id, kind, destination, account_ref, bank_id, account_name, verified, updated_at)
  values (landlord, p_kind, p_destination, p_account_ref, p_bank_id, name_clean, false, now())
  on conflict (landlord_id) do update
    set kind = excluded.kind, destination = excluded.destination, account_ref = excluded.account_ref,
        bank_id = excluded.bank_id, account_name = excluded.account_name,
        verified = payout_destinations.verified
          and (payout_destinations.kind, payout_destinations.destination, payout_destinations.account_ref, payout_destinations.bank_id, payout_destinations.account_name)
              is not distinct from (excluded.kind, excluded.destination, excluded.account_ref, excluded.bank_id, excluded.account_name),
        updated_at = case
          when (payout_destinations.kind, payout_destinations.destination, payout_destinations.account_ref, payout_destinations.bank_id, payout_destinations.account_name)
               is distinct from (excluded.kind, excluded.destination, excluded.account_ref, excluded.bank_id, excluded.account_name)
            then now()
          else payout_destinations.updated_at
        end;
end $$;
revoke all on function save_payout_destination(text, text, text, bigint, text) from public, anon;
grant execute on function save_payout_destination(text, text, text, bigint, text) to authenticated;

create or replace view admin_platform_payout_destinations as
select d.landlord_id, p.full_name, d.kind, d.destination, d.account_ref, d.updated_at,
       b.name as bank_name, d.account_name
  from payout_destinations d
  join payment_accounts pa on pa.landlord_id = d.landlord_id and pa.mode = 'platform'
  join profiles p on p.id = d.landlord_id
  left join banks b on b.id = d.bank_id
 where is_admin();
grant select on admin_platform_payout_destinations to authenticated;

-- ---------- 4. what a payout remembers about being sent ----------
alter table payouts
  add column rail             text check (rail in ('b2c', 'b2b_paybill', 'b2b_till', 'bank')),
  add column bank_id          bigint references banks(id),
  add column account_name     text,
  add column attempts         integer not null default 0,
  add column next_attempt_at  timestamptz not null default now(),
  add column dispatched_at    timestamptz,
  add column originator_id    text,              -- the identifier of the CURRENT attempt, sent to the provider
  add column conversation_id  text,
  add column provider_code    text,
  add column provider_desc    text,
  add column needs_review     boolean not null default false,
  add column review_reason    text,
  add column updated_at       timestamptz not null default now();

create trigger payouts_updated before update on payouts for each row execute function set_updated_at();
create index payouts_dispatch_idx on payouts(next_attempt_at) where status = 'scheduled';
-- A landlord can have only one payout waiting or in flight, even if two jobs run at the same moment.
create unique index payouts_one_open_per_landlord on payouts(landlord_id) where status in ('scheduled', 'processing');

create function payout_rail_for(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'mpesa_phone' then 'b2c' when 'paybill' then 'b2b_paybill' when 'till' then 'b2b_till' when 'bank' then 'bank' end
$$;
-- Per-transaction ceilings. Large balances are split into several payouts, sent one after another.
create function payout_rail_max(p_rail text) returns integer language sql immutable as $$
  select case p_rail when 'bank' then 999999 else 150000 end
$$;

update payouts set rail = payout_rail_for(destination_kind) where rail is null;

-- Every identifier we ever sent to a provider for a payout, so a late answer to an earlier attempt can never be mistaken for "unknown".
create table payout_originators (
  originator_id text primary key,
  payout_id     uuid not null references payouts(id),
  attempt_no    integer not null,
  created_at    timestamptz not null default now()
);
create index payout_originators_payout_idx on payout_originators(payout_id);
alter table payout_originators enable row level security;
revoke all on payout_originators from public, anon, authenticated;

-- Append-only trail of what happened to each payout. Never contains credentials.
create table payout_events (
  id         uuid primary key default gen_random_uuid(),
  payout_id  uuid not null references payouts(id),
  kind       text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index payout_events_payout_idx on payout_events(payout_id, created_at);
select make_append_only('payout_events');
alter table payout_events enable row level security;
revoke all on payout_events from public, anon, authenticated;

create function payout_log(p_payout uuid, p_kind text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into payout_events(payout_id, kind, detail) values (p_payout, p_kind, coalesce(p_detail, '{}'::jsonb))
$$;

create view admin_payout_events as
select e.id, e.payout_id, e.kind, e.detail, e.created_at from payout_events e where is_admin();
grant select on admin_payout_events to authenticated;

-- ---------- 5. queueing ----------
-- Confirmed platform-collected rent becomes a payout once it has aged `payout_hold_minutes`, the landlord's destination has been
-- stable for `payout_destination_hold_hours`, and the amount reaches the minimum. Safe to run as often as you like.
create or replace function create_due_payouts() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  acct record; new_payout uuid; payout_amount integer; created integer := 0; picked uuid[];
  hold interval := make_interval(mins => platform_setting_int('payout_hold_minutes', 15));
  dest_hold interval := make_interval(hours => platform_setting_int('payout_destination_hold_hours', 24));
  min_amount integer := platform_setting_int('payout_min_amount', 100);
  the_rail text; cap integer; fails integer; last_fail timestamptz; cooldown interval;
begin
  for acct in
    select d.landlord_id, d.kind, d.destination, d.account_ref, d.bank_id, d.account_name
      from payout_destinations d
      join payment_accounts pa on pa.landlord_id = d.landlord_id
     where d.updated_at <= now() - dest_hold
       and landlord_active(d.landlord_id)
       and not exists (select 1 from payouts p where p.landlord_id = d.landlord_id and p.status in ('scheduled', 'processing'))
     order by d.landlord_id
     for update of pa, d skip locked
  loop
    -- After a failure wait before trying again: 1h, 2h, 4h ... up to 24h, and start over after the next successful payout.
    select count(*), max(p.updated_at) into fails, last_fail
      from payouts p
     where p.landlord_id = acct.landlord_id and p.status = 'failed' and p.attempts > 0   -- only failures of automatic sends cool down
       and p.created_at > coalesce((select max(x.created_at) from payouts x where x.landlord_id = acct.landlord_id and x.status = 'paid'), '-infinity'::timestamptz);
    if fails > 0 then
      cooldown := least(interval '24 hours', interval '1 hour' * power(2, least(fails, 6) - 1)::integer);
      if last_fail > now() - cooldown then continue; end if;
    end if;

    the_rail := payout_rail_for(acct.kind);
    cap := payout_rail_max(the_rail);

    with elig as (
      select l.id, l.amount,
             sum(l.amount) over (order by l.created_at, l.id) as running,
             row_number() over (order by l.created_at, l.id) as rn
        from ledger_entries l
       where l.landlord_id = acct.landlord_id
         and l.custody = 'platform'
         and l.kind in ('rent_payment', 'deposit_payment')
         and l.created_at <= now() - hold
         and not exists (select 1 from payout_items i join payouts p on p.id = i.payout_id where i.ledger_entry_id = l.id and p.status <> 'failed')
         and not exists (select 1 from ledger_entries r where r.reverses_id = l.id)
    )
    select coalesce(array_agg(elig.id), '{}'::uuid[]), coalesce(sum(elig.amount), 0)::integer
      into picked, payout_amount
      from elig where elig.running <= cap or elig.rn = 1;

    if payout_amount < min_amount then continue; end if;

    insert into payouts(landlord_id, amount, destination_kind, destination, account_ref, rail, bank_id, account_name)
      values (acct.landlord_id, payout_amount, acct.kind, acct.destination, acct.account_ref, the_rail, acct.bank_id, acct.account_name)
      returning id into new_payout;
    insert into payout_items(payout_id, ledger_entry_id) select new_payout, unnest(picked);
    perform payout_log(new_payout, 'created', jsonb_build_object('amount', payout_amount, 'rail', the_rail, 'entries', cardinality(picked)));
    created := created + 1;
  end loop;
  return created;
end $$;
revoke all on function create_due_payouts() from public, anon, authenticated;
grant execute on function create_due_payouts() to service_role;

-- ---------- 6. dispatching (service role only) ----------
-- Claims queued payouts for sending. Each claimed payout gets a fresh originator id for this attempt; the row is locked while it
-- is claimed, so two dispatchers can never send the same payout.
create function claim_payouts_for_dispatch(p_limit integer default 10)
returns table (
  id uuid, landlord_id uuid, amount integer, rail text, destination_kind text, destination text, account_ref text,
  account_name text, bank_code text, bank_name text, originator_id text, attempts integer
)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with picked as (
    select p.id from payouts p
     where p.status = 'scheduled' and not p.needs_review and p.next_attempt_at <= now()
     order by p.next_attempt_at, p.created_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
       for update skip locked
  ), upd as (
    update payouts p
       set status = 'processing',
           attempts = p.attempts + 1,
           dispatched_at = now(),
           rail = coalesce(p.rail, payout_rail_for(p.destination_kind)),
           originator_id = case when coalesce(p.rail, payout_rail_for(p.destination_kind)) = 'bank'
                                then 'HP' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
                                else gen_random_uuid()::text end
      from picked where p.id = picked.id
    returning p.*
  ), logged as (
    insert into payout_originators(originator_id, payout_id, attempt_no)
      select u.originator_id, u.id, u.attempts from upd u
    returning payout_originators.payout_id
  )
  select u.id, u.landlord_id, u.amount, u.rail, u.destination_kind, u.destination, u.account_ref,
         u.account_name, bk.bank_code, bk.name, u.originator_id, u.attempts
    from upd u left join banks bk on bk.id = u.bank_id
   where exists (select 1 from logged lg where lg.payout_id = u.id);
end $$;

create function payout_dispatch_accepted(p_id uuid, p_conversation text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update payouts set conversation_id = nullif(left(coalesce(p_conversation, ''), 120), '') where id = p_id and status = 'processing';
  if found then perform payout_log(p_id, 'accepted', jsonb_build_object('conversation', left(coalesce(p_conversation, ''), 120))); end if;
end $$;

-- The provider definitely did NOT take the request (or answered with a failure). Retry later, or stop.
--   retryable: a problem on our side or a temporary one (no float, provider busy, bad credentials we can fix).
--   not retryable: the destination itself is wrong. The money goes back to the landlord's balance and they are told why.
create function payout_dispatch_failed(p_id uuid, p_reason text, p_retryable boolean default false) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare p payouts%rowtype; max_attempts integer := platform_setting_int('payout_max_attempts', 3);
begin
  select * into p from payouts where id = p_id for update;
  if not found or p.status <> 'processing' then return 'ignored'; end if;
  if p_retryable then
    if p.attempts < max_attempts then
      update payouts set status = 'scheduled', failure_reason = left(coalesce(p_reason, 'temporary problem'), 200),
             next_attempt_at = now() + make_interval(mins => platform_setting_int('payout_retry_minutes', 10) * p.attempts)
       where id = p.id;
      perform payout_log(p.id, 'retry_scheduled', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200), 'attempt', p.attempts));
      return 'retry';
    end if;
    update payouts set needs_review = true, review_reason = left('Automatic attempts used up: ' || coalesce(p_reason, ''), 200) where id = p.id;
    perform payout_log(p.id, 'needs_review', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200)));
    return 'review';
  end if;
  update payouts set status = 'failed', failure_reason = left(coalesce(p_reason, 'The payout could not be sent'), 200), needs_review = false, review_reason = null where id = p.id;
  perform payout_log(p.id, 'failed', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200)));
  return 'failed';
end $$;

-- We cannot tell whether the provider acted (timeout, crash mid-request). Never retry automatically: a person checks first.
create function payout_flag_review(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update payouts set needs_review = true, review_reason = left(coalesce(p_reason, 'Needs a check'), 200)
   where id = p_id and status in ('scheduled', 'processing') and not needs_review;
  if found then perform payout_log(p_id, 'needs_review', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200))); end if;
end $$;

-- The provider's final answer, from a result callback or a synchronous response. Safe to receive any number of times.
-- Returns: unknown | paid | already_paid | duplicate | failed | retry | review | ignored
create function payout_result(
  p_originator text, p_conversation text, p_code text, p_desc text, p_receipt text, p_amount numeric default null, p_retryable boolean default false
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare p payouts%rowtype; pid uuid; receipt text := nullif(upper(trim(coalesce(p_receipt, ''))), '');
begin
  select po.payout_id into pid from payout_originators po where po.originator_id = p_originator;
  if pid is null then return 'unknown'; end if;
  select * into p from payouts where id = pid for update;

  if p_code = '0' then
    if p.status = 'paid' then
      if receipt is not null and p.provider_ref is distinct from receipt then
        -- the money left twice (an old attempt succeeded after a retry): leave a loud trail for the admin
        insert into audit_log(actor, action, entity, entity_id, detail)
          values (null, 'payout_duplicate_settlement', 'payout', p.id, jsonb_build_object('first_ref', p.provider_ref, 'second_ref', receipt));
        perform payout_log(p.id, 'duplicate_settlement', jsonb_build_object('first_ref', p.provider_ref, 'second_ref', receipt));
        return 'duplicate';
      end if;
      return 'already_paid';
    end if;
    if p_amount is not null and p_amount <> p.amount then
      update payouts set needs_review = true, review_reason = left(format('Provider reports KES %s sent, expected KES %s', p_amount, p.amount), 200) where id = p.id;
      perform payout_log(p.id, 'amount_mismatch', jsonb_build_object('reported', p_amount, 'expected', p.amount));
      return 'review';
    end if;
    if p.status = 'failed' and exists (
      select 1 from payout_items mine join payout_items other on other.ledger_entry_id = mine.ledger_entry_id and other.payout_id <> mine.payout_id
        join payouts op on op.id = other.payout_id and op.status <> 'failed'
       where mine.payout_id = p.id
    ) then
      insert into audit_log(actor, action, entity, entity_id, detail)
        values (null, 'payout_late_success_conflict', 'payout', p.id, jsonb_build_object('ref', receipt));
      perform payout_log(p.id, 'late_success_conflict', jsonb_build_object('ref', receipt));
      return 'review';
    end if;
    update payouts set status = 'paid', paid_at = now(), needs_review = false, review_reason = null, failure_reason = null,
           provider_ref = coalesce(receipt, 'CONV-' || upper(left(coalesce(nullif(p_conversation, ''), p.id::text), 40))),
           conversation_id = coalesce(nullif(left(coalesce(p_conversation, ''), 120), ''), conversation_id),
           provider_code = '0', provider_desc = left(coalesce(p_desc, ''), 200)
     where id = p.id;
    perform payout_log(p.id, 'paid', jsonb_build_object('ref', receipt));
    return 'paid';
  end if;

  if p.status = 'paid' then return 'already_paid'; end if;
  if p.status <> 'processing' then return 'ignored'; end if;
  update payouts set provider_code = left(coalesce(p_code, ''), 20), provider_desc = left(coalesce(p_desc, ''), 200),
         conversation_id = coalesce(nullif(left(coalesce(p_conversation, ''), 120), ''), conversation_id)
   where id = p.id;
  perform payout_log(p.id, 'provider_failure', jsonb_build_object('code', left(coalesce(p_code, ''), 20), 'desc', left(coalesce(p_desc, ''), 200)));
  return payout_dispatch_failed(p.id, coalesce(nullif(trim(p_desc), ''), 'The provider could not complete the payout'), coalesce(p_retryable, false));
end $$;

-- Safaricom says the request sat in its queue and timed out: the outcome is unknown.
create function payout_timeout(p_originator text, p_conversation text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare pid uuid; st payout_status;
begin
  select po.payout_id into pid from payout_originators po where po.originator_id = p_originator;
  if pid is null then return 'unknown'; end if;
  select status into st from payouts where id = pid;
  if st <> 'processing' then return 'ignored'; end if;
  update payouts set conversation_id = coalesce(nullif(left(coalesce(p_conversation, ''), 120), ''), conversation_id) where id = pid;
  perform payout_flag_review(pid, 'The provider timed out. Check the M-Pesa statement before retrying or marking it paid.');
  return 'review';
end $$;

-- Anything sent but never answered goes to a person; it is never retried blindly.
create function sweep_stale_payouts() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer := 0; r record; mins integer := platform_setting_int('payout_stale_minutes', 45);
begin
  for r in
    select id from payouts
     where status = 'processing' and not needs_review and dispatched_at is not null
       and dispatched_at < now() - make_interval(mins => mins)
       for update skip locked
  loop
    perform payout_flag_review(r.id, format('No result from the provider after %s minutes. Check the statement before retrying.', mins));
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function claim_payouts_for_dispatch(integer), payout_dispatch_accepted(uuid, text), payout_dispatch_failed(uuid, text, boolean),
  payout_flag_review(uuid, text), payout_result(text, text, text, text, text, numeric, boolean), payout_timeout(text, text),
  sweep_stale_payouts(), payout_log(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function claim_payouts_for_dispatch(integer), payout_dispatch_accepted(uuid, text), payout_dispatch_failed(uuid, text, boolean),
  payout_flag_review(uuid, text), payout_result(text, text, text, text, text, numeric, boolean), payout_timeout(text, text),
  sweep_stale_payouts(), payout_log(uuid, text, jsonb) to service_role;

-- ---------- 7. admin ----------
create or replace view admin_payouts as
select p.id, p.landlord_id, l.full_name, p.amount, p.destination_kind, p.destination, p.account_ref, p.status, p.provider_ref, p.created_at, p.paid_at,
       p.failure_reason, d.updated_at as destination_changed_at, l.phone as landlord_phone,
       p.rail, p.needs_review, p.review_reason, p.attempts, bk.name as bank_name, p.account_name, p.provider_desc, p.updated_at
  from payouts p
  join profiles l on l.id = p.landlord_id
  left join payout_destinations d on d.landlord_id = p.landlord_id
  left join banks bk on bk.id = p.bank_id
 where is_admin();
grant select on admin_payouts to authenticated;

create or replace function admin_mark_payout_paid(p_payout uuid, p_ref text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(coalesce(trim(p_ref), '')) < 8 then raise exception 'Enter the full M-Pesa or bank reference'; end if;
  update payouts set status = 'paid', provider_ref = upper(trim(p_ref)), paid_at = now(), needs_review = false, review_reason = null, failure_reason = null
   where id = p_payout and status in ('scheduled', 'processing');
  if not found then raise exception 'Payout not found or already paid'; end if;
  perform payout_log(p_payout, 'marked_paid_by_admin', jsonb_build_object('ref', upper(trim(p_ref))));
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'payout_paid', 'payout', p_payout, jsonb_build_object('ref', upper(trim(p_ref))));
end $$;

create or replace function admin_fail_payout(p_payout uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(coalesce(trim(p_reason), '')) < 5 then raise exception 'Say why the payout could not be paid'; end if;
  update payouts set status = 'failed', failure_reason = left(trim(p_reason), 200), needs_review = false, review_reason = null
   where id = p_payout and status in ('scheduled', 'processing');
  if not found then raise exception 'Payout not found or already settled'; end if;
  perform payout_log(p_payout, 'failed_by_admin', jsonb_build_object('reason', left(trim(p_reason), 200)));
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'payout_failed', 'payout', p_payout, jsonb_build_object('reason', left(trim(p_reason), 200)));
end $$;

-- After checking the statement and finding the money did NOT leave: send it again with a fresh attempt.
create function admin_retry_payout(p_payout uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  update payouts set status = 'scheduled', needs_review = false, review_reason = null, attempts = 0, next_attempt_at = now(), failure_reason = null
   where id = p_payout and status in ('scheduled', 'processing');
  if not found then raise exception 'Only a waiting payout can be retried'; end if;
  perform payout_log(p_payout, 'retried_by_admin');
  insert into audit_log(actor, action, entity, entity_id, detail) values (auth.uid(), 'payout_retried', 'payout', p_payout, '{}'::jsonb);
end $$;
revoke all on function admin_mark_payout_paid(uuid, text), admin_fail_payout(uuid, text), admin_retry_payout(uuid) from public, anon;
grant execute on function admin_mark_payout_paid(uuid, text), admin_fail_payout(uuid, text), admin_retry_payout(uuid) to authenticated;

create or replace function admin_custody_summary() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'owedToLandlords', coalesce((select sum(l.amount) from ledger_entries l
        where l.custody = 'platform' and l.kind in ('rent_payment', 'deposit_payment')
          and not exists (select 1 from payout_items i join payouts p on p.id = i.payout_id where i.ledger_entry_id = l.id and p.status = 'paid')
          and not exists (select 1 from ledger_entries r where r.reverses_id = l.id)), 0)::int,
    'awaitingPayout', coalesce((select sum(amount) from payouts where status in ('scheduled', 'processing')), 0)::int,
    'paidOut', coalesce((select sum(amount) from payouts where status = 'paid'), 0)::int,
    'heldUnmatched', coalesce((select sum(amount) from held_payments where custody = 'platform' and resolved_at is null), 0)::int,
    'needsReview', coalesce((select count(*) from payouts where needs_review and status in ('scheduled', 'processing')), 0)::int);
end $$;

-- ---------- 8. what landlords see and are told ----------
create or replace function my_payout_summary() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'available', payout_available(auth.uid()),
    'requested', coalesce((select sum(amount) from payouts where landlord_id = auth.uid() and status in ('scheduled', 'processing')), 0)::int,
    'paidOut',   coalesce((select sum(amount) from payouts where landlord_id = auth.uid() and status = 'paid'), 0)::int,
    'minimum',   platform_setting_int('payout_min_amount', 100),
    'opensAt',   (select updated_at + make_interval(hours => platform_setting_int('payout_destination_hold_hours', 24)) from payout_destinations where landlord_id = auth.uid()))
$$;

create or replace function payouts_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; where_to text; ref_label text;
begin
  select * into l from profiles where id = new.landlord_id;
  where_to := case new.destination_kind
    when 'mpesa_phone' then 'M-Pesa ' || new.destination
    when 'till' then 'Till ' || new.destination
    when 'bank' then coalesce((select name from banks where id = new.bank_id), 'your bank') || ' account ending ' || right(new.destination, 4)
    else 'Paybill ' || new.destination || ' account ' || coalesce(new.account_ref, '') end;
  ref_label := case when new.destination_kind = 'bank' then 'Bank ref ' else 'M-Pesa ref ' end;
  if tg_op = 'INSERT' then
    perform notify_enqueue('payout_queued', l.phone,
      format('Hello %s, rent of KES %s is on its way to %s. You will get a message when it has been paid.', first_name_of(l.full_name), new.amount, where_to),
      null, null, 'payout_queued:' || new.id);
  elsif new.status = 'paid' and old.status <> 'paid' then
    perform notify_enqueue('payout_paid', l.phone,
      format('Hello %s, your payout of KES %s has been sent to %s. %s%s.', first_name_of(l.full_name), new.amount, where_to, ref_label, coalesce(new.provider_ref, '')),
      null, null, 'payout_paid:' || new.id);
  elsif new.status = 'failed' and old.status <> 'failed' then
    perform notify_enqueue('payout_failed', l.phone,
      format('Hello %s, your payout of KES %s could not be paid: %s. The money is back in your balance. Please check your payout details in the app.',
             first_name_of(l.full_name), new.amount, left(coalesce(new.failure_reason, 'please check your details'), 80)),
      null, null, 'payout_failed:' || new.id);
  end if;
  return null;
end $$;
