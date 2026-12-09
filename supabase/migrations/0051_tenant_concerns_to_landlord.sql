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
  insert into support_requests(user_id, message)
    values (requester, trim(p_message))
    returning id into request_id;
  return request_id;
end $$;
