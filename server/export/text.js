// Escape characters that Markdown would treat as formatting or raw HTML.
const esc = (s) => String(s).replace(/([\\`*_<>\[\]#])/g, '\\$1');

export function toMarkdown(m) {
  const out = [`# ${esc(m.title)}`, '', ...m.meta.map(([k, v]) => `**${k}:** ${esc(v)}  `), ''];
  for (const s of m.sections) {
    out.push(`## ${esc(s.heading)}`, '');
    for (const b of s.blocks) {
      if (b.type === 'subheading') out.push(`### ${esc(b.text)}`, '');
      else if (b.type === 'paragraph') out.push(esc(b.text), '');
      else out.push(...b.items.map((x, i) => `${b.type === 'numbered' ? `${i + 1}.` : '-'} ${esc(x)}`), '');
    }
  }
  return out.join('\n');
}

export function toText(m) {
  const out = [m.title.toUpperCase(), '='.repeat(Math.min(m.title.length, 70)), '', ...m.meta.map(([k, v]) => `${k}: ${v}`), ''];
  for (const s of m.sections) {
    out.push(s.heading.toUpperCase(), '-'.repeat(Math.min(s.heading.length, 70)), '');
    for (const b of s.blocks) {
      if (b.type === 'subheading') out.push(b.text, '');
      else if (b.type === 'paragraph') out.push(b.text, '');
      else out.push(...b.items.map((x, i) => `  ${b.type === 'numbered' ? `${i + 1}.` : '*'} ${x}`), '');
    }
  }
  // BOM so Windows Notepad shows accented characters correctly.
  return `﻿${out.join('\r\n')}`;
}
