import { HttpError, sendJson, readBody, readJson } from './http.js';
import { getConfig, missingSettings, assertSafeSupabaseKey } from './config.js';
import { createDb } from './db.js';
import { audioExtension } from './ai/stt.js';
import { CATEGORY_GUIDE } from './ai/prompts.js';
import { searchText } from './ai/search.js';
import { LEVELS } from './ai/tiers.js';
import { getSession, allSegments, processAudio, finalize } from './pipeline.js';
import { loadAccount } from './store.js';
import { loadState, runSummaries, report, liveSummary } from './summaries.js';
import { publicCatalog } from './plans.js';
import { exportDocument, FORMATS } from './export/index.js';
import { exportLog, LOG_FORMATS, VALID_LEVELS, usageCsv } from './export/logs.js';

const MAX_AUDIO = 4_000_000; // below Vercel's 4.5 MB request limit
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_COLUMNS = 'id,title,category,language,summary_language,speaker,status,duration_seconds,created_at,updated_at';
const SUMMARY_LANGUAGES = ['en', 'sw'];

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
const summaryLanguage = (v) => {
  if (!SUMMARY_LANGUAGES.includes(v)) throw new HttpError(400, 'The summary language must be English (en) or Swahili (sw).');
  return v;
};

export function validDocument(doc) {
  if (!doc || !Array.isArray(doc.sections) || doc.sections.length > 60) throw new HttpError(400, 'Invalid document.');
  return {
    speaker: text(doc.speaker, 'speaker', 200),
    language: SUMMARY_LANGUAGES.includes(doc.language) ? doc.language : 'en',
    generated_at: text(doc.generated_at, 'date', 40),
    sections: doc.sections.map((s, i) => ({
      id: text(s?.id, 'section id', 40) || `s${i}`,
      heading: text(s?.heading, 'heading', 200, true),
      style: s?.style === 'callout' ? 'callout' : 'normal',
      text: text(s?.text, 'section text', 150_000),
    })),
  };
}

const accountView = (a, config) => ({
  plan: a.plan.id, planName: a.plan.name, validUntil: a.validUntil, expired: a.expired,
  usage: { audioSeconds: a.usage.audioSeconds, llmCalls: a.usage.llmCalls },
  limits: { audioMinutes: a.plan.minutes, llmCalls: a.plan.llmCalls, maxSessionMinutes: a.plan.maxSessionMinutes },
  upgradeOptions: Object.values(config.plans).filter((p) => p.priceTzs > 0).map((p) => p.id),
});

