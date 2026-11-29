// Session memory: validates AI output and merges it into the running notes.
import { createChecker } from './grounding.js';

const KINDS = ['idea', 'argument', 'explanation', 'example', 'instruction', 'principle', 'conclusion', 'decision', 'action', 'question'];
const TYPES = ['person', 'organisation', 'location', 'publication', 'term', 'theory', 'scripture', 'law', 'project', 'other'];
const LEVELS = ['high', 'medium', 'low'];
export const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const list = (v, max = 60) => (Array.isArray(v) ? v.slice(0, max) : []);
export const strings = (v, max = 60) => list(v, max).map((x) => str(x)).filter(Boolean);
const pick = (v, options, d) => (options.includes(v) ? v : d);

export const emptyNotes = () => ({ topics: [], entities: [], numerical_facts: [], references: [], uncertain: [], next_id: 1 });
export const hydrate = (n) => ({ ...emptyNotes(), ...(n && typeof n === 'object' ? structuredClone(n) : {}) });

function addFact(target, text, seqs, supported) {
  const key = text.toLowerCase();
  const found = target.find((f) => f.text.toLowerCase() === key);
  if (found) found.segments = [...new Set([...found.segments, ...seqs])];
  else target.push({ text, segments: seqs, verified: supported });
}

/**
 * @param segments new source segments [{seq, started_ms, transcript}]
 * @param sessionText all speech up to and including these segments (the evidence)
 */
export function mergeAnalysis(previous, reply, segments, sessionText) {
  const notes = hydrate(previous);
  const checker = createChecker(sessionText);
  const valid = new Set(segments.map((s) => s.seq));
  const seqsOf = (v) => {
    const s = list(v).map(Number).filter((n) => valid.has(n));
    return s.length ? [...new Set(s)] : [...valid];
  };
  const records = [];

  for (const rev of list(reply?.revisions, 20)) {
    const text = str(rev?.text);
    const point = notes.topics.flatMap((t) => t.points).find((p) => p.id === rev?.point_id);
    if (!point || !text || text === point.text) continue;
    point.history = [...(point.history || []), { text: point.text, reason: str(rev.reason, 300) }];
    point.text = text;
    point.segments = [...new Set([...point.segments, ...seqsOf(rev.segment_ids)])];
    point.flags = checker.flags(text);
  }

  for (const unit of list(reply?.units, 20)) {
    const title = str(unit?.topic, 200);
    const content = list(unit?.note_content, 40)
      .map((p) => (typeof p === 'string' ? { kind: 'idea', text: str(p) } : { kind: pick(p?.kind, KINDS, 'idea'), text: str(p?.text) }))
      .filter((p) => p.text);
    if (!title || !content.length) continue;
    const seqs = seqsOf(unit.segment_ids);
    let topic = notes.topics.find((t) => t.id === unit.topic_id)
      || notes.topics.find((t) => t.title.toLowerCase() === title.toLowerCase());
    if (!topic) {
      topic = { id: `t${notes.next_id++}`, title, central_idea: '', points: [], flags: [] };
      notes.topics.push(topic);
    }
    const idea = str(unit.central_idea);
    if (idea) topic.central_idea = idea;
    topic.flags = checker.flags(`${topic.central_idea}\n${topic.title.toLowerCase()}`);
    const confidence = pick(unit.confidence, LEVELS, 'medium');
    const importance = pick(unit.importance, LEVELS, 'medium');
    for (const p of content) {
      if (topic.points.some((q) => q.text.toLowerCase() === p.text.toLowerCase())) continue;
      topic.points.push({ id: `p${notes.next_id++}`, ...p, segments: seqs, importance, confidence, flags: checker.flags(p.text) });
    }

    const entities = list(unit.entities).map((e) => ({ name: str(e?.name, 200), type: pick(e?.type, TYPES, 'other') })).filter((e) => e.name);
    for (const e of entities) {
      const found = notes.entities.find((x) => x.name.toLowerCase() === e.name.toLowerCase());
      if (found) found.segments = [...new Set([...found.segments, ...seqs])];
      else notes.entities.push({ ...e, segments: seqs, verified: checker.supports(e.name) });
    }
    const facts = strings(unit.numerical_facts);
    const refs = strings(unit.references);
    for (const f of facts) addFact(notes.numerical_facts, f, seqs, checker.flags(f).length === 0);
    for (const r of refs) addFact(notes.references, r, seqs, checker.flags(r).length === 0);
    for (const u of strings(unit.uncertain, 20)) addFact(notes.uncertain, u, seqs, false);

    const first = segments.find((s) => seqs.includes(s.seq));
    records.push({
      segment_id: seqs, timestamp: first?.started_ms ?? 0, topic: topic.title, central_idea: topic.central_idea,
      supporting_ideas: strings(unit.supporting_ideas), explanation: str(unit.explanation), entities,
      numerical_facts: facts, references: refs, importance, confidence, note_content: content,
    });
  }
  return { notes, records };
}

