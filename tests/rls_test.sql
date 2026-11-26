-- TEST ONLY: proves that one user cannot read or change another user's data.
\set ON_ERROR_STOP on
insert into auth.users values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
set role authenticated;
set request.uid = '11111111-1111-4111-8111-111111111111';
insert into sessions (id,title) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','A private');
insert into segments (session_id,seq,transcript) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'secret');
insert into usage_events (kind,audio_seconds) values ('stt',30);
insert into preferences default values;
insert into storage.objects (bucket_id,name) values ('audio','11111111-1111-4111-8111-111111111111/s/0.webm');
do $$ begin
  assert apply_notes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"a":1}','x',array[0],'[]'), 'first save';
  assert not apply_notes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"a":2}','x',array[0],'[]'), 'stale save rejected';
  assert (select status from segments limit 1)='noted';
  assert (select audio_seconds from usage_last_day())=30;
  begin insert into segments (session_id,seq) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0); raise exception 'duplicate allowed';
  exception when unique_violation then null; end;
  begin delete from usage_events; raise exception 'usage deletable';
  exception when insufficient_privilege then null; end;
end $$;
set request.uid = '22222222-2222-4222-8222-222222222222';
do $$ declare n int; begin
  assert (select count(*) from sessions)=0; assert (select count(*) from segments)=0;
  assert (select count(*) from usage_events)=0; assert (select count(*) from preferences)=0;
  assert (select count(*) from storage.objects)=0;
  update sessions set title='hacked'; get diagnostics n = row_count; assert n=0;
  delete from segments; get diagnostics n = row_count; assert n=0;
  assert not apply_notes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'{}','',array[0],'[]');
  begin insert into segments (session_id,seq) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',5); raise exception 'cross-user insert';
  exception when insufficient_privilege then null; end;
  begin insert into sessions (user_id,title) values ('11111111-1111-4111-8111-111111111111','spoof'); raise exception 'spoof';
  exception when insufficient_privilege then null; end;
  begin insert into storage.objects (bucket_id,name) values ('audio','11111111-1111-4111-8111-111111111111/x'); raise exception 'storage';
  exception when insufficient_privilege then null; end;
end $$;
reset role; set role anon;
do $$ begin
  begin perform * from sessions; raise exception 'anon read'; exception when insufficient_privilege then null; end;
end $$;
\echo RLS TESTS PASSED
