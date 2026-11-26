-- ListenNote AI schema. Run once in Supabase: SQL Editor > New query > Run.

create table public.preferences (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  default_language text not null default 'en',
  keep_audio boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  category text not null default 'other' check (category in
    ('sermon','lecture','meeting','conference','speech','instructions','interview','learning','other')),
  language text not null default 'en',
  speaker text not null default '' check (char_length(speaker) <= 200),
  status text not null default 'recording' check (status in ('recording','completed')),
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  notes jsonb not null default '{}'::jsonb,        -- live semantic notes and extracted entities
  notes_version integer not null default 0,
  document jsonb,                                  -- final, user-editable document
  search_text text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sessions_user_created on public.sessions (user_id, created_at desc);

create table public.segments (
  session_id uuid not null references public.sessions(id) on delete cascade,
  seq integer not null check (seq >= 0 and seq < 100000),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  started_ms bigint not null default 0,
  duration_ms integer not null default 0 check (duration_ms >= 0),
  transcript text not null default '',             -- evidence used to verify notes
  analysis jsonb,                                  -- structured semantic units
  status text not null default 'transcribed' check (status in ('transcribed','noted')),
  audio_path text,                                 -- only set when the user keeps audio
  created_at timestamptz not null default now(),
  primary key (session_id, seq)                    -- prevents duplicate segments
);

create table public.usage_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('stt','llm')),
  audio_seconds integer not null default 0 check (audio_seconds >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now()
);
create index usage_user_created on public.usage_events (user_id, created_at desc);

alter table public.preferences  enable row level security;
alter table public.sessions     enable row level security;
alter table public.segments     enable row level security;
alter table public.usage_events enable row level security;

create policy "own preferences" on public.preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own sessions" on public.sessions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own segments" on public.segments for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (
    select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));

-- Usage is append-only: no update or delete policy, so limits cannot be reset.
create policy "read own usage" on public.usage_events for select to authenticated
  using (user_id = auth.uid());
create policy "add own usage" on public.usage_events for insert to authenticated
  with check (user_id = auth.uid() and created_at > now() - interval '5 minutes'
              and created_at < now() + interval '5 minutes');

grant select, insert, update, delete on public.preferences, public.sessions, public.segments to authenticated;
grant select, insert on public.usage_events to authenticated;
revoke all on public.preferences, public.sessions, public.segments, public.usage_events from anon;

create or replace function public.usage_last_day()
returns table (audio_seconds bigint, llm_calls bigint)
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(u.audio_seconds), 0)::bigint,
         count(*) filter (where u.kind = 'llm')::bigint
  from public.usage_events u
  where u.user_id = auth.uid() and u.created_at > now() - interval '24 hours';
$$;

-- Saves notes and marks their source segments in ONE transaction.
-- Returns false if another request changed the notes first (no duplicate notes).
create or replace function public.apply_notes(
  p_session uuid, p_expected_version integer, p_notes jsonb, p_search text,
  p_seqs integer[], p_analysis jsonb)
returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  update public.sessions
     set notes = p_notes, notes_version = notes_version + 1,
         search_text = p_search, updated_at = now()
   where id = p_session and notes_version = p_expected_version;
  if not found then return false; end if;
  update public.segments set status = 'noted', analysis = p_analysis
   where session_id = p_session and seq = any(p_seqs);
  return true;
end $$;

revoke execute on function public.usage_last_day() from public, anon;
revoke execute on function public.apply_notes(uuid,integer,jsonb,text,integer[],jsonb) from public, anon;
grant execute on function public.usage_last_day() to authenticated;
grant execute on function public.apply_notes(uuid,integer,jsonb,text,integer[],jsonb) to authenticated;
