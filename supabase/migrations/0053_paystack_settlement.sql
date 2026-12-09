-- 0053_paystack_settlement: Paystack collects tenant rent (M-Pesa or card) and Paystack pays landlords.
--
--   * Tenants of a landlord on platform collection pay through a Paystack checkout limited to M-Pesa and card. The platform
--     Paybill and the platform M-Pesa prompt are no longer rent routes.
--   * Payouts are sent with Paystack Transfers to an M-Pesa number, a Paybill, a Till or a bank account. The Safaricom B2C/B2B
--     and Jenga rails stay in the schema only so that history keeps its meaning; new payouts never use them.
--   * Only money that really sits in the Paystack balance (ledger method 'paystack') is paid out through Paystack. Rent that was
--     collected earlier through the platform Paybill is queued as a payout that a person must send by hand.
--   * A transfer Paystack reverses after it was paid is put back in the landlord's balance and flagged.
--   * "No balance yet" is not a failed attempt: a payout waits for Paystack to settle instead of using up its tries.
-- Every money rule stays in the database. Edge functions only talk to Paystack.

-- ---------- 1. rails ----------
alter table payouts drop constraint payouts_rail_check;
alter table payouts add constraint payouts_rail_check
  check (rail in ('b2c', 'b2b_paybill', 'b2b_till', 'bank', 'ps_mpesa', 'ps_paybill', 'ps_till', 'ps_bank', 'manual'));

alter table payouts
  add column paystack_recipient_code text check (paystack_recipient_code is null or paystack_recipient_code ~ '^RCP_[A-Za-z0-9]{6,40}$'),
  add column paystack_bank_code      text check (paystack_bank_code is null or paystack_bank_code ~ '^[A-Za-z0-9]{2,12}$'),
  add column paystack_bank_name      text check (paystack_bank_name is null or char_length(paystack_bank_name) between 2 and 80);

