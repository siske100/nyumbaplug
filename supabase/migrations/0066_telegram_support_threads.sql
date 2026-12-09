-- 0066_telegram_support_threads: extend existing support requests into private, auditable conversations.

create table support_messages (
  id                 uuid primary key default gen_random_uuid(),
  request_id         uuid not null references support_requests(id) on delete cascade,
  author_id          uuid references profiles(id) on delete set null,
  body               text not null check (char_length(trim(body)) between 1 and 5000),
  source             text not null default 'website' check (source in ('website', 'telegram')),
  telegram_update_id bigint unique,
  created_at         timestamptz not null default now()
);
create index support_messages_thread on support_messages(request_id, created_at, id);
alter table support_messages enable row level security;
create policy support_messages_read on support_messages
  for select to authenticated using (
    is_admin() or exists (
      select 1 from support_requests r
       where r.id = request_id and r.user_id = auth.uid()
    )
  );
grant select on support_messages to authenticated;

insert into support_messages(request_id, author_id, body, source, created_at)
select r.id, r.user_id, r.message, 'website', r.created_at
  from support_requests r;

insert into support_messages(request_id, author_id, body, source, created_at)
select r.id, null, r.admin_response, 'website', coalesce(r.admin_responded_at, r.created_at)
  from support_requests r
 where r.admin_response is not null;

create table telegram_admin_links (
  telegram_user_id bigint primary key check (telegram_user_id > 0),
  profile_id       uuid not null unique references profiles(id) on delete cascade,
  linked_at        timestamptz not null default now()
);
alter table telegram_admin_links enable row level security;
revoke all on telegram_admin_links from public, anon, authenticated;

create table telegram_admin_link_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  profile_id uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz,
  used_by    bigint
);
alter table telegram_admin_link_tokens enable row level security;
revoke all on telegram_admin_link_tokens from public, anon, authenticated;

create table telegram_webhook_updates (
  update_id    bigint primary key check (update_id >= 0),
  status       text not null default 'processing' check (status in ('processing', 'processed', 'failed')),
  claimed_at   timestamptz not null default now(),
  processed_at timestamptz,
  last_error   text
);
alter table telegram_webhook_updates enable row level security;
revoke all on telegram_webhook_updates from public, anon, authenticated;

alter table admin_telegram_outbox
  add column telegram_chat_id bigint,
  add column telegram_message_id bigint;