/** Compact view of memory sent with the next live request. */
export function topicContext(notes, maxChars) {
  const topics = hydrate(notes).topics.map((t, i, all) => ({
    id: t.id, topic: t.title, central_idea: t.central_idea.slice(0, 240),
    // Only recent notes are sent in full so they can be revised.
    notes: i >= all.length - 3 ? t.points.slice(-6).map((p) => ({ point_id: p.id, text: p.text.slice(0, 240) })) : [],
  }));
  while (topics.length > 1 && JSON.stringify(topics).length > maxChars) {
    const withNotes = topics.findIndex((t) => t.notes.length);
    if (withNotes >= 0 && withNotes < topics.length - 1) topics[withNotes].notes = [];
    else topics.shift();
  }
  return topics;
}

/** Notes for final synthesis, shrunk evenly across the whole session if needed. */
export function finalDigest(notes, maxChars) {
  const n = hydrate(notes);
  const build = (perTopic, width) => ({
    topics: n.topics.map((t) => ({
      topic: t.title, central_idea: t.central_idea.slice(0, width),
      notes: [...t.points]
        .map((p, i) => ({ p, i, score: { high: 2, medium: 1, low: 0 }[p.importance] ?? 1 }))
        .sort((a, b) => b.score - a.score || a.i - b.i).slice(0, perTopic).sort((a, b) => a.i - b.i)
        .map(({ p }) => `${p.kind}: ${p.text.slice(0, width)}`),
    })),
    references: n.references.map((r) => r.text),
  });
  let perTopic = 1000, width = 2000, digest = build(perTopic, width);
  let condensed = false;
  while (JSON.stringify(digest).length > maxChars && (perTopic > 1 || width > 80)) {
    condensed = true;
    if (perTopic > 1) perTopic = Math.min(Math.floor(perTopic * 0.7), 40);
    else width = Math.floor(width * 0.7);
    digest = build(Math.max(perTopic, 1), width);
  }
  if (JSON.stringify(digest).length > maxChars) {
    condensed = true;
    digest.references = digest.references.slice(0, 30);
    const step = Math.ceil(JSON.stringify(digest).length / maxChars);
    digest.topics = digest.topics.filter((_, i) => i % step === 0);
  }
  return { digest, condensed };
}

export function searchText(session, notes, document) {
  const n = hydrate(notes);
  const fromDoc = [...(document?.sections?.flatMap((s) => [s.heading, s.text]) || []), ...Object.values(document?.timeline?.levels || {}).flatMap((rows) => (rows || []).map((r) => r.summary))];
  return [session.title, session.speaker, ...n.topics.flatMap((t) => [t.title, t.central_idea, ...t.points.map((p) => p.text)]),
    ...n.entities.map((e) => e.name), ...fromDoc].filter(Boolean).join(' ').slice(0, 200_000);
}
