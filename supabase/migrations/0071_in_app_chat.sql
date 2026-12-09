-- 0071_in_app_chat: one continuous chat per tenancy (landlord <-> tenant). Maintenance, Complaints and Notices are three views of the same
-- conversation, told apart by a topic tag on each message. Also ends outgoing SMS: reminders and account events are in-app only.

-- ---------- the conversation ----------
create table chat_messages (
  id           bigint generated always as identity primary key,
  tenancy_id   uuid not null references tenancies(id) on delete cascade,
  sender_id    uuid not null references profiles(id),
  sender_role  text not null check (sender_role in ('landlord', 'tenant')),
  topic        text not null check (topic in ('maintenance', 'complaint', 'notice', 'general')),
  body         text not null check (char_length(body) between 1 and 2000),
  broadcast    boolean not null default false,          -- true when a landlord notice was posted to a whole property
  created_at   timestamptz not null default now(),
  read_at      timestamptz                              -- when the other side opened it
);
create index chat_messages_thread on chat_messages(tenancy_id, id);
create index chat_messages_unread on chat_messages(tenancy_id, sender_role) where read_at is null;
alter table chat_messages enable row level security;
revoke all on chat_messages from public, anon, authenticated;

-- People may read the messages of their own conversation. Every write goes through the functions below.
create policy chat_read_own on chat_messages for select to authenticated using (
  exists (select 1 from tenancies t where t.id = chat_messages.tenancy_id and (t.landlord_id = auth.uid() or t.tenant_user_id = auth.uid()))
);
grant select on chat_messages to authenticated;

