import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numbersIn, createChecker } from '../server/ai/grounding.js';
import { mergeAnalysis, finalDigest, topicContext, emptyNotes } from '../server/ai/memory.js';
import { parseJsonReply, completeJson } from '../server/ai/llm.js';
import { selectBatch } from '../server/pipeline.js';
import { toBlocks } from '../server/export/model.js';
import { exportDocument } from '../server/export/index.js';

test('number words count as evidence for digits', () => {
  assert.ok(numbersIn('forty five percent').has('45'));
  assert.ok(numbersIn('two thousand and nineteen').has('2019'));
  assert.ok(numbersIn('nineteen ninety five').has('1995'));
  assert.ok(numbersIn('3 million shillings').has('3000000'));
  assert.ok(numbersIn('1,184 homes').has('1184'));
});
test('scripture references are checked', () => {
  const c = createChecker('Please turn to John chapter 3 verse 16.');
  assert.deepEqual(c.flags('The reading was John 3:16.'), []);
  assert.deepEqual(c.flags('The reading was Romans 8:28.'), ['8', '28', 'Romans']);
});
test('later speech revises an earlier note and keeps its history', () => {
  const seg = (seq, transcript) => ({ seq, started_ms: seq * 1000, transcript });
  const first = mergeAnalysis(emptyNotes(), { units: [{ segment_ids: [0], topic: 'Budget', note_content: ['The budget is 40 dollars.'] }] }, [seg(0, 'the budget is 40 dollars')], 'the budget is 40 dollars');
  const point = first.notes.topics[0].points[0];
  const second = mergeAnalysis(first.notes, { units: [], revisions: [{ point_id: point.id, text: 'The budget is 50 dollars.', segment_ids: [1], reason: 'corrected' }] }, [seg(1, 'sorry, 50 dollars')], 'the budget is 40 dollars sorry, 50 dollars');
  const updated = second.notes.topics[0].points[0];
  assert.equal(updated.text, 'The budget is 50 dollars.');
  assert.equal(updated.history[0].text, 'The budget is 40 dollars.');
  assert.deepEqual(updated.segments, [0, 1]);
});
test('long sessions are condensed to fit the model limit', () => {
  const notes = emptyNotes();
  for (let i = 0; i < 80; i++) notes.topics.push({ id: `t${i}`, title: `Topic ${i}`, central_idea: 'x'.repeat(300), points: Array.from({ length: 12 }, (_, j) => ({ id: `p${i}-${j}`, kind: 'idea', text: 'y'.repeat(300), importance: 'medium' })) });
  const { digest, condensed } = finalDigest(notes, 12000);
  assert.ok(condensed && JSON.stringify(digest).length <= 12000);
  assert.ok(JSON.stringify(topicContext(notes, 6000)).length <= 6000);
});
test('batch selection preserves order and splits large input', () => {
  const s = (seq, n = 100) => ({ seq, status: 'transcribed', transcript: 'a'.repeat(n) });
  assert.equal(selectBatch([s(0), s(1)], false).length, 0);
  assert.equal(selectBatch([s(1), s(2), s(3)], false).length, 0);
  assert.equal(selectBatch([s(1), s(2), s(3)], true).length, 3);
  assert.equal(selectBatch([s(0, 3000), s(1, 3000)], true).length, 1);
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
test('PDF export survives unsupported characters and very long words', async () => {
  const session = { title: 'Tëst 中文 😀', category: 'lecture', created_at: '2026-01-01T10:00:00Z', speaker: '', document: { sections: [{ heading: 'H', text: `${'W'.repeat(600)}\n- naïve Łódź → ok` }] } };
  for (const f of ['pdf', 'docx', 'md', 'txt']) assert.ok((await exportDocument(f, session)).body.length > 20);
});
