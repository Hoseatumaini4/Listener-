// Final document synthesis -> { sections:[{id, heading, style, text}] }.
// "text" uses a tiny markup the user can edit: "### Subheading", "- bullet", "1. step".
import { createChecker } from './grounding.js';
import { CATEGORY_GUIDE } from './prompts.js';
import { hydrate, str, strings, list } from './memory.js';

const bullets = (a) => a.map((x) => `- ${x}`).join('\n');
const numbered = (a) => a.map((x, i) => `${i + 1}. ${x}`).join('\n');
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

export function buildDocument({ session, notes, synthesis, sessionText, condensed }) {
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
  const add = (id, heading, text, style = 'normal') => { if (text) sections.push({ id, heading, style, text }); };

  add('theme', 'Central Theme', synthesis.central_theme ? mark(str(synthesis.central_theme)) : '', 'callout');
  add('summary', 'Executive Summary', marked(synthesis.executive_summary).join('\n\n'));

  const body = n.topics.map((t) => {
    const lines = [`### ${oneLine(t.title)}`];
    if (t.central_idea) lines.push(t.flags?.length ? `${oneLine(t.central_idea)} [verify: ${t.flags.join(', ')}]` : oneLine(t.central_idea));
    for (const p of t.points) lines.push(`- ${oneLine(p.text)}${p.flags?.length ? ` [verify: ${p.flags.join(', ')}]` : ''}`);
    t.points.flatMap((p) => p.flags || []).concat(t.flags || []).forEach((f) => toCheck.set(f, 'not found in the recognised speech'));
    return lines.join('\n');
  }).join('\n\n');
  add('notes', 'Comprehensive Notes', body);

  add('arguments', 'Key Arguments and Explanations', bullets(marked(synthesis.key_arguments)));
  add('principles', 'Important Principles and Insights', bullets(marked(synthesis.principles_and_insights)), 'callout');
  add('connections', 'Connected Ideas', bullets(marked(synthesis.connections)));

  const allowed = CATEGORY_GUIDE[session.category]?.sections || [];
  list(synthesis.category_sections, 6).forEach((s, i) => {
    const heading = str(s?.heading, 100);
    const items = marked(s?.items);
    if (!heading || !items.length || (allowed.length && !allowed.includes(heading))) return;
    add(`category${i}`, heading, session.category === 'instructions' && heading === 'Steps to Follow' ? numbered(items) : bullets(items));
  });

  add('names', 'Names and Terminology', bullets(n.entities.map((e) => `${oneLine(e.name)} (${e.type})${e.verified ? '' : ' [verify spelling]'}`)));
  const facts = [...n.numerical_facts, ...n.references];
  add('facts', 'Facts and References', bullets(facts.map((f) => `${oneLine(f.text)}${f.verified ? '' : ' [verify]'}`)));
  add('conclusions', 'Conclusions', bullets(marked(synthesis.conclusions)));
  add('actions', 'Action Points', numbered(marked(synthesis.action_points)));
  add('open', 'Unresolved Questions', bullets(marked(synthesis.unresolved_questions)));
  add('reflection', 'Questions for Further Reflection (suggested by AI)', bullets(marked(synthesis.reflection_questions)));

  for (const u of n.uncertain) toCheck.set(u.text, 'the AI was unsure it was heard correctly');
  for (const e of n.entities) if (!e.verified) toCheck.set(e.name, 'name not found as written in the recognised speech');
  add('verify', 'Items to Verify', bullets([...toCheck].map(([k, why]) => `${oneLine(k)}: ${why}`)));
  if (condensed) add('condensed', 'About This Summary', 'This was a long session. The overview sections were written from a shortened selection of the notes. The Comprehensive Notes section is complete.');

  const guessed = str(synthesis.speaker, 200);
  return {
    speaker: session.speaker || (guessed && checker.supports(guessed) ? guessed : ''),
    generated_at: new Date().toISOString(),
    sections,
  };
}
