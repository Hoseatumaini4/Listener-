// Final document -> { speaker, language, generated_at, sections:[{id, heading, style, text}] }.
// "text" uses a tiny markup the user can edit: "### Subheading", "- bullet", "1. step".
import { createChecker } from './grounding.js';
import { labelsFor } from './labels.js';
import { str, strings, list, unique } from './util.js';
import { timelineLevel, rootLevel } from './tiers.js';

const bullets = (a) => a.map((x) => `- ${x}`).join('\n');
const numbered = (a) => a.map((x, i) => `${i + 1}. ${x}`).join('\n');
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
export const hm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

export function buildDocument({ session, lang, plan, content, synthesis }) {
  const L = labelsFor(lang);
  const root = content.get(plan.root.key);
  const live = plan.units.filter((u) => content.get(u.key) && !content.get(u.key).empty && u.done);
  const l1 = live.filter((u) => u.level === 1).map((u) => content.get(u.key));

  // Evidence for the final page = the summaries it was written from.
  const evidence = [session.title, session.speaker, root.summary, ...root.points, ...root.names, ...root.numbers,
    ...plan.root.children.flatMap((k) => { const c = content.get(k); return c && !c.empty ? [c.title, c.summary, ...c.points] : []; })].join('\n');
  const checker = createChecker(evidence);
  const toCheck = new Map();
  const mark = (value) => {
    const text = oneLine(value);
    const flags = checker.flags(text);
    if (!flags.length) return text;
    flags.forEach((f) => toCheck.set(f, L.verifyWhy));
    return `${text} [${L.verifyTag}: ${flags.join(', ')}]`;
  };
  const marked = (v, max) => strings(v, max).map(mark);
  const sections = [];
  const add = (id, heading, text, style = 'normal') => { if (text) sections.push({ id, heading, style, text }); };

  const simple = Array.isArray(synthesis.simple_summary) ? synthesis.simple_summary.join(' ') : str(synthesis.simple_summary, 3000);
  add('simple', L.simple, simple ? mark(simple) : '', 'callout');
  add('takeaways', L.takeaways, bullets(marked(synthesis.key_takeaways, 10)));
  add('todo', L.todo, numbered(marked(synthesis.what_to_do, 15)));
  list(synthesis.extra_sections, 2).forEach((s, i) => {
    const heading = str(s?.heading, 100);
    const items = marked(s?.items, 12);
    if (heading && items.length) add(`extra${i}`, heading, bullets(items));
  });

  const overview = [oneLine(root.summary), bullets(root.points.map(oneLine))].filter(Boolean).join('\n\n');
  add('overview', L.overview, overview);

  // Summary by time: the level just below the top of the pyramid, each part with its range.
  const level = timelineLevel(rootLevel(plan.total));
  const parts = live.filter((u) => u.level === level).map((u) => {
    const c = content.get(u.key);
    const head = `### ${hm(u.start)}-${hm(u.end)}${c.title ? ` · ${oneLine(c.title)}` : ''}`;
    return [head, oneLine(c.summary), bullets(c.points.map(oneLine))].filter(Boolean).join('\n');
  });
  if (parts.length > 1 || level === 1) add('timeline', L.timeline, parts.join('\n\n'));

  // Names and numbers collected from every minute. Flagged ones need checking.
  const flagged = new Set(l1.flatMap((c) => c.flags || []).map((f) => f.toLowerCase()));
  const names = unique(l1.flatMap((c) => c.names || []), 80);
  add('names', L.names, bullets(names.map((n) => `${oneLine(n)}${flagged.has(n.toLowerCase()) ? ` [${L.verifyTag}]` : ''}`)));
  add('numbers', L.numbers, bullets(unique(l1.flatMap((c) => c.numbers || []), 80).map(oneLine)));

  for (const c of live.map((u) => content.get(u.key))) for (const f of c.flags || []) toCheck.set(f, L.verifyWhy);
  for (const c of l1) for (const u of c.unclear || []) toCheck.set(u, '?');
  add('verify', L.verify, bullets([...toCheck].slice(0, 60).map(([k, why]) => (why === '?' ? oneLine(k) : `${oneLine(k)}: ${why}`))));

  const guessed = str(synthesis.speaker, 200);
  return {
    speaker: session.speaker || (guessed && checker.supports(guessed) ? guessed : ''),
    language: lang,
    generated_at: new Date().toISOString(),
    sections,
  };
}
