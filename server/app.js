import { HttpError, sendJson, readBody, readJson } from './http.js';
import { getConfig, missingSettings, assertSafeSupabaseKey } from './config.js';
import { createDb } from './db.js';
import { audioExtension } from './ai/stt.js';
import { CATEGORY_GUIDE } from './ai/prompts.js';
import { searchText } from './ai/memory.js';
import { getSession, allSegments, processAudio, analyze, finalize } from './pipeline.js';
import { exportDocument, FORMATS } from './export/index.js';

const MAX_AUDIO = 4_000_000; // below Vercel's 4.5 MB request limit
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_COLUMNS = 'id,title,category,language,output_language,speaker,status,duration_seconds,created_at,updated_at';

const text = (v, name, max, required = false) => {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, `Invalid ${name}.`);
  if (required && !v.trim()) throw new HttpError(400, `${name} is required.`);
  return v.trim();
};
const integer = (v, name, min, max) => {
  const n = Number(v);
  if (v === null || v === '' || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Invalid ${name}.`);
  return n;
};
const category = (v) => {
  if (!Object.hasOwn(CATEGORY_GUIDE, v)) throw new HttpError(400, 'Invalid category.');
  return v;
};
const language = (v) => {
  if (!/^(auto|[a-z]{2,3})$/.test(v || '')) throw new HttpError(400, 'Invalid language.');
  return v;
};

const outputLanguage = (v) => { if (!['en', 'sw'].includes(v || 'en')) throw new HttpError(400, 'Choose English or Swahili for the summary.'); return v || 'en'; };

export function validDocument(doc) {
  if (!doc || !Array.isArray(doc.sections) || doc.sections.length > 60) throw new HttpError(400, 'Invalid document.');
  return {
    speaker: text(doc.speaker, 'speaker', 200),
    generated_at: text(doc.generated_at, 'date', 40),
    ...(doc.timeline ? { timeline: doc.timeline } : {}),
    sections: doc.sections.map((s, i) => ({
      id: text(s?.id, 'section id', 40) || `s${i}`,
      heading: text(s?.heading, 'heading', 200, true),
      style: s?.style === 'callout' ? 'callout' : 'normal',
      text: text(s?.text, 'section text', 150_000),
    })),
  };
}

export async function handle(req, res, env = process.env) {
  try {
    const config = getConfig(env);
    const url = new URL(req.url, 'http://localhost');
    // On Vercel the rewrite passes the path as ?route=; locally it is in the URL.
    const route = (url.searchParams.get('route') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/^\/+|\/+$/g, '');
    const parts = route.split('/');
    const method = req.method;
    if (config.supabaseKey) assertSafeSupabaseKey(config.supabaseKey);

    if (route === 'config' && method === 'GET') {
      return sendJson(res, 200, { supabaseUrl: config.supabaseUrl, supabaseKey: config.supabaseKey, missing: missingSettings(config) });
    }

    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!token) throw new HttpError(401, 'Please sign in.');
    if (!config.supabaseUrl || !config.supabaseKey) throw new HttpError(500, 'The server is not configured yet.');
    const db = createDb(config, token);
    const user = await db.getUser();
    const email = String(user?.email || '').toLowerCase();
    if (!user?.id) throw new HttpError(401, 'Please sign in.');
    if (!config.allowedEmails.includes('*') && !config.allowedEmails.includes(email)) {
      throw new HttpError(403, 'This email is not allowed. Add it to ALLOWED_EMAILS on the server.');
    }

    if (route === 'preferences') {
      if (method === 'GET') {
        const [p] = await db.select('preferences', { user_id: `eq.${user.id}`, select: '*' });
        return sendJson(res, 200, p || { default_language: 'en', keep_audio: false });
      }
      if (method === 'PUT') {
        const b = await readJson(req);
        const [p] = await db.upsert('preferences', { user_id: user.id, default_language: language(b.default_language), keep_audio: b.keep_audio === true, updated_at: new Date().toISOString() }, 'user_id');
        return sendJson(res, 200, p);
      }
    }

    if (route === 'stats' && method === 'GET') {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await db.select('sessions', { select: 'duration_seconds,status', limit: '1000', offset: String(offset), order: 'created_at.desc' });
        rows.push(...page);
        if (page.length < 1000) break;
      }
      const [usage] = await db.rpc('usage_last_day');
      return sendJson(res, 200, {
        sessions: rows.length,
        documents: rows.filter((r) => r.status === 'completed').length,
        listeningSeconds: rows.reduce((a, r) => a + r.duration_seconds, 0),
        today: { audioSeconds: Number(usage.audio_seconds), llmCalls: Number(usage.llm_calls), limits: config.limits },
      });
    }

    if (route === 'sessions') {
      if (method === 'GET') {
        const query = { select: LIST_COLUMNS, order: `created_at.${url.searchParams.get('sort') === 'oldest' ? 'asc' : 'desc'}`, limit: '100', offset: String(integer(url.searchParams.get('offset') ?? 0, 'offset', 0, 1e6)) };
        const q = (url.searchParams.get('q') || '').replace(/[%_*\\]/g, ' ').trim().slice(0, 100);
        if (q) query.search_text = `ilike.*${q}*`;
        const c = url.searchParams.get('category');
        if (c) query.category = `eq.${category(c)}`;
        return sendJson(res, 200, await db.select('sessions', query));
      }
      if (method === 'POST') {
        const b = await readJson(req);
        const row = { user_id: user.id, title: text(b.title, 'title', 200, true), category: category(b.category), language: language(b.language), output_language: outputLanguage(b.output_language), speaker: text(b.speaker, 'speaker', 200) };
        row.search_text = searchText(row, null, null);
        const [created] = await db.insert('sessions', row);
        return sendJson(res, 201, created);
      }
    }

    if (parts[0] === 'sessions' && parts[1]) {
      const id = parts[1];
      if (!UUID.test(id)) throw new HttpError(404, 'Session not found.');
      const session = await getSession(db, id);
      const action = parts[2] || '';

      if (!action && method === 'GET') {
        const segments = await allSegments(db, id);
        return sendJson(res, 200, { ...session, segments: segments.map(({ audio_path, ...s }) => ({ ...s, has_audio: Boolean(audio_path) })) });
      }
      if (!action && method === 'PATCH') {
        const b = await readJson(req);
        const patch = { updated_at: new Date().toISOString() };
        if (b.title !== undefined) patch.title = text(b.title, 'title', 200, true);
        if (b.category !== undefined) patch.category = category(b.category);
        if (b.speaker !== undefined) patch.speaker = text(b.speaker, 'speaker', 200);
        if (b.duration_seconds !== undefined) patch.duration_seconds = Math.max(session.duration_seconds, integer(b.duration_seconds, 'duration', 0, 7200));
        if (b.clear_document === true) patch.document = null;
        else if (b.document !== undefined) patch.document = validDocument(b.document);
        if (b.status === 'recording') patch.status = 'recording';
        const next = { ...session, ...patch };
        patch.search_text = searchText(next, next.notes, next.document);
        const [row] = await db.update('sessions', { id: `eq.${id}` }, patch);
        return sendJson(res, 200, row);
      }
      if ((!action || action === 'audio') && method === 'DELETE') {
        // Stored audio is removed first so it can never be left behind unnoticed.
        const paths = (await allSegments(db, id, 'seq,audio_path')).map((s) => s.audio_path).filter(Boolean);
        for (let i = 0; i < paths.length; i += 100) await db.deleteAudio(paths.slice(i, i + 100));
        if (action === 'audio') await db.update('segments', { session_id: `eq.${id}` }, { audio_path: null });
        else await db.remove('sessions', { id: `eq.${id}` });
        return sendJson(res, 200, { ok: true, audioFilesDeleted: paths.length });
      }
      if (action === 'segments' && method === 'POST') {
        const contentType = req.headers['content-type'] || '';
        if (!audioExtension(contentType)) throw new HttpError(415, 'Unsupported audio format.');
        const seq = integer(url.searchParams.get('seq'), 'seq', 0, 99999);
        const startedMs = integer(url.searchParams.get('startedMs'), 'startedMs', 0, 7_200_000);
        const durationMs = integer(url.searchParams.get('durationMs'), 'durationMs', 0, 120_000);
        const audio = await readBody(req, MAX_AUDIO);
        if (audio.length < 100) throw new HttpError(400, 'The audio piece is empty.');
        // A client cannot under-report duration to get around the daily limit.
        const billed = Math.max(durationMs, Math.round(audio.length / 32));
        return sendJson(res, 200, await processAudio({ db, config, user, session, seq, startedMs, durationMs: Math.min(billed, 120_000), audio, contentType }));
      }
      if (action === 'analyze' && method === 'POST') {
        const b = await readJson(req);
        return sendJson(res, 200, await analyze({ db, config, user, session, force: b.force === true }));
      }
      if (action === 'finalize' && method === 'POST') {
        return sendJson(res, 200, await finalize({ db, config, user, session }));
      }
      if (action === 'export' && method === 'GET') {
        const format = url.searchParams.get('format');
        if (format === 'transcript') {
          const segments = await allSegments(db, id);
          const body = segments.map((s) => {
            const n = Math.floor(Number(s.started_ms || 0) / 1000);
            const time = `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n % 3600 / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
            return `[${time}]\n${s.transcript || '(no speech recognised)'}`;
          }).join('\n\n');
          const safe = session.title.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'transcript';
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safe}-transcript.txt"`);
          res.setHeader('Cache-Control', 'no-store');
          return res.end(`\uFEFF${session.title}\\r\n\\r\n${body}`);
        }
        if (!Object.hasOwn(FORMATS, format)) throw new HttpError(400, 'Choose pdf, docx, md, txt or transcript.');
        if (!session.document || session.status !== 'completed') throw new HttpError(409, 'Finish the session before exporting this document.');
        const file = await exportDocument(format, session);
        if (file.body.length > 4_400_000) throw new HttpError(413, 'This export is too large for one download.');
        res.statusCode = 200;
        res.setHeader('Content-Type', file.type);
        res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
        res.setHeader('Cache-Control', 'no-store');
        return res.end(file.body);
      }
    }
    throw new HttpError(404, 'Not found.');
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    const extra = err.extra || {};
    return sendJson(res, status, { error: err instanceof HttpError ? err.message : 'Something went wrong on the server.', ...extra },
      extra.retryAfter ? { 'Retry-After': String(extra.retryAfter) } : {});
  }
}
