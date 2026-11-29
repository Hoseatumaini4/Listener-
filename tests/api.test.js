import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { handle } from '../server/app.js';
import { startFakeServices } from './fake-services.js';

let fake, app, base, id;
before(async () => {
  fake = await startFakeServices();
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
const upload = (seq, token) => call(`sessions/${id}/segments?seq=${seq}&startedMs=${seq * 30000}&durationMs=30000`, { method: 'POST', body: Buffer.alloc(2000, 1), type: 'audio/webm;codecs=opus', token });

test('public config never contains secret keys', async () => {
  const r = await call('config', { token: null });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).match(/stt-secret|llm-secret/));
  assert.deepEqual(r.body.missing, []);
});
test('routes are protected and emails are restricted', async () => {
  assert.equal((await call('sessions', { token: null })).status, 401);
  assert.equal((await call('sessions', { token: 'nonsense' })).status, 401);
  assert.equal((await call('sessions', { token: 'token-x' })).status, 403);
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
  const r = await call('sessions', { method: 'POST', json: { title: 'Welfare lecture', category: 'lecture', language: 'en' } });
  assert.equal(r.status, 201);
  id = r.body.id;
  assert.equal((await call(`sessions/${id}/segments?seq=0&startedMs=0&durationMs=1`, { method: 'POST', body: 'x'.repeat(500), type: 'text/plain' })).status, 415);
  assert.equal((await call(`sessions/${id}/segments?seq=0&startedMs=0&durationMs=1`, { method: 'POST', body: Buffer.alloc(4_100_000), type: 'audio/webm' })).status, 413);
  assert.equal((await call(`sessions/${id}/segments?startedMs=0&durationMs=1`, { method: 'POST', body: Buffer.alloc(500), type: 'audio/webm' })).status, 400);
});
test('another user cannot reach the session', async () => {
  assert.equal((await call(`sessions/${id}`, { token: 'token-b' })).status, 404);
  assert.equal((await upload(0, 'token-b')).status, 404);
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
test('analysis batches speech and waits for missing earlier audio', async () => {
  let r = await call(`sessions/${id}/analyze`, { method: 'POST', json: { force: false } });
  assert.equal(r.body.processed, 0, 'one short piece is not enough for an AI call');
  await upload(2);
  r = await call(`sessions/${id}/analyze`, { method: 'POST', json: { force: false } });
  assert.equal(r.body.processed, 0);
  await upload(1);
  r = await call(`sessions/${id}/analyze`, { method: 'POST', json: { force: false } });
  assert.equal(r.body.processed, 3);
  assert.equal(fake.log.llm.length, 1);
  r = await call(`sessions/${id}/analyze`, { method: 'POST', json: { force: true } });
  assert.equal(r.body.processed, 0, 'nothing is processed twice');
  assert.equal(fake.log.llm.length, 1);
});
test('invented numbers, places and organisations are flagged', async () => {
  const s = (await call(`sessions/${id}`)).body;
  const flagged = s.notes.topics[0].points.flatMap((p) => p.flags);
  assert.ok(flagged.includes('4500') && flagged.includes('Dodoma'), flagged.join());
  assert.ok(!flagged.includes('1184') && !flagged.includes('2019'));
  assert.equal(s.notes.entities.find((e) => e.name === 'World Bank').verified, false);
  assert.equal(s.notes.entities.find((e) => e.name === 'Professor Joseph').verified, true);
  assert.equal(fake.tables.segments[0].analysis[0].timestamp, 0);
});
test('final document, editing, search and all four exports', async () => {
  assert.equal((await call(`sessions/${id}/export?format=pdf`)).status, 409);
  const done = await call(`sessions/${id}/finalize`, { method: 'POST' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.speaker, 'Professor Joseph');
  assert.ok(done.body.document.timeline.levels['1m'].length);
  assert.equal(done.body.document.timeline.levels['3m'].length, 0, 'do not label a 90-second recording as a 3-minute summary');
  const ids = done.body.document.sections.map((s) => s.id);
  for (const want of ['theme', 'summary', 'notes', 'names', 'facts', 'actions', 'verify']) assert.ok(ids.includes(want), want);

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
  const transcript = await call(`sessions/${id}/export?format=transcript`);
  assert.equal(transcript.status, 200);
  assert.ok(transcript.body.toString().includes('Professor Joseph') || transcript.body.toString().includes('speech'));
  assert.equal((await call(`sessions/${id}/export?format=constructor`)).status, 400);
});
test('a finished session rejects new audio until reopened, but accepts safe retries', async () => {
  assert.equal((await upload(0)).body.duplicate, true);
  assert.equal((await upload(3)).status, 409);
});
test('opt-in audio is stored privately and removed with the session', async () => {
  await call('preferences', { method: 'PUT', json: { default_language: 'sw', keep_audio: true } });
  await call(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } });
  assert.equal((await upload(3)).status, 200);
  assert.equal(fake.log.audio.size, 1);
  assert.equal((await call(`sessions/${id}`, { method: 'DELETE' })).body.audioFilesDeleted, 1);
  assert.equal(fake.log.audio.size, 0);
  assert.equal(fake.tables.segments.length, 0);
});
test('daily audio limit is enforced', async () => {
  fake.env.DAILY_AUDIO_MINUTES = '1';
  id = (await call('sessions', { method: 'POST', json: { title: 'limit', category: 'other', language: 'en' } })).body.id;
  assert.equal((await upload(0)).status, 429);
  delete fake.env.DAILY_AUDIO_MINUTES;
});
