// Checks settings and makes one small request to your Supabase and AI services.
import { getConfig, missingSettings, assertSafeSupabaseKey } from '../server/config.js';
import { completeJson } from '../server/ai/llm.js';
import { transcribe } from '../server/ai/stt.js';

try { process.loadEnvFile('.env'); } catch { /* variables may already be set */ }
const config = getConfig();
const missing = missingSettings(config);
if (missing.length) { console.error('Missing settings:', missing.join(', ')); process.exit(1); }

let failed = false;
async function step(name, fn) {
  try { await fn(); console.log('PASS ', name); }
  catch (e) { failed = true; console.log('FAIL ', name, '-', e.message); }
}
await step('Supabase key is not a secret key', () => assertSafeSupabaseKey(config.supabaseKey));
await step('Supabase is reachable', async () => {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/health`, { headers: { apikey: config.supabaseKey } });
  if (!r.ok) throw new Error(`status ${r.status}`);
});
await step('Database tables exist', async () => {
  // Signed out, an installed table answers "permission denied"; a missing one answers "not found".
  const r = await fetch(`${config.supabaseUrl}/rest/v1/sessions?select=id&limit=1`, { headers: { apikey: config.supabaseKey } });
  if (r.status === 404) throw new Error('table "sessions" not found. Run the SQL migrations.');
});
await step(`AI model answers (${config.llm.model})`, () => completeJson(config, { system: 'Reply with JSON only.', user: 'Return {"ok":true} as JSON.' }));
await step(`Speech model answers (${config.stt.model})`, async () => {
  // One second of silence as a WAV file: checks the key, address and model name.
  const rate = 16000, data = Buffer.alloc(rate * 2), head = Buffer.alloc(44);
  head.write('RIFF'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  await transcribe(config, { audio: Buffer.concat([head, data]), contentType: 'audio/wav', language: 'en' });
});
process.exit(failed ? 1 : 0);
