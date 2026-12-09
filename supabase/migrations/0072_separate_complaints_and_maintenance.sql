update chat_messages set topic = 'maintenance' where topic = 'notice';
update app_notifications
   set href = case when href = '/landlord/notices' then '/landlord/maintenance' else '/tenant/maintenance' end
 where href in ('/landlord/notices', '/tenant/notices')
   and dedupe_key like 'chat:%';

drop function chat_threads();
create function chat_threads(p_topic text default null)
returns table (tenancy_id uuid, house_id uuid, house_title text, unit text, tenant_name text, last_body text, last_topic text, last_at timestamptz, last_mine boolean, unread integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id, t.house_id, h.title, t.unit_label, t.tenant_name,
         m.body, m.topic, m.created_at, (m.sender_id = auth.uid()),
         (select count(*)::int from chat_messages u
            where u.tenancy_id = t.id and u.read_at is null and u.sender_id <> auth.uid()
              and (p_topic is null or u.topic = p_topic))
    from tenancies t
    join houses h on h.id = t.house_id
    left join lateral (
      select x.body, x.topic, x.created_at, x.sender_id
        from chat_messages x where x.tenancy_id = t.id and (p_topic is null or x.topic = p_topic)
       order by x.id desc limit 1
    ) m on true
   where (t.landlord_id = auth.uid() or t.tenant_user_id = auth.uid()) and t.status in ('active', 'notice')
   order by m.created_at desc nulls last, t.tenant_name
$$;
revoke all on function chat_threads(text) from public, anon;
grant execute on function chat_threads(text) to authenticated;

drop function chat_mark_read(uuid);
create function chat_mark_read(p_tenancy uuid, p_topic text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if chat_side(p_tenancy) is null then raise exception 'Conversation not found'; end if;
  update chat_messages set read_at = now()
   where tenancy_id = p_tenancy and read_at is null and sender_id <> auth.uid()
     and (p_topic is null or topic = p_topic);
end $$;
revoke all on function chat_mark_read(uuid, text) from public, anon;
grant execute on function chat_mark_read(uuid, text) to authenticated;

create function chat_post_maintenance(p_house uuid, p_body text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare body text := trim(coalesce(p_body, '')); sent integer;
begin
  if auth.uid() is null or not landlord_active(auth.uid()) then raise exception 'Not allowed'; end if;
  if not exists (select 1 from houses where id = p_house and landlord_id = auth.uid()) then raise exception 'Property not found'; end if;
  if char_length(body) not between 1 and 2000 then raise exception 'Write a maintenance update of up to 2000 characters'; end if;
  insert into chat_messages(tenancy_id, sender_id, sender_role, topic, body, broadcast)
    select t.id, auth.uid(), 'landlord', 'maintenance', body, true
      from tenancies t where t.house_id = p_house and t.landlord_id = auth.uid() and t.status in ('active', 'notice');
  get diagnostics sent = row_count;
  return sent;
end $$;
revoke all on function chat_post_maintenance(uuid, text) from public, anon;
grant execute on function chat_post_maintenance(uuid, text) to authenticated;

create or replace function chat_post_notice(p_house uuid, p_body text) returns integer
language sql security definer set search_path = public, pg_temp as $$
  select chat_post_maintenance(p_house, p_body)
$$;

insert into app_notifications(user_id, title, body, href, dedupe_key, created_at)
select landlord_id, title, body, '/landlord/updates', 'management-notice:' || id::text, created_at
  from management_notices
on conflict (dedupe_key) do nothing;
