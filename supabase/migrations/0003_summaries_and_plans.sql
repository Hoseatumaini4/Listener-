-- ListenNote AI v2: tiered summaries, summary language, plans and upgrade requests.
-- Run ONCE in Supabase: SQL Editor > New query > paste > Run. Safe to run after 0001 and 0002.

-- 1. Summary language (English or Kiswahili) and a short lock so two requests never
--    write the same summaries at the same time.
alter table public.sessions
  add column if not exists summary_language text not null default 'en' check (summary_language in ('en','sw')),
  add column if not exists summary_lock_until timestamptz;
alter table public.preferences
  add column if not exists default_summary_language text not null default 'en' check (default_summary_language in ('en','sw'));

-- 2. Tiered summaries: 1, 3, 10, 30, 60 and 120 minute windows. A larger window is
--    written from the smaller summaries inside it. "sig" fingerprints the source, so
--    a summary is rebuilt automatically when its source speech changes.
create table if not exists public.summaries (
  session_id uuid not null references public.sessions(id) on delete cascade,
  lang text not null check (lang in ('en','sw')),
  level integer not null check (level in (1,3,10,30,60,120)),
  idx integer not null check (idx >= 0 and idx < 120),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  start_min integer not null check (start_min >= 0),
  end_min integer not null check (end_min > start_min and end_min <= 120),
  sig text not null,
  content jsonb not null,
  created_at timestamptz not null default now(),
  primary key (session_id, lang, level, idx)
);
alter table public.summaries enable row level security;
create policy "own summaries" on public.summaries for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (
    select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));
grant select, insert, update, delete on public.summaries to authenticated;
revoke all on public.summaries from anon;

-- 3. Plans. Users can READ their plan but never change it. Only you (the project owner,
--    in the SQL Editor) can, with admin_set_plan() below.
create table if not exists public.account_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','pro','team')),
  valid_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.account_plans enable row level security;
create policy "read own plan" on public.account_plans for select to authenticated using (user_id = auth.uid());
grant select on public.account_plans to authenticated;
revoke all on public.account_plans from anon;

create table if not exists public.upgrade_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan text not null check (plan in ('pro','team')),
  contact text not null default '' check (char_length(contact) <= 120),
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending','done','declined')),
  created_at timestamptz not null default now()
);
create unique index if not exists upgrade_one_pending on public.upgrade_requests (user_id) where status = 'pending';
alter table public.upgrade_requests enable row level security;
create policy "read own requests" on public.upgrade_requests for select to authenticated using (user_id = auth.uid());
create policy "add own request" on public.upgrade_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');
create policy "cancel own pending request" on public.upgrade_requests for delete to authenticated
  using (user_id = auth.uid() and status = 'pending');
grant select, insert, delete on public.upgrade_requests to authenticated;
revoke all on public.upgrade_requests from anon;

-- 4. Usage in the last 30 days (the allowance period of every plan).
create or replace function public.usage_last_30_days()
returns table (audio_seconds bigint, llm_calls bigint)
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(u.audio_seconds), 0)::bigint,
         count(*) filter (where u.kind = 'llm')::bigint
  from public.usage_events u
  where u.user_id = auth.uid() and u.created_at > now() - interval '30 days';
$$;

-- 5. Summary lock (returns false when another request is already working on the session).
create or replace function public.claim_summary_lock(p_session uuid, p_seconds integer)
returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  update public.sessions
     set summary_lock_until = now() + make_interval(secs => least(greatest(p_seconds, 5), 300))
   where id = p_session and (summary_lock_until is null or summary_lock_until < now());
  return found;
end $$;

create or replace function public.release_summary_lock(p_session uuid)
returns void
language sql security invoker set search_path = public as $$
  update public.sessions set summary_lock_until = null where id = p_session;
$$;

revoke execute on function public.usage_last_30_days() from public, anon;
revoke execute on function public.claim_summary_lock(uuid,integer) from public, anon;
revoke execute on function public.release_summary_lock(uuid) from public, anon;
grant execute on function public.usage_last_30_days() to authenticated;
grant execute on function public.claim_summary_lock(uuid,integer) to authenticated;
grant execute on function public.release_summary_lock(uuid) to authenticated;

-- 6. OWNER TOOLS. Run these in the SQL Editor only. They are NOT callable from the app.
--    See who asked to upgrade:        select * from admin_pending_requests();
--    Activate a paid plan (31 days):  select admin_set_plan('person@example.com', 'pro');
--    Activate for 62 days:            select admin_set_plan('person@example.com', 'team', 62);
--    Back to free:                    select admin_set_plan('person@example.com', 'free');
create or replace function public.admin_set_plan(p_email text, p_plan text, p_days integer default 31)
returns text
language plpgsql security definer set search_path = public, auth as $$
declare
  uid uuid;
  base timestamptz;
  until_ts timestamptz;
begin
  if p_plan not in ('free','pro','team') then raise exception 'plan must be free, pro or team'; end if;
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'no user with email %', p_email; end if;
  if p_plan = 'free' then
    until_ts := null;
  else
    -- Renewing the same plan before it ends adds days to the end date.
    select greatest(coalesce(valid_until, now()), now()) into base
      from public.account_plans where user_id = uid and plan = p_plan and valid_until > now();
    until_ts := coalesce(base, now()) + make_interval(days => greatest(p_days, 1));
  end if;
  insert into public.account_plans (user_id, plan, valid_until, updated_at)
  values (uid, p_plan, until_ts, now())
  on conflict (user_id) do update set plan = excluded.plan, valid_until = excluded.valid_until, updated_at = now();
  if p_plan <> 'free' then
    update public.upgrade_requests set status = 'done' where user_id = uid and status = 'pending';
  end if;
  return format('%s is on %s until %s', p_email, p_plan, coalesce(until_ts::text, 'no end date'));
end $$;

create or replace function public.admin_pending_requests()
returns table (requested_at timestamptz, email text, plan text, contact text, message text)
language sql stable security definer set search_path = public, auth as $$
  select r.created_at, u.email::text, r.plan, r.contact, r.message
  from public.upgrade_requests r join auth.users u on u.id = r.user_id
  where r.status = 'pending' order by r.created_at;
$$;

revoke execute on function public.admin_set_plan(text,text,integer) from public, anon, authenticated;
revoke execute on function public.admin_pending_requests() from public, anon, authenticated;
