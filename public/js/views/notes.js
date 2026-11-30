import { h, icon, toast, busy, clock, store, chip, menu, levelRows, fmtRange, fmtDuration, confirmDialog, LEVEL_NAMES } from '../ui.js';
import { api } from '../api.js';
import * as Q from '../queue.js';
import { createSummarizer } from '../summarizer.js';
import { downloadDoc, downloadLog } from '../download.js';
import { CATEGORIES, SUMMARY_LANGUAGES, label, catIcon } from '../options.js';
import { clearAccount } from '../account.js';

const FLAG = /(\[(?:verify|hakiki)[^\]]*\])/g;

function highlighted(text, query) {
  // Splits on [verify] tags and search matches. Output is always plain text nodes.
  return String(text).split(FLAG).map((part) => {
    if (/^\[(verify|hakiki)/.test(part)) return h('span', { class: 'v' }, part);
    if (!query) return part;
    const out = [];
    const lower = part.toLowerCase(), q = query.toLowerCase();
    let from = 0, at;
    while ((at = lower.indexOf(q, from)) >= 0) {
      out.push(part.slice(from, at), h('mark', {}, part.slice(at, at + q.length)));
      from = at + q.length;
    }
    out.push(part.slice(from));
    return out;
  });
}
function blocks(text, query) {
  const out = [];
  let list = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    let m;
    if ((m = /^[-*•]\s+(.*)$/.exec(line)) || (m = /^\d{1,3}[.)]\s+(.*)$/.exec(line))) {
      const tag = /^\d/.test(line) ? 'OL' : 'UL';
      if (list?.tagName !== tag) out.push((list = h(tag.toLowerCase())));
      list.append(h('li', {}, highlighted(m[1], query)));
      continue;
    }
    list = null;
    if (!line) continue;
    m = /^#{2,6}\s+(.*)$/.exec(line);
    out.push(m ? h('h3', {}, highlighted(m[1], query)) : h('p', {}, highlighted(line, query)));
  }
  return out;
}

