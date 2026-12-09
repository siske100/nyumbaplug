-- Landlord dashboard notifications for activity that requires or records landlord action.
-- Incoming visitor and tenant activity is written here in the same database transaction,
-- and de-duped by event so retries and repeated updates do not create duplicate alerts.

create function visit_request_app_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare landlord uuid; house_title text;
begin
  select h.landlord_id, h.title into landlord, house_title
    from houses h where h.id = new.house_id;
  if landlord is null then return null; end if;

  if tg_op = 'INSERT' then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      landlord,
      'New viewing request',
      format('%s wants to view %s on %s (%s).', trim(new.visitor_name),
             coalesce(house_title, 'your property'), to_char(new.preferred_date, 'DD Mon YYYY'),
             new.time_window),
      '/landlord/visits',
      'viewing-request:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      insert into app_notifications(user_id, title, body, href, dedupe_key)
      values (
        landlord,
        case new.status
          when 'contacted' then 'Viewing marked contacted'
          when 'scheduled' then 'Viewing scheduled'
          when 'rescheduled' then 'Viewing rescheduled'
          when 'done' then 'Viewing completed'
          when 'no_show' then 'Visitor marked no-show'
          when 'house_taken' then 'Viewing outcome: house taken'
          when 'cancelled' then 'Viewing cancelled'
          else 'Viewing updated'
        end,
        format('%s at %s is now %s.',
               trim(new.visitor_name), coalesce(house_title, 'your property'),
               replace(replace(new.status::text, '_', ' '), '-', ' ')),
        '/landlord/visits',
        'viewing-status:' || new.id || ':' || new.status::text
      ) on conflict (dedupe_key) do nothing;
    elsif new.scheduled_date is distinct from old.scheduled_date
       or new.scheduled_window is distinct from old.scheduled_window then
      insert into app_notifications(user_id, title, body, href, dedupe_key)
      values (
        landlord,
        'Viewing rescheduled',
        format('%s at %s was moved to %s (%s).',
               trim(new.visitor_name), coalesce(house_title, 'your property'),
               coalesce(to_char(new.scheduled_date, 'DD Mon YYYY'), 'a new date'),
               coalesce(new.scheduled_window, 'a new time')),
        '/landlord/visits',
        'viewing-reschedule:' || new.id || ':' || coalesce(new.scheduled_date::text, '') || ':' || coalesce(new.scheduled_window, '')
      ) on conflict (dedupe_key) do nothing;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists visit_request_app_notify_insert on visit_requests;
create trigger visit_request_app_notify_insert
after insert on visit_requests for each row execute function visit_request_app_notify();

drop trigger if exists visit_request_app_notify_update on visit_requests;
create trigger visit_request_app_notify_update
after update on visit_requests for each row execute function visit_request_app_notify();


create function complaint_app_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare tenant_name text;
begin
  if new.landlord_id is null then
    select t.landlord_id, t.tenant_name into new.landlord_id, tenant_name
      from tenancies t where t.id = new.tenancy_id;
  else
    select t.tenant_name into tenant_name from tenancies t where t.id = new.tenancy_id;
  end if;
  if new.landlord_id is null then return null; end if;

  if tg_op = 'INSERT' then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id,
      'New maintenance request',
      format('%s reported: %s', coalesce(tenant_name, 'A tenant'), trim(new.title)),
      '/landlord/complaints',
      'maintenance-request:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status is distinct from old.status then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id,
      'Maintenance request updated',
      format('%s is now %s.', trim(new.title), replace(new.status::text, '_', ' ')),
      '/landlord/complaints',
      'maintenance-status:' || new.id || ':' || new.status::text
    ) on conflict (dedupe_key) do nothing;
  end if;
  return null;
end $$;

drop trigger if exists complaint_app_notify_insert on complaints;
create trigger complaint_app_notify_insert
after insert on complaints for each row execute function complaint_app_notify();

drop trigger if exists complaint_app_notify_update on complaints;
create trigger complaint_app_notify_update
after update on complaints for each row execute function complaint_app_notify();


create function complaint_message_app_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare landlord uuid; complaint_title text;
begin
  select c.landlord_id, c.title into landlord, complaint_title
    from complaints c where c.id = new.complaint_id;
  if landlord is null or new.author_id = landlord then return null; end if;

  insert into app_notifications(user_id, title, body, href, dedupe_key)
  values (
    landlord,
    'New maintenance reply',
    format('There is a new reply on "%s".', coalesce(complaint_title, 'a maintenance request')),
    '/landlord/complaints',
    'maintenance-message:' || new.id
  ) on conflict (dedupe_key) do nothing;
  return null;
