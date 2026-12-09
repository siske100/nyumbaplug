create function send_tenant_rent_reminder(p_tenancy uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenancies%rowtype;
begin
  if auth.uid() is null or not landlord_active(auth.uid()) then raise exception 'Not allowed'; end if;

  select * into t
    from tenancies
   where id = p_tenancy
     and landlord_id = auth.uid()
     and status in ('active', 'notice');
  if not found then raise exception 'Tenant not found'; end if;
  if t.tenant_user_id is null then return false; end if;

  insert into app_notifications(user_id, title, body, href, dedupe_key)
  values (
    t.tenant_user_id,
    'Rent payment reminder',
    format('Your rent of KES %s is due on the %s. Open your dashboard to review payment options.', t.rent_amount, t.due_day),
    '/tenant',
    'manual-rent-reminder:' || t.id || ':' || gen_random_uuid()
  );
  return true;
end $$;
revoke all on function send_tenant_rent_reminder(uuid) from public, anon;
grant execute on function send_tenant_rent_reminder(uuid) to authenticated;
