import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numbersIn, createChecker } from '../server/ai/grounding.js';
import { parseJsonReply, completeJson } from '../server/ai/llm.js';
import { LEVELS, childrenOf, buildPlan, isReady, rootLevel, timelineLevel } from '../server/ai/tiers.js';
import { getPlans, effectivePlan } from '../server/plans.js';
import { toBlocks } from '../server/export/model.js';
import { exportDocument } from '../server/export/index.js';
import { renderLog, buildLog } from '../server/export/logs.js';

const pieces = (minutes, text = 'speech') => Array.from({ length: minutes * 2 }, (_, i) => ({ seq: i, started_ms: i * 30000, duration_ms: 30000, transcript: text }));

test('number words count as evidence for digits', () => {
  assert.ok(numbersIn('forty five percent').has('45'));
  assert.ok(numbersIn('two thousand and nineteen').has('2019'));
  assert.ok(numbersIn('3 million shillings').has('3000000'));
  assert.ok(numbersIn('1,184 homes').has('1184'));
});
test('scripture references are checked', () => {
  const c = createChecker('Please turn to John chapter 3 verse 16.');
  assert.deepEqual(c.flags('The reading was John 3:16.'), []);
  assert.deepEqual(c.flags('The reading was Romans 8:28.'), ['8', '28', 'Romans']);
});
test('the pyramid has the levels 1, 3, 10, 30, 60 and 120 minutes', () => assert.deepEqual(LEVELS, [1, 3, 10, 30, 60, 120]));
test('a larger window is built from the smaller ones inside it', () => {
  const key = (c) => c.map((x) => `${x.level}:${x.idx}`).join(' ');
  assert.equal(key(childrenOf(3, 0, 120)), '1:0 1:1 1:2');
  assert.equal(key(childrenOf(10, 0, 120)), '3:0 3:1 3:2 1:9');
  assert.equal(key(childrenOf(10, 1, 120)), '1:10 1:11 3:4 3:5 1:18 1:19');
  assert.equal(key(childrenOf(30, 1, 120)), '10:3 10:4 10:5');
  assert.equal(key(childrenOf(60, 1, 120)), '30:2 30:3');
  assert.equal(key(childrenOf(120, 0, 120)), '60:0 60:1');
  assert.equal(key(childrenOf(30, 0, 25)), '10:0 10:1 10:2', 'a short last window is clipped');
});
test('a 2-hour session needs 179 summaries and ends in one 2-hour summary', () => {
  const plan = buildPlan({ segments: pieces(120), final: true });
  assert.equal(plan.total, 120);
  assert.equal(plan.units.length, 120 + 40 + 12 + 4 + 2 + 1);
  assert.equal(plan.root.key, '120:0');
  assert.deepEqual(plan.root.children, ['60:0', '60:1']);
  // Every unit is built only from lower levels, so working bottom-up always finishes.
  for (const u of plan.units) for (const k of u.children) assert.ok(plan.byKey.get(k).level < u.level);
  assert.ok(plan.units.filter((u) => u.level === 1).every((u) => isReady(plan, u)));
  assert.ok(!isReady(plan, plan.root));
});
test('small sessions stop at the smallest level that holds them', () => {
  assert.equal(rootLevel(1), 1); assert.equal(rootLevel(2), 3); assert.equal(rootLevel(25), 30); assert.equal(rootLevel(61), 120);
  assert.equal(timelineLevel(120), 10); assert.equal(timelineLevel(10), 3); assert.equal(timelineLevel(3), 1);
  const plan = buildPlan({ segments: pieces(2), final: true });
  assert.equal(plan.units.length, 3);
  assert.equal(plan.root.level, 3);
  assert.equal(buildPlan({ segments: [], final: true }).units.length, 0);
});
test('windows with nothing to merge need no AI call', () => {
  const quiet = pieces(11).map((s) => (s.seq < 4 ? { ...s, transcript: '' } : s));
  const plan = buildPlan({ segments: quiet, final: true });
  assert.equal(plan.byKey.get('1:0').kind, 'empty');
  assert.equal(plan.byKey.get('10:1').kind, 'copy', 'a window with one spoken minute copies it');
  assert.equal(plan.byKey.get('1:5').kind, 'llm');
  assert.equal(plan.byKey.get('3:0').kind, 'copy', 'minute 2 is the only spoken one in 0-3');
});
test('while recording, only finished windows are planned', () => {
  const plan = buildPlan({ segments: pieces(7) });
  assert.equal(plan.total, 7);
  assert.deepEqual([1, 3, 10].map((l) => plan.units.filter((u) => u.level === l).length), [7, 2, 0]);
  // A missing piece stops the clock at the gap, so a minute is never summarised with a hole in it.
  const gap = pieces(7).filter((s) => s.seq !== 5);
  assert.equal(buildPlan({ segments: gap }).total, 2);
  assert.equal(buildPlan({ segments: gap, final: true }).total, 7);
});
test('changed speech makes the affected summaries out of date', () => {
  const segs = pieces(10, 'one');
  const full = buildPlan({ segments: segs, final: true });
  const stored = full.units.map((u) => ({ level: u.level, idx: u.idx, end_min: u.end, sig: u.sig }));
  assert.ok(buildPlan({ segments: segs, stored, final: true }).units.every((u) => u.done));
  const changed = segs.map((s) => (s.seq === 5 ? { ...s, transcript: 'two' } : s)); // minute 2
  const redo = buildPlan({ segments: changed, stored, final: true }).units.filter((u) => !u.done).map((u) => u.key).sort();
  assert.deepEqual(redo, ['10:0', '1:2', '3:0'].sort());
  // A session that grows (resumed) rewrites its short last windows.
  const longer = buildPlan({ segments: pieces(12, 'one'), stored, final: true });
  assert.ok(longer.byKey.get('1:0').done && longer.byKey.get('3:0').done, 'unchanged windows are reused');
  assert.ok(!longer.byKey.get('10:0').done, 'a window whose parts changed is rebuilt');
  assert.ok(!longer.root.done);
});
test('plans: prices and allowances can be set, and an ended paid plan counts as free', () => {
  const plans = getPlans({ PLAN_PRO_MINUTES: '600', PLAN_PRO_PRICE_TZS: '15000', PLAN_FREE_MINUTES: 'abc' });
  assert.equal(plans.pro.minutes, 600);
  assert.equal(plans.pro.priceTzs, 15000);
  assert.equal(plans.free.minutes, 120);
  assert.equal(plans.free.llmCalls, 300);
  assert.equal(effectivePlan(plans, { plan: 'pro', valid_until: new Date(Date.now() + 1e6).toISOString() }).plan.id, 'pro');
  assert.equal(effectivePlan(plans, { plan: 'pro', valid_until: new Date(Date.now() - 1e6).toISOString() }).plan.id, 'free');
  assert.equal(effectivePlan(plans, null).plan.id, 'free');
});
test('model replies are parsed safely, for both provider styles', async () => {
  assert.deepEqual(parseJsonReply('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseJsonReply('{"a":'));
  let seen;
  const fakeFetch = async (url, o) => { seen = { url, o }; return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 1, output_tokens: 2 } })); };
  const r = await completeJson({ llm: { provider: 'anthropic', baseUrl: '', key: 'k', model: 'm', maxOutputTokens: 10 } }, { system: 's', user: 'u' }, fakeFetch);
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.data.ok, true);
});
test('editable markup becomes headings and lists', () => {
  assert.deepEqual(toBlocks('### A\ntext\n\n- x\n- y\n1. z').map((b) => b.type), ['subheading', 'paragraph', 'bullets', 'numbered']);
});
test('exports survive unsupported characters, very long words and both languages', async () => {
  for (const language of ['en', 'sw']) {
    const session = { title: 'Tëst 中文 😀', category: 'lecture', created_at: '2026-01-01T10:00:00Z', speaker: '', duration_seconds: 600,
      document: { language, sections: [{ id: 'simple', style: 'callout', heading: 'H', text: `${'W'.repeat(600)}\n- naïve Łódź → ok` }, { id: 'b', style: 'normal', heading: 'B', text: 'text' }] } };
    for (const f of ['pdf', 'docx', 'md', 'txt']) assert.ok((await exportDocument(f, session)).body.length > 20);
  }
});
test('log exports: Markdown escapes, CSV neutralises formulas, level filter works', () => {
  const session = { title: 'T', category: 'meeting', created_at: '2026-01-01T10:00:00Z', speaker: '', language: 'en', duration_seconds: 120 };
  const content = (summary) => ({ title: '', summary, points: ['p'], names: [], numbers: [], flags: [] });
  const units = [{ level: 1, idx: 0, start_min: 0, end_min: 1, content: content('=SUM(A1)') }, { level: 3, idx: 0, start_min: 0, end_min: 3, content: content('*bold*') }];
  const segments = [{ seq: 0, started_ms: 0, duration_ms: 30000, transcript: '@cmd' }];
  const log = buildLog({ session, lang: 'en', units, segments, level: '3' });
  assert.equal(log.summaries.length, 1);
  assert.match(renderLog('md', log), /\\\*bold\\\*/);
  const csv = renderLog('csv', buildLog({ session, lang: 'en', units, segments }));
  assert.ok(csv.includes(`"'=SUM(A1)"`) && csv.includes(`"'@cmd"`));
});
