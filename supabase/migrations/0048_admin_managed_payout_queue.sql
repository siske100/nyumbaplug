drop function if exists request_payout();

create function create_due_payouts() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  account record;
  payout_id uuid;
  payout_amount integer;
  created integer := 0;
begin
  for account in
    select pa.landlord_id
      from payment_accounts pa
      join payout_destinations d on d.landlord_id = pa.landlord_id
     where d.updated_at <= now() - interval '24 hours'
       and landlord_active(pa.landlord_id)
       and not exists (
         select 1 from payouts p
          where p.landlord_id = pa.landlord_id and p.status in ('scheduled', 'processing')
       )
       and exists (
         select 1
           from ledger_entries l
          where l.landlord_id = pa.landlord_id
            and l.custody = 'platform'
            and l.kind in ('rent_payment', 'deposit_payment')
            and l.created_at <= now() - interval '1 hour'
            and not exists (
              select 1 from payout_items i join payouts p on p.id = i.payout_id
               where i.ledger_entry_id = l.id and p.status <> 'failed'
            )
            and not exists (select 1 from ledger_entries r where r.reverses_id = l.id)
       )
     order by pa.landlord_id
     for update of pa, d skip locked
  loop
    select coalesce(sum(l.amount), 0)::integer into payout_amount
      from ledger_entries l
     where l.landlord_id = account.landlord_id
       and l.custody = 'platform'
       and l.kind in ('rent_payment', 'deposit_payment')
       and l.created_at <= now() - interval '1 hour'
       and not exists (
         select 1 from payout_items i join payouts p on p.id = i.payout_id
          where i.ledger_entry_id = l.id and p.status <> 'failed'
       )
       and not exists (select 1 from ledger_entries r where r.reverses_id = l.id);

    if payout_amount = 0 then
      continue;
    end if;

    insert into payouts(landlord_id, amount, destination_kind, destination, account_ref)
    select account.landlord_id, payout_amount, d.kind, d.destination, d.account_ref
      from payout_destinations d
     where d.landlord_id = account.landlord_id
    returning id into payout_id;

    insert into payout_items(payout_id, ledger_entry_id)
    select payout_id, l.id
      from ledger_entries l
     where l.landlord_id = account.landlord_id
       and l.custody = 'platform'
       and l.kind in ('rent_payment', 'deposit_payment')
       and l.created_at <= now() - interval '1 hour'
       and not exists (
         select 1 from payout_items i join payouts p on p.id = i.payout_id
          where i.ledger_entry_id = l.id and p.status <> 'failed'
       )
       and not exists (select 1 from ledger_entries r where r.reverses_id = l.id);

    created := created + 1;
  end loop;
  return created;
end $$;

revoke all on function create_due_payouts() from public, anon, authenticated;
grant execute on function create_due_payouts() to service_role;

update notification_outbox set kind = 'payout_queued' where kind = 'payout_requested';
alter table notification_outbox drop constraint notification_outbox_kind_check;
alter table notification_outbox
  add constraint notification_outbox_kind_check check (
    kind in ('payout_queued', 'payout_paid', 'payout_failed', 'claim_submitted', 'claim_received', 'claim_rejected')
  );

create or replace function payouts_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; where_to text;
begin
  select * into l from profiles where id = new.landlord_id;
  where_to := case new.destination_kind when 'mpesa_phone' then 'M-Pesa ' || new.destination when 'till' then 'Till ' || new.destination
              else 'Paybill ' || new.destination || ' account ' || coalesce(new.account_ref, '') end;
  if tg_op = 'INSERT' then
    perform notify_enqueue('payout_queued', l.phone,
      format('Hello %s, your rent of KES %s is queued for manual payout. An admin will send it within 1–24 hours.', first_name_of(l.full_name), new.amount),
      null, null, 'payout_queued:' || new.id);
  elsif new.status = 'paid' and old.status <> 'paid' then
    perform notify_enqueue('payout_paid', l.phone,
      format('Hello %s, your payout of KES %s has been sent to %s. M-Pesa ref %s.', first_name_of(l.full_name), new.amount, where_to, coalesce(new.provider_ref, '')),
      null, null, 'payout_paid:' || new.id);
  elsif new.status = 'failed' and old.status <> 'failed' then
    perform notify_enqueue('payout_failed', l.phone,
      format('Hello %s, your payout of KES %s could not be paid: %s. The money is back in your balance. Please check your payout details in the app.',
             first_name_of(l.full_name), new.amount, left(coalesce(new.failure_reason, 'please check your details'), 80)),
      null, null, 'payout_failed:' || new.id);
  end if;
  return null;
end $$;
