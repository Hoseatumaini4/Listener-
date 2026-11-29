// Final document synthesis -> { sections:[{id, heading, style, text}] }.
// "text" uses a tiny markup the user can edit: "### Subheading", "- bullet", "1. step".
import { createChecker } from './grounding.js';
import { CATEGORY_GUIDE } from './prompts.js';
import { hydrate, str, strings, list } from './memory.js';

const bullets = (a) => a.map((x) => `- ${x}`).join('\n');
const numbered = (a) => a.map((x, i) => `${i + 1}. ${x}`).join('\n');
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

export function buildDocument({ session, notes, synthesis, sessionText, condensed, timeline = null }) {
  const n = hydrate(notes);
  const checker = createChecker(`${sessionText}\n${session.title}\n${session.speaker}`);
  const toCheck = new Map();
  const mark = (value) => {
    const text = oneLine(value);
    const flags = checker.flags(text);
    if (!flags.length) return text;
    flags.forEach((f) => toCheck.set(f, 'in AI-written text but not found in the recognised speech'));
    return `${text} [verify: ${flags.join(', ')}]`;
  };
  const marked = (v) => strings(v).map(mark);
  const sections = [];
  const sw = session.output_language === 'sw';
  const tr = (en, swText) => sw ? swText : en;
  const categoryHeadingSw = {
    'Scripture References': 'Marejeo ya Maandiko',
    'Theological Insights': 'Mafunzo ya Kiimani',
    'Practical Applications': 'Matumizi ya Vitendo',
    'Definitions and Concepts': 'Ufafanuzi na Dhana',
    'Theories and Frameworks': 'Nadharia na Miundo',
    'Examples': 'Mifano',
    'Decisions': 'Maamuzi',
    'Responsibilities and Deadlines': 'Majukumu na Tarehe za Mwisho',
    'Findings and Recommendations': 'Matokeo na Mapendekezo',
    'Calls to Action': 'Wito wa Kuchukua Hatua',
    'Steps to Follow': 'Hatua za Kufuata',
    'Warnings and Conditions': 'Tahadhari na Masharti',
    'Questions and Answers': 'Maswali na Majibu',
    'Concepts to Remember': 'Dhana za Kukumbuka',
  };
  const add = (id, heading, text, style = 'normal') => { if (text) sections.push({ id, heading, style, text }); };

  add('theme', tr('Central Theme', 'Wazo Kuu'), synthesis.central_theme ? mark(str(synthesis.central_theme)) : '', 'callout');
  add('summary', tr('Simple Summary', 'Muhtasari Rahisi'), marked(synthesis.executive_summary).join('\n\n'));

  const body = n.topics.map((t) => {
    const lines = [`### ${oneLine(t.title)}`];
    if (t.central_idea) lines.push(t.flags?.length ? `${oneLine(t.central_idea)} [verify: ${t.flags.join(', ')}]` : oneLine(t.central_idea));
    for (const p of t.points) lines.push(`- ${oneLine(p.text)}${p.flags?.length ? ` [verify: ${p.flags.join(', ')}]` : ''}`);
    t.points.flatMap((p) => p.flags || []).concat(t.flags || []).forEach((f) => toCheck.set(f, 'not found in the recognised speech'));
    return lines.join('\n');
  }).join('\n\n');
  add('notes', tr('Detailed Notes', 'Maelezo ya Kina'), body);

  add('arguments', tr('Key Arguments and Explanations', 'Hoja Muhimu na Maelezo'), bullets(marked(synthesis.key_arguments)));
  add('principles', tr('Important Principles and Insights', 'Kanuni na Mafunzo Muhimu'), bullets(marked(synthesis.principles_and_insights)), 'callout');
  add('connections', tr('Connected Ideas', 'Mawazo Yanayohusiana'), bullets(marked(synthesis.connections)));

  const allowed = CATEGORY_GUIDE[session.category]?.sections || [];
  list(synthesis.category_sections, 6).forEach((s, i) => {
    const heading = str(s?.heading, 100);
    const items = marked(s?.items);
    if (!heading || !items.length || (allowed.length && !allowed.includes(heading))) return;
    add(`category${i}`, sw ? (categoryHeadingSw[heading] || heading) : heading, session.category === 'instructions' && heading === 'Steps to Follow' ? numbered(items) : bullets(items));
  });

  add('names', tr('Names and Terminology', 'Majina na Istilahi'), bullets(n.entities.map((e) => `${oneLine(e.name)} (${e.type})${e.verified ? '' : ' [verify spelling]'}`)));
  const facts = [...n.numerical_facts, ...n.references];
  add('facts', tr('Facts and References', 'Takwimu na Marejeo'), bullets(facts.map((f) => `${oneLine(f.text)}${f.verified ? '' : ' [verify]'}`)));
  add('conclusions', tr('Conclusions', 'Hitimisho'), bullets(marked(synthesis.conclusions)));
  add('actions', tr('Action Points', 'Hatua za Kuchukua'), numbered(marked(synthesis.action_points)));
  add('open', tr('Unresolved Questions', 'Maswali Yasiyojibiwa'), bullets(marked(synthesis.unresolved_questions)));
  add('reflection', tr('Questions for Further Reflection (suggested by AI)', 'Maswali ya Kutafakari Zaidi (yaliyopendekezwa na AI)'), bullets(marked(synthesis.reflection_questions)));

  for (const u of n.uncertain) toCheck.set(u.text, 'the AI was unsure it was heard correctly');
  for (const e of n.entities) if (!e.verified) toCheck.set(e.name, 'name not found as written in the recognised speech');
  add('verify', tr('Items to Verify', 'Mambo ya Kuhakiki'), bullets([...toCheck].map(([k, why]) => `${oneLine(k)}: ${why}`)));
  if (condensed) add('condensed', tr('About This Summary', 'Kuhusu Muhtasari Huu'), tr('This was a long session. Some overview details were shortened to fit. The detailed notes remain available below.', 'Hiki kilikuwa kipindi kirefu. Baadhi ya maelezo ya muhtasari yalifupishwa. Maelezo ya kina bado yanapatikana hapa chini.'));

  const guessed = str(synthesis.speaker, 200);
  return {
    speaker: session.speaker || (guessed && checker.supports(guessed) ? guessed : ''),
    generated_at: new Date().toISOString(),
    sections,
    timeline,
  };
}
