// Export of the recorded logs: the timed transcript and every level of the summary pyramid.
// Formats: json, csv, md, txt. Built only from data the user already owns.
import { labelsFor } from '../ai/labels.js';
import { LEVELS } from '../ai/tiers.js';

export const LOG_FORMATS = {
  json: { type: 'application/json; charset=utf-8' },
  csv: { type: 'text/csv; charset=utf-8' },
  md: { type: 'text/markdown; charset=utf-8' },
  txt: { type: 'text/plain; charset=utf-8' },
};
export const LEVEL_NAMES = { 1: '1 minute', 3: '3 minutes', 10: '10 minutes', 30: '30 minutes', 60: '1 hour', 120: '2 hours' };

const hms = (ms) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
const hm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
// A spreadsheet treats cells starting with = + - @ as formulas. Prefix them so a log can never run one.
const cell = (v) => {
  let t = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replaceAll('"', '""')}"`;
};
const esc = (s) => String(s).replace(/([\\`*_<>\[\]#])/g, '\\$1');

/**
 * @param units    [{level, idx, start_min, end_min, content}] only summaries that are up to date
 * @param segments [{seq, started_ms, duration_ms, transcript}]
 * @param scope    'all' | 'summaries' | 'transcript'
 * @param level    'all' or one of the levels
 */
export function buildLog({ session, lang, units, segments, scope = 'all', level = 'all' }) {
  const wantSummaries = scope !== 'transcript';
  const wantTranscript = scope !== 'summaries';
  const shown = units
    .filter((u) => (level === 'all' || Number(level) === u.level) && !u.content.empty)
    .sort((a, b) => b.level - a.level || a.idx - b.idx);
  return {
    title: session.title,
    category: session.category,
    speaker: session.document?.speaker || session.speaker || '',
    created_at: session.created_at,
    duration_seconds: session.duration_seconds,
    summary_language: lang,
    spoken_language: session.language,
    summaries: wantSummaries ? shown.map((u) => ({
      level_minutes: u.level, level_name: LEVEL_NAMES[u.level], from: hm(u.start_min), to: hm(u.end_min),
      title: u.content.title || '', summary: u.content.summary, key_points: u.content.points || [],
      names: u.content.names || [], numbers: u.content.numbers || [], to_verify: u.content.flags || [],
    })) : [],
    transcript: wantTranscript ? segments.filter((s) => (s.transcript || '').trim()).map((s) => ({
      piece: s.seq + 1, from: hms(s.started_ms), to: hms(s.started_ms + s.duration_ms), text: s.transcript,
    })) : [],
  };
}

export function renderLog(format, log) {
  const L = labelsFor(log.summary_language);
  if (format === 'json') return JSON.stringify(log, null, 2);

  if (format === 'csv') {
    const rows = [['type', 'level', 'from', 'to', 'title', 'text', 'key_points', 'names', 'numbers', 'to_verify']];
    for (const s of log.summaries) rows.push(['summary', s.level_name, s.from, s.to, s.title, s.summary, s.key_points.join(' | '), s.names.join(' | '), s.numbers.join(' | '), s.to_verify.join(' | ')]);
    for (const t of log.transcript) rows.push(['transcript', '', t.from, t.to, `piece ${t.piece}`, t.text, '', '', '', '']);
    return `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
  }

  const md = format === 'md';
  const out = [];
  const h1 = (t) => out.push(md ? `# ${esc(t)}` : `${t.toUpperCase()}\n${'='.repeat(Math.min(t.length, 70))}`, '');
  const h2 = (t) => out.push(md ? `## ${esc(t)}` : `${t}\n${'-'.repeat(Math.min(t.length, 70))}`, '');
  const h3 = (t) => out.push(md ? `### ${esc(t)}` : t, '');
  const line = (t) => out.push(md ? esc(t) : t, '');
  const bullets = (a) => a.length && out.push(...a.map((x) => (md ? `- ${esc(x)}` : `  * ${x}`)), '');

  h1(`${log.title} - log`);
  line(`${L.date}: ${log.created_at.slice(0, 10)} · ${L.category}: ${L.categories[log.category] || log.category}${log.speaker ? ` · ${L.speaker}: ${log.speaker}` : ''}`);
  if (log.duration_seconds) line(`${L.duration}: ${Math.max(1, Math.round(log.duration_seconds / 60))} ${L.minutes} · ${L.language}: ${L.langName}`);
  if (log.summaries.length) {
    h2('Summary logs');
    let current = 0;
    for (const s of log.summaries) {
      if (s.level_minutes !== current) { current = s.level_minutes; h2(`${s.level_name} summaries`); }
      h3(`${s.from}-${s.to}${s.title ? ` · ${s.title}` : ''}`);
      line(s.summary);
      bullets(s.key_points);
    }
  }
  if (log.transcript.length) {
    h2('Transcript (as recognised)');
    for (const t of log.transcript) line(`[${t.from}-${t.to}] ${t.text}`);
  }
  if (!log.summaries.length && !log.transcript.length) line('Nothing recorded yet.');
  const text = out.join('\n');
  return format === 'txt' ? `﻿${text.replace(/\n/g, '\r\n')}` : text;
}

export function exportLog(format, session, parts) {
  const log = buildLog({ session, ...parts });
  const slug = session.title.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'session';
  return { type: LOG_FORMATS[format].type, name: `${slug}-log.${format}`, body: Buffer.from(renderLog(format, log)) };
}

export const VALID_LEVELS = ['all', ...LEVELS.map(String)];

// Account usage history as CSV.
export function usageCsv(events) {
  const rows = [['time_utc', 'kind', 'audio_seconds', 'input_tokens', 'output_tokens'],
    ...events.map((e) => [e.created_at, e.kind === 'stt' ? 'speech recognition' : 'AI summary step', e.audio_seconds, e.input_tokens, e.output_tokens])];
  return `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
