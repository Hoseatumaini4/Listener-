-- Adds a separate output language; spoken-language selection still controls transcription.
alter table public.sessions
  add column if not exists output_language text not null default 'en'
  check (output_language in ('en', 'sw'));
