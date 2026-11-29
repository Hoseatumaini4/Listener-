import { toBlocks, header } from './model.js';
import { toMarkdown, toText } from './text.js';
import { toDocx } from './docx.js';
import { toPdf } from './pdf.js';

export const FORMATS = {
  pdf: { type: 'application/pdf', render: toPdf },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', render: toDocx },
  md: { type: 'text/markdown; charset=utf-8', render: toMarkdown },
  txt: { type: 'text/plain; charset=utf-8', render: toText },
};

export async function exportDocument(format, session) {
  const levelNames = { '1m': '1-minute logs', '3m': '3-minute summaries', '10m': '10-minute summaries', '30m': '30-minute summaries', '60m': '1-hour summaries', '120m': '2-hour summary' };
  const timelineSections = Object.entries(session.document.timeline?.levels || {}).filter(([, rows]) => rows?.length).map(([key, rows]) => ({
    id: `timeline-${key}`, heading: levelNames[key] || key, style: 'normal',
    text: rows.map((r) => {
      const stamp = (ms) => { const n = Math.floor(ms / 1000); return `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n % 3600 / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
      return `### ${stamp(r.start_ms)} – ${stamp(r.end_ms)}\n${r.summary}`;
    }).join('\n\n'),
  }));
  const model = { ...header(session), sections: [...session.document.sections, ...timelineSections].map((s) => ({ ...s, blocks: toBlocks(s.text) })) };
  const out = await FORMATS[format].render(model);
  const slug = session.title.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'notes';
  return { type: FORMATS[format].type, name: `${slug}.${format}`, body: Buffer.from(out) };
}
