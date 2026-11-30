// Writes the summary pyramid. One request does a bounded amount of work and saves it,
// so a 2-hour session is finished by several short requests (the app repeats them).
import { HttpError } from './http.js';
import { completeJson } from './ai/llm.js';
import { unitPrompt, livePrompt, LEVEL_SPEC, rangeLabel } from './ai/prompts.js';
import { createChecker } from './ai/grounding.js';
import { str, strings, unique } from './ai/util.js';
import { buildPlan, isReady, progressOf, keyOf } from './ai/tiers.js';
import { allSegments, storedSummaries, aiStepsLeft, assertAiAllowance } from './store.js';

const ROW_KEY = 'session_id,lang,level,idx';
const emptyContent = () => ({ empty: true, summary: '', points: [], names: [], numbers: [], unclear: [], flags: [] });

export async function loadState(db, session, { final }) {
  const lang = session.summary_language || 'en';
  const [segments, stored] = await Promise.all([allSegments(db, session.id), storedSummaries(db, session.id, lang)]);
  const plan = buildPlan({ segments, stored, final });
  const content = new Map(stored.map((r) => [keyOf(r.level, r.idx), r.content]));
  return { lang, segments, stored, plan, content };
}

export function report(state, extra = {}) {
  const { plan } = state;
  const done = plan.units.filter((u) => u.done).length;
  return {
    totalMinutes: plan.total,
    levels: progressOf(plan),
    done,
    total: plan.units.length,
    complete: plan.units.length > 0 && (plan.final ? Boolean(plan.root?.done) : done === plan.units.length),
    ...extra,
  };
}

/** Merges the lists of the smaller summaries (done in code, so nothing is lost). */
function mergedLists(kids) {
  return {
    names: unique(kids.flatMap((k) => k.names || []), 200),
    numbers: unique(kids.flatMap((k) => k.numbers || []), 200),
    unclear: unique(kids.flatMap((k) => k.unclear || []), 100),
  };
}

function shape(unit, data, evidence, kids) {
  const spec = LEVEL_SPEC[unit.level];
  const summary = str(data?.summary, 3000);
  if (!summary) throw new HttpError(502, 'The AI summary was empty. It will be retried.');
  const points = strings(data.points, spec.points, 500);
  const title = unit.level > 1 ? str(data.title, 120) : '';
  const checker = createChecker(evidence);
  const flags = checker.flags([title, summary, ...points].join('\n'));
  if (unit.level === 1) {
    const names = unique(strings(data.names, 40, 200), 40);
    return {
      title, summary, points, names, numbers: strings(data.numbers, 40, 300), unclear: strings(data.unclear, 20, 300),
      // A name the model wrote that cannot be found in the speech is flagged for checking.
      flags: unique([...flags, ...names.filter((n) => !checker.supports(n))], 30),
    };
  }
  return { title, summary, points, ...mergedLists(kids), flags };
}

async function generate(unit, ctx) {
  const { plan, content, session, config, lang } = ctx;
  if (unit.kind === 'empty') return { content: emptyContent() };
  const kids = unit.children.map((k) => ({ unit: plan.byKey.get(k), c: content.get(k) })).filter((k) => k.c && !k.c.empty);
  if (unit.kind === 'copy') return { content: { ...kids[0].c, copied: true } };

  const base = { level: unit.level, lang, category: session.category, title: session.title, speaker: session.speaker, start: unit.start, end: unit.end };
  let prompt, evidence;
  if (unit.level === 1) {
    prompt = unitPrompt({ ...base, text: unit.text.slice(0, 12000) });
    evidence = `${unit.text}\n${session.title}\n${session.speaker}`;
  } else {
    const children = kids.map(({ unit: u, c }) => ({ range: rangeLabel(u.start, u.end), title: c.title, summary: c.summary, points: c.points }));
    prompt = unitPrompt({ ...base, children });
    evidence = `${JSON.stringify(children)}\n${kids.flatMap(({ c }) => [...c.names, ...c.numbers]).join('\n')}\n${session.title}\n${session.speaker}`;
  }
  const { data, usage } = await completeJson(config, prompt);
  return { content: shape(unit, data, evidence, kids.map((k) => k.c)), usage };
}

/**
 * Writes as many ready summaries as fit into the time budget, smallest first, and saves
 * each one at once. Throws the first AI error AFTER saving everything that did succeed.
 */
