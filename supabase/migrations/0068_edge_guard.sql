-- Edge guard: request counters and a short-lived reputation per network address.
-- Only the server (service role) touches these tables. Addresses are stored as keyed hashes, never raw.

create table edge_limits (
  bucket       text        not null,
  key          text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0,
  primary key (bucket, key, window_start)
);
create index edge_limits_old on edge_limits (window_start);

create table ip_reputation (
  ip_hash       text primary key,
  score         integer     not null default 0,
  strikes       integer     not null default 0,
  blocked_until timestamptz,
  updated_at    timestamptz not null default now()
);

alter table edge_limits   enable row level security;
alter table ip_reputation enable row level security;
revoke all on edge_limits, ip_reputation from anon, authenticated;

-- A score fades by one point every ten minutes, so a bad moment does not follow someone for long.
create function guard_score(p_ip_hash text) returns integer language sql stable as $$
  select coalesce((select greatest(0, score - floor(extract(epoch from (now() - updated_at)) / 600)::int)
                   from ip_reputation where ip_hash = p_ip_hash), 0)
$$;

-- Adds points to an address. Enough points mean a fifteen minute block.
create function guard_strike(p_ip_hash text, p_points integer) returns void
language plpgsql security definer set search_path = public as $$
declare v_score integer;
begin
  insert into ip_reputation as r (ip_hash, score, strikes, updated_at)
  values (p_ip_hash, p_points, 1, now())
  on conflict (ip_hash) do update
    set score = guard_score(r.ip_hash) + p_points, strikes = r.strikes + 1, updated_at = now()
  returning score into v_score;
  if v_score >= 12 then
    update ip_reputation set blocked_until = now() + interval '15 minutes' where ip_hash = p_ip_hash;
  end if;
end $$;

-- Counts one request in a fixed window and says what to do with it: allow, challenge (ask for a bot check) or block.
create function guard_hit(p_bucket text, p_key text, p_ip_hash text, p_limit integer, p_window_seconds integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_start   timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits    integer;
  v_blocked timestamptz;
  v_score   integer;
begin
  select blocked_until into v_blocked from ip_reputation where ip_hash = p_ip_hash;
  if v_blocked is not null and v_blocked > now() then
    return jsonb_build_object('decision', 'block', 'retry_after', ceil(extract(epoch from (v_blocked - now())))::int);
  end if;

  insert into edge_limits as e (bucket, key, window_start, hits) values (p_bucket, p_key, v_start, 1)
  on conflict (bucket, key, window_start) do update set hits = e.hits + 1
  returning hits into v_hits;

  if v_hits > p_limit then
    perform guard_strike(p_ip_hash, 2);
    return jsonb_build_object('decision', 'block',
      'retry_after', greatest(1, ceil(extract(epoch from (v_start + make_interval(secs => p_window_seconds) - now())))::int));
  end if;

  v_score := guard_score(p_ip_hash);
  return jsonb_build_object('decision', case when v_score >= 6 then 'challenge' else 'allow' end, 'score', v_score);
end $$;

create function guard_cleanup() returns integer language plpgsql security definer set search_path = public as $$
declare v_a integer; v_b integer;
begin
  delete from edge_limits where window_start < now() - interval '1 day';
  get diagnostics v_a = row_count;
  delete from ip_reputation where updated_at < now() - interval '1 day' and (blocked_until is null or blocked_until < now());
  get diagnostics v_b = row_count;
  return v_a + v_b;
end $$;

revoke all on function guard_score(text), guard_hit(text, text, text, integer, integer), guard_strike(text, integer), guard_cleanup() from public, anon, authenticated;
grant execute on function guard_score(text), guard_hit(text, text, text, integer, integer), guard_strike(text, integer), guard_cleanup() to service_role;
