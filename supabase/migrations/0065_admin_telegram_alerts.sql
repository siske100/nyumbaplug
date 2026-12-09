-- 0065_admin_telegram_alerts: durable alerts for new items requiring admin attention.

create table admin_telegram_outbox (
  id          uuid primary key default gen_random_uuid(),
  event_type  text not null check (event_type in (
    'kyc_submission', 'risk_flag', 'ambassador_application', 'support_request',
    'manual_rent_claim', 'payout_review', 'payout_failed', 'commission_statement'
  )),
  entity_id   uuid not null,
  title       text not null check (char_length(title) between 1 and 120),
  summary     text not null check (char_length(summary) between 1 and 240),
  href        text not null check (href like '/admin%'),
  dedupe_key  text not null unique,
  status      text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts    integer not null default 0,
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  last_error  text
);
create index admin_telegram_outbox_open on admin_telegram_outbox(created_at)
  where status in ('pending', 'sending');
alter table admin_telegram_outbox enable row level security;
revoke all on admin_telegram_outbox from public, anon, authenticated;

create function enqueue_admin_telegram(
  p_event text, p_entity uuid, p_title text, p_summary text, p_href text, p_dedupe text
) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into admin_telegram_outbox(event_type, entity_id, title, summary, href, dedupe_key)
  values (p_event, p_entity, left(p_title, 120), left(p_summary, 240), p_href, p_dedupe)
  on conflict (dedupe_key) do nothing
$$;
revoke all on function enqueue_admin_telegram(text, uuid, text, text, text, text) from public, anon, authenticated;

create function admin_telegram_claim(p_limit integer default 50)
returns table (id uuid, title text, summary text, href text)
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
  returning o.id, o.title, o.summary, o.href;
end $$;

create function admin_telegram_mark(p_id uuid, p_sent boolean, p_error text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_sent is null then raise exception 'Invalid delivery result'; end if;
  update admin_telegram_outbox
     set status = case when p_sent then 'sent' when attempts < 5 then 'pending' else 'failed' end,
         claimed_at = null,
         sent_at = case when p_sent then now() else sent_at end,
         last_error = case when p_sent then null else left(coalesce(p_error, 'Telegram delivery failed'), 500) end
   where id = p_id and status = 'sending';
end $$;

revoke all on function admin_telegram_claim(integer), admin_telegram_mark(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function admin_telegram_claim(integer), admin_telegram_mark(uuid, boolean, text)
  to service_role;

create function admin_telegram_kyc_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'pending' then
    perform enqueue_admin_telegram(
      'kyc_submission', new.id, 'KYC documents submitted',
      'A landlord submitted documents for verification.', '/admin/documents', 'kyc:' || new.id
    );
  end if;
  return null;
end $$;
create trigger admin_telegram_kyc_insert after insert on kyc_submissions
  for each row execute function admin_telegram_kyc_alert();

create function admin_telegram_risk_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform enqueue_admin_telegram(
    'risk_flag', new.id, 'Risk flag raised',
    initcap(new.severity) || ' severity · ' || new.kind, '/admin/risk', 'risk:' || new.id
  );
  return null;
end $$;
create trigger admin_telegram_risk_insert after insert on risk_flags
  for each row execute function admin_telegram_risk_alert();

create function admin_telegram_ambassador_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.submitted_at is not null and (tg_op = 'INSERT' or old.submitted_at is null) then
    perform enqueue_admin_telegram(
      'ambassador_application', new.ambassador_id, 'Ambassador application submitted',
      'An ambassador application is ready for review.', '/admin/ambassadors',
      'ambassador:' || new.ambassador_id || ':' || new.submitted_at
    );
  end if;
  return null;
end $$;
create trigger admin_telegram_ambassador_submit
  after insert or update of submitted_at on ambassadors
  for each row execute function admin_telegram_ambassador_alert();

create function admin_telegram_support_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform enqueue_admin_telegram(
    'support_request', new.id, 'New support request',
    'A user submitted a support request.', '/admin/support', 'support:' || new.id
  );
  return null;
end $$;
create trigger admin_telegram_support_insert after insert on support_requests
  for each row execute function admin_telegram_support_alert();

create function admin_telegram_manual_claim_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform enqueue_admin_telegram(
    'manual_rent_claim', new.id, 'Manual rent payment claim',
    'A tenant submitted a payment claim for landlord review.', '/admin',
    'manual-claim:' || new.id
  );
  return null;
end $$;
create trigger admin_telegram_manual_claim_insert after insert on manual_rent_payment_claims
  for each row execute function admin_telegram_manual_claim_alert();

create function admin_telegram_payout_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare alert_kind text; alert_title text; alert_summary text; event_key text;
begin
  if new.needs_review and (tg_op = 'INSERT' or not old.needs_review) then
    alert_kind := 'payout_review';
    alert_title := 'Payout needs review';
    alert_summary := 'A landlord payout was flagged for admin review.';
  elsif new.status = 'failed' and (tg_op = 'INSERT' or old.status <> 'failed') then
    alert_kind := 'payout_failed';
    alert_title := 'Payout failed';
    alert_summary := 'A landlord payout failed and may need attention.';
  else
    return null;
  end if;
  event_key := alert_kind || ':' || new.id || ':' || coalesce(new.updated_at::text, transaction_timestamp()::text);
  perform enqueue_admin_telegram(alert_kind, new.id, alert_title, alert_summary, '/admin/payouts', event_key);
  return null;
end $$;
create trigger admin_telegram_payout_attention
  after insert or update of status, needs_review on payouts
  for each row execute function admin_telegram_payout_alert();

create function admin_telegram_statement_alert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'prepared' then
    perform enqueue_admin_telegram(
      'commission_statement', new.id, 'Commission statements ready',
      'New ambassador commission statements are ready for review.', '/admin/ambassadors',
      'commission-statement:' || new.id
    );
  end if;
  return null;
end $$;
create trigger admin_telegram_statement_insert after insert on commission_statements
  for each row execute function admin_telegram_statement_alert();
