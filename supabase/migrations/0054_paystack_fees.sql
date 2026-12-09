-- 0054_paystack_fees: the landlord pays Paystack's fees, and every shilling is itemised.
--
--   * The tenant is credited the FULL amount they paid toward rent. Nothing is added to what they pay.
--   * Paystack's real collection fee for each payment is read from Paystack and stored (ledger_fees).
--   * Each payout is: rent collected  -  Paystack collection fees  -  transfer fee  =  amount sent.
--     The transfer fee is set by the admin per payout type (Paystack does not publish it through its API).
--   * Paystack money whose fee is not known yet is never paid out, so a missing fee can never mean an overpayment.
--   * payouts.amount stays "what is sent"; gross_amount, fee_collection and fee_transfer explain it.

create table ledger_fees (
  ledger_entry_id uuid primary key references ledger_entries(id),
  fee_minor       integer not null check (fee_minor >= 0 and fee_minor < 100000000),   -- cents of a shilling, exactly as Paystack reports
  created_at      timestamptz not null default now()
);
alter table ledger_fees enable row level security;
revoke all on ledger_fees from public, anon, authenticated;
grant select on ledger_fees to authenticated;
create policy ledger_fees_read on ledger_fees for select to authenticated
  using (exists (select 1 from ledger_entries l where l.id = ledger_entry_id and l.landlord_id = auth.uid()));

-- The first value recorded is final: a later, different number is ignored.
create function record_collection_fee(p_ledger uuid, p_fee_minor integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_fee_minor is null or p_fee_minor < 0 or p_fee_minor >= 100000000 then raise exception 'Invalid fee'; end if;
  if not exists (select 1 from ledger_entries where id = p_ledger and method = 'paystack' and custody = 'platform') then raise exception 'Not a Paystack payment'; end if;
  insert into ledger_fees(ledger_entry_id, fee_minor) values (p_ledger, p_fee_minor) on conflict (ledger_entry_id) do nothing;
end $$;

-- Paystack payments whose fee has not been recorded (the reconcile job asks Paystack and records it).
create function ledger_missing_fees(p_min_age interval default interval '5 minutes') returns table (ledger_id uuid, provider_ref text)
language sql stable security definer set search_path = public, pg_temp as $$
  select l.id, l.provider_ref from ledger_entries l
   where l.method = 'paystack' and l.custody = 'platform' and l.kind in ('rent_payment', 'deposit_payment')
     and l.created_at < now() - p_min_age
     and not exists (select 1 from ledger_fees f where f.ledger_entry_id = l.id)
   order by l.created_at limit 50
$$;
revoke all on function record_collection_fee(uuid, integer), ledger_missing_fees(interval) from public, anon, authenticated;
grant execute on function record_collection_fee(uuid, integer), ledger_missing_fees(interval) to service_role;

alter table payouts
  add column gross_amount    integer check (gross_amount is null or gross_amount > 0),
  add column fee_collection  integer not null default 0 check (fee_collection >= 0),
  add column fee_transfer    integer not null default 0 check (fee_transfer >= 0);
update payouts set gross_amount = amount where gross_amount is null;
alter table payouts add constraint payouts_fees_add_up check (gross_amount is null or amount = gross_amount - fee_collection - fee_transfer);

-- transfer fee per payout type, KES, set from your Paystack pricing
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
  else
    raise exception 'Unknown setting';
  end if;
  insert into platform_settings(key, value) values (p_key, v)
    on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;
revoke all on function apply_platform_setting(text, text) from public, anon, authenticated;
grant execute on function apply_platform_setting(text, text) to service_role;

create or replace function create_due_payouts() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  fee_c integer; fee_t integer; gross integer;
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
        select l.id, l.amount, coalesce(f.fee_minor, 0) as fee_minor,
               sum(l.amount) over (order by l.created_at, l.id) as running,
               row_number() over (order by l.created_at, l.id) as rn
          from ledger_entries l
          left join ledger_fees f on f.ledger_entry_id = l.id
         where l.landlord_id = acct.landlord_id
           and l.custody = 'platform'
           and l.kind in ('rent_payment', 'deposit_payment')
           and (l.method = 'paystack') = (grp = 'paystack')
           and (grp = 'legacy' or f.ledger_entry_id is not null)       -- never pay out Paystack money whose fee is not known yet
           and l.created_at <= now() - hold
           and not exists (select 1 from payout_items i join payouts p on p.id = i.payout_id where i.ledger_entry_id = l.id and p.status <> 'failed')
           and not exists (select 1 from ledger_entries r where r.reverses_id = l.id)
      )
      select coalesce(array_agg(elig.id), '{}'::uuid[]), coalesce(sum(elig.amount), 0)::integer, ceil(coalesce(sum(elig.fee_minor), 0) / 100.0)::integer
        into picked, gross, fee_c
        from elig where elig.running <= cap or elig.rn = 1;

      -- the landlord pays the fees: what is sent is the rent collected less Paystack's collection fees and the transfer fee
      fee_t := case when grp = 'paystack' then platform_setting_int('fee_transfer_' || replace(the_rail, 'ps_', ''), 0) else 0 end;
      if grp = 'legacy' then fee_c := 0; end if;
      payout_amount := gross - fee_c - fee_t;
      if gross = 0 or payout_amount < min_amount then continue; end if;

      insert into payouts(landlord_id, amount, gross_amount, fee_collection, fee_transfer, destination_kind, destination, account_ref, rail, bank_id, account_name, paystack_bank_code, paystack_bank_name, needs_review, review_reason)
        values (acct.landlord_id, payout_amount, gross, fee_c, fee_t, acct.kind, acct.destination, acct.account_ref, the_rail, acct.bank_id, acct.account_name, acct.paystack_bank_code, acct.paystack_bank_name,
                grp = 'legacy', case when grp = 'legacy' then 'Collected through the platform Paybill before Paystack settlement. Send it from the Safaricom account and record the reference.' end)
        returning id into new_payout;
      insert into payout_items(payout_id, ledger_entry_id) select new_payout, unnest(picked);
      perform payout_log(new_payout, 'created', jsonb_build_object('amount', payout_amount, 'gross', gross, 'collection_fee', fee_c, 'transfer_fee', fee_t, 'rail', the_rail, 'entries', cardinality(picked)));
      created := created + 1;
      exit;                                        -- one open payout per landlord
    end loop;
  end loop;
  return created;