export async function notesView(ctx) {
  const { root, id, go } = ctx;
  let session = await api(`sessions/${id}`);
  if (!ctx.alive()) return;
  const head = h('div');
  const progress = h('div', { role: 'status' });
  const body = h('div');
  let tab = 'summary', editing = false, finishing = false, timelineData = null, level = null;
  root.append(head, progress, body);

  const summ = createSummarizer(id, { onProgress: (r) => { levelsBox?.replaceChildren(levelRows(r.levels)); } });
  let levelsBox = null;

  async function reload() {
    session = await api(`sessions/${id}`);
    timelineData = null;
    if (ctx.alive()) render();
  }

  // ---- Finish: upload leftovers, write every level of the pyramid, then the final page ----
  async function finish() {
    if (finishing) return;
    finishing = true;
    const alive = () => ctx.alive();
    levelsBox = h('div');
    const text = h('p', { class: 'muted' }, 'Preparing…');
    const say = (m) => alive() && (text.textContent = m);
    progress.replaceChildren(h('div', { class: 'card busycard' }, h('div', { class: 'spinner' }), h('h3', { style: { margin: 0 } }, 'Writing your summary'), text, levelsBox));
    try {
      const duration = Number(store.get(`ln-duration-${id}`));
      if (duration) await api(`sessions/${id}`, { method: 'PATCH', json: { duration_seconds: duration } });
      for (;;) {
        if (!alive()) return;
        const waiting = await Q.items(id);
        if (!waiting.length) break;
        const failed = waiting.filter((i) => i.failed);
        if (failed.length === waiting.length) {
          if (await confirmDialog({ title: 'Some audio could not be processed', message: `${failed.length} piece(s): ${failed[0].failed}. They stay on this device. Finish the summary WITHOUT them?`, confirm: 'Finish without them' })) break;
          throw new Error('Not finished. Use "Retry saved audio" when ready.');
        }
        say(navigator.onLine ? `Processing saved audio: ${waiting.length} piece(s) left. ${Q.state.error}` : 'Offline. Your audio is saved here and will be processed when the connection returns.');
        Q.pump();
        await new Promise((r) => setTimeout(r, 1500));
      }
      say('Summarising every minute, then 3, 10, 30 minutes, 1 hour and 2 hours…');
      await summ.finish({ say, alive });
      if (!alive()) return;
      say('Writing the simple final summary…');
      await api(`sessions/${id}/finalize`, { method: 'POST' });
      clearAccount();
      progress.replaceChildren();
      await reload();
    } catch (e) {
      progress.replaceChildren(h('div', { class: `notice ${e.status === 402 ? 'bad' : ''}` }, icon('alert'), h('div', {}, `${e.message} Nothing was discarded. Press "Create final summary" to continue where it stopped. `,
        e.status === 402 ? h('a', { class: 'btn sm primary', href: '#/pricing' }, 'See plans') : null)));
      if (alive()) await reload().catch(() => {});
    } finally { finishing = false; levelsBox = null; }
  }

  async function switchLanguage(lang) {
    if (lang === session.summary_language) return;
    const minutesApprox = Math.max(1, Math.round(session.duration_seconds / 60));
    const name = label(SUMMARY_LANGUAGES, lang);
    const ok = await confirmDialog({
      title: `Write the summary in ${name}?`,
      message: `Every minute is summarised again in ${name}, which uses up to about ${Math.ceil(minutesApprox * 1.5) + 1} AI steps (free if you already created it in ${name} before). Your ${label(SUMMARY_LANGUAGES, session.summary_language)} summary is kept: switching back costs one step. Edits you made to the current document will be replaced.`,
      confirm: `Create ${name} summary`,
    });
    if (!ok) return;
    await api(`sessions/${id}`, { method: 'PATCH', json: { summary_language: lang } });
    session.summary_language = lang;
    await finish();
  }

  // ---- Parts of the page ----
  function header() {
    const done = session.status === 'completed' && session.document;
    const actions = h('div', { class: 'row tight' });
    if (done) {
      const doc = (t, f, i = 'file') => ({ label: t, icon: i, onclick: () => downloadDoc(id, f) });
      const log = (t, f, opts) => ({ label: t, icon: 'list', onclick: () => downloadLog(id, f, opts) });
      actions.append(
        menu({ label: 'Export', iconName: 'download', cls: 'btn primary', items: [{ heading: 'Final summary' }, doc('PDF document', 'pdf'), doc('Word document', 'docx'), doc('Markdown', 'md'), doc('Plain text', 'txt')] }),
        menu({ label: 'Export logs', iconName: 'list', items: [{ heading: 'Summaries and transcript' }, log('Text (.txt)', 'txt'), log('Markdown (.md)', 'md'), log('Spreadsheet (.csv)', 'csv'), log('Data (.json)', 'json'),
          { heading: 'Transcript only' }, log('Spreadsheet (.csv)', 'csv', { scope: 'transcript' }), log('Text (.txt)', 'txt', { scope: 'transcript' }),
          { heading: 'Summaries only' }, log('Spreadsheet (.csv)', 'csv', { scope: 'summaries' }), log('Data (.json)', 'json', { scope: 'summaries' })] }));
    } else {
      actions.append(h('button', { class: 'btn primary', onclick: busy(finish) }, icon('sparkles'), 'Create final summary'), h('a', { class: 'btn', href: `#/listen/${id}` }, icon('mic'), 'Resume listening'));
    }
    const waiting = pendingAudio;
    if (waiting) actions.append(h('button', { class: 'btn', onclick: busy(async () => { if (done) await api(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } }); await Q.retryFailed(id); await finish(); }) }, icon('refresh'), `Retry saved audio (${waiting})`));
    const lang = h('div', { class: 'seg', role: 'group', 'aria-label': 'Summary language' }, SUMMARY_LANGUAGES.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(session.summary_language === v), onclick: busy(() => switchLanguage(v)) }, icon('globe'), t)));
    const more = menu({ iconName: 'more', cls: 'btn', title: 'More actions', items: [
      ...(done ? [{ label: 'Edit the document', icon: 'edit', onclick: () => { editing = true; render(); } }, { label: 'Rewrite the final summary', icon: 'refresh', onclick: async () => { if (await confirmDialog({ title: 'Rewrite the final summary?', message: 'This uses one AI step. Your manual edits to the document will be replaced.', confirm: 'Rewrite' })) await finish(); } }, { hr: true }] : []),
      ...(session.segments.some((s) => s.has_audio) ? [{ label: 'Delete stored audio', icon: 'trash', onclick: async () => { if (await confirmDialog({ title: 'Delete the stored audio?', message: 'Summaries and logs are kept.', confirm: 'Delete audio', danger: true })) { await api(`sessions/${id}/audio`, { method: 'DELETE' }); await reload(); } } }] : []),
      { label: 'Delete session', icon: 'trash', danger: true, onclick: async () => { if (await confirmDialog({ title: 'Delete this session?', message: 'The session, its summaries and any stored audio will be deleted. This cannot be undone.', confirm: 'Delete', danger: true })) { await api(`sessions/${id}`, { method: 'DELETE' }); await Q.discard(id); go('#/'); } } },
    ] });
    head.replaceChildren(
      h('div', { class: 'phead' }, h('div', {}, h('h1', {}, session.title),
        h('div', { class: 'row tight', style: { marginTop: '10px' } }, chip(new Date(session.created_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }), '', 'calendar'),
          chip(label(CATEGORIES, session.category), '', catIcon(session.category)), chip(fmtDuration(session.duration_seconds || Math.max(0, ...session.segments.map((s) => (s.started_ms + (s.duration_ms || 0)) / 1000))), '', 'clock'),
          session.document?.speaker || session.speaker ? chip(session.document?.speaker || session.speaker, '', 'users') : null,
          done ? chip('Summary ready', 'ok', 'check') : chip('Not finished', 'warn'))),
        h('div', { class: 'row tight' }, lang, more)),
      h('div', { style: { marginTop: '14px' } }, actions));
  }

  function preview() {
    const holder = h('article', { class: 'doc' });
    const count = h('p', { class: 'small muted', role: 'status' });
    const search = h('input', { type: 'search', placeholder: 'Search within the summary', 'aria-label': 'Search within the summary' });
    const draw = () => {
      const query = search.value.trim();
      holder.replaceChildren(...session.document.sections.map((s) => h('section', { class: `sec-${s.id}${s.style === 'callout' && s.id !== 'simple' ? ' callout' : ''}` }, h('h2', {}, highlighted(s.heading, query)), blocks(s.text, query))));
      count.textContent = query ? `${holder.querySelectorAll('mark').length} match(es)` : '';
    };
    search.addEventListener('input', draw);
    draw();
    return h('div', {}, h('div', { class: 'doc', style: { marginBottom: '8px' } }, search, count), holder,
      h('div', { class: 'notice doc', style: { marginTop: '24px' } }, icon('info'), h('div', {}, 'AI can be wrong, and speech recognition can mishear names. Items marked [verify] or [hakiki] were not found in the speech: check them against the Transcript tab.')));
  }

  function timeline() {
    const holder = h('div', {}, h('p', { class: 'muted' }, 'Loading summaries…'));
    const draw = () => {
      const units = timelineData.units;
      const levels = [...new Set(units.map((u) => u.level))].sort((a, b) => a - b);
      if (!levels.length) return holder.replaceChildren(h('div', { class: 'card empty' }, h('p', {}, 'No summaries yet for this language.')));
      level ||= levels.includes(10) ? 10 : levels.includes(3) ? 3 : levels[0];
      const rows = units.filter((u) => u.level === level).sort((a, b) => a.idx - b.idx);
      holder.replaceChildren(
        h('p', { class: 'muted' }, 'Every summary is built from the smaller ones below it: 1 minute first, then 3, 10, 30 minutes, 1 hour and 2 hours.'),
        h('div', { class: 'lvlpick' }, levels.map((l) => h('button', { type: 'button', 'aria-pressed': String(l === level), onclick: () => { level = l; draw(); } }, `${LEVEL_NAMES[l]} (${units.filter((u) => u.level === l).length})`))),
        h('div', { class: 'card' }, rows.map((u) => h('div', { class: 'unit' }, h('time', {}, fmtRange(u.start_min, u.end_min)),
          h('div', {}, u.content.title ? h('h3', {}, u.content.title) : null, h('p', {}, u.content.summary),
            u.content.points?.length ? h('ul', {}, u.content.points.map((p) => h('li', {}, p))) : null,
            u.content.flags?.length ? h('p', { class: 'tiny', style: { marginTop: '6px' } }, h('span', { class: 'flag' }, `${session.summary_language === 'sw' ? 'hakiki' : 'verify'}: ${u.content.flags.join(', ')}`)) : null)))));
    };
    (timelineData ? Promise.resolve() : api(`sessions/${id}/summaries?final=1`).then((r) => { timelineData = r; })).then(draw).catch((e) => holder.replaceChildren(h('p', {}, e.message)));
    return holder;
  }

  function transcript() {
    const search = h('input', { type: 'search', placeholder: 'Search the transcript', 'aria-label': 'Search the transcript' });
    const list = h('div', { class: 'card' });
    const draw = () => {
      const q = search.value.trim();
      const rows = session.segments.filter((s) => s.transcript && (!q || s.transcript.toLowerCase().includes(q.toLowerCase())));
      list.replaceChildren(...(rows.length ? rows.map((s) => h('div', { class: 'tline' }, h('time', {}, clock(s.started_ms)), h('div', {}, highlighted(s.transcript, q)))) : [h('p', { class: 'muted' }, 'Nothing found.')]));
    };
    search.addEventListener('input', draw);
    draw();
    return h('div', {}, h('p', { class: 'muted' }, 'The speech exactly as recognised, used to check the summaries. It can contain mistakes.'), search, list);
  }

  function editor() {
    const speaker = h('input', { value: session.document.speaker, maxlength: '200' });
    const fields = session.document.sections.map((s) => ({ s, heading: h('input', { value: s.heading, maxlength: '200', 'aria-label': 'Heading' }), text: h('textarea', { value: s.text, rows: String(Math.min(18, s.text.split('\n').length + 3)), 'aria-label': s.heading }) }));
    return h('div', { class: 'doc' }, h('div', { class: 'notice info' }, icon('info'), h('div', {}, 'Formatting: start a line with "- " for a bullet, "1. " for a numbered item, "### " for a subheading. Empty a section to remove it. Delete [verify] tags after checking.')),
      h('label', {}, 'Speaker', speaker), fields.map((f) => h('div', { class: 'card sectionedit' }, f.heading, h('div', { style: { height: '8px' } }), f.text)),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: busy(async () => {
        const sections = fields.filter((f) => f.text.value.trim()).map((f) => ({ ...f.s, heading: f.heading.value, text: f.text.value }));
        await api(`sessions/${id}`, { method: 'PATCH', json: { speaker: speaker.value, document: { ...session.document, speaker: speaker.value, sections } } });
        editing = false;
        await reload();
        toast('Saved.');
      }) }, 'Save changes'), h('button', { class: 'btn', onclick: () => { editing = false; render(); } }, 'Cancel')));
  }

  let pendingAudio = 0;
  async function render() {
    pendingAudio = (await Q.items(id)).length;
    if (!ctx.alive()) return;
    header();
    const done = session.status === 'completed' && session.document;
    if (editing) return body.replaceChildren(editor());
    if (!done) {
      const n = session.segments.filter((s) => s.transcript).length;
      return body.replaceChildren(h('div', { class: 'card empty' }, icon('sparkles'), h('h3', {}, 'Ready to write your summary'),
        h('p', {}, n ? `${n} piece(s) of speech were recognised. Press "Create final summary": every minute is summarised first, then the bigger blocks, then one simple page.` : 'No speech was recognised yet. Resume listening, or press the button if you uploaded audio from this device.')),
      h('div', { class: 'tabs', role: 'tablist' }, h('button', { role: 'tab', 'aria-selected': 'true' }, icon('file'), 'Transcript')), transcript());
    }
    const tabs = [['summary', 'Summary', 'sparkles'], ['timeline', 'Timeline', 'layers'], ['transcript', 'Transcript', 'file']];
    const tabbar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, t, i]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; render(); } }, icon(i), t)));
    body.replaceChildren(tabbar, tab === 'summary' ? preview() : tab === 'timeline' ? timeline() : transcript());
  }
  await render();
  if (store.get('ln-finish') === id) { store.set('ln-finish', null); finish(); }
}