drop function admin_telegram_claim(integer);
create function admin_telegram_claim(p_limit integer default 50)
returns table (id uuid, title text, summary text, href text, event_type text, entity_id uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with selected as (
    select o.id from admin_telegram_outbox o
     where (o.status = 'pending' or (o.status = 'sending' and o.claimed_at < now() - interval '5 minutes'))
       and o.attempts < 5
     order by o.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
     for update skip locked
  )
  update admin_telegram_outbox o
     set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
    from selected s where o.id = s.id
  returning o.id, o.title, o.summary, o.href, o.event_type, o.entity_id;
end $$;
revoke all on function admin_telegram_claim(integer) from public, anon, authenticated;
grant execute on function admin_telegram_claim(integer) to service_role;

drop function admin_telegram_mark(uuid, boolean, text);
create function admin_telegram_mark(
  p_id uuid, p_sent boolean, p_error text default null,
  p_chat_id bigint default null, p_message_id bigint default null
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_sent is null then raise exception 'Invalid delivery result'; end if;
  update admin_telegram_outbox
     set status = case when p_sent then 'sent' when attempts < 5 then 'pending' else 'failed' end,
         claimed_at = null,
         sent_at = case when p_sent then now() else sent_at end,
         last_error = case when p_sent then null else left(coalesce(p_error, 'Telegram delivery failed'), 500) end,
         telegram_chat_id = case when p_sent then p_chat_id else telegram_chat_id end,
         telegram_message_id = case when p_sent then p_message_id else telegram_message_id end
   where id = p_id and status = 'sending';
end $$;
revoke all on function admin_telegram_mark(uuid, boolean, text, bigint, bigint) from public, anon, authenticated;
grant execute on function admin_telegram_mark(uuid, boolean, text, bigint, bigint) to service_role;

create function admin_telegram_issue_link_token(p_profile uuid, p_token_hash text)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare expiry timestamptz := now() + interval '10 minutes';
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid link token'; end if;
  if not exists (select 1 from profiles where id = p_profile and role = 'admin') then raise exception 'Not allowed'; end if;
  delete from telegram_admin_link_tokens where profile_id = p_profile;
  insert into telegram_admin_link_tokens(token_hash, profile_id, expires_at)
  values (p_token_hash, p_profile, expiry);
  return expiry;
end $$;
revoke all on function admin_telegram_issue_link_token(uuid, text) from public, anon, authenticated;
grant execute on function admin_telegram_issue_link_token(uuid, text) to service_role;

create function admin_telegram_claim_link(p_telegram_user_id bigint, p_token_hash text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare linked_profile uuid;
begin
  if p_telegram_user_id is null or p_telegram_user_id <= 0 then raise exception 'Invalid Telegram user'; end if;
  select t.profile_id into linked_profile
    from telegram_admin_link_tokens t
   where t.token_hash = p_token_hash
   for update;
  if not found then raise exception 'Link code expired or was already used'; end if;
  if exists (
    select 1 from telegram_admin_link_tokens t
     where t.token_hash = p_token_hash and t.used_at is not null and t.used_by = p_telegram_user_id
  ) and exists (
    select 1 from telegram_admin_links l where l.telegram_user_id = p_telegram_user_id and l.profile_id = linked_profile
  ) then return linked_profile; end if;
  if not exists (
    select 1 from telegram_admin_link_tokens t where t.token_hash = p_token_hash and t.expires_at > now() and t.used_at is null
  ) then raise exception 'Link code expired or was already used'; end if;
  if not exists (select 1 from profiles where id = linked_profile and role = 'admin') then raise exception 'Admin account is no longer active'; end if;
  if exists (select 1 from telegram_admin_links where telegram_user_id = p_telegram_user_id and profile_id <> linked_profile) then
    raise exception 'This Telegram user is already linked to another admin';
  end if;

  delete from telegram_admin_links where profile_id = linked_profile;
  insert into telegram_admin_links(telegram_user_id, profile_id)
  values (p_telegram_user_id, linked_profile);
  update telegram_admin_link_tokens
     set used_at = now(), used_by = p_telegram_user_id
   where token_hash = p_token_hash;
  insert into audit_log(actor, action, entity, entity_id, detail)
  values (linked_profile, 'telegram_admin_linked', 'telegram_admin', linked_profile,
          jsonb_build_object('telegram_user_id', p_telegram_user_id));
  return linked_profile;
end $$;
revoke all on function admin_telegram_claim_link(bigint, text) from public, anon, authenticated;
grant execute on function admin_telegram_claim_link(bigint, text) to service_role;

create function admin_telegram_revoke_link(p_profile uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare revoked boolean := false;
begin
  if not exists (select 1 from profiles where id = p_profile and role = 'admin') then raise exception 'Not allowed'; end if;
  delete from telegram_admin_links where profile_id = p_profile returning true into revoked;
  delete from telegram_admin_link_tokens where profile_id = p_profile;
  if coalesce(revoked, false) then
    insert into audit_log(actor, action, entity, entity_id, detail)
    values (p_profile, 'telegram_admin_unlinked', 'telegram_admin', p_profile, '{}'::jsonb);
  end if;
  return coalesce(revoked, false);
end $$;
revoke all on function admin_telegram_revoke_link(uuid) from public, anon, authenticated;
grant execute on function admin_telegram_revoke_link(uuid) to service_role;

create function admin_telegram_authorized(p_telegram_user_id bigint)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from telegram_admin_links l join profiles p on p.id = l.profile_id
     where l.telegram_user_id = p_telegram_user_id and p.role = 'admin'
  )
$$;
revoke all on function admin_telegram_authorized(bigint) from public, anon, authenticated;
grant execute on function admin_telegram_authorized(bigint) to service_role;

create function admin_telegram_claim_update(p_update_id bigint)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare claimed boolean := false;
begin
  if p_update_id is null or p_update_id < 0 then raise exception 'Invalid Telegram update'; end if;
  insert into telegram_webhook_updates(update_id) values (p_update_id)
  on conflict (update_id) do nothing;
  if found then return true; end if;

  update telegram_webhook_updates
     set status = 'processing', claimed_at = now(), last_error = null
   where update_id = p_update_id
     and (status = 'failed' or (status = 'processing' and claimed_at < now() - interval '5 minutes'))
  returning true into claimed;
  return coalesce(claimed, false);
end $$;
create function admin_telegram_finish_update(p_update_id bigint, p_success boolean, p_error text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_success is null then raise exception 'Invalid update result'; end if;
  update telegram_webhook_updates
     set status = case when p_success then 'processed' else 'failed' end,
         processed_at = case when p_success then now() else null end,
         last_error = case when p_success then null else left(coalesce(p_error, 'Webhook processing failed'), 500) end
   where update_id = p_update_id and status = 'processing';
end $$;
revoke all on function admin_telegram_claim_update(bigint), admin_telegram_finish_update(bigint, boolean, text)
  from public, anon, authenticated;
grant execute on function admin_telegram_claim_update(bigint), admin_telegram_finish_update(bigint, boolean, text)
  to service_role;

create function support_request_messages(p_request uuid)
returns table (
  id uuid, request_id uuid, author_id uuid, author_name text, author_role text,
  body text, source text, created_at timestamptz
) language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() and not exists (
    select 1 from support_requests r where r.id = p_request and r.user_id = auth.uid()
  ) then return; end if;
  if not exists (select 1 from support_requests r where r.id = p_request) then raise exception 'Support request not found'; end if;
  return query
    select m.id, m.request_id, m.author_id, coalesce(p.full_name, 'Admin team'), coalesce(p.role::text, 'admin'),
           m.body, m.source, m.created_at
      from support_messages m left join profiles p on p.id = m.author_id
     where m.request_id = p_request
     order by m.created_at, m.id;
end $$;
revoke all on function support_request_messages(uuid) from public, anon;
grant execute on function support_request_messages(uuid) to authenticated;

create or replace function submit_support_request(p_message text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare requester uuid := auth.uid(); request_id uuid;
begin
  if requester is null then raise exception 'Sign in to send a support request'; end if;
  if exists (select 1 from profiles where id = requester and role = 'tenant') then
    raise exception 'Tenants should raise concerns to their landlord from Complaints';
  end if;
  if char_length(trim(coalesce(p_message, ''))) not between 10 and 5000 then
    raise exception 'Describe your issue in 10 to 5000 characters';
  end if;
  if (select count(*) from support_requests
       where user_id = requester and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have reached the daily support request limit';
  end if;
  insert into support_requests(user_id, message) values (requester, trim(p_message))
  returning id into request_id;
  insert into support_messages(request_id, author_id, body)
  values (request_id, requester, trim(p_message));
  return request_id;
end $$;

create function submit_support_message(p_request uuid, p_message text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare owner_id uuid; message_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to reply'; end if;
  if char_length(trim(coalesce(p_message, ''))) not between 1 and 5000 then
    raise exception 'A message must be between 1 and 5000 characters';
  end if;
  select user_id into owner_id from support_requests where id = p_request for update;
  if not found or owner_id <> auth.uid() then raise exception 'Support request not found'; end if;
  if exists (select 1 from profiles where id = auth.uid() and role = 'tenant') then
    raise exception 'Tenants should raise concerns to their landlord from Complaints';
  end if;

  insert into support_messages(request_id, author_id, body)
  values (p_request, auth.uid(), trim(p_message))
  returning id into message_id;
  update support_requests set status = 'open' where id = p_request and status = 'resolved';
  return message_id;
end $$;

create function _record_admin_support_reply(p_admin uuid, p_request uuid, p_body text, p_source text, p_update_id bigint default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare owner_id uuid; message_id uuid;
begin
  if not exists (select 1 from profiles where id = p_admin and role = 'admin') then raise exception 'Not allowed'; end if;
  if p_source not in ('website', 'telegram') then raise exception 'Invalid message source'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'A response must be between 1 and 5000 characters';
  end if;
  select user_id into owner_id from support_requests where id = p_request for update;
  if not found then raise exception 'Support request not found'; end if;

  insert into support_messages(request_id, author_id, body, source, telegram_update_id)
  values (p_request, p_admin, trim(p_body), p_source, p_update_id)
  on conflict (telegram_update_id) do nothing
  returning id into message_id;
  if message_id is null then return null; end if;

  update support_requests
     set admin_response = trim(p_body), admin_responded_at = now()
   where id = p_request;
  insert into app_notifications(user_id, title, body, href, dedupe_key)
  values (owner_id, 'Support team replied', 'The admin team replied to your support request.',
          case when exists (select 1 from profiles where id = owner_id and role = 'landlord')
            then '/landlord/support' else '/admin/support' end,
          'support-reply:' || message_id::text)
  on conflict (dedupe_key) do nothing;
  insert into audit_log(actor, action, entity, entity_id, detail)
  values (p_admin, 'support_reply', 'support_request', p_request,
          jsonb_build_object('source', p_source, 'message_id', message_id));
  return message_id;
end $$;
revoke all on function _record_admin_support_reply(uuid, uuid, text, text, bigint) from public, anon, authenticated;

create or replace function admin_reply_support_request(p_request uuid, p_response text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  perform _record_admin_support_reply(auth.uid(), p_request, p_response, 'website');
end $$;

create function _update_support_request_status(p_admin uuid, p_request uuid, p_status text, p_source text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare previous_status text;
begin
  if not exists (select 1 from profiles where id = p_admin and role = 'admin') then raise exception 'Not allowed'; end if;
  if p_status is null or p_status not in ('open', 'resolved') then raise exception 'Invalid support request status'; end if;
  update support_requests set status = p_status
   where id = p_request and status is distinct from p_status
  returning case when p_status = 'open' then 'resolved' else 'open' end into previous_status;
  if not found then
    if not exists (select 1 from support_requests where id = p_request) then raise exception 'Support request not found'; end if;
    return;
  end if;
  insert into audit_log(actor, action, entity, entity_id, detail)
  values (p_admin, 'support_status_changed', 'support_request', p_request,
          jsonb_build_object('from', previous_status, 'to', p_status, 'source', p_source));
end $$;
revoke all on function _update_support_request_status(uuid, uuid, text, text) from public, anon, authenticated;

create or replace function admin_update_support_request(p_request uuid, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  perform _update_support_request_status(auth.uid(), p_request, p_status, 'website');
end $$;

create function admin_telegram_support_reply(p_telegram_user_id bigint, p_request uuid, p_body text, p_update_id bigint)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare admin_id uuid;
begin
  select l.profile_id into admin_id
    from telegram_admin_links l join profiles p on p.id = l.profile_id
   where l.telegram_user_id = p_telegram_user_id and p.role = 'admin';
  if not found then raise exception 'Not allowed'; end if;
  return _record_admin_support_reply(admin_id, p_request, p_body, 'telegram', p_update_id);
end $$;

create function admin_telegram_support_status(p_telegram_user_id bigint, p_request uuid, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare admin_id uuid;
begin
  select l.profile_id into admin_id
    from telegram_admin_links l join profiles p on p.id = l.profile_id
   where l.telegram_user_id = p_telegram_user_id and p.role = 'admin';
  if not found then raise exception 'Not allowed'; end if;
  perform _update_support_request_status(admin_id, p_request, p_status, 'telegram');
end $$;

create function admin_telegram_support_inbox(p_telegram_user_id bigint, p_offset integer default 0)
returns table (request_id uuid, landlord_name text, status text, latest_message text, updated_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not admin_telegram_authorized(p_telegram_user_id) then raise exception 'Not allowed'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 1000 then raise exception 'Invalid page'; end if;
  return query
    select r.id, coalesce(p.full_name, 'Account'), r.status, left(m.body, 180), m.created_at
      from support_requests r
      join profiles p on p.id = r.user_id
      join lateral (
        select sm.body, sm.created_at from support_messages sm
         where sm.request_id = r.id order by sm.created_at desc, sm.id desc limit 1
      ) m on true
     where r.status = 'open'
     order by m.created_at desc
     limit 10 offset p_offset;
end $$;

create function admin_telegram_support_history(p_telegram_user_id bigint, p_request uuid, p_offset integer default 0)
returns table (request_id uuid, landlord_name text, status text, author_name text, author_role text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not admin_telegram_authorized(p_telegram_user_id) then raise exception 'Not allowed'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 5000 then raise exception 'Invalid page'; end if;
  if not exists (select 1 from support_requests where id = p_request) then raise exception 'Support request not found'; end if;
  return query
    select p.request_id, p.landlord_name, p.status, p.author_name, p.author_role, p.body, p.created_at
      from (
        select r.id as request_id, coalesce(owner.full_name, 'Account') as landlord_name, r.status,
               coalesce(author.full_name, 'Admin team') as author_name,
               coalesce(author.role::text, 'admin') as author_role, m.body, m.created_at, m.id
          from support_requests r
          join profiles owner on owner.id = r.user_id
          join support_messages m on m.request_id = r.id
          left join profiles author on author.id = m.author_id
         where r.id = p_request
         order by m.created_at desc, m.id desc
         limit 12 offset p_offset
      ) p
     order by p.created_at, p.id;
end $$;

create function admin_telegram_support_context(p_message uuid)
returns table (request_id uuid, landlord_name text, body text)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, coalesce(p.full_name, 'Account'), m.body
    from support_messages m
    join support_requests r on r.id = m.request_id and r.user_id = m.author_id
    join profiles p on p.id = r.user_id
   where m.id = p_message and p.role <> 'tenant'
$$;

create function admin_telegram_support_for_reply(p_chat_id bigint, p_message_id bigint)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select m.request_id from admin_telegram_outbox o
    join support_messages m on m.id = o.entity_id
   where o.telegram_chat_id = p_chat_id and o.telegram_message_id = p_message_id
     and o.event_type = 'support_request' and o.status = 'sent'
   order by o.sent_at desc limit 1
$$;

revoke all on function admin_telegram_support_reply(bigint, uuid, text, bigint),
admin_telegram_support_status(bigint, uuid, text), admin_telegram_support_inbox(bigint, integer),
admin_telegram_support_history(bigint, uuid, integer), admin_telegram_support_context(uuid),
  admin_telegram_support_for_reply(bigint, bigint)
  from public, anon, authenticated;
grant execute on function admin_telegram_support_reply(bigint, uuid, text, bigint),
  admin_telegram_support_status(bigint, uuid, text), admin_telegram_support_inbox(bigint, integer),
  admin_telegram_support_history(bigint, uuid, integer), admin_telegram_support_context(uuid),
  admin_telegram_support_for_reply(bigint, bigint)
  to service_role;

drop trigger if exists admin_telegram_support_insert on support_requests;
drop function if exists admin_telegram_support_alert();
with initial_messages as (
  select distinct on (m.request_id) m.request_id, m.id
    from support_messages m
    join support_requests r on r.id = m.request_id and r.user_id = m.author_id
   order by m.request_id, m.created_at, m.id
)
update admin_telegram_outbox o
   set entity_id = m.id,
       dedupe_key = 'support-message:' || m.id::text,
       title = 'New support message',
       summary = 'A user sent a message in a support conversation.'
  from initial_messages m
 where o.event_type = 'support_request'
   and o.entity_id = m.request_id
   and o.status in ('pending', 'sending');

create function admin_telegram_support_message_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare owner_id uuid; owner_role text;
begin
  select r.user_id, p.role::text into owner_id, owner_role
    from support_requests r join profiles p on p.id = r.user_id
   where r.id = new.request_id;
  if new.author_id is distinct from owner_id or owner_role = 'tenant' then return null; end if;
  perform enqueue_admin_telegram(
    'support_request', new.id, 'New support message',
    'A user sent a message in a support conversation.', '/admin/support',
    'support-message:' || new.id
  );
  return null;
end $$;
create trigger admin_telegram_support_message_insert after insert on support_messages
  for each row execute function admin_telegram_support_message_alert();

revoke all on function submit_support_message(uuid, text), support_request_messages(uuid)
  from public, anon;
grant execute on function submit_support_message(uuid, text) to authenticated;

revoke all on function admin_telegram_support_message_alert() from public, anon, authenticated;
