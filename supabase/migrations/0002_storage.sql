-- Private bucket for audio, used only when a user turns on "Keep audio".
insert into storage.buckets (id, name, public, file_size_limit)
values ('audio', 'audio', false, 4500000)
on conflict (id) do nothing;

-- Each user can only touch files inside a folder named after their own user id.
create policy "read own audio" on storage.objects for select to authenticated
  using (bucket_id = 'audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "add own audio" on storage.objects for insert to authenticated
  with check (bucket_id = 'audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "replace own audio" on storage.objects for update to authenticated
  using (bucket_id = 'audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete own audio" on storage.objects for delete to authenticated
  using (bucket_id = 'audio' and (storage.foldername(name))[1] = auth.uid()::text);
