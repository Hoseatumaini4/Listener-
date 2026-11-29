export function header(session) {
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(session.created_at));
  const meta = [['Date', `${date} (UTC)`], ['Category', session.category[0].toUpperCase() + session.category.slice(1)], ['Summary language', session.output_language === 'sw' ? 'Kiswahili' : 'English']];
  const speaker = session.document?.speaker || session.speaker;
  if (speaker) meta.push(['Speaker', speaker]);
  return { title: session.title, date, meta };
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
