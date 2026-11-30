-- TEST ONLY: proves that one user cannot read or change another user's data.
\set ON_ERROR_STOP on
insert into auth.users values ('11111111-1111-4111-8111-111111111111','one@test.dev'),('22222222-2222-4222-8222-222222222222','two@test.dev');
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
-- v2: summaries, plans, upgrade requests, locks
reset role; set role authenticated;
set request.uid = '11111111-1111-4111-8111-111111111111';
insert into summaries (session_id,lang,level,idx,start_min,end_min,sig,content)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','en',1,0,0,1,'s','{}');
insert into upgrade_requests (plan) values ('pro');
do $$ begin
  assert (select count(*) from summaries)=1;
  assert claim_summary_lock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 60), 'first lock';
  assert not claim_summary_lock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 60), 'second lock refused';
  perform release_summary_lock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert claim_summary_lock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 60), 'lock after release';
  assert (select audio_seconds from usage_last_30_days())=30;
  begin insert into upgrade_requests (plan) values ('team'); raise exception 'two open requests';
  exception when unique_violation then null; end;
  begin insert into upgrade_requests (plan,status) values ('pro','done'); raise exception 'self-approved';
  exception when unique_violation or insufficient_privilege or check_violation then null; end;
  begin insert into account_plans (plan) values ('team'); raise exception 'self-upgrade';
  exception when insufficient_privilege then null; end;
  begin perform admin_set_plan('one@test.dev','team'); raise exception 'admin function callable';
  exception when insufficient_privilege then null; end;
  begin perform * from admin_pending_requests(); raise exception 'admin list callable';
  exception when insufficient_privilege then null; end;
end $$;
set request.uid = '22222222-2222-4222-8222-222222222222';
do $$ declare n int; begin
  assert (select count(*) from summaries)=0; assert (select count(*) from upgrade_requests)=0;
  begin insert into summaries (session_id,lang,level,idx,start_min,end_min,sig,content)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','en',1,5,5,6,'x','{}'); raise exception 'cross-user summary';
  exception when insufficient_privilege then null; end;
  assert not claim_summary_lock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 60), 'other user cannot lock';
  delete from upgrade_requests; get diagnostics n = row_count; assert n=0;
end $$;
-- The owner (superuser) can activate a plan; the user then sees it, and it expires.
reset role;
select admin_set_plan('one@test.dev','pro',31);
select admin_set_plan('one@test.dev','pro',31);
do $$ begin
  assert (select valid_until from account_plans where plan='pro') > now() + interval '61 days', 'renewal adds days';
  assert (select status from upgrade_requests)='done', 'request closed';
  assert (select count(*) from admin_pending_requests())=0;
end $$;
set role authenticated; set request.uid = '11111111-1111-4111-8111-111111111111';
do $$ begin
  assert (select plan from account_plans)='pro';
  begin update account_plans set plan='team'; raise exception 'plan editable';
  exception when insufficient_privilege then null; end;
end $$;
reset role; set role anon;
do $$ begin
  begin perform * from summaries; raise exception 'anon read summaries'; exception when insufficient_privilege then null; end;
  begin perform * from account_plans; raise exception 'anon read plans'; exception when insufficient_privilege then null; end;
end $$;
\echo RLS TESTS PASSED