end $$;
revoke all on function create_due_payouts() from public, anon, authenticated;
grant execute on function create_due_payouts() to service_role;

revoke all on function create_due_payouts() from public, anon, authenticated;
grant execute on function create_due_payouts() to service_role;

-- what landlords are told
create or replace function payouts_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; where_to text; ref_label text; fees integer := new.fee_collection + new.fee_transfer; explain text;
begin
  select * into l from profiles where id = new.landlord_id;
  where_to := case new.destination_kind
    when 'mpesa_phone' then 'M-Pesa ' || new.destination
    when 'till' then 'Till ' || new.destination
    when 'bank' then coalesce(new.paystack_bank_name, (select name from banks where id = new.bank_id), 'your bank') || ' account ending ' || right(new.destination, 4)
    else 'Paybill ' || new.destination || ' account ' || coalesce(new.account_ref, '') end;
  ref_label := case when new.destination_kind = 'bank' then 'Bank ref ' else 'M-Pesa ref ' end;
  explain := case when fees > 0 then format(' (rent KES %s less Paystack fees KES %s)', new.gross_amount, fees) else '' end;
  if tg_op = 'INSERT' then
    if not new.needs_review then
      perform notify_enqueue('payout_queued', l.phone,
        case when fees > 0
          then format('Hello %s, KES %s%s is on its way to %s. You will get a message when it has been paid.', first_name_of(l.full_name), new.amount, explain, where_to)
          else format('Hello %s, rent of KES %s is on its way to %s. You will get a message when it has been paid.', first_name_of(l.full_name), new.amount, where_to) end,
        null, null, 'payout_queued:' || new.id);
    end if;
  elsif new.status = 'paid' and old.status <> 'paid' then
    perform notify_enqueue('payout_paid', l.phone,
      format('Hello %s, your payout of KES %s%s has been sent to %s. %s%s.', first_name_of(l.full_name), new.amount, explain, where_to, ref_label, coalesce(new.provider_ref, '')),
      null, null, 'payout_paid:' || new.id);
  elsif new.status = 'failed' and old.status <> 'failed' then
    perform notify_enqueue('payout_failed', l.phone,
      format('Hello %s, your payout of KES %s could not be paid: %s. The money is back in your balance. Please check your payout details in the app.',
             first_name_of(l.full_name), new.amount, left(coalesce(new.failure_reason, 'please check your details'), 80)),
      null, null, 'payout_failed:' || new.id);
  end if;
  return null;
end $$;

create or replace function my_payout_summary() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'available', payout_available(auth.uid()),
    'requested', coalesce((select sum(amount) from payouts where landlord_id = auth.uid() and status in ('scheduled', 'processing')), 0)::int,
    'paidOut',   coalesce((select sum(amount) from payouts where landlord_id = auth.uid() and status = 'paid'), 0)::int,
    'feesPaid',  coalesce((select sum(fee_collection + fee_transfer) from payouts where landlord_id = auth.uid() and status = 'paid'), 0)::int,
    'minimum',   platform_setting_int('payout_min_amount', 100),
    'opensAt',   (select updated_at + make_interval(hours => platform_setting_int('payout_destination_hold_hours', 24)) from payout_destinations where landlord_id = auth.uid()))
$$;

create or replace view admin_payouts as
select p.id, p.landlord_id, l.full_name, p.amount, p.destination_kind, p.destination, p.account_ref, p.status, p.provider_ref, p.created_at, p.paid_at,
       p.failure_reason, d.updated_at as destination_changed_at, l.phone as landlord_phone,
       p.rail, p.needs_review, p.review_reason, p.attempts, coalesce(p.paystack_bank_name, bk.name) as bank_name, p.account_name, p.provider_desc, p.updated_at,
       p.gross_amount, p.fee_collection, p.fee_transfer
  from payouts p
  join profiles l on l.id = p.landlord_id
  left join payout_destinations d on d.landlord_id = p.landlord_id
  left join banks bk on bk.id = p.bank_id
 where is_admin();
