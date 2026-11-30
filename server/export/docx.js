import { Document, Packer, Paragraph, TextRun, HeadingLevel, Header, Footer, PageNumber, AlignmentType, LevelFormat, ShadingType, BorderStyle } from 'docx';

const clean = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');
const NAVY = '1E1B4B';
const BRAND = '4F46E5';
const TINT = 'EEF2FF';
const callout = { shading: { type: ShadingType.CLEAR, color: 'auto', fill: TINT }, border: { left: { style: BorderStyle.SINGLE, size: 24, color: BRAND, space: 10 } }, indent: { left: 200 } };

export async function toDocx(m) {
  let list = 0;
  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(clean(m.title))] }),
    ...m.meta.map(([k, v]) => new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(clean(v))] })),
  ];
  for (const s of m.sections) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: clean(s.heading) }));
    const tone = s.style === 'callout' ? callout : {};
    for (const b of s.blocks) {
      if (b.type === 'subheading') children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, text: clean(b.text) }));
      else if (b.type === 'paragraph') children.push(new Paragraph({ ...tone, ...(tone.shading ? { spacing: { before: 60, after: 120, line: 300 } } : {}), children: [new TextRun({ text: clean(b.text), size: tone.shading ? 26 : 22 })] }));
      else {
        const instance = ++list; // each numbered list restarts at 1
        for (const item of b.items) {
          children.push(new Paragraph({ text: clean(item), numbering: { reference: b.type === 'numbered' ? 'numbers' : 'bullets', level: 0, instance } }));
        }
      }
    }
  }
  const level = (format, text) => [{ level: 0, format, text, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }];
  const heading = (size, before) => ({ run: { size, bold: true, color: NAVY, font: 'Calibri' }, paragraph: { spacing: { before, after: 120 }, keepNext: true } });
  const doc = new Document({
    creator: 'ListenNote AI',
    title: clean(m.title),
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 120, line: 276 } } },
        title: heading(40, 0), heading1: heading(28, 320), heading2: heading(24, 200),
      },
    },
    numbering: { config: [{ reference: 'bullets', levels: level(LevelFormat.BULLET, '•') }, { reference: 'numbers', levels: level(LevelFormat.DECIMAL, '%1.') }] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1304, bottom: 1304, left: 1304, right: 1304 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: clean(`${m.title}  |  ${m.date}`), size: 16, color: '6B7280' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [`${m.labels.page} `, PageNumber.CURRENT, ` ${m.labels.of} `, PageNumber.TOTAL_PAGES], size: 18 })] })] }) },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
