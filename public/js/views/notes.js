import { h, toast, busy, clock, store } from '../ui.js';
import { api } from '../api.js';
import * as Q from '../queue.js';

export async function download(id, format) {
  const res = await api(`sessions/${id}/export?format=${format}`, { blob: true });
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || `notes.${format}`;
  const url = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function createAnalyzer(id, { onNotes, onStatus }) {
  let running = false, waitUntil = 0;
  return {
    async run() {
      if (running || Date.now() < waitUntil || !navigator.onLine) return;
      running = true;
      try {
        onStatus('checking for new speech…');
        const r = await api(`sessions/${id}/analyze`, { method: 'POST', json: { force: false } });
        if (r.processed) onNotes(r.notes);
        onStatus(r.processed ? 'notes updated' : r.remaining ? 'collecting more speech before the next update' : 'up to date');
      } catch (e) {
        waitUntil = Date.now() + (e.retryAfter || 30) * 1000;
        onStatus(`delayed: ${e.message}`);
      } finally { running = false; }
    },
  };
}

const flags = (f) => (f?.length ? h('span', { class: 'flag' }, ` verify: ${f.join(', ')}`) : null);

export function liveNotes(notes, onSource) {
  if (!notes?.topics?.length) return h('p', { class: 'muted' }, 'No notes yet.');
  return h('div', {}, notes.topics.map((t) => h('section', { class: 'card' },
    h('h3', {}, t.title), h('p', {}, t.central_idea, flags(t.flags)),
    h('ul', {}, t.points.map((p) => h('li', { class: p.importance === 'high' ? 'high' : '' }, p.text, flags(p.flags),
      p.confidence === 'low' ? h('span', { class: 'flag' }, ' low confidence') : null,
      p.history?.length ? h('details', { class: 'small muted' }, h('summary', {}, 'Earlier version'), p.history.map((x) => h('div', {}, x.text))) : null,
      onSource ? p.segments.map((n) => h('button', { class: 'chip', 'aria-label': `Show source ${n + 1}`, onclick: () => onSource(p.segments, n) }, `source ${n + 1}`)) : null))))));
}

function highlighted(text, query) {
  // Splits on [verify] tags and search matches. Output is always plain text nodes.
  const parts = String(text).split(/(\[verify[^\]]*\])/g);
  return parts.map((part) => {
    if (part.startsWith('[verify')) return h('span', { class: 'v' }, part);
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

function timelineView(timeline) {
  const labels = { '1m': '1-minute logs', '3m': '3-minute summaries', '10m': '10-minute summaries', '30m': '30-minute summaries', '60m': '1-hour summaries', '120m': '2-hour summary' };
  const levels = timeline.levels || {};
  const fmt = (ms) => {
    const n = Math.floor(ms / 1000);
    return `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n % 3600 / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  };
  return h('section', { class: 'timeline-wrap' },
    h('h2', {}, timeline.language === 'sw' ? 'Muhtasari kwa vipindi vya muda' : 'Summaries by time period'),
    ...Object.entries(labels).map(([key, label]) => {
      const rows = levels[key] || [];
      return h('details', { class: 'timeline-level' },
        h('summary', {}, `${timeline.language === 'sw' ? ({'1m':'Kumbukumbu za dakika 1','3m':'Muhtasari wa dakika 3','10m':'Muhtasari wa dakika 10','30m':'Muhtasari wa dakika 30','60m':'Muhtasari wa saa 1','120m':'Muhtasari wa saa 2'}[key]) : label} · ${rows.length}`),
        ...rows.map((r) => h('article', { class: 'timeline-item' },
          h('b', {}, `${fmt(r.start_ms)} – ${fmt(r.end_ms)}`), h('p', {}, r.summary))));
    }));
}

export async function notesView(ctx) {
  const { root, id, go } = ctx;
  let session = await api(`sessions/${id}`);
  if (!ctx.alive()) return;
  const body = h('div');
  const progress = h('div', { role: 'status' });
  let editing = false, finishing = false;
  root.append(h('h1', {}, session.title), progress, body);

  async function reload() {
    session = await api(`sessions/${id}`);
    if (ctx.alive()) render();
  }

  async function finish() {
    if (finishing) return;
    finishing = true;
    const say = (m) => ctx.alive() && progress.replaceChildren(h('div', { class: 'notice' }, m));
    try {
      const duration = Number(store.get(`ln-duration-${id}`));
      if (duration) await api(`sessions/${id}`, { method: 'PATCH', json: { duration_seconds: duration } });
      for (;;) {
        if (!ctx.alive()) return;
        const waiting = await Q.items(id);
        if (!waiting.length) break;
        const failed = waiting.filter((i) => i.failed);
        if (failed.length === waiting.length) {
          if (confirm(`${failed.length} audio piece(s) could not be processed: ${failed[0].failed}\nThey stay on this device. Finish the document WITHOUT them?`)) break;
          throw new Error('Not finished. Use "Retry saved audio" when ready.');
        }
        say(navigator.onLine ? `Processing saved audio: ${waiting.length} piece(s) left. ${Q.state.error}` : 'Offline. Your audio is saved here and will be processed when the connection returns.');
        Q.pump();
        await new Promise((r) => setTimeout(r, 1500));
      }
      for (;;) {
        if (!ctx.alive()) return;
        say('Understanding the remaining speech…');
        try {
          const r = await api(`sessions/${id}/analyze`, { method: 'POST', json: { force: true } });
          if (!r.remaining) break;
          if (r.busy) await new Promise((x) => setTimeout(x, 3000));
        } catch (e) {
          if (e.status !== 429 || e.retryAfter > 120) throw e;
          say(`The AI service asked us to wait ${e.retryAfter || 30} seconds…`);
          await new Promise((x) => setTimeout(x, (e.retryAfter || 30) * 1000));
        }
      }
      let finalResult;
      for (;;) {
        if (!ctx.alive()) return;
        try {
          finalResult = await api(`sessions/${id}/finalize`, { method: 'POST' });
          if (finalResult.complete) break;
          const p = finalResult.progress || {};
          say(`${finalResult.message || 'Creating summaries'} · ${p.percent || 0}% complete`);
        } catch (e) {
          if (e.status !== 429 || !e.retryAfter || e.retryAfter > 120) throw e;
          say(`The AI service asked us to wait ${e.retryAfter} seconds. Your progress is saved…`);
          await new Promise((r) => setTimeout(r, e.retryAfter * 1000));
        }
      }
      progress.replaceChildren();
      await reload();
    } catch (e) {
      say(`${e.message} Nothing was discarded. Press "Create final document" to try again.`);
      if (ctx.alive()) await reload().catch(() => {});
    } finally { finishing = false; }
  }

  function evidence() {
    const rows = new Map(session.segments.map((s) => [s.seq, h('div', { class: 'evidence' },
      h('b', { class: 'small' }, `Source ${s.seq + 1} · ${clock(s.started_ms)}`), h('p', {}, s.transcript || '(no speech recognised)'))]));
    const details = h('details', { class: 'card' }, h('summary', {}, 'Recognised speech (for checking only)'), [...rows.values()]);
    const show = (all, one) => {
      details.open = true;
      rows.forEach((el, n) => el.classList.toggle('hit', all.includes(n)));
      rows.get(one)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    return h('div', {}, h('h2', {}, 'Notes with sources'), liveNotes(session.notes, show), details);
  }

  function editor() {
    const speaker = h('input', { value: session.document.speaker, maxlength: '200' });
    const fields = session.document.sections.map((s) => ({ s, heading: h('input', { value: s.heading, maxlength: '200', 'aria-label': 'Heading' }), text: h('textarea', { value: s.text, rows: String(Math.min(18, s.text.split('\n').length + 3)), 'aria-label': s.heading }) }));
    return h('div', {}, h('p', { class: 'notice' }, 'Formatting: start a line with "- " for a bullet, "1. " for a numbered item, "### " for a subheading. Empty a section to remove it. Delete [verify] tags after checking.'),
      h('label', {}, 'Speaker', speaker), fields.map((f) => h('div', { class: 'card' }, f.heading, f.text)),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: busy(async () => {
        const sections = fields.filter((f) => f.text.value.trim()).map((f) => ({ ...f.s, heading: f.heading.value, text: f.text.value }));
        await api(`sessions/${id}`, { method: 'PATCH', json: { speaker: speaker.value, document: { ...session.document, speaker: speaker.value, sections } } });
        editing = false;
        await reload();
        toast('Saved.');
      }) }, 'Save changes'), h('button', { class: 'btn', onclick: () => { editing = false; render(); } }, 'Cancel')));
  }

  function preview() {
    const holder = h('article', { class: 'card' });
    const count = h('p', { class: 'small muted', role: 'status' });
    const search = h('input', { type: 'search', placeholder: 'Search within notes', 'aria-label': 'Search within notes' });
    const draw = () => {
      const query = search.value.trim();
      holder.replaceChildren(h('h1', {}, session.title),
        h('p', { class: 'muted small' }, `${new Date(session.created_at).toLocaleDateString()} · ${session.category}${session.document.speaker ? ` · ${session.document.speaker}` : ''}`),
        ...session.document.sections.map((s) => h('section', { class: s.style === 'callout' ? 'callout' : '' }, h('h2', {}, highlighted(s.heading, query)), blocks(s.text, query))),
        ...(session.document.timeline?.levels ? [timelineView(session.document.timeline)] : []));
      const found = holder.querySelectorAll('mark').length;
      count.textContent = query ? `${found} match(es) in the document` : '';
    };
    search.addEventListener('input', draw);
    draw();
    return h('div', {}, search, count, holder);
  }

  async function render() {
    const waiting = await Q.items(id);
    if (!ctx.alive()) return;
    root.querySelector('h1').textContent = session.title;
    const done = session.status === 'completed' && session.document;
    const actions = h('div', { class: 'row' });
    if (done) {
      actions.append(...[['pdf', 'Export PDF'], ['docx', 'Export Word'], ['md', 'Markdown'], ['txt', 'TXT'], ['transcript', 'Export transcript']].map(([f, t]) => h('button', { class: `btn${f === 'pdf' || f === 'docx' ? ' primary' : ''}`, onclick: busy(() => download(id, f)) }, t)),
        h('button', { class: 'btn', onclick: () => { editing = true; render(); } }, 'Edit'),
        h('button', { class: 'btn', onclick: busy(async () => { if (confirm('Regenerate the document from the session notes? Your manual edits will be replaced.')) { await api(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording', clear_document: true } }); await reload(); await finish(); } }) }, 'Regenerate summary'));
    } else {
      actions.append(h('button', { class: 'btn primary', onclick: busy(finish) }, 'Create final document'), h('button', { class: 'btn', onclick: busy(() => download(id, 'transcript')) }, 'Export transcript'), h('a', { class: 'btn', href: `#/listen/${id}` }, 'Resume listening'));
    }
    if (waiting.length) actions.append(h('button', { class: 'btn', onclick: busy(async () => {
      if (done) await api(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } });
      await Q.retryFailed(id);
      await finish();
    }) }, `Retry saved audio (${waiting.length})`));
    const manage = h('div', { class: 'row' },
      session.segments.some((s) => s.has_audio) ? h('button', { class: 'btn', onclick: busy(async () => { if (confirm('Delete the stored audio? Notes are kept.')) { await api(`sessions/${id}/audio`, { method: 'DELETE' }); await reload(); } }) }, 'Delete stored audio') : null,
      h('button', { class: 'btn danger', onclick: busy(async () => { if (confirm('Delete this session, its notes and audio? This cannot be undone.')) { await api(`sessions/${id}`, { method: 'DELETE' }); await Q.discard(id); go('#/'); } }) }, 'Delete session'));
    body.replaceChildren(...(editing ? [editor()] : [actions,
      done ? h('p', { class: 'notice' }, 'AI can be wrong, and speech recognition can mishear names. Check important facts against the sources below. Items marked [verify] need attention.') : null,
      done ? preview() : null, evidence(), h('h2', {}, 'Manage'), manage].filter(Boolean)));
  }
  await render();
  if (store.get('ln-finish') === id) { store.set('ln-finish', null); finish(); }
}
