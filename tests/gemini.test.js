import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getConfig, missingSettings } from '../server/config.js';
import { transcribe } from '../server/ai/stt.js';
import { completeJson } from '../server/ai/llm.js';

const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', ALLOWED_EMAILS: 'a@b.c',
  STT_PROVIDER: 'gemini', STT_API_KEY: 'k', STT_MODEL: 'gemini-test', LLM_PROVIDER: 'gemini', LLM_API_KEY: 'k', LLM_MODEL: 'gemini-test',
  STT_BASE_URL: '', LLM_BASE_URL: 'https://api.groq.com/openai/v1' };
const config = getConfig(env);
const audio = { audio: Buffer.from('abc'), contentType: 'audio/mp4', language: 'sw' };
const reply = (text, finishReason = 'STOP', status = 200) => {
  const seen = {};
  const fetchImpl = async (url, o) => {
    Object.assign(seen, { url, headers: o.headers, body: JSON.parse(o.body) });
    return new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: text === null ? [] : [{ text }] } }] }), { status });
  };
  return { seen, fetchImpl };
};

test('Gemini needs no base URLs', () => assert.deepEqual(missingSettings(config), []));
test('speech request uses Google\'s address, header and iPhone audio type', async () => {
  const r = reply('Habari');
  assert.equal((await transcribe(config, audio, r.fetchImpl)).text, 'Habari');
  assert.equal(r.seen.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
  assert.equal(r.seen.headers['x-goog-api-key'], 'k');
  assert.equal(r.seen.body.contents[0].parts[1].inline_data.mime_type, 'audio/m4a');
});
test('only the explicit marker counts as silence', async () => {
  assert.equal((await transcribe(config, audio, reply('[NO_SPEECH]').fetchImpl)).text, '');
  for (const [text, why] of [[null, 'STOP'], ['half', 'MAX_TOKENS'], [null, 'SAFETY']]) {
    await assert.rejects(transcribe(config, audio, reply(text, why).fetchImpl), /did not finish/);
  }
});
test('notes are read from Gemini, even if the old Groq address is still set', async () => {
  const r = reply('{"units":[]}');
  assert.deepEqual((await completeJson(config, { system: 's', user: 'u' }, r.fetchImpl)).data, { units: [] });
  assert.ok(r.seen.url.startsWith('https://generativelanguage.googleapis.com/'));
  assert.equal(r.seen.body.generationConfig.responseMimeType, 'application/json');
});
test('rate limits and bad keys give clear errors', async () => {
  await assert.rejects(transcribe(config, audio, reply('x', 'STOP', 429).fetchImpl), (e) => e.status === 429);
  await assert.rejects(transcribe(config, audio, reply('x', 'STOP', 400).fetchImpl), /API key/);
});
