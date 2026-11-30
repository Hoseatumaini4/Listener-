// TEST DOUBLE ONLY: imitates the parts of Supabase and the AI APIs the app calls.
// It checks the app's wiring. It does NOT prove the real services behave the same.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { SPEECH, MINUTE, MERGED, FINAL } from './fixtures.js';

export function startFakeServices(port = 0) {
  const tables = { sessions: [], segments: [], preferences: [], usage_events: [], summaries: [], account_plans: [], upgrade_requests: [] };
  const log = { stt: [], llm: [], audio: new Set() };
  const control = { sttStatus: 200, llmStatus: 200, sttText: null };
  const users = { 'token-a': { id: '11111111-1111-4111-8111-111111111111', email: 'a@test.dev' }, 'token-b': { id: '22222222-2222-4222-8222-222222222222', email: 'b@test.dev' }, 'token-x': { id: '33333333-3333-4333-8333-333333333333', email: 'stranger@test.dev' } };
  const KEYS = { summaries: ['session_id', 'lang', 'level', 'idx'], preferences: ['user_id'], segments: ['session_id', 'seq'] };

  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts);
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', ...headers });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return send(204);

    if (p === '/ai/audio/transcriptions') {
      if (control.sttStatus !== 200) return send(control.sttStatus, { error: 'forced' }, { 'Retry-After': '1' });
      const form = raw.toString('latin1');
      log.stt.push({ bytes: raw.length, header: raw });
      const text = control.sttText ?? SPEECH[(log.stt.length - 1) % SPEECH.length];
      return send(200, form.includes('verbose_json') ? { segments: [{ text, no_speech_prob: 0.01, avg_logprob: -0.2 }, { text: ' Thank you.', no_speech_prob: 0.9, avg_logprob: -1.2 }] } : { text });
    }
    if (p === '/ai/chat/completions') {
      if (control.llmStatus !== 200) return send(control.llmStatus, { error: 'forced' }, { 'Retry-After': '2' });
      const body = JSON.parse(raw);
      log.llm.push(body);
      const system = body.messages[0].content;
      const reply = system.includes('final take-away page') ? FINAL : system.includes('ONE MINUTE') ? MINUTE : MERGED;
      return send(200, { choices: [{ message: { content: JSON.stringify(reply) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
    }

    if (p === '/auth/v1/token') {
      const b = JSON.parse(raw);
      return send(200, { access_token: 'token-a', refresh_token: 'r', expires_in: 3600, user: { ...users['token-a'], email: b.email || users['token-a'].email } });
    }
    const user = users[(req.headers.authorization || '').slice(7)];
    if (!user) return send(401, { message: 'bad token' });
    if (p === '/auth/v1/user') return send(200, user);
    if (p === '/auth/v1/logout') return send(204);

    if (p.startsWith('/storage/v1/object/audio')) {
      if (req.method === 'DELETE') JSON.parse(raw).prefixes.forEach((x) => log.audio.delete(x));
      else log.audio.add(p.split('/audio/')[1]);
      return send(200, {});
    }
    const mine = (t) => tables[t].filter((r) => r.user_id === user.id);
    if (p === '/rest/v1/rpc/usage_last_30_days') {
      const u = mine('usage_events');
      return send(200, [{ audio_seconds: u.reduce((a, r) => a + (r.audio_seconds || 0), 0), llm_calls: u.filter((r) => r.kind === 'llm').length }]);
    }
    if (p === '/rest/v1/rpc/claim_summary_lock') {
      const a = JSON.parse(raw);
      const s = mine('sessions').find((r) => r.id === a.p_session);
      if (!s || (s.summary_lock_until && s.summary_lock_until > Date.now())) return send(200, false);
      s.summary_lock_until = Date.now() + a.p_seconds * 1000;
      return send(200, true);
    }
    if (p === '/rest/v1/rpc/release_summary_lock') {
      const s = mine('sessions').find((r) => r.id === JSON.parse(raw).p_session);
      if (s) s.summary_lock_until = null;
      return send(200);
    }
    const table = p.split('/rest/v1/')[1];
    if (!tables[table]) return send(404, {});
    const match = (r) => [...url.searchParams].every(([k, v]) => {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) return true;
      const [op, ...rest] = v.split('.');
      const want = rest.join('.');
      if (op === 'eq') return String(r[k]) === want;
      if (op === 'lt') return Number(r[k]) < Number(want);
      if (op === 'ilike') return String(r[k]).toLowerCase().includes(want.replaceAll('*', '').toLowerCase());
      throw new Error(`unknown operator ${op}`);
    });
    let rows = mine(table).filter(match);
    if (req.method === 'GET') {
      const orders = (url.searchParams.get('order') || '').split(',').filter(Boolean).map((o) => o.split('.'));
      rows.sort((a, b) => { for (const [col, dir] of orders) { const d = (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir === 'desc' ? -1 : 1); if (d) return d; } return 0; });
      const off = Number(url.searchParams.get('offset') || 0);
      rows = rows.slice(off, off + Number(url.searchParams.get('limit') || 1000));
      const select = url.searchParams.get('select');
      if (select && select !== '*') rows = rows.map((r) => Object.fromEntries(select.split(',').map((c) => [c, r[c]])));
      return send(200, rows);
    }
    if (req.method === 'POST') {
      const body = JSON.parse(raw);
      const incoming = Array.isArray(body) ? body : [body];
      if (incoming.some((r) => r.user_id !== user.id)) return send(403, {});
      const keys = url.searchParams.get('on_conflict')?.split(',') || KEYS[table];
      const out = [];
      for (const row of incoming) {
        const old = keys && tables[table].find((r) => keys.every((k) => r[k] === row[k]));
        if (old) {
          if (req.headers.prefer.includes('merge-duplicates')) out.push(Object.assign(old, row));
          continue;
        }
        const defaults = table === 'sessions' ? { id: randomUUID(), status: 'recording', duration_seconds: 0, summary_language: 'en', summary_lock_until: null, document: null, created_at: new Date().toISOString() }
          : table === 'upgrade_requests' ? { status: 'pending', created_at: new Date().toISOString() } : {};
        const made = { ...defaults, ...row };
        tables[table].push(made);
        out.push(made);
      }
      return send(201, out);
    }
    if (req.method === 'PATCH') { rows.forEach((r) => Object.assign(r, JSON.parse(raw))); return send(200, rows); }
    if (req.method === 'DELETE') {
      tables[table] = tables[table].filter((r) => !rows.includes(r));
      if (table === 'sessions') {
        tables.segments = tables.segments.filter((s) => !rows.some((r) => r.id === s.session_id));
        tables.summaries = tables.summaries.filter((s) => !rows.some((r) => r.id === s.session_id));
      }
      return send(200, rows);
    }
    return send(405, {});
  });

  return new Promise((resolve) => server.listen(port, () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const env = {
      SUPABASE_URL: base, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      STT_BASE_URL: `${base}/ai`, STT_API_KEY: 'stt-secret-123', STT_MODEL: 'whisper-test',
      LLM_PROVIDER: 'openai', LLM_BASE_URL: `${base}/ai`, LLM_API_KEY: 'llm-secret-456', LLM_MODEL: 'test-model',
    };
    resolve({ base, env, tables, log, control, users, close: () => server.close() });
  }));
}
