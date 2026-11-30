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
  const model = { ...header(session), sections: session.document.sections.map((s) => ({ ...s, blocks: toBlocks(s.text) })) };
  const out = await FORMATS[format].render(model);
  const slug = session.title.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'notes';
  return { type: FORMATS[format].type, name: `${slug}.${format}`, body: Buffer.from(out) };
}
