// The summary pyramid. PURE logic (no network): decides which summaries exist,
// which ones can be written now, and which are out of date.
//
//   level 1   = one minute of speech   (written from the recognised speech)
//   level 3   = 3 minutes              (written from the 1-minute summaries inside it)
//   level 10  = 10 minutes             (from 3-minute summaries, plus 1-minute ones for the rest)
//   level 30  = 30 minutes             (from 10-minute summaries)
//   level 60  = 1 hour                 (from 30-minute summaries)
//   level 120 = 2 hours                (from 1-hour summaries)
//
// Windows are aligned to the start of the recording: level L, index i covers minutes
// [i*L, (i+1)*L). The last window of a finished session is shorter ("clipped").
import { createHash } from 'node:crypto';

export const LEVELS = [1, 3, 10, 30, 60, 120];
export const MAX_MINUTES = 120;
// Bump when the prompts change a lot: every stored summary is then rebuilt.
export const PROMPT_VERSION = 1;

const sha = (s) => createHash('sha1').update(`${PROMPT_VERSION}|${s}`).digest('hex').slice(0, 16);
export const minuteOf = (ms) => Math.floor(ms / 60000);
/** Smallest level whose window can hold the whole session. */
export const rootLevel = (total) => LEVELS.find((l) => l >= total) ?? 120;
export const keyOf = (level, idx) => `${level}:${idx}`;

/**
 * The smaller summaries a window is built from. Greedy: at each point use the
 * largest smaller unit that starts here and fits inside the window.
 * Example, minutes 0-10: three 3-minute units (0-9) plus the 1-minute unit 9-10.
 */
export function childrenOf(level, idx, total) {
  const lower = LEVELS.filter((l) => l < level).sort((a, b) => b - a);
  const start = idx * level;
  const end = Math.min(start + level, total);
  const out = [];
  for (let p = start; p < end;) {
    const l = lower.find((x) => p % x === 0 && Math.min(p + x, total) <= end);
    out.push({ level: l, idx: p / l });
    p = Math.min(p + l, total);
  }
  return out;
}

/**
 * @param segments [{seq, started_ms, duration_ms, transcript}]
 * @param stored   rows already saved [{level, idx, end_min, sig}]
 * @param final    true once recording has ended: the last (short) windows are included
 * While recording, only windows that are completely finished are planned.
 */
export function buildPlan({ segments, stored = [], final = false }) {
  const segs = [...segments].sort((a, b) => a.seq - b.seq);
  let maxEnd = 0, prefixEnd = 0, expect = 0, gap = false;
  for (const s of segs) {
    const end = s.started_ms + s.duration_ms;
    maxEnd = Math.max(maxEnd, end);
    if (!gap && s.seq === expect) { prefixEnd = Math.max(prefixEnd, end); expect++; } else gap = true;
  }
  // Live: only minutes fully covered by an unbroken run of pieces are "closed".
  const total = Math.min(MAX_MINUTES, final ? (segs.length ? Math.max(1, Math.ceil(maxEnd / 60000)) : 0) : Math.floor(prefixEnd / 60000));
  const plan = { total, final, units: [], byKey: new Map(), root: null };
  if (!total) return plan;

  const byMinute = new Map();
  for (const s of segs) {
    const text = (s.transcript || '').trim();
    const m = minuteOf(s.started_ms);
    if (!text || m >= total) continue;
    byMinute.set(m, [...(byMinute.get(m) || []), text]);
  }
  const storedMap = new Map(stored.map((r) => [keyOf(r.level, r.idx), r]));
  const top = final ? rootLevel(total) : 120;

  for (const level of LEVELS) {
    if (level > top) break;
    for (let idx = 0; idx * level < total; idx++) {
      const start = idx * level;
      if (!final && start + level > total) continue;
      const end = Math.min(start + level, total);
      const key = keyOf(level, idx);
      const unit = { key, level, idx, start, end, children: [], sig: 'empty', kind: 'empty', text: '', done: false };
      if (level === 1) {
        unit.text = (byMinute.get(idx) || []).join('\n');
        if (unit.text) { unit.sig = sha(unit.text); unit.kind = 'llm'; }
      } else {
        unit.children = childrenOf(level, idx, total).map((c) => keyOf(c.level, c.idx));
        const kids = unit.children.map((k) => plan.byKey.get(k));
        const live = kids.filter((k) => k.sig !== 'empty');
        if (live.length) {
          unit.sig = sha(`${end}|${kids.map((k) => k.sig).join(',')}`);
          // One non-empty child: nothing to merge, so no AI call is needed.
          unit.kind = live.length === 1 ? 'copy' : 'llm';
        }
      }
      const row = storedMap.get(key);
      unit.done = Boolean(row) && row.sig === unit.sig && row.end_min === end;
      plan.units.push(unit);
      plan.byKey.set(key, unit);
    }
  }
  plan.root = final ? plan.byKey.get(keyOf(top, 0)) : null;
  return plan;
}

export const isReady = (plan, unit) => unit.children.every((k) => plan.byKey.get(k).done);

export function progressOf(plan) {
  const levels = {};
  for (const u of plan.units) {
    levels[u.level] ||= { done: 0, total: 0 };
    levels[u.level].total++;
    if (u.done) levels[u.level].done++;
  }
  return levels;
}

/** Which level to show as the "summary by time" list of the final document. */
export const timelineLevel = (root) => (root >= 30 ? 10 : root === 10 ? 3 : 1);
