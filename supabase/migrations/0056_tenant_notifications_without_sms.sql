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
  elsif new.status = 'received' and old.status = 'pending' and t.tenant_user_id is not null then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      t.tenant_user_id,
      'Rent payment confirmed',
      format('Your landlord confirmed receipt of KES %s. Your rent record has been updated.', new.amount),
      '/tenant',
      'rent-claim-received:' || new.id
    ) on conflict (dedupe_key) do nothing;
  elsif new.status = 'rejected' and old.status = 'pending' and t.tenant_user_id is not null then
    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      t.tenant_user_id,
      'Rent payment needs review',
      format('Your landlord could not confirm your payment of KES %s. Please contact your landlord.', new.amount),
      '/tenant',
      'rent-claim-rejected:' || new.id
    ) on conflict (dedupe_key) do nothing;
  end if;
  return null;
end $$;

update notification_outbox
   set status = 'paused', claimed_at = null
 where charge_landlord is not null and status in ('pending', 'sending');

create or replace function outbox_claim(p_limit integer default 50)
returns table (id uuid, kind text, recipient_phone text, body text, charge_landlord uuid, tenancy_id uuid)
language sql security definer set search_path = public, pg_temp as $$
  update notification_outbox o set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
   where o.id in (
     select x.id from notification_outbox x
      where x.charge_landlord is null
        and (x.status = 'pending' or (x.status = 'sending' and x.claimed_at < now() - interval '5 minutes'))
        and x.attempts < 3
      order by x.created_at limit least(greatest(p_limit, 1), 200) for update skip locked)
  returning o.id, o.kind, o.recipient_phone, o.body, o.charge_landlord, o.tenancy_id
$$;

create or replace function sms_charge(p_landlord uuid, p_template text, p_recipient text, p_body text, p_segments integer, p_tenancy uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
begin
  raise exception 'Landlord SMS is disabled. Use app notifications or WhatsApp.';
end $$;
revoke all on function sms_charge(uuid, text, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function sms_charge(uuid, text, text, text, integer, uuid) to service_role;
revoke select on sms_wallets, sms_recharges, sms_messages from authenticated;

create function notify_tenant_payment_received(p_ledger uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare tenant uuid; payment_id uuid; payment_amount integer; payment_receipt text; balance integer;
begin
  select t.tenant_user_id, l.id, l.amount, l.receipt_no, current_balance(t.id)
    into tenant, payment_id, payment_amount, payment_receipt, balance
    from ledger_entries l
    join tenancies t on t.id = l.tenancy_id
   where l.id = p_ledger and l.kind = 'rent_payment';
  if not found or tenant is null then return; end if;

  insert into app_notifications(user_id, title, body, href, dedupe_key)
  values (
    tenant,
    'Rent payment received',
    format('We received KES %s for your rent. Receipt %s. Your current rent balance is KES %s.', payment_amount, payment_receipt, balance),
    '/tenant',
    'rent-payment-received:' || payment_id
  ) on conflict (dedupe_key) do nothing;
end $$;

revoke all on function notify_tenant_payment_received(uuid) from public, anon, authenticated;
grant execute on function notify_tenant_payment_received(uuid) to service_role;
