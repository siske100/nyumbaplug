create table management_notices (
  id          uuid primary key default gen_random_uuid(),
  landlord_id uuid not null references profiles(id) on delete cascade,
  sent_by     uuid not null references profiles(id),
  title       text not null check (char_length(title) between 3 and 120),
  body        text not null check (char_length(body) between 1 and 320),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index management_notices_inbox on management_notices(landlord_id, created_at desc);
alter table management_notices enable row level security;
create policy management_notices_read on management_notices
  for select to authenticated using (landlord_id = auth.uid() or is_admin());
create policy management_notices_read_update on management_notices
  for update to authenticated using (landlord_id = auth.uid()) with check (landlord_id = auth.uid());
revoke all on management_notices from public, anon, authenticated;
grant select on management_notices to authenticated;
grant update (read_at) on management_notices to authenticated;

grant insert (electricity_enabled, kplc_paybill, meter_number) on tenancies to authenticated;

create function admin_send_management_notice(p_landlord uuid, p_title text, p_body text)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare sent_count integer;
begin
  if auth.uid() is null or not is_admin() then raise exception 'Not allowed'; end if;
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 120 then raise exception 'Title must be 3 to 120 characters'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 320 then raise exception 'Message must be 1 to 320 characters'; end if;
  if p_landlord is not null and not exists (
    select 1 from profiles where id = p_landlord and role = 'landlord'
  ) then raise exception 'Landlord not found'; end if;

  with inserted as (
    insert into management_notices(landlord_id, sent_by, title, body)
    select p.id, auth.uid(), trim(p_title), trim(p_body)
      from profiles p
     where p.role = 'landlord' and (p_landlord is null or p.id = p_landlord)
    returning id, landlord_id
  )
  insert into app_notifications(user_id, title, body, href, dedupe_key)
  select landlord_id, trim(p_title), trim(p_body), '/landlord/notices', 'management-notice:' || id::text
    from inserted;

  get diagnostics sent_count = row_count;
  insert into audit_log(actor, action, entity, detail)
  values (auth.uid(), 'management_notice_sent', 'management_notice',
          jsonb_build_object('landlord_id', p_landlord, 'recipients', sent_count));
  return sent_count;
end $$;
revoke all on function admin_send_management_notice(uuid, text, text) from public, anon, authenticated;
grant execute on function admin_send_management_notice(uuid, text, text) to authenticated;

alter table sms_messages drop constraint sms_messages_status_check;
alter table sms_messages add constraint sms_messages_status_check
  check (status in ('queued','sending','sent','delivered','failed','paused_insufficient_balance'));
alter table sms_messages add column claimed_at timestamptz;

alter table reminder_schedules add column sms_enabled boolean not null default false;
grant insert (sms_enabled), update (sms_enabled) on reminder_schedules to authenticated;

grant select on sms_wallets, sms_recharges, sms_messages to authenticated;

create or replace function sms_charge(p_landlord uuid, p_template text, p_recipient text, p_body text, p_segments integer, p_tenancy uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare cost numeric(10,2) := 0.90; mid uuid;
begin
  if not landlord_active(p_landlord) then raise exception 'Your account is not active'; end if;
  if p_template is null or p_template not in ('rent_reminder','arrears','broadcast','payment_confirmed','visit_notice')
     or coalesce(p_recipient, '') !~ '^(07|01)[0-9]{8}$' or char_length(coalesce(p_body, '')) not between 1 and 1000
     or coalesce(p_segments, 0) < 1 then raise exception 'Invalid SMS message'; end if;
  if p_tenancy is not null and not exists (
    select 1 from tenancies where id = p_tenancy and landlord_id = p_landlord
  ) then raise exception 'Tenant not found'; end if;

  update sms_wallets set balance_kes = balance_kes - cost, updated_at = now()
   where landlord_id = p_landlord and balance_kes >= cost;
  if found then
    insert into sms_messages(landlord_id, tenancy_id, template, recipient, body, segments, cost_kes, status)
      values (p_landlord, p_tenancy, p_template, p_recipient, p_body, p_segments, cost, 'queued') returning id into mid;
  else
    insert into sms_messages(landlord_id, tenancy_id, template, recipient, body, segments, cost_kes, status)
      values (p_landlord, p_tenancy, p_template, p_recipient, p_body, p_segments, 0, 'paused_insufficient_balance') returning id into mid;
  end if;
  return mid;
end $$;

create or replace function sms_provider_failed(p_message uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m sms_messages%rowtype;
begin
  select * into m from sms_messages where id = p_message for update;
  if not found or m.status not in ('queued','sending','sent') then return; end if;
  update sms_messages set status = 'failed', claimed_at = null where id = m.id;
  if m.cost_kes > 0 then
    update sms_wallets set balance_kes = balance_kes + m.cost_kes, updated_at = now() where landlord_id = m.landlord_id;
  end if;
end $$;

create or replace function sms_mark_status(p_message uuid, p_status text, p_provider_id text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update sms_messages
     set status = p_status, provider_msg_id = coalesce(p_provider_id, provider_msg_id),
         claimed_at = null
   where id = p_message and status in ('queued','sending','sent')
     and p_status in ('sent','delivered','failed')
$$;

create function sms_claim_pending(p_limit integer default 50)
returns table (id uuid, recipient text, body text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with selected as (
    select m.id from sms_messages m
     where m.status = 'queued'
       and exists (select 1 from profiles p where p.id = m.landlord_id and p.landlord_state = 'active')
     order by m.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
     for update skip locked
  )
  update sms_messages m set status = 'sending', claimed_at = now()
    from selected s where m.id = s.id
  returning m.id, m.recipient, m.body;
end $$;

create function sms_mark_provider_status(p_provider_id text, p_status text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare m sms_messages%rowtype;
begin
  if p_status is null or p_status not in ('delivered','failed') or char_length(coalesce(p_provider_id, '')) not between 1 and 160 then
    raise exception 'Invalid delivery report';
  end if;
  select * into m from sms_messages where provider_msg_id = p_provider_id for update;
  if not found then return false; end if;
  if p_status = 'delivered' and m.status in ('sending','sent') then
    update sms_messages set status = 'delivered', claimed_at = null where id = m.id;
  elsif p_status = 'failed' and m.status in ('queued','sending','sent') then
    perform sms_provider_failed(m.id);
  end if;
  return true;
end $$;

revoke all on function sms_charge(uuid, text, text, text, integer, uuid),
  sms_provider_failed(uuid), sms_mark_status(uuid, text, text), sms_claim_pending(integer),
  sms_mark_provider_status(text, text) from public, anon, authenticated;
grant execute on function sms_charge(uuid, text, text, text, integer, uuid),
  sms_provider_failed(uuid), sms_mark_status(uuid, text, text), sms_claim_pending(integer),
  sms_mark_provider_status(text, text) to service_role;

create or replace function create_due_rent_notifications(p_date date) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  due record;
  tenant_user uuid;
  tenant_title text;
  period_year smallint;
  period_month smallint;
  trigger_label text;
  sms_enabled boolean;
  sms_body text;
  inserted integer := 0;
  changed integer;
begin
  for due in select * from due_reminders(p_date) loop
    select t.tenant_user_id, t.tenant_name into tenant_user, tenant_title
      from tenancies t where t.id = due.tenancy_id;
    period_year := extract(year from p_date);
    period_month := extract(month from p_date);
    trigger_label := case due.trigger
      when '7d' then 'in 7 days'
      when '4d' then 'in 4 days'
      when '2d' then 'in 2 days'
      when '1d' then 'tomorrow'
      when 'due' then 'today'
      else 'overdue'
    end;

    if tenant_user is not null then
      insert into app_notifications(user_id, title, body, href, dedupe_key)
      values (
        tenant_user,
        case when due.trigger = 'overdue' then 'Rent is overdue' else 'Rent due ' || trigger_label end,
        format('KES %s rent is %s. Open your dashboard to review your balance and payment options.', due.balance, trigger_label),
        '/tenant',
        format('rent:%s:%s:%s:%s:tenant', due.tenancy_id, period_year, period_month, due.trigger)
      ) on conflict (dedupe_key) do nothing;
      get diagnostics changed = row_count;
      inserted := inserted + changed;
    end if;

    insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (
      due.landlord_id,
      'Rent reminder',
      format('%s has KES %s outstanding; rent is %s.', coalesce(tenant_title, 'Your tenant'), due.balance, trigger_label),
      '/landlord/accounting',
      format('rent:%s:%s:%s:%s:landlord', due.tenancy_id, period_year, period_month, due.trigger)
    ) on conflict (dedupe_key) do nothing;
    get diagnostics changed = row_count;
    inserted := inserted + changed;

    sms_enabled := coalesce((select rs.sms_enabled from reminder_schedules rs where rs.landlord_id = due.landlord_id), false);
    if sms_enabled then
      sms_body := format('Hello %s, your rent of KES %s is %s. Please check your NyumbaPlug account or contact your landlord.',
        coalesce(tenant_title, 'tenant'), due.balance, trigger_label);
      perform sms_charge(due.landlord_id, 'rent_reminder', due.phone, sms_body,
        greatest(1, ceil(char_length(sms_body)::numeric / 160)::integer), due.tenancy_id);
    end if;

    perform mark_reminder_sent(due.tenancy_id, p_date, due.trigger);
    tenant_user := null;
    tenant_title := null;
  end loop;
  return inserted;
end $$;