-- ---------- who is on the other end ----------
create function chat_side(p_tenancy uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when t.landlord_id = auth.uid() then 'landlord' when t.tenant_user_id = auth.uid() then 'tenant' end
    from tenancies t where t.id = p_tenancy
$$;
revoke all on function chat_side(uuid) from public, anon;
grant execute on function chat_side(uuid) to authenticated;

-- ---------- send ----------
create function chat_send(p_tenancy uuid, p_topic text, p_body text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare side text := chat_side(p_tenancy); t tenancies%rowtype; new_id bigint; body text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null or side is null then raise exception 'Conversation not found'; end if;
  if p_topic not in ('maintenance', 'complaint', 'notice', 'general') then raise exception 'Choose where this message belongs'; end if;
  if p_topic = 'notice' and side <> 'landlord' then raise exception 'Only your landlord can post notices'; end if;
  if char_length(body) not between 1 and 2000 then raise exception 'Write a message of up to 2000 characters'; end if;
  select * into t from tenancies where id = p_tenancy;
  if t.status = 'ended' then raise exception 'This tenancy has ended'; end if;
  if side = 'landlord' and not landlord_active(auth.uid()) then raise exception 'Your account is not active'; end if;
  if (select count(*) from chat_messages where tenancy_id = p_tenancy and sender_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too fast. Wait a moment.';
  end if;
  insert into chat_messages(tenancy_id, sender_id, sender_role, topic, body) values (p_tenancy, auth.uid(), side, p_topic, body) returning id into new_id;
  return new_id;
end $$;

-- A landlord posts one notice to every running tenancy in a property.
create function chat_post_notice(p_house uuid, p_body text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare body text := trim(coalesce(p_body, '')); sent integer;
begin
  if auth.uid() is null or not landlord_active(auth.uid()) then raise exception 'Not allowed'; end if;
  if not exists (select 1 from houses where id = p_house and landlord_id = auth.uid()) then raise exception 'Property not found'; end if;
  if char_length(body) not between 1 and 2000 then raise exception 'Write a notice of up to 2000 characters'; end if;
  insert into chat_messages(tenancy_id, sender_id, sender_role, topic, body, broadcast)
    select t.id, auth.uid(), 'landlord', 'notice', body, true
      from tenancies t where t.house_id = p_house and t.landlord_id = auth.uid() and t.status in ('active', 'notice');
  get diagnostics sent = row_count;
  return sent;
end $$;

-- ---------- read ----------
create function chat_threads()
returns table (tenancy_id uuid, house_id uuid, house_title text, unit text, tenant_name text, last_body text, last_topic text, last_at timestamptz, last_mine boolean, unread integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id, t.house_id, h.title, t.unit_label, t.tenant_name,
         m.body, m.topic, m.created_at, (m.sender_id = auth.uid()),
         (select count(*)::int from chat_messages u where u.tenancy_id = t.id and u.read_at is null and u.sender_id <> auth.uid())
    from tenancies t
    join houses h on h.id = t.house_id
    left join lateral (select x.body, x.topic, x.created_at, x.sender_id from chat_messages x where x.tenancy_id = t.id order by x.id desc limit 1) m on true
   where (t.landlord_id = auth.uid() or t.tenant_user_id = auth.uid()) and t.status in ('active', 'notice')
   order by m.created_at desc nulls last, t.tenant_name
$$;

create function chat_mark_read(p_tenancy uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if chat_side(p_tenancy) is null then raise exception 'Conversation not found'; end if;
  update chat_messages set read_at = now() where tenancy_id = p_tenancy and read_at is null and sender_id <> auth.uid();
end $$;

revoke all on function chat_send(uuid, text, text), chat_post_notice(uuid, text), chat_threads(), chat_mark_read(uuid) from public, anon;
grant execute on function chat_send(uuid, text, text), chat_post_notice(uuid, text), chat_threads(), chat_mark_read(uuid) to authenticated;

-- ---------- in-app alert for the other side ----------
create function chat_app_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype; target uuid; who text; link text; label text;
begin
  select * into t from tenancies where id = new.tenancy_id;
  if new.sender_role = 'tenant' then
    target := t.landlord_id; who := coalesce(t.tenant_name, 'A tenant');
    link := case new.topic when 'complaint' then '/landlord/complaints' when 'notice' then '/landlord/notices' else '/landlord/maintenance' end;
  else
    target := t.tenant_user_id; who := 'Your landlord';
    link := case new.topic when 'complaint' then '/tenant/complaints' when 'notice' then '/tenant/notices' else '/tenant/maintenance' end;
  end if;
  if target is null then return null; end if;
  label := case new.topic when 'complaint' then 'complaint' when 'notice' then 'notice' when 'maintenance' then 'maintenance' else 'message' end;
  insert into app_notifications(user_id, title, body, href, dedupe_key)
    values (target, 'New ' || label || ' message', left(who || ': ' || new.body, 320), link, 'chat:' || new.id)
    on conflict (dedupe_key) do nothing;
  return null;
end $$;
create trigger chat_messages_notify after insert on chat_messages for each row execute function chat_app_notify();

-- ---------- bring the old complaints and notices into the conversation ----------
insert into chat_messages(tenancy_id, sender_id, sender_role, topic, body, created_at, read_at)
select c.tenancy_id, m.author_id,
       case when m.author_id = c.landlord_id then 'landlord' else 'tenant' end,
       case when c.category in ('Water', 'Electricity', 'Plumbing') then 'maintenance' else 'complaint' end,
       left(case when m.id = (select min(x.id) from complaint_messages x where x.complaint_id = c.id)
                 then c.title || E'\n' || m.body else m.body end, 2000),
       m.created_at, m.created_at
  from complaint_messages m join complaints c on c.id = m.complaint_id
  join tenancies t on t.id = c.tenancy_id
 where m.author_id is not null
 order by m.created_at;

insert into chat_messages(tenancy_id, sender_id, sender_role, topic, body, broadcast, created_at, read_at)
select t.id, n.landlord_id, 'landlord', 'notice', left(n.title || E'\n' || n.body, 2000), true, n.created_at, n.created_at
  from notices n
  join tenancies t on t.landlord_id = n.landlord_id and (n.house_id is null or t.house_id = n.house_id) and t.status in ('active', 'notice')
 order by n.created_at;

-- ---------- no more text messages: reminders and account events stay in the app ----------
-- notify_enqueue wrote the SMS outbox; the in-app alert next to every call already exists, so it now does nothing.
create or replace function notify_enqueue(p_kind text, p_phone text, p_body text, p_charge uuid, p_tenancy uuid, p_key text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return;
end $$;
revoke all on function notify_enqueue(text, text, text, uuid, uuid, text) from public, anon, authenticated;

update notification_outbox set status = 'paused', claimed_at = null where status in ('pending', 'sending');
update reminder_schedules set sms_enabled = false where sms_enabled;

-- ---------- platform notices keep their own page now that /landlord/notices is the tenant chat ----------
create or replace function admin_send_management_notice(p_landlord uuid, p_title text, p_body text)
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
  select landlord_id, trim(p_title), trim(p_body), '/landlord/updates', 'management-notice:' || id::text
    from inserted;

  get diagnostics sent_count = row_count;
  insert into audit_log(actor, action, entity, detail)
  values (auth.uid(), 'management_notice_sent', 'management_notice',
          jsonb_build_object('landlord_id', p_landlord, 'recipients', sent_count));
  return sent_count;
end $$;
update app_notifications set href = '/landlord/updates' where href = '/landlord/notices' and dedupe_key like 'management-notice:%';