function sendFile(res, file) {
  if (file.body.length > 4_400_000) throw new HttpError(413, 'This export is too large for one download.');
  res.statusCode = 200;
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.end(file.body);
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

    // Public: what the sign-in and pricing pages need. Contains no secrets.
    if (route === 'config' && method === 'GET') {
      return sendJson(res, 200, { supabaseUrl: config.supabaseUrl, supabaseKey: config.supabaseKey, missing: missingSettings(config), openSignup: config.openSignup });
    }
    if (route === 'plans' && method === 'GET') return sendJson(res, 200, publicCatalog(config));

    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!token) throw new HttpError(401, 'Please sign in.');
    if (!config.supabaseUrl || !config.supabaseKey) throw new HttpError(500, 'The server is not configured yet.');
    const db = createDb(config, token);
    const user = await db.getUser();
    const email = String(user?.email || '').toLowerCase();
    if (!user?.id) throw new HttpError(401, 'Please sign in.');
    if (!config.openSignup && !config.allowedEmails.includes(email)) {
      throw new HttpError(403, 'This is a private app and this email is not on its list. Ask the owner to add it.');
    }

    if (route === 'preferences') {
      if (method === 'GET') {
        const [p] = await db.select('preferences', { user_id: `eq.${user.id}`, select: '*' });
        return sendJson(res, 200, { default_language: 'en', default_summary_language: 'en', keep_audio: false, ...(p || {}) });
      }
      if (method === 'PUT') {
        const b = await readJson(req);
        const [p] = await db.upsert('preferences', {
          user_id: user.id, default_language: language(b.default_language), default_summary_language: summaryLanguage(b.default_summary_language ?? 'en'),
          keep_audio: b.keep_audio === true, updated_at: new Date().toISOString(),
        }, 'user_id');
        return sendJson(res, 200, p);
      }
    }

    if (route === 'account' && method === 'GET') {
      return sendJson(res, 200, { email, ...accountView(await loadAccount(db, config, user), config) });
    }

    if (route === 'upgrade') {
      if (method === 'GET') {
        const [pending] = await db.select('upgrade_requests', { status: 'eq.pending', select: 'plan,contact,message,created_at', limit: '1' });
        return sendJson(res, 200, { pending: pending || null });
      }
      if (method === 'POST') {
        const b = await readJson(req);
        if (!Object.hasOwn(config.plans, b.plan) || config.plans[b.plan].priceTzs <= 0) throw new HttpError(400, 'Choose a paid plan.');
        // One open request per person: a new request replaces the old one.
        await db.remove('upgrade_requests', { user_id: `eq.${user.id}`, status: 'eq.pending' });
        await db.insert('upgrade_requests', { user_id: user.id, plan: b.plan, contact: text(b.contact, 'contact', 120), message: text(b.message, 'message', 500) });
        return sendJson(res, 201, { ok: true });
      }
      if (method === 'DELETE') {
        await db.remove('upgrade_requests', { user_id: `eq.${user.id}`, status: 'eq.pending' });
        return sendJson(res, 200, { ok: true });
      }
    }

    if (route === 'usage/export' && method === 'GET') {
      const rows = [];
      for (let offset = 0; offset < 10_000; offset += 1000) {
        const page = await db.select('usage_events', { select: 'created_at,kind,audio_seconds,input_tokens,output_tokens', order: 'created_at.desc', limit: '1000', offset: String(offset) });
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return sendFile(res, { type: 'text/csv; charset=utf-8', name: 'listennote-usage.csv', body: Buffer.from(usageCsv(rows)) });
    }

    if (route === 'stats' && method === 'GET') {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await db.select('sessions', { select: 'duration_seconds,status', limit: '1000', offset: String(offset), order: 'created_at.desc' });
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return sendJson(res, 200, {
        sessions: rows.length,
        documents: rows.filter((r) => r.status === 'completed').length,
        listeningSeconds: rows.reduce((a, r) => a + r.duration_seconds, 0),
        account: accountView(await loadAccount(db, config, user), config),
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
        let lang = b.summary_language;
        if (lang === undefined) {
          const [p] = await db.select('preferences', { user_id: `eq.${user.id}`, select: 'default_summary_language' });
          lang = p?.default_summary_language || 'en';
        }
        const row = { user_id: user.id, title: text(b.title, 'title', 200, true), category: category(b.category), language: language(b.language), summary_language: summaryLanguage(lang), speaker: text(b.speaker, 'speaker', 200) };
        row.search_text = searchText(row, null);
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
        const { notes, summary_lock_until, ...rest } = session; // "notes" is only used by sessions made before v2
        return sendJson(res, 200, { ...rest, segments: segments.map(({ audio_path, ...s }) => ({ ...s, has_audio: Boolean(audio_path) })) });
      }
      if (!action && method === 'PATCH') {
        const b = await readJson(req);
        const patch = { updated_at: new Date().toISOString() };
        if (b.title !== undefined) patch.title = text(b.title, 'title', 200, true);
        if (b.category !== undefined) patch.category = category(b.category);
        if (b.speaker !== undefined) patch.speaker = text(b.speaker, 'speaker', 200);
        if (b.summary_language !== undefined) patch.summary_language = summaryLanguage(b.summary_language);
        if (b.duration_seconds !== undefined) patch.duration_seconds = Math.max(session.duration_seconds, integer(b.duration_seconds, 'duration', 0, 7200));
        if (b.document !== undefined) patch.document = validDocument(b.document);
        if (b.status === 'recording') patch.status = 'recording';
        const next = { ...session, ...patch };
        patch.search_text = searchText(next, next.document);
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
        const startedMs = integer(url.searchParams.get('startedMs'), 'startedMs', 0, 172_800_000);
        const durationMs = integer(url.searchParams.get('durationMs'), 'durationMs', 0, 120_000);
        const audio = await readBody(req, MAX_AUDIO);
        if (audio.length < 100) throw new HttpError(400, 'The audio piece is empty.');
        // A client cannot under-report duration to get around the allowance.
        const billed = Math.max(durationMs, Math.round(audio.length / 32));
        const account = await loadAccount(db, config, user);
        return sendJson(res, 200, await processAudio({ db, config, user, session, account, seq, startedMs, durationMs: Math.min(billed, 120_000), audio, contentType }));
      }
      if (action === 'summaries' && method === 'GET') {
        const final = url.searchParams.get('final') === '1';
        const levels = (url.searchParams.get('levels') || '').split(',').map(Number).filter((l) => LEVELS.includes(l));
        const from = integer(url.searchParams.get('from') ?? 0, 'from', 0, 120);
        const state = await loadState(db, session, { final });
        const units = state.plan.units
          .filter((u) => u.done && u.end > from && (!levels.length || levels.includes(u.level)) && !state.content.get(u.key)?.empty)
          .map((u) => ({ level: u.level, idx: u.idx, start_min: u.start, end_min: u.end, content: state.content.get(u.key) }));
        return sendJson(res, 200, { lang: state.lang, ...report(state), units });
      }
      if (action === 'summarize' && method === 'POST') {
        const b = await readJson(req);
        const account = await loadAccount(db, config, user);
        return sendJson(res, 200, await runSummaries({ db, config, user, session, account, final: b.final === true }));
      }
      if (action === 'live' && method === 'GET') {
        const known = url.searchParams.has('n') ? Number(url.searchParams.get('n')) : -1;
        return sendJson(res, 200, await liveSummary({ db, config, user, session, known }));
      }
      if (action === 'finalize' && method === 'POST') {
        return sendJson(res, 200, await finalize({ db, config, user, session, account: await loadAccount(db, config, user) }));
      }
      if (action === 'export' && method === 'GET') {
        const format = url.searchParams.get('format');
        if (!Object.hasOwn(FORMATS, format)) throw new HttpError(400, 'Choose pdf, docx, md or txt.');
        if (!session.document) throw new HttpError(409, 'Finish the session before exporting.');
        return sendFile(res, await exportDocument(format, session));
      }
      if (action === 'logs' && method === 'GET') {
        const format = url.searchParams.get('format');
        if (!Object.hasOwn(LOG_FORMATS, format)) throw new HttpError(400, 'Choose json, csv, md or txt.');
        const scope = url.searchParams.get('scope') || 'all';
        if (!['all', 'summaries', 'transcript'].includes(scope)) throw new HttpError(400, 'Invalid scope.');
        const level = url.searchParams.get('level') || 'all';
        if (!VALID_LEVELS.includes(level)) throw new HttpError(400, 'Invalid level.');
        const state = await loadState(db, session, { final: true });
        const units = state.plan.units.filter((u) => u.done).map((u) => ({ level: u.level, idx: u.idx, start_min: u.start, end_min: u.end, content: state.content.get(u.key) }));
        return sendFile(res, exportLog(format, session, { lang: state.lang, units, segments: state.segments, scope, level }));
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
