-- Real-time "right now" summaries are logged as kind 'live'. They are NOT counted as AI steps
-- (usage_last_30_days only counts 'llm'); the log is used to rate-limit them.
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check check (kind in ('stt','llm','live'));
