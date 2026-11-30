import { labelsFor } from '../ai/labels.js';

export function header(session) {
  const lang = session.document?.language || session.summary_language || 'en';
  const L = labelsFor(lang);
  const date = new Intl.DateTimeFormat(L.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(session.created_at));
  const meta = [[L.date, `${date} (UTC)`], [L.category, L.categories[session.category] || session.category]];
  const speaker = session.document?.speaker || session.speaker;
  if (speaker) meta.push([L.speaker, speaker]);
  if (session.duration_seconds) meta.push([L.duration, `${Math.max(1, Math.round(session.duration_seconds / 60))} ${L.minutes}`]);
  meta.push([L.language, L.langName]);
  return { title: session.title, date, meta, labels: L };
}

export function toBlocks(text) {
  const blocks = [];
  let para = [];
  const flush = () => { if (para.length) blocks.push({ type: 'paragraph', text: para.join(' ') }); para = []; };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if (!line) flush();
    else if ((m = /^#{2,6}\s+(.*)$/.exec(line))) { flush(); blocks.push({ type: 'subheading', text: m[1] }); }
    else if ((m = /^[-*•]\s+(.*)$/.exec(line)) || (m = /^\d{1,3}[.)]\s+(.*)$/.exec(line))) {
      flush();
      const type = /^\d/.test(line) ? 'numbered' : 'bullets';
      const last = blocks.at(-1);
      if (last?.type === type) last.items.push(m[1]);
      else blocks.push({ type, items: [m[1]] });
    } else para.push(line);
  }
  flush();
  return blocks;
}
