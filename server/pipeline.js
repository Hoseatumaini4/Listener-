// Orchestrates: audio -> speech recognition -> semantic analysis -> memory -> document.
import { HttpError } from './http.js';
import { transcribe, audioExtension } from './ai/stt.js';
import { completeJson } from './ai/llm.js';
import { segmentPrompt, finalPrompt } from './ai/prompts.js';
import { mergeAnalysis, topicContext, finalDigest, searchText, hydrate, list } from './ai/memory.js';
import { buildDocument } from './ai/document.js';

// Notes are written about every 3 segments (about 90 s) to avoid wasteful AI calls.
export const BATCH = { minSegments: 3, minChars: 1500, maxChars: 4500 };
const PAGE = 1000;

export async function getSession(db, id) {
  const [row] = await db.select('sessions', { id: `eq.${id}`, select: '*' });
  if (!row) throw new HttpError(404, 'Session not found.');
  return row;
}

export async function allSegments(db, sessionId, select = 'seq,started_ms,duration_ms,transcript,status,audio_path') {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await db.select('segments', { session_id: `eq.${sessionId}`, select, order: 'seq.asc', limit: String(PAGE), offset: String(offset) });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function checkLimit(db, config, kind, extraSeconds = 0) {
  const [u] = await db.rpc('usage_last_day');
  if (kind === 'stt' && Number(u.audio_seconds) + extraSeconds > config.limits.dailyAudioMinutes * 60) {
    throw new HttpError(429, 'Daily audio limit reached. Your recording stays on this device. Raise DAILY_AUDIO_MINUTES or try later.', { retryAfter: 3600 });
  }
  if (kind === 'llm' && Number(u.llm_calls) >= config.limits.dailyLlmCalls) {
    throw new HttpError(429, 'Daily AI limit reached. Raise DAILY_LLM_CALLS or try later.', { retryAfter: 3600 });
  }
}

export async function processAudio({ db, config, user, session, seq, startedMs, durationMs, audio, contentType }) {
  const [existing] = await db.select('segments', { session_id: `eq.${session.id}`, seq: `eq.${seq}`, select: 'seq,status' });
  if (existing) return { duplicate: true, seq };
  if (session.status === 'completed') throw new HttpError(409, 'This session is finished. Reopen it to add the remaining audio.');
  const seconds = Math.ceil(durationMs / 1000);
  await checkLimit(db, config, 'stt', seconds);

  const [previous] = await db.select('segments', { session_id: `eq.${session.id}`, seq: `lt.${seq}`, select: 'transcript', order: 'seq.desc', limit: '1' });
  const names = hydrate(session.notes).entities.slice(-20).map((e) => e.name).join(', ');
  const hint = [session.title, session.speaker, names, previous?.transcript?.slice(-250)].filter(Boolean).join('. ');
  const { text } = await transcribe(config, { audio, contentType, language: session.language, hint });
  await db.insert('usage_events', { user_id: user.id, kind: 'stt', audio_seconds: seconds });

  let audioPath = null;
  const [prefs] = await db.select('preferences', { user_id: `eq.${user.id}`, select: 'keep_audio' });
  if (prefs?.keep_audio) {
    audioPath = `${user.id}/${session.id}/${String(seq).padStart(5, '0')}.${audioExtension(contentType)}`;
    await db.putAudio(audioPath, audio, contentType.split(';')[0]);
  }
  await db.insert('segments', {
    session_id: session.id, user_id: user.id, seq, started_ms: startedMs, duration_ms: durationMs,
    transcript: text, audio_path: audioPath, status: text ? 'transcribed' : 'noted',
  }, { ignoreDuplicates: true, onConflict: 'session_id,seq' });
  return { duplicate: false, seq, heardSpeech: Boolean(text) };
}

/** Chooses the next batch. Without force, waits for earlier audio that has not arrived. */
export function selectBatch(segments, force) {
  const pending = segments.filter((s) => s.status === 'transcribed');
  if (!pending.length) return [];
  const have = new Set(segments.map((s) => s.seq));
  const batch = [];
  let chars = 0;
  for (const s of pending) {
    if (!force) {
      let gap = false;
      for (let i = 0; i < s.seq; i++) if (!have.has(i)) { gap = true; break; }
      if (gap) break;
    }
    if (batch.length && chars + s.transcript.length > BATCH.maxChars) break;
    batch.push(s);
    chars += s.transcript.length;
  }
  if (!force && batch.length < BATCH.minSegments && chars < BATCH.minChars) return [];
  return batch;
}

const textUpTo = (segments, seq) => segments.filter((s) => s.seq <= seq).map((s) => s.transcript).join('\n');

export async function analyze({ db, config, user, session, force }) {
  const segments = await allSegments(db, session.id);
  const batch = selectBatch(segments, force);
  const pendingCount = segments.filter((s) => s.status === 'transcribed').length;
  if (!batch.length) return { processed: 0, remaining: pendingCount, notes: hydrate(session.notes), version: session.notes_version };
  await checkLimit(db, config, 'llm');

  const before = segments.filter((s) => s.seq < batch[0].seq).map((s) => s.transcript).join(' ');
  const prompt = segmentPrompt({
    category: session.category, language: session.language,
    topics: topicContext(session.notes, Math.floor(config.llm.maxContextChars * 0.55)),
    recent: before.slice(-700),
    segments: batch.map((s) => ({ segment_id: s.seq, speech: s.transcript })),
  });
  const { data, usage } = await completeJson(config, prompt);
  await db.insert('usage_events', { user_id: user.id, kind: 'llm', input_tokens: usage.input, output_tokens: usage.output });
  // A reply without these arrays must not silently mark speech as processed.
  if (!Array.isArray(data.units)) throw new HttpError(502, 'The AI reply had the wrong shape. It will be retried.');

  const evidence = `${textUpTo(segments, batch.at(-1).seq)}\n${session.title}\n${session.speaker}`;
  const { notes, records } = mergeAnalysis(session.notes, data, batch, evidence);
  if (list(data.units).length && !records.length) throw new HttpError(502, 'The AI notes were unusable. It will be retried.');
  const saved = await db.rpc('apply_notes', {
    p_session: session.id, p_expected_version: session.notes_version, p_notes: notes,
    p_search: searchText(session, notes, session.document), p_seqs: batch.map((s) => s.seq), p_analysis: records,
  });
  if (!saved) return { processed: 0, remaining: pendingCount, busy: true, notes: hydrate(session.notes), version: session.notes_version };
  return { processed: batch.length, remaining: pendingCount - batch.length, notes, version: session.notes_version + 1 };
}

export async function finalize({ db, config, user, session }) {
  const segments = await allSegments(db, session.id);
  if (segments.some((s) => s.status === 'transcribed')) throw new HttpError(409, 'Some speech has not been turned into notes yet.');
  const notes = hydrate(session.notes);
  if (!notes.topics.length) throw new HttpError(422, 'No notes could be made: no meaningful speech was recognised.');
  await checkLimit(db, config, 'llm');
  const { digest, condensed } = finalDigest(notes, config.llm.maxContextChars);
  const { data, usage } = await completeJson(config, finalPrompt({ ...session, digest }));
  await db.insert('usage_events', { user_id: user.id, kind: 'llm', input_tokens: usage.input, output_tokens: usage.output });
  if (!data.central_theme && !Array.isArray(data.executive_summary)) throw new HttpError(502, 'The AI summary had the wrong shape. Please try again.');
  const sessionText = segments.map((s) => s.transcript).join('\n');
  const document = buildDocument({ session, notes, synthesis: data, sessionText, condensed });
  const [row] = await db.update('sessions', { id: `eq.${session.id}` }, {
    document, status: 'completed', speaker: document.speaker,
    search_text: searchText(session, notes, document), updated_at: new Date().toISOString(),
  });
  return row;
}