-- Paystack Transfers: M-Pesa wallet, Paybill and Till (type mobile_money_business) and a bank account (type kepss).
create or replace function payout_rail_for(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'mpesa_phone' then 'ps_mpesa' when 'paybill' then 'ps_paybill' when 'till' then 'ps_till' when 'bank' then 'ps_bank' end
$$;
-- Per-transfer ceilings. Paystack allows KES 250,000 to an M-Pesa wallet. Larger balances are split and sent one after another.
create or replace function payout_rail_max(p_rail text) returns integer language sql immutable as $$
  select case p_rail when 'ps_mpesa' then 250000 when 'ps_paybill' then 999999 when 'ps_till' then 999999 when 'ps_bank' then 999999
                     when 'bank' then 999999 else 150000 end
$$;

-- ---------- 2. where a landlord is paid: a bank is now one of Paystack's own banks ----------
alter table payout_destinations
  add column paystack_bank_code text check (paystack_bank_code is null or paystack_bank_code ~ '^[A-Za-z0-9]{2,12}$'),
  add column paystack_bank_name text check (paystack_bank_name is null or char_length(paystack_bank_name) between 2 and 80);

alter table payout_destinations drop constraint payout_destinations_shape_check;
alter table payout_destinations add constraint payout_destinations_shape_check check (
       (kind = 'mpesa_phone' and destination ~ '^(07|01)[0-9]{8}$' and account_ref is null and bank_id is null and account_name is null and paystack_bank_code is null)
    or (kind = 'till'        and destination ~ '^[0-9]{5,7}$'      and account_ref is null and bank_id is null and account_name is null and paystack_bank_code is null)
    or (kind = 'paybill'     and destination ~ '^[0-9]{5,7}$'      and coalesce(account_ref ~ '^[A-Za-z0-9 ._-]{1,40}$', false) and bank_id is null and account_name is null and paystack_bank_code is null)
    or (kind = 'bank'        and destination ~ '^[0-9]{5,20}$'     and account_ref is null and account_name is not null
                             and (bank_id is not null or (paystack_bank_code is not null and paystack_bank_name is not null)))
  ) not valid;

create or replace function payout_destination_touch() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then          -- a browser can never choose its own change time
    if tg_op = 'INSERT' or (new.kind, new.destination, new.account_ref, new.bank_id, new.account_name, new.paystack_bank_code)
                           is distinct from (old.kind, old.destination, old.account_ref, old.bank_id, old.account_name, old.paystack_bank_code) then
      new.updated_at := now();
    else
      new.updated_at := old.updated_at;
    end if;
  end if;
  return new;
end $$;

create or replace function payout_destination_audit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' or (new.kind, new.destination, new.account_ref, new.bank_id, new.account_name, new.paystack_bank_code)
                         is distinct from (old.kind, old.destination, old.account_ref, old.bank_id, old.account_name, old.paystack_bank_code) then
    insert into audit_log(actor, action, entity, entity_id, detail)
      values (coalesce(auth.uid(), new.landlord_id), 'payout_destination_changed', 'payout_destination', new.landlord_id, jsonb_build_object('kind', new.kind));
  end if;
  return null;
end $$;

-- The bank code and name come from Paystack's own list (the server hands the list to the browser). The shape is checked here and
-- Paystack refuses a code it does not know when the transfer recipient is created, so a wrong code can only fail, never misdirect.
drop function if exists save_payout_destination(text, text, text, bigint, text);
create function save_payout_destination(
  p_kind text, p_destination text, p_account_ref text default null,
  p_bank_code text default null, p_bank_name text default null, p_account_name text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare landlord uuid := auth.uid(); name_clean text := nullif(trim(coalesce(p_account_name, '')), ''); bank_name_clean text := nullif(trim(coalesce(p_bank_name, '')), '');
begin
  if landlord is null or not landlord_active(landlord) then raise exception 'Your landlord account is not active'; end if;
  if p_destination is null then raise exception 'Enter a payout destination'; end if;

  if p_kind = 'mpesa_phone' then
    if p_destination !~ '^(07|01)[0-9]{8}$' or p_account_ref is not null then raise exception 'Check the Safaricom M-Pesa phone number'; end if;
    p_bank_code := null; bank_name_clean := null; name_clean := null;
  elsif p_kind in ('till', 'paybill') then
    if p_destination !~ '^[0-9]{5,7}$' then raise exception 'Enter a 5 to 7 digit Safaricom Till or Paybill number'; end if;
    if p_kind = 'paybill' and coalesce(p_account_ref, '') !~ '^[A-Za-z0-9 ._-]{1,40}$' then raise exception 'Enter the account reference used for this Paybill'; end if;
    if p_kind = 'till' and p_account_ref is not null then raise exception 'A Till does not use a Paybill account reference'; end if;
    p_bank_code := null; bank_name_clean := null; name_clean := null;
  elsif p_kind = 'bank' then
    if p_destination !~ '^[0-9]{5,20}$' then raise exception 'Enter the bank account number (5 to 20 digits)'; end if;
    if p_account_ref is not null then raise exception 'A bank account does not use an account reference'; end if;
    if coalesce(p_bank_code, '') !~ '^[A-Za-z0-9]{2,12}$' or bank_name_clean is null or char_length(bank_name_clean) not between 2 and 80 then
      raise exception 'Choose your bank from the list';
    end if;
    if name_clean is null or char_length(name_clean) not between 2 and 120 then raise exception 'Enter the account holder name exactly as the bank has it'; end if;
  else
    raise exception 'Choose an M-Pesa phone, Till, Paybill or a bank account';
  end if;

  insert into payout_destinations(landlord_id, kind, destination, account_ref, bank_id, account_name, paystack_bank_code, paystack_bank_name, verified, updated_at)
  values (landlord, p_kind, p_destination, p_account_ref, null, name_clean, p_bank_code, bank_name_clean, false, now())
  on conflict (landlord_id) do update
    set kind = excluded.kind, destination = excluded.destination, account_ref = excluded.account_ref, bank_id = null,
        account_name = excluded.account_name, paystack_bank_code = excluded.paystack_bank_code, paystack_bank_name = excluded.paystack_bank_name,
        verified = payout_destinations.verified
          and (payout_destinations.kind, payout_destinations.destination, payout_destinations.account_ref, payout_destinations.bank_id, payout_destinations.account_name, payout_destinations.paystack_bank_code)
              is not distinct from (excluded.kind, excluded.destination, excluded.account_ref, null::bigint, excluded.account_name, excluded.paystack_bank_code),
        updated_at = case
          when (payout_destinations.kind, payout_destinations.destination, payout_destinations.account_ref, payout_destinations.bank_id, payout_destinations.account_name, payout_destinations.paystack_bank_code)
               is distinct from (excluded.kind, excluded.destination, excluded.account_ref, null::bigint, excluded.account_name, excluded.paystack_bank_code)
            then now()
          else payout_destinations.updated_at
        end;
end $$;
revoke all on function save_payout_destination(text, text, text, text, text, text) from public, anon;
grant execute on function save_payout_destination(text, text, text, text, text, text) to authenticated;

create or replace view admin_platform_payout_destinations as
select d.landlord_id, p.full_name, d.kind, d.destination, d.account_ref, d.updated_at,
       coalesce(d.paystack_bank_name, b.name) as bank_name, d.account_name
  from payout_destinations d
  join payment_accounts pa on pa.landlord_id = d.landlord_id and pa.mode = 'platform'
  join profiles p on p.id = d.landlord_id
  left join banks b on b.id = d.bank_id
 where is_admin();

-- ---------- 3. queueing: Paystack money goes through Paystack, older platform-collected money waits for a person ----------
create or replace function create_due_payouts() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  acct record; new_payout uuid; payout_amount integer; created integer := 0; picked uuid[]; grp text;
  hold interval := make_interval(mins => platform_setting_int('payout_hold_minutes', 15));
  dest_hold interval := make_interval(hours => platform_setting_int('payout_destination_hold_hours', 24));
  min_amount integer := platform_setting_int('payout_min_amount', 100);
  the_rail text; cap integer; fails integer; last_fail timestamptz; cooldown interval;
begin
  for acct in
    select d.landlord_id, d.kind, d.destination, d.account_ref, d.bank_id, d.account_name, d.paystack_bank_code, d.paystack_bank_name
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
     where p.landlord_id = acct.landlord_id and p.status = 'failed' and p.attempts > 0
       and p.created_at > coalesce((select max(x.created_at) from payouts x where x.landlord_id = acct.landlord_id and x.status = 'paid'), '-infinity'::timestamptz);
    if fails > 0 then
      cooldown := least(interval '24 hours', interval '1 hour' * power(2, least(fails, 6) - 1)::integer);
      if last_fail > now() - cooldown then continue; end if;
    end if;

    foreach grp in array array['paystack', 'legacy'] loop
      if grp = 'paystack' then
        -- a bank account saved before Paystack has no Paystack bank code: it cannot be sent to automatically
        if acct.kind = 'bank' and acct.paystack_bank_code is null then continue; end if;
        the_rail := payout_rail_for(acct.kind);
      else
        the_rail := 'manual';
      end if;
      cap := payout_rail_max(the_rail);

      with elig as (
        select l.id, l.amount,
               sum(l.amount) over (order by l.created_at, l.id) as running,
               row_number() over (order by l.created_at, l.id) as rn
          from ledger_entries l
         where l.landlord_id = acct.landlord_id
           and l.custody = 'platform'
           and l.kind in ('rent_payment', 'deposit_payment')
           and (l.method = 'paystack') = (grp = 'paystack')
           and l.created_at <= now() - hold
           and not exists (select 1 from payout_items i join payouts p on p.id = i.payout_id where i.ledger_entry_id = l.id and p.status <> 'failed')
           and not exists (select 1 from ledger_entries r where r.reverses_id = l.id)
      )
      select coalesce(array_agg(elig.id), '{}'::uuid[]), coalesce(sum(elig.amount), 0)::integer
        into picked, payout_amount
        from elig where elig.running <= cap or elig.rn = 1;

      if payout_amount < min_amount then continue; end if;

      insert into payouts(landlord_id, amount, destination_kind, destination, account_ref, rail, bank_id, account_name, paystack_bank_code, paystack_bank_name, needs_review, review_reason)
        values (acct.landlord_id, payout_amount, acct.kind, acct.destination, acct.account_ref, the_rail, acct.bank_id, acct.account_name, acct.paystack_bank_code, acct.paystack_bank_name,
                grp = 'legacy', case when grp = 'legacy' then 'Collected through the platform Paybill before Paystack settlement. Send it from the Safaricom account and record the reference.' end)
        returning id into new_payout;
      insert into payout_items(payout_id, ledger_entry_id) select new_payout, unnest(picked);
      perform payout_log(new_payout, 'created', jsonb_build_object('amount', payout_amount, 'rail', the_rail, 'entries', cardinality(picked)));
      created := created + 1;
      exit;                                        -- one open payout per landlord
    end loop;
  end loop;
  return created;
end $$;
revoke all on function create_due_payouts() from public, anon, authenticated;
grant execute on function create_due_payouts() to service_role;

-- ---------- 4. dispatch ----------
drop function if exists claim_payouts_for_dispatch(integer);
create function claim_payouts_for_dispatch(p_limit integer default 10)
returns table (
  id uuid, landlord_id uuid, amount integer, rail text, destination_kind text, destination text, account_ref text,
  account_name text, bank_code text, bank_name text, originator_id text, attempts integer, recipient_name text, recipient_code text
)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with picked as (
    select p.id from payouts p
     where p.status = 'scheduled' and not p.needs_review and p.next_attempt_at <= now() and coalesce(p.rail, '') <> 'manual'
     order by p.next_attempt_at, p.created_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
       for update skip locked
  ), upd as (
    update payouts p
       set status = 'processing',
           attempts = p.attempts + 1,
           dispatched_at = now(),
           rail = coalesce(p.rail, payout_rail_for(p.destination_kind)),
           -- Paystack wants 16 to 50 characters of a-z, 0-9, dash and underscore; a UUID fits. Jenga wanted its own shape.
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
         u.account_name, coalesce(u.paystack_bank_code, bk.bank_code), coalesce(u.paystack_bank_name, bk.name), u.originator_id, u.attempts,
         coalesce(u.account_name, pr.full_name), u.paystack_recipient_code
    from upd u
    left join banks bk on bk.id = u.bank_id
    left join profiles pr on pr.id = u.landlord_id
   where exists (select 1 from logged lg where lg.payout_id = u.id);
end $$;
revoke all on function claim_payouts_for_dispatch(integer) from public, anon, authenticated;
grant execute on function claim_payouts_for_dispatch(integer) to service_role;

-- Remember the Paystack recipient made for this payout's own snapshot of where to pay (never for the mutable destination row).
create function payout_set_recipient(p_id uuid, p_recipient text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_recipient !~ '^RCP_[A-Za-z0-9]{6,40}$' then raise exception 'Invalid recipient code'; end if;
  update payouts set paystack_recipient_code = p_recipient where id = p_id and status = 'processing';
  if found then perform payout_log(p_id, 'recipient_ready', '{}'::jsonb); end if;
end $$;

-- Paystack has no money to send YET (card and M-Pesa money reaches the available balance when Paystack settles it). That is
-- not a failure of this payout, so it does not use up an attempt; it waits and is flagged for a person after three days.
create function payout_defer(p_id uuid, p_reason text, p_minutes integer default 60) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare p payouts%rowtype;
begin
  select * into p from payouts where id = p_id for update;
  if not found or p.status <> 'processing' then return 'ignored'; end if;
  if p.created_at < now() - interval '72 hours' then
    update payouts set needs_review = true, review_reason = left('Waiting for the Paystack balance for over 3 days: ' || coalesce(p_reason, ''), 200) where id = p.id;
    perform payout_log(p.id, 'needs_review', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200)));
    return 'review';
  end if;
  update payouts set status = 'scheduled', attempts = greatest(attempts - 1, 0), failure_reason = null,
         next_attempt_at = now() + make_interval(mins => greatest(5, least(coalesce(p_minutes, 60), 720)))
   where id = p.id;
  perform payout_log(p.id, 'deferred', jsonb_build_object('reason', left(coalesce(p_reason, ''), 200)));
  return 'deferred';
end $$;

-- A transfer that Paystack reports as reversed: the money came back to the Paystack balance, so the landlord was NOT paid.
-- The payout fails (its ledger entries become available again), the landlord is told, and an admin sees it in the audit log.
create function payout_reversed(p_originator text, p_conversation text, p_desc text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare p payouts%rowtype; pid uuid;
begin
  select po.payout_id into pid from payout_originators po where po.originator_id = p_originator;
  if pid is null then return 'unknown'; end if;
  select * into p from payouts where id = pid for update;
  if p.status = 'failed' then return 'already_failed'; end if;
  if p.status not in ('paid', 'processing') then return 'ignored'; end if;
  -- only the CURRENT attempt can be reversed into a failure; an older attempt reversing is harmless history
  if p.originator_id is distinct from p_originator then
    perform payout_log(p.id, 'old_attempt_reversed', jsonb_build_object('originator', p_originator));
    return 'ignored';
  end if;
  update payouts set status = 'failed', needs_review = false, review_reason = null, paid_at = null,
         failure_reason = left('The transfer was reversed by Paystack' || case when coalesce(trim(p_desc), '') <> '' then ': ' || trim(p_desc) else '' end, 200),
         provider_code = 'REVERSED', provider_desc = left(coalesce(p_desc, ''), 200)
   where id = p.id;
  insert into audit_log(actor, action, entity, entity_id, detail)
    values (null, 'payout_reversed', 'payout', p.id, jsonb_build_object('was', p.status, 'ref', p.provider_ref));
  perform payout_log(p.id, 'reversed', jsonb_build_object('was', p.status, 'ref', p.provider_ref));
  return 'reversed';
end $$;

-- Which payout does a Paystack transfer reference belong to? Used by the webhook and the reconcile job.
create function paystack_transfer_lookup(p_reference text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('payout_id', p.id, 'status', p.status, 'amount', p.amount, 'rail', p.rail,
                            'current', p.originator_id = po.originator_id, 'landlord_id', p.landlord_id)
    from payout_originators po join payouts p on p.id = po.payout_id
   where po.originator_id = p_reference and coalesce(p.rail, '') like 'ps\_%'
$$;

-- Payouts sent to Paystack that have not been answered. The reconcile job asks Paystack about each one, so a missed webhook never strands money.
create function pending_paystack_payouts(p_min_age interval default interval '3 minutes')
returns table (id uuid, originator_id text, amount integer, needs_review boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.originator_id, p.amount, p.needs_review from payouts p
   where p.status = 'processing' and coalesce(p.rail, '') like 'ps\_%' and p.originator_id is not null
     and p.dispatched_at < now() - p_min_age
   order by p.dispatched_at limit 50
$$;

revoke all on function payout_set_recipient(uuid, text), payout_defer(uuid, text, integer), payout_reversed(text, text, text),
  paystack_transfer_lookup(text), pending_paystack_payouts(interval) from public, anon, authenticated;
grant execute on function payout_set_recipient(uuid, text), payout_defer(uuid, text, integer), payout_reversed(text, text, text),
  paystack_transfer_lookup(text), pending_paystack_payouts(interval) to service_role;

-- ---------- 5. what people are told ----------
create or replace function payouts_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; where_to text; ref_label text;
begin
  select * into l from profiles where id = new.landlord_id;
  where_to := case new.destination_kind
    when 'mpesa_phone' then 'M-Pesa ' || new.destination
    when 'till' then 'Till ' || new.destination
    when 'bank' then coalesce(new.paystack_bank_name, (select name from banks where id = new.bank_id), 'your bank') || ' account ending ' || right(new.destination, 4)
    else 'Paybill ' || new.destination || ' account ' || coalesce(new.account_ref, '') end;
  ref_label := case when new.destination_kind = 'bank' then 'Bank ref ' else 'M-Pesa ref ' end;
  if tg_op = 'INSERT' then
    -- an older platform-collected payout that a person must send is not announced as "on its way" until it is
    if not new.needs_review then
      perform notify_enqueue('payout_queued', l.phone,
        format('Hello %s, rent of KES %s is on its way to %s. You will get a message when it has been paid.', first_name_of(l.full_name), new.amount, where_to),
        null, null, 'payout_queued:' || new.id);
    end if;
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

create or replace view admin_payouts as
select p.id, p.landlord_id, l.full_name, p.amount, p.destination_kind, p.destination, p.account_ref, p.status, p.provider_ref, p.created_at, p.paid_at,
       p.failure_reason, d.updated_at as destination_changed_at, l.phone as landlord_phone,
       p.rail, p.needs_review, p.review_reason, p.attempts, coalesce(p.paystack_bank_name, bk.name) as bank_name, p.account_name, p.provider_desc, p.updated_at
  from payouts p
  join profiles l on l.id = p.landlord_id
  left join payout_destinations d on d.landlord_id = p.landlord_id
  left join banks bk on bk.id = p.bank_id
 where is_admin();

-- ---------- 6. tenants: rent through Paystack, any amount up to the limit ----------
-- One open Paystack checkout per tenancy (unique index from 0040). The amount is chosen by the tenant but CAPPED by the database:
-- the outstanding balance plus twelve months of rent, less anything already waiting (checkouts and manual claims).
create function start_paystack_rent_attempt(p_tenancy uuid, p_reference text, p_msisdn text, p_amount integer)
returns table (attempt_id uuid, amount integer, tenancy_code text, landlord_id uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; a payment_accounts%rowtype; aid uuid;
begin
  if p_reference !~ '^RHPS-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid payment reference'; end if;
  if p_msisdn !~ '^(07|01)[0-9]{8}$' then raise exception 'Confirm your phone number first'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a positive payment amount'; end if;
  select * into t from tenancies where id = p_tenancy and status <> 'ended' for update;
  if not found or not landlord_active(t.landlord_id) then raise exception 'Tenancy not found'; end if;
  select * into a from payment_accounts where payment_accounts.landlord_id = t.landlord_id for share;
  if not found or a.mode <> 'platform' or not platform_collection_ready(t.landlord_id) then raise exception 'Tenancy not found'; end if;
  if p_amount > rent_payment_limit(t.id) then raise exception 'The maximum payment is your outstanding balance plus twelve months of rent'; end if;
  if (select count(*) from payment_attempts x where x.tenancy_id = p_tenancy and x.provider = 'paystack' and x.created_at > now() - interval '1 hour') >= 6 then
    raise exception 'Too many payment attempts. Try again in an hour';
  end if;
  insert into payment_attempts(tenancy_id, landlord_id, msisdn, expected_amount, checkout_request_id, provider, collection_mode)
    values (t.id, t.landlord_id, p_msisdn, p_amount, p_reference, 'paystack', 'platform') returning id into aid;
  return query select aid, p_amount, t.tenancy_code, t.landlord_id;
end $$;
revoke all on function start_paystack_rent_attempt(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function start_paystack_rent_attempt(uuid, text, text, integer) to service_role;

-- ---------- 7. the platform Paybill and M-Pesa prompt are no longer rent routes ----------
create or replace function start_tenant_payment_attempt(
  p_tenancy uuid, p_msisdn text, p_checkout text, p_merchant text, p_amount integer, p_mode payment_mode
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; a payment_accounts%rowtype; bal integer; reserved integer; aid uuid;
begin
  select * into t from tenancies where id = p_tenancy and status <> 'ended' for update;
  if not found or not landlord_active(t.landlord_id) then raise exception 'Tenancy not found'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a positive payment amount'; end if;
  if p_msisdn !~ '^(07|01)[0-9]{8}$' then raise exception 'Confirm your phone number first'; end if;
  select * into a from payment_accounts where landlord_id = t.landlord_id for share;
  if not found or a.mode is distinct from p_mode then raise exception 'The landlord payment method changed. Refresh and try again'; end if;
  if p_mode = 'own' then
    if a.status <> 'connected' or a.credentials_ciphertext is null or a.shortcode is null then
      raise exception 'The landlord Safaricom Daraja connection is not ready';
    end if;
  elsif p_mode = 'platform' then
    raise exception 'Rent for this landlord is paid by M-Pesa or card through Paystack';
  else
    raise exception 'This rent payment method is not enabled for M-Pesa rent payments';
  end if;

  bal := coalesce(current_balance(p_tenancy), 0);
  select coalesce(sum(expected_amount), 0)::integer into reserved
    from payment_attempts where tenancy_id = p_tenancy and status = 'pending';
  reserved := reserved + coalesce((
    select sum(amount)::integer from manual_rent_payment_claims
     where tenancy_id = p_tenancy and status = 'pending'
  ), 0);
  if p_amount > bal + (12 * t.rent_amount) - reserved then
    raise exception 'The maximum payment is your outstanding balance plus twelve months of rent';
  end if;
  if (select count(*) from payment_attempts x where x.tenancy_id = p_tenancy and x.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many payment attempts. Try again in an hour';
  end if;
  insert into payment_attempts(tenancy_id, landlord_id, msisdn, expected_amount, checkout_request_id, merchant_request_id, collection_mode)
    values (t.id, t.landlord_id, p_msisdn, p_amount, p_checkout, p_merchant, p_mode)
    returning id into aid;
  return aid;
end $$;

create or replace function start_payment_attempt(p_tenancy uuid, p_msisdn text, p_checkout text, p_merchant text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; a payment_accounts%rowtype; bal integer; aid uuid;
begin
  select * into t from tenancies where id = p_tenancy and status <> 'ended';
  if not found or not landlord_active(t.landlord_id) then raise exception 'Tenancy not found'; end if;
  select * into a from payment_accounts where landlord_id = t.landlord_id;
  if not found then raise exception 'Payment account not found'; end if;
  if a.mode = 'platform' then raise exception 'Rent for this landlord is paid by M-Pesa or card through Paystack'; end if;
  if a.mode = 'own' and (a.status <> 'connected' or a.credentials_ciphertext is null or a.shortcode is null) then
    raise exception 'The landlord Safaricom Daraja connection is not ready';
  end if;
  if a.mode = 'bank_paybill' then raise exception 'Manual bank transfer is not an M-Pesa prompt'; end if;
  bal := current_balance(p_tenancy);
  if bal is null or bal <= 0 then raise exception 'Nothing to pay'; end if;
  if (select count(*) from payment_attempts x where x.tenancy_id = p_tenancy and x.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many payment attempts. Try again in an hour';
  end if;
  insert into payment_attempts(tenancy_id, landlord_id, msisdn, expected_amount, checkout_request_id, merchant_request_id, collection_mode)
    values (t.id, t.landlord_id, p_msisdn, bal, p_checkout, p_merchant, a.mode)
    returning id into aid;
  return aid;
end $$;

-- The platform Paybill (p_landlord is null) no longer accepts rent. A payment that still arrives there is held, never credited,
-- so an admin can refund it. A landlord's own Paybill (p_landlord set) works exactly as before, with part and advance payments.
create or replace function validate_c2b(p_bill_ref text, p_amount integer, p_landlord uuid default null)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; m payment_mode; ready boolean;
begin
  if p_landlord is null then return 'unknown_account'; end if;
  select * into t from tenancies where tenancy_code = upper(trim(p_bill_ref)) and status <> 'ended';
  if not found or not landlord_active(t.landlord_id) then return 'unknown_account'; end if;
  if t.landlord_id <> p_landlord then return 'unknown_account'; end if;
  select mode into m from payment_accounts where landlord_id = t.landlord_id;
  ready := m = 'own' and exists (select 1 from payment_accounts where landlord_id = p_landlord and status = 'connected' and credentials_ciphertext is not null);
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
  ready := case when p_landlord is null then false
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

revoke all on function start_tenant_payment_attempt(uuid, text, text, text, integer, payment_mode), start_payment_attempt(uuid, text, text, text),
  validate_c2b(text, integer, uuid), record_c2b_payment(text, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function start_tenant_payment_attempt(uuid, text, text, text, integer, payment_mode), start_payment_attempt(uuid, text, text, text),
  validate_c2b(text, integer, uuid), record_c2b_payment(text, integer, text, text, uuid) to service_role;
