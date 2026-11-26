import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const W = 595.28, H = 841.89, M = 62;
const NAVY = rgb(0.043, 0.122, 0.227), INK = rgb(0.1, 0.12, 0.16), GREY = rgb(0.39, 0.45, 0.55), BLUE = rgb(0.15, 0.39, 0.92);

export async function toPdf(m) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(m.title);
  pdf.setCreator('ListenNote AI');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Built-in PDF fonts cover Western European text only. Other characters become "?".
  const supported = new Set(font.getCharacterSet());
  const clean = (s) => [...String(s).replace(/\s+/g, ' ').replace(/→/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').normalize('NFC')]
    .map((ch) => {
      if (supported.has(ch.codePointAt(0))) return ch;
      const base = ch.normalize('NFKD').replace(/\p{M}/gu, '');
      return base && [...base].every((c) => supported.has(c.codePointAt(0))) ? base : '?';
    }).join('');

  let page, y;
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M; };
  const room = (h) => { if (y - h < M) newPage(); };
  newPage();

  function wrap(text, f, size, width) {
    const lines = [];
    let line = '';
    for (let word of clean(text).split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      while (f.widthOfTextAtSize(word, size) > width) {
        let cut = word.length - 1;
        while (cut > 1 && f.widthOfTextAtSize(word.slice(0, cut), size) > width) cut--;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    if (line) lines.push(line);
    return lines;
  }
  function write(text, { f = font, size = 10.5, color = INK, indent = 0, marker = '', before = 0, after = 6, keep = 0 } = {}) {
    const lh = size * 1.45;
    const lines = wrap(text, f, size, W - 2 * M - indent);
    y -= before;
    room(lh * Math.min(lines.length, 2) + keep);
    lines.forEach((line, i) => {
      room(lh);
      y -= lh;
      if (i === 0 && marker) page.drawText(marker, { x: M + indent - 14, y, size, font: f, color });
      page.drawText(line, { x: M + indent, y, size, font: f, color });
    });
    y -= after;
  }

  write(m.title, { f: bold, size: 21, color: NAVY, after: 8 });
  for (const [k, v] of m.meta) write(`${k}: ${v}`, { size: 9.5, color: GREY, after: 0 });
  y -= 10;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.5, color: BLUE });
  y -= 4;

  for (const s of m.sections) {
    write(s.heading, { f: bold, size: 14, color: NAVY, before: 12, keep: 40 });
    for (const b of s.blocks) {
      if (b.type === 'subheading') write(b.text, { f: bold, size: 11.5, color: NAVY, before: 6, after: 4, keep: 28 });
      else if (b.type === 'paragraph') write(b.text);
      else b.items.forEach((item, i) => write(item, { indent: 20, marker: b.type === 'numbered' ? `${i + 1}.` : '•', after: 3 }));
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const foot = `Page ${i + 1} of ${pages.length}`;
    p.drawText(foot, { x: (W - font.widthOfTextAtSize(foot, 9)) / 2, y: 30, size: 9, font, color: GREY });
    if (i > 0) p.drawText(wrap(`${m.title}  |  ${m.date}`, font, 8, W - 2 * M)[0], { x: M, y: H - 36, size: 8, font, color: GREY });
  });
  return pdf.save();
}
