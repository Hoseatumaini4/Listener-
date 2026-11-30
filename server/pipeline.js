// Orchestrates: audio -> speech recognition -> tiered summaries -> final document.
import { HttpError } from './http.js';
import { transcribe, audioExtension } from './ai/stt.js';
import { completeJson } from './ai/llm.js';
import { finalPrompt } from './ai/prompts.js';
import { searchText } from './ai/search.js';
import { buildDocument } from './ai/document.js';
import { MAX_MINUTES } from './ai/tiers.js';
import { loadState } from './summaries.js';
import { assertAudioAllowance, assertAiAllowance, allSegments } from './store.js';

export { getSession, allSegments } from './store.js';
const MAX_MS = MAX_MINUTES * 60_000;

export async function processAudio({ db, config, user, session, account, seq, startedMs, durationMs, audio, contentType }) {
  const [existing] = await db.select('segments', { session_id: `eq.${session.id}`, seq: `eq.${seq}`, select: 'seq,status' });
  if (existing) return { duplicate: true, seq };
  if (session.status === 'completed') throw new HttpError(409, 'This session is finished. Reopen it to add the remaining audio.');
  if (startedMs >= MAX_MS) throw new HttpError(409, `A session can hold at most ${MAX_MINUTES / 60} hours. This piece is past the limit, so it was not processed.`);
  const seconds = Math.ceil(durationMs / 1000);
  assertAudioAllowance(account, seconds);

  const [previous] = await db.select('segments', { session_id: `eq.${session.id}`, seq: `lt.${seq}`, select: 'transcript', order: 'seq.desc', limit: '1' });
  const hint = [session.title, session.speaker, previous?.transcript?.slice(-250)].filter(Boolean).join('. ');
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

/** The document is written from the finished pyramid: its top summary and the level below it. */
export async function finalize({ db, config, user, session, account }) {
  const state = await loadState(db, session, { final: true });
  const { plan, content, lang } = state;
  if (!plan.root) throw new HttpError(422, 'Nothing was recorded yet.');
  if (!plan.root.done) throw new HttpError(409, 'The summaries are not finished yet.');
  const root = content.get(plan.root.key);
  if (root.empty) throw new HttpError(422, 'No summary could be made: no meaningful speech was recognised.');
  assertAiAllowance(account);

  const kids = plan.root.children.map((k) => ({ unit: plan.byKey.get(k), c: content.get(k) })).filter((k) => k.c && !k.c.empty);
  const digest = {
    whole_recording: { title: root.title, summary: root.summary, points: root.points },
    parts: kids.map(({ unit, c }) => ({ minutes: `${unit.start}-${unit.end}`, title: c.title, summary: c.summary, points: c.points })),
    names: root.names.slice(0, 40),
    numbers: root.numbers.slice(0, 40),
  };
  const { data, usage } = await completeJson(config, finalPrompt({ lang, category: session.category, title: session.title, speaker: session.speaker, digest }));
  await db.insert('usage_events', { user_id: user.id, kind: 'llm', input_tokens: usage.input, output_tokens: usage.output });
  if (!data.simple_summary && !Array.isArray(data.key_takeaways)) throw new HttpError(502, 'The AI summary had the wrong shape. Please try again.');

  const document = buildDocument({ session, lang, plan, content, synthesis: data });
  const [row] = await db.update('sessions', { id: `eq.${session.id}` }, {
    document, status: 'completed', speaker: document.speaker,
    search_text: searchText(session, document), updated_at: new Date().toISOString(),
  });
  return row;
}
