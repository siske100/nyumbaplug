create function route_tenant_rent_notifications_to_payments() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.href = '/tenant' and new.title like 'Rent %' then
    new.href := '/tenant/payments';
  end if;
  return new;
end $$;

create trigger app_notifications_tenant_rent_payments
before insert or update on app_notifications
for each row execute function route_tenant_rent_notifications_to_payments();

update app_notifications
   set href = '/tenant/payments'
 where href = '/tenant'
   and title like 'Rent %';