end $$;

drop trigger if exists complaint_message_app_notify_insert on complaint_messages;
create trigger complaint_message_app_notify_insert
after insert on complaint_messages for each row execute function complaint_message_app_notify();


create function rent_payment_app_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare landlord uuid; tenant_name text; receipt text;
begin
  if new.kind <> 'rent_payment' then return null; end if;
  select t.landlord_id, t.tenant_name into landlord, tenant_name
    from tenancies t where t.id = new.tenancy_id;
  if landlord is null then return null; end if;
  receipt := coalesce(nullif(trim(new.receipt_no), ''), 'not provided');

  insert into app_notifications(user_id, title, body, href, dedupe_key)
  values (
    landlord,
    'Rent payment received',
    format('%s paid KES %s. Receipt: %s.', coalesce(tenant_name, 'A tenant'), new.amount, receipt),
    '/landlord/accounting',
    'landlord-rent-payment:' || new.id
  ) on conflict (dedupe_key) do nothing;
  return null;
end $$;

drop trigger if exists rent_payment_app_notify_insert on ledger_entries;
create trigger rent_payment_app_notify_insert
after insert on ledger_entries for each row execute function rent_payment_app_notify();


-- Keep app notifications in step with payout and bank-payment activity.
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
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id,
      case when new.needs_review then 'Payout needs review' else 'Payout queued' end,
      format('KES %s %s.', new.amount, case when new.needs_review then 'is waiting for review' else 'is queued for payout' end),
      '/landlord/accounting',
      'landlord-payout-queued:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status = 'paid' and old.status <> 'paid' then
    perform notify_enqueue('payout_paid', l.phone,
      format('Hello %s, your payout of KES %s%s has been sent to %s. %s%s.', first_name_of(l.full_name), new.amount, explain, where_to, ref_label, coalesce(new.provider_ref, '')),
      null, null, 'payout_paid:' || new.id);
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id, 'Payout paid',
      format('KES %s was sent to %s. Reference: %s.', new.amount, where_to, coalesce(new.provider_ref, 'not provided')),
      '/landlord/accounting', 'landlord-payout-paid:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status = 'failed' and old.status <> 'failed' then
    perform notify_enqueue('payout_failed', l.phone,
      format('Hello %s, your payout of KES %s could not be paid: %s. The money is back in your balance. Please check your payout details in the app.',
             first_name_of(l.full_name), new.amount, left(coalesce(new.failure_reason, 'please check your details'), 80)),
      null, null, 'payout_failed:' || new.id);
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id, 'Payout failed',
      format('KES %s could not be paid. The money is back in your balance.', new.amount),
      '/landlord/accounting', 'landlord-payout-failed:' || new.id
    ) on conflict (dedupe_key) do nothing;
  end if;
  return null;
end $$;


create or replace function claims_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare l profiles%rowtype; t tenancies%rowtype;
begin
  select * into l from profiles where id = new.landlord_id;
  select * into t from tenancies where id = new.tenancy_id;
  if tg_op = 'INSERT' then
    perform notify_enqueue('claim_submitted', l.phone,
      format('Hello %s, %s says they paid KES %s to your bank account. Open Payments in the app, check your bank and confirm.', first_name_of(l.full_name), first_name_of(t.tenant_name), new.amount),
      null, null, 'claim_submitted:' || new.id);
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      new.landlord_id, 'Rent payment claim submitted',
      format('%s says they paid KES %s. Review the claim in Payments.', first_name_of(t.tenant_name), new.amount),
      '/landlord/accounting', 'landlord-rent-claim:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status = 'received' and old.status = 'pending' and t.tenant_user_id is not null then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      t.tenant_user_id, 'Rent payment confirmed',
      format('Your landlord confirmed receipt of KES %s. Your rent record has been updated.', new.amount),
      '/tenant/payments', 'rent-claim-received:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status = 'rejected' and old.status = 'pending' and t.tenant_user_id is not null then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      t.tenant_user_id, 'Rent payment needs review',
      format('Your landlord could not confirm your payment of KES %s. Please contact your landlord.', new.amount),
      '/tenant/payments', 'rent-claim-rejected:' || new.id
    ) on conflict (dedupe_key) do nothing;
  end if;
  return null;
end $$;
