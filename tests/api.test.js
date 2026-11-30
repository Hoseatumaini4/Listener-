import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { handle } from '../server/app.js';
import { startFakeServices } from './fake-services.js';

let fake, app, base, id;
before(async () => {
  fake = await startFakeServices();
  fake.env.ALLOWED_EMAILS = 'a@test.dev,b@test.dev'; // a private app, until a test opens it
  app = http.createServer((req, res) => handle(req, res, fake.env));
  await new Promise((r) => app.listen(0, r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => { app.close(); fake.close(); });

async function call(path, { method = 'GET', token = 'token-a', json, body, type } = {}) {
  const res = await fetch(`${base}/api/${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}), ...(type ? { 'Content-Type': type } : {}) },
    body: json ? JSON.stringify(json) : body,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const isJson = res.headers.get('content-type')?.includes('application/json');
  return { status: res.status, body: isJson ? JSON.parse(buf) : buf, headers: res.headers };
}
// Each piece is 30 s; two pieces make one minute.
const upload = (seq, token, sid = id, startedMs = seq * 30000) =>
  call(`sessions/${sid}/segments?seq=${seq}&startedMs=${startedMs}&durationMs=30000`, { method: 'POST', body: Buffer.alloc(2000, 1), type: 'audio/webm;codecs=opus', token });
const newSession = async (extra = {}) => (await call('sessions', { method: 'POST', json: { title: 'Welfare lecture', category: 'lecture', language: 'en', ...extra } })).body.id;
const summarize = (sid, final = false) => call(`sessions/${sid}/summarize`, { method: 'POST', json: { final } });
const llmCalls = (kind) => fake.log.llm.filter((b) => b.messages[0].content.includes(kind)).length;

test('public config and plans never contain secret keys', async () => {
  const r = await call('config', { token: null });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).match(/stt-secret|llm-secret/));
  assert.deepEqual(r.body.missing, []);
  assert.equal(r.body.openSignup, false);
  const plans = await call('plans', { token: null });
  assert.deepEqual(plans.body.plans.map((p) => p.id), ['free', 'pro', 'team']);
  assert.equal(plans.body.billing.mode, 'manual');
  assert.ok(!JSON.stringify(plans.body).match(/stt-secret|llm-secret|sb_publishable/));
});
test('routes are protected; a private app lists its users, an open one lets anyone in', async () => {
  assert.equal((await call('sessions', { token: null })).status, 401);
  assert.equal((await call('sessions', { token: 'nonsense' })).status, 401);
  assert.equal((await call('sessions', { token: 'token-x' })).status, 403);
  delete fake.env.ALLOWED_EMAILS; // open registration
  assert.equal((await call('config', { token: null })).body.openSignup, true);
  assert.equal((await call('sessions', { token: 'token-x' })).status, 200);
  assert.equal((await call('account', { token: 'token-x' })).body.plan, 'free');
  fake.env.ALLOWED_EMAILS = 'a@test.dev,b@test.dev';
});
test('a secret Supabase key is refused', async () => {
  const { assertSafeSupabaseKey } = await import('../server/config.js');
  assert.throws(() => assertSafeSupabaseKey('sb_secret_abc'));
  const jwt = `a.${Buffer.from('{"role":"service_role"}').toString('base64url')}.c`;
  assert.throws(() => assertSafeSupabaseKey(jwt));
});
test('input is validated', async () => {
  assert.equal((await call('sessions', { method: 'POST', json: { title: '', category: 'lecture', language: 'en' } })).status, 400);
  assert.equal((await call('sessions', { method: 'POST', json: { title: 'x', category: '__proto__', language: 'en' } })).status, 400);
  assert.equal((await call('sessions', { method: 'POST', json: { title: 'x', category: 'lecture', language: 'en', summary_language: 'fr' } })).status, 400);
  const r = await call('sessions', { method: 'POST', json: { title: 'Welfare lecture', category: 'lecture', language: 'en', summary_language: 'en' } });
  assert.equal(r.status, 201);
  id = r.body.id;
  assert.equal((await call(`sessions/${id}/segments?seq=0&startedMs=0&durationMs=1`, { method: 'POST', body: 'x'.repeat(500), type: 'text/plain' })).status, 415);
  assert.equal((await call(`sessions/${id}/segments?seq=0&startedMs=0&durationMs=1`, { method: 'POST', body: Buffer.alloc(4_100_000), type: 'audio/webm' })).status, 413);
  assert.equal((await call(`sessions/${id}/segments?startedMs=0&durationMs=1`, { method: 'POST', body: Buffer.alloc(500), type: 'audio/webm' })).status, 400);
});
test('another user cannot reach the session', async () => {
  assert.equal((await call(`sessions/${id}`, { token: 'token-b' })).status, 404);
  assert.equal((await upload(0, 'token-b')).status, 404);
  assert.equal((await call(`sessions/${id}/summaries`, { token: 'token-b' })).status, 404);
});
test('speech service rate limit is passed on and nothing is saved', async () => {
  fake.control.sttStatus = 429;
  const r = await upload(0);
  assert.equal(r.status, 429);
  assert.equal(r.body.retryAfter, 1);
  assert.equal(fake.tables.segments.length, 0);
  fake.control.sttStatus = 200;
});
test('uploading the same piece twice transcribes it once', async () => {
  assert.equal((await upload(0)).body.duplicate, false);
  assert.equal((await upload(0)).body.duplicate, true);
  assert.equal(fake.tables.segments.length, 1);
  assert.equal(fake.log.stt.length, 1);
  assert.ok(!fake.tables.segments[0].transcript.includes('Thank you'), 'silence hallucination removed');
  assert.equal(fake.log.audio.size, 0, 'audio not kept by default');
});
test('summaries wait for a finished minute, then build 1 -> 3 minute levels once', async () => {
  let r = (await summarize(id)).body;
  assert.equal(r.total, 0, 'half a minute is not a minute yet');
  assert.equal(llmCalls('ONE MINUTE'), 0);
  for (let seq = 1; seq < 6; seq++) await upload(seq); // 3 minutes of speech
  r = (await summarize(id)).body;
  assert.equal(r.levels[1].done, 3);
  assert.equal(r.levels[3].done, 1);
  assert.equal(llmCalls('ONE MINUTE'), 3);
  assert.equal(llmCalls('combine consecutive'), 1);
  // The 3-minute prompt was written from the three 1-minute summaries, not from speech.
  const merge = fake.log.llm.find((b) => b.messages[0].content.includes('combine consecutive'));
  assert.equal(JSON.parse(merge.messages[1].content).parts.length, 3);
  assert.ok(!merge.messages[1].content.includes('Professor Joseph explained'));
  // Nothing is written twice.
  r = (await summarize(id)).body;
  assert.equal(llmCalls('ONE MINUTE'), 3);
  assert.equal(fake.tables.summaries.length, 4);
  assert.equal(fake.tables.usage_events.filter((e) => e.kind === 'llm').length, 4);
});
test('invented numbers and names are flagged for checking', async () => {
  const minute = fake.tables.summaries.find((s) => s.level === 1);
  assert.ok(minute.content.flags.includes('4500') && minute.content.flags.includes('World Bank'), minute.content.flags.join());
  assert.ok(!minute.content.flags.includes('1184') && !minute.content.flags.includes('2019'));
  const live = (await call(`sessions/${id}/summaries?levels=1`)).body;
  assert.equal(live.units.length, 3);
  assert.equal((await call(`sessions/${id}/summaries?levels=1&from=2`)).body.units.length, 1);
});
test('final document is simple, in English, and can be edited, searched and exported', async () => {
  assert.equal((await call(`sessions/${id}/export?format=pdf`)).status, 409);
  assert.equal((await call(`sessions/${id}/finalize`, { method: 'POST' })).status, 200);
  const done = await call(`sessions/${id}/finalize`, { method: 'POST' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.speaker, 'Professor Joseph');
  const ids = done.body.document.sections.map((s) => s.id);
  for (const want of ['simple', 'takeaways', 'todo', 'overview', 'timeline', 'names', 'numbers', 'verify']) assert.ok(ids.includes(want), want);
  assert.equal(ids[0], 'simple', 'the simple summary comes first');
  assert.equal(done.body.document.sections[0].heading, 'Simple Summary');
  assert.equal(done.body.document.language, 'en');

  const doc = done.body.document;
  doc.sections[0].text = 'EDITED THEME';
  assert.equal((await call(`sessions/${id}`, { method: 'PATCH', json: { document: doc } })).status, 200);
  assert.equal((await call('sessions?q=edited%20theme')).body.length, 1);
  assert.equal((await call('sessions?q=nothing-like-this')).body.length, 0);
  assert.equal((await call('sessions?q=edited', { token: 'token-b' })).body.length, 0);
  for (const [format, magic] of [['pdf', '%PDF'], ['docx', 'PK'], ['md', '# Welfare'], ['txt', '﻿WELFARE']]) {
    const r = await call(`sessions/${id}/export?format=${format}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.toString('utf8').startsWith(magic), format);
    if (format === 'md' || format === 'txt') assert.ok(r.body.toString().includes('EDITED THEME'));
  }
  assert.equal((await call(`sessions/${id}/export?format=constructor`)).status, 400);
});
test('summary language: Swahili builds its own pyramid; English is reused for free', async () => {
  const before = fake.log.llm.length;
  assert.equal((await call(`sessions/${id}`, { method: 'PATCH', json: { summary_language: 'sw' } })).status, 200);
  const r = (await summarize(id, true)).body;
  assert.equal(r.complete, true);
  assert.equal(fake.log.llm.length - before, 4, 'three minutes and one 3-minute summary');
  assert.ok(fake.log.llm.at(-1).messages[0].content.includes('Swahili'));
  const done = await call(`sessions/${id}/finalize`, { method: 'POST' });
  assert.equal(done.body.document.language, 'sw');
  assert.equal(done.body.document.sections[0].heading, 'Muhtasari Rahisi');
  assert.ok(done.body.document.sections.some((s) => s.heading === 'Muhtasari kwa Muda'));
  const md = (await call(`sessions/${id}/export?format=md`)).body.toString();
  assert.ok(md.includes('# Welfare') && md.includes('## Muhtasari Rahisi') && md.includes('**Tarehe:**'));
  for (const f of ['pdf', 'docx', 'txt']) assert.equal((await call(`sessions/${id}/export?format=${f}`)).status, 200);
  // Back to English: the English summaries still exist, so only the final page costs a call.
  await call(`sessions/${id}`, { method: 'PATCH', json: { summary_language: 'en' } });
  const mark = fake.log.llm.length;
  assert.equal((await summarize(id, true)).body.complete, true);
  assert.equal(fake.log.llm.length, mark);
  assert.equal((await call(`sessions/${id}/finalize`, { method: 'POST' })).body.document.sections[0].heading, 'Simple Summary');
});
test('logs can be exported as json, csv, markdown and text', async () => {
  const json = (await call(`sessions/${id}/logs?format=json`)).body;
  assert.equal(json.transcript.length, 6);
  assert.deepEqual([...new Set(json.summaries.map((s) => s.level_minutes))], [3, 1]);
  assert.equal(json.summaries[0].from, '0:00');
  const only = (await call(`sessions/${id}/logs?format=json&level=1&scope=summaries`)).body;
  assert.equal(only.summaries.length, 3);
  assert.equal(only.transcript.length, 0);
  const csv = (await call(`sessions/${id}/logs?format=csv`)).body.toString();
  assert.ok(csv.startsWith('﻿"type","level"') && csv.includes('"transcript"') && csv.includes('"3 minutes"'));
  for (const f of ['md', 'txt']) {
    const t = (await call(`sessions/${id}/logs?format=${f}`)).body.toString();
    assert.ok(t.includes('Panel surveys and welfare') && t.includes('Professor Joseph explained'), f);
  }
  assert.equal((await call(`sessions/${id}/logs?format=exe`)).status, 400);
  assert.equal((await call(`sessions/${id}/logs?format=csv&level=7`)).status, 400);
  assert.equal((await call(`sessions/${id}/logs?format=csv`, { token: 'token-b' })).status, 404);
});
test('spreadsheet formulas in a log cannot run', async () => {
  const sid = await newSession({ title: 'Formula' });
  fake.control.sttText = '=HYPERLINK("http://evil.example","click")';
  await upload(0, 'token-a', sid);
  fake.control.sttText = null;
  const csv = (await call(`sessions/${sid}/logs?format=csv&scope=transcript`)).body.toString();
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`), csv);
});
test('a finished session rejects new audio until reopened, but accepts safe retries', async () => {
  assert.equal((await upload(0)).body.duplicate, true);
  assert.equal((await upload(6)).status, 409);
});
test('a recording cannot pass the 2-hour limit', async () => {
  const sid = await newSession({ title: 'Long' });
  assert.equal((await upload(240, 'token-a', sid, 7_200_000)).status, 409);
  assert.equal((await upload(239, 'token-a', sid, 7_170_000)).status, 200);
});
test('opt-in audio is stored privately and removed with the session', async () => {
  await call('preferences', { method: 'PUT', json: { default_language: 'sw', default_summary_language: 'sw', keep_audio: true } });
  assert.equal((await call('preferences')).body.default_summary_language, 'sw');
  assert.equal((await call('sessions', { method: 'POST', json: { title: 'Pref', category: 'other', language: 'sw' } })).body.summary_language, 'sw', 'new sessions use the default summary language');
  await call(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } });
  assert.equal((await upload(6)).status, 200);
  assert.equal(fake.log.audio.size, 1);
  assert.equal((await call(`sessions/${id}`, { method: 'DELETE' })).body.audioFilesDeleted, 1);
  assert.equal(fake.log.audio.size, 0);
  assert.equal(fake.tables.segments.filter((s) => s.session_id === id).length, 0);
  assert.equal(fake.tables.summaries.filter((s) => s.session_id === id).length, 0, 'summaries are removed with the session');
  await call('preferences', { method: 'PUT', json: { default_language: 'en', default_summary_language: 'en', keep_audio: false } });
});
test('the free plan allowance is enforced and tells the user to upgrade', async () => {
  fake.env.PLAN_FREE_MINUTES = '1';
  const sid = await newSession({ title: 'limit' });
  const used = fake.tables.usage_events.filter((e) => e.user_id === fake.users['token-a'].id).reduce((a, e) => a + (e.audio_seconds || 0), 0);
  assert.ok(used > 60);
  const r = await upload(0, 'token-a', sid);
  assert.equal(r.status, 402);
  assert.equal(r.body.upgrade, true);
  assert.equal((await call('account')).body.limits.audioMinutes, 1);
  delete fake.env.PLAN_FREE_MINUTES;
});
test('a paid plan raises the allowance until it ends', async () => {
  const uid = fake.users['token-a'].id;
  fake.tables.account_plans.push({ user_id: uid, plan: 'pro', valid_until: new Date(Date.now() + 864e5).toISOString() });
  let a = (await call('account')).body;
  assert.equal(a.plan, 'pro');
  assert.equal(a.limits.audioMinutes, 1200);
  fake.tables.account_plans[0].valid_until = new Date(Date.now() - 1000).toISOString();
  a = (await call('account')).body;
  assert.equal(a.plan, 'free');
  assert.equal(a.expired, true);
  fake.tables.account_plans.length = 0;
});
test('running out of AI steps keeps the finished summaries and reports 402', async () => {
  // Person B has no usage yet. Three AI steps are allowed; three minutes need four (3 + 1).
  fake.env.PLAN_FREE_MINUTES = '1';
  const sid = (await call('sessions', { method: 'POST', token: 'token-b', json: { title: 'Steps', category: 'other', language: 'en' } })).body.id;
  for (let seq = 0; seq < 6; seq++) {
    fake.tables.segments.push({ session_id: sid, user_id: fake.users['token-b'].id, seq, started_ms: seq * 30000, duration_ms: 30000, transcript: 'Professor Joseph spoke.', status: 'transcribed' });
  }
  const r = await call(`sessions/${sid}/summarize`, { method: 'POST', token: 'token-b', json: { final: false } });
  assert.equal(r.status, 402);
  assert.equal(r.body.quota, 'ai');
  assert.equal(fake.tables.summaries.filter((s) => s.session_id === sid).length, 3, 'finished summaries are kept');
  delete fake.env.PLAN_FREE_MINUTES;
  const again = await call(`sessions/${sid}/summarize`, { method: 'POST', token: 'token-b', json: { final: false } });
  assert.equal(again.body.levels[3].done, 1, 'after upgrading, only the missing summary is written');
});
test('AI rate limits are passed on and the work already done is kept', async () => {
  const sid = await newSession({ title: 'Rate' });
  for (let seq = 0; seq < 4; seq++) await upload(seq, 'token-a', sid);
  fake.control.llmStatus = 429;
  const r = await summarize(sid);
  assert.equal(r.status, 429);
  assert.ok(r.body.retryAfter >= 1);
  fake.control.llmStatus = 200;
  assert.equal((await summarize(sid)).body.levels[1].done, 2);
});
test('upgrade requests: one open request per person, only for paid plans', async () => {
  assert.equal((await call('upgrade', { method: 'POST', json: { plan: 'free' } })).status, 400);
  assert.equal((await call('upgrade', { method: 'POST', json: { plan: 'enterprise' } })).status, 400);
  assert.equal((await call('upgrade', { method: 'POST', json: { plan: 'pro', contact: '0700 000 000', message: 'M-Pesa' } })).status, 201);
  assert.equal((await call('upgrade', { method: 'POST', json: { plan: 'team', contact: '0700 000 000' } })).status, 201);
  const pending = (await call('upgrade')).body.pending;
  assert.equal(pending.plan, 'team');
  assert.equal(fake.tables.upgrade_requests.length, 1);
  assert.equal((await call('upgrade', { method: 'POST', token: 'token-b', json: { plan: 'pro' } })).status, 201);
  assert.equal((await call('upgrade', { method: 'DELETE' })).status, 200);
  assert.equal((await call('upgrade')).body.pending, null);
});
test('usage history can be downloaded as CSV', async () => {
  const r = await call('usage/export');
  assert.equal(r.status, 200);
  assert.ok(r.body.toString().startsWith('﻿"time_utc","kind"'));
  assert.ok(r.body.toString().includes('speech recognition') && r.body.toString().includes('AI summary step'));
});
