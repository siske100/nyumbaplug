create table app_notifications (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references profiles(id) on delete cascade,
  title           text not null check (char_length(title) between 1 and 120),
  body            text not null check (char_length(body) between 1 and 320),
  href            text not null check (href ~ '^/(landlord|tenant)(/|$)'),
  dedupe_key      text not null unique,
  created_at      timestamptz not null default now(),
  read_at         timestamptz,
  push_status     text not null default 'pending' check (push_status in ('pending','sending','sent','failed')),
  push_attempts   integer not null default 0,
  push_claimed_at timestamptz
);
create index app_notifications_inbox on app_notifications(user_id, created_at desc);
create index app_notifications_push_queue on app_notifications(created_at) where push_status in ('pending','sending');
alter table app_notifications enable row level security;
create policy app_notifications_read_own on app_notifications for select to authenticated using (user_id = auth.uid());
create policy app_notifications_update_own on app_notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on app_notifications from public, anon, authenticated;
grant select on app_notifications to authenticated;
grant update (read_at) on app_notifications to authenticated;

create table push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(endpoint) between 1 and 2048),
  check (char_length(p256dh) between 1 and 256),
  check (char_length(auth) between 1 and 256)
);
create index push_subscriptions_user on push_subscriptions(user_id);
alter table push_subscriptions enable row level security;
revoke all on push_subscriptions from public, anon, authenticated;

create function save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not exists (select 1 from profiles where id = auth.uid() and role in ('landlord','tenant')) then
    raise exception 'Sign in as a landlord or tenant to enable phone notifications';
  end if;
  if p_endpoint !~ '^https://' or char_length(p_endpoint) > 2048
     or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$' or p_auth !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'Invalid browser notification subscription';
  end if;
  insert into push_subscriptions(user_id, endpoint, p256dh, auth)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end $$;

create function has_my_push_subscription(p_endpoint text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid())
$$;

create function delete_my_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;

create function create_due_rent_notifications(p_date date) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  due record;
  tenant_user uuid;
  tenant_id uuid;
  period_year smallint;
  period_month smallint;
  trigger_label text;
  tenant_title text;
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
      '/landlord/finances#ledger',
      format('rent:%s:%s:%s:%s:landlord', due.tenancy_id, period_year, period_month, due.trigger)
    ) on conflict (dedupe_key) do nothing;
    get diagnostics changed = row_count;
    inserted := inserted + changed;

    perform mark_reminder_sent(due.tenancy_id, p_date, due.trigger);
    tenant_user := null;
    tenant_title := null;
  end loop;
  return inserted;
end $$;

create function notifications_claim_push(p_limit integer default 50)
returns table (id uuid, user_id uuid, title text, body text, href text)
language sql security definer set search_path = public, pg_temp as $$
  update app_notifications n
     set push_status = 'sending', push_attempts = n.push_attempts + 1, push_claimed_at = now()
   where n.id in (
     select x.id from app_notifications x
      where x.read_at is null and x.push_attempts < 3
        and (x.push_status = 'pending' or (x.push_status = 'sending' and x.push_claimed_at < now() - interval '5 minutes'))
        and exists (select 1 from push_subscriptions s where s.user_id = x.user_id)
      order by x.created_at limit least(greatest(p_limit, 1), 200) for update skip locked)
  returning n.id, n.user_id, n.title, n.body, n.href
$$;

create function notifications_mark_push(p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update app_notifications
     set push_status = case when p_ok then 'sent' when push_attempts < 3 then 'pending' else 'failed' end,
         push_claimed_at = case when p_ok or push_attempts >= 3 then null else push_claimed_at end
   where id = p_id and push_status = 'sending';
end $$;

create function notifications_push_subscriptions(p_users uuid[])
returns table (id uuid, user_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.user_id, s.endpoint, s.p256dh, s.auth
    from push_subscriptions s where s.user_id = any(p_users)
$$;

create function notifications_remove_push_subscription(p_id uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where id = p_id
$$;

revoke all on function create_due_rent_notifications(date), notifications_claim_push(integer),
  notifications_mark_push(uuid, boolean), notifications_push_subscriptions(uuid[]),
  notifications_remove_push_subscription(uuid), save_push_subscription(text, text, text),
  has_my_push_subscription(text), delete_my_push_subscription(text) from public, anon, authenticated;
grant execute on function create_due_rent_notifications(date), notifications_claim_push(integer),
  notifications_mark_push(uuid, boolean), notifications_push_subscriptions(uuid[]),
  notifications_remove_push_subscription(uuid) to service_role;
grant execute on function save_push_subscription(text, text, text),
  has_my_push_subscription(text), delete_my_push_subscription(text) to authenticated;
