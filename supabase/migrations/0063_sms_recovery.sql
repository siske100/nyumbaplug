-- 0063_sms_recovery: a message claimed for sending whose worker then stopped was stranded in 'sending' for good,
-- holding the landlord's reserved balance. Claim it again after fifteen minutes, as the push and outbox queues already do.

create or replace function sms_claim_pending(p_limit integer default 50)
returns table (id uuid, recipient text, body text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with selected as (
    select m.id from sms_messages m
     where (m.status = 'queued' or (m.status = 'sending' and m.claimed_at < now() - interval '15 minutes'))
       and exists (select 1 from profiles p where p.id = m.landlord_id and p.landlord_state = 'active')
     order by m.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
     for update skip locked
  )
  update sms_messages m set status = 'sending', claimed_at = now()
    from selected s where m.id = s.id
  returning m.id, m.recipient, m.body;
end $$;

revoke all on function sms_claim_pending(integer) from public, anon, authenticated;
grant execute on function sms_claim_pending(integer) to service_role;

-- The rent-reminder text that tenants receive by SMS named the product "NyumbaPlug"; the product is HousePlug Kenya.
-- Same function as in 0062 with only the name corrected. Its grants (service role only) are unchanged by "create or replace".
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
      sms_body := format('Hello %s, your rent of KES %s is %s. Please check your HousePlug account or contact your landlord.',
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