export async function runSummaries({ db, config, user, session, account, final }) {
  const state = await loadState(db, session, { final });
  const { plan, content } = state;
  if (!plan.units.length) return report(state);
  if (!(await db.rpc('claim_summary_lock', { p_session: session.id, p_seconds: 100 }))) return report(state, { busy: true });

  const started = Date.now();
  const ctx = { plan, content, session, config, lang: state.lang };
  let aiLeft = aiStepsLeft(account);
  let firstError = null;
  const save = async (finished) => {
    if (!finished.length) return;
    await db.upsert('summaries', finished.map(({ unit, c }) => ({
      session_id: session.id, user_id: user.id, lang: state.lang, level: unit.level, idx: unit.idx,
      start_min: unit.start, end_min: unit.end, sig: unit.sig, content: c,
    })), ROW_KEY);
    for (const { unit, c } of finished) { unit.done = true; content.set(unit.key, c); }
  };

  try {
    while (Date.now() - started < config.summary.budgetMs) {
      const ready = plan.units.filter((u) => !u.done && isReady(plan, u));
      if (!ready.length) break;

      // Units that need no AI call (silent minutes, or a window with one non-silent part).
      const free = ready.filter((u) => u.kind !== 'llm');
      if (free.length) {
        await save((await Promise.all(free.map(async (unit) => ({ unit, c: (await generate(unit, ctx)).content })))));
        continue;
      }
      // Out of AI steps: everything finished so far is already saved.
      assertAiAllowance({ plan: account.plan, usage: { llmCalls: account.plan.llmCalls - aiLeft } });
      const batch = ready.slice(0, Math.min(config.summary.concurrency, aiLeft));
      const results = await Promise.allSettled(batch.map((unit) => generate(unit, ctx)));
      const finished = [];
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') finished.push({ unit: batch[i], c: r.value.content, usage: r.value.usage });
        else firstError ||= r.reason;
      });
      aiLeft -= batch.length;
      await save(finished);
      // Usage is recorded for every call that returned, so limits cannot be dodged.
      for (const f of finished) {
        await db.insert('usage_events', { user_id: user.id, kind: 'llm', input_tokens: f.usage?.input || 0, output_tokens: f.usage?.output || 0 });
      }
      if (firstError) break;
    }
  } finally {
    await db.rpc('release_summary_lock', { p_session: session.id }).catch(() => {});
  }
  if (firstError) throw firstError;
  return report(state);
}

const LIVE_WINDOW_MS = 90_000;
const LIVE_GAP_MS = 8_000;

/**
 * A fast draft of the last ~90 seconds of speech, shown while recording.
 * It is a draft: the real summaries (pyramid) are still written per finished minute.
 * Not counted as an AI step; rate-limited per user instead.
 */
export async function liveSummary({ db, config, user, session, known }) {
  if (session.status === 'completed') throw new HttpError(409, 'This session is finished.');
  const segments = (await allSegments(db, session.id, 'seq,started_ms,duration_ms,transcript'))
    .filter((s) => (s.transcript || '').trim());
  if (!segments.length) return { n: 0, summary: '', points: [] };
  const n = segments.length;
  if (known === n) return { n, unchanged: true };
  const end = Math.max(...segments.map((s) => s.started_ms + s.duration_ms));
  const recent = segments.filter((s) => s.started_ms + s.duration_ms > end - LIVE_WINDOW_MS);
  const text = recent.map((s) => s.transcript.trim()).join(' ').slice(-6000);
  if (text.length < 15) return { n, summary: '', points: [] };

  const [last] = await db.select('usage_events', { user_id: `eq.${user.id}`, kind: 'eq.live', select: 'created_at', order: 'created_at.desc', limit: '1' });
  const wait = last ? LIVE_GAP_MS - (Date.now() - Date.parse(last.created_at)) : 0;
  if (wait > 0) throw new HttpError(429, 'Live summary is catching up.', { retryAfter: Math.ceil(wait / 1000) });

  const lang = session.summary_language || 'en';
  const { data, usage } = await completeJson(config, livePrompt({ lang, category: session.category, title: session.title, speaker: session.speaker, text }));
  await db.insert('usage_events', { user_id: user.id, kind: 'live', input_tokens: usage?.input || 0, output_tokens: usage?.output || 0 });
  const checker = createChecker(text);
  const summary = str(data?.summary, 600);
  const points = strings(data?.points, 3, 300);
  return { n, summary, points, flags: checker.flags([summary, ...points].join('\n')).slice(0, 5), from_ms: Math.max(0, end - LIVE_WINDOW_MS), to_ms: end };
}
