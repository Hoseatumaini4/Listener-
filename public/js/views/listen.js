import { h, icon, toast, busy, clock, store, chip, bar, levelRows, fmtRange, setBar } from '../ui.js';
import { api } from '../api.js';
import * as Q from '../queue.js';
import { createRecorder, supported } from '../recorder.js';
import { createSummarizer } from '../summarizer.js';
import { getAccount, minutesLeft } from '../account.js';
import { CATEGORIES, label, catIcon } from '../options.js';

let active = null;
export const activeRecording = () => active;
const MAX_MS = 7_200_000; // 2 hours

export async function listenView(ctx) {
  const { root, id, go } = ctx;
  const session = await api(`sessions/${id}`);
  if (!ctx.alive()) return;
  if (!supported()) throw new Error('This browser cannot record audio. Use a current Safari, Chrome, Edge or Firefox over https.');
  const account = await getAccount(true).catch(() => null);

  const queued = await Q.items(id);
  const serverNext = session.segments.reduce((m, s) => Math.max(m, s.seq + 1), 0);
  let seq = Math.max(serverNext, Number(store.get(`ln-seq-${id}`)) || 0, ...queued.map((i) => i.seq + 1));
  const baseMs = Math.max(session.duration_seconds * 1000, ...session.segments.map((s) => s.started_ms + s.duration_ms), ...queued.map((i) => i.startedMs + i.durationMs));

  const dot = h('span', { class: 'dot' });
  const stateText = h('span', {}, 'Ready');
  const timer = h('div', { class: 'timer' }, clock(baseMs));
  const canvas = h('canvas', { width: '600', height: '70', 'aria-label': 'Sound level' });
  const status = h('div', { class: 'statusrows', role: 'status' });
  const failedBox = h('div');
  const pyramid = h('div');
  const feed = h('div', { class: 'feed' });
  const minutes = new Map();
  let warned = false;

  const recorder = createRecorder({
    baseMs,
    onChunk: async (c) => {
      const n = seq++;
      store.set(`ln-seq-${id}`, String(seq));
      await Q.enqueue({ sessionId: id, seq: n, ...c });
    },
    onState: (s) => {
      dot.className = `dot${s === 'recording' ? ' on' : ''}`;
      stateText.textContent = { recording: 'Recording', paused: 'Paused', stopped: 'Stopped', interrupted: 'Interrupted' }[s] || s;
      go$.hidden = s === 'recording';
      go$.replaceChildren(icon(s === 'paused' || s === 'interrupted' ? 'play' : 'mic'));
      go$.setAttribute('aria-label', s === 'paused' || s === 'interrupted' ? 'Resume recording' : 'Start recording');
      pause$.hidden = s !== 'recording';
    },
    onError: toast,
  });
  async function begin() {
    try { await recorder.start(); active = id; }
    catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Microphone permission was refused. Allow it in browser settings.' : `Could not start the microphone: ${e.message}`); }
  }
  const go$ = h('button', { class: 'rbtn go', 'aria-label': 'Start recording', onclick: busy(async () => {
    if (session.status === 'completed') { await api(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } }); session.status = 'recording'; }
    await begin();
  }) }, icon('mic'));
  const pause$ = h('button', { class: 'rbtn', hidden: true, 'aria-label': 'Pause', onclick: () => recorder.pause() }, icon('pause'));
  const stop$ = h('button', { class: 'rbtn stop', 'aria-label': 'Stop and finish', onclick: busy(async () => {
    await recorder.stop();
    active = null;
    store.set(`ln-duration-${id}`, String(Math.round(recorder.elapsed() / 1000)));
    store.set('ln-finish', id);
    go(`#/notes/${id}`);
  }) }, icon('stop'));

  // ---- Live minute log: each finished minute is summarised while you record ----
  function drawFeed() {
    const list = [...minutes.values()].sort((a, b) => b.start_min - a.start_min);
    feed.replaceChildren(...(list.length ? list.map((u) => h('article', { class: 'mini' }, h('time', {}, fmtRange(u.start_min, u.end_min)),
      h('p', {}, u.content.summary), u.content.points?.length ? h('ul', {}, u.content.points.map((p) => h('li', {}, p))) : null))
      : [h('div', { class: 'pending-mini' }, 'The "Right now" draft appears within seconds. Each finished minute then gets its own summary. Keep this screen open.')]));
  }
  async function loadFeed() {
    const from = Math.max(0, ...[...minutes.keys()]);
    const r = await api(`sessions/${id}/summaries?levels=1&from=${from}`);
    r.units.forEach((u) => minutes.set(u.idx, u));
    drawFeed();
  }
  const summ = createSummarizer(id, {
    onProgress: (r) => {
      pyramid.replaceChildren(levelRows(r.levels));
      if ((r.levels[1]?.done || 0) > minutes.size) loadFeed().catch(() => {});
      aiText = r.levels[1] ? `${r.levels[1].done} minute${r.levels[1].done === 1 ? '' : 's'} summarised` : 'waiting for the first full minute';
      refresh();
    },
    onError: (e) => { aiText = e.status === 402 ? 'paused: AI allowance used up' : `delayed: ${e.message}`; refresh(); },
  });
  // "Right now": a quick draft of the last ~90 seconds, refreshed every few seconds.
  const nowBox = h('div', { class: 'nowcard', hidden: true });
  const live = (() => {
    let busyNow = false, known = -1, wait = 0;
    return {
      async poll() {
        if (busyNow || Date.now() < wait || !navigator.onLine || recorder.status() !== 'recording') return;
        busyNow = true;
        try {
          const r = await api(`sessions/${id}/live${known >= 0 ? `?n=${known}` : ''}`);
          known = r.n ?? known;
          if (r.unchanged || !r.summary) return;
          nowBox.hidden = false;
          nowBox.replaceChildren(h('div', { class: 'row tight' }, h('span', { class: 'livedot' }), h('b', {}, 'Right now'), h('small', { class: 'muted' }, 'quick draft, updated as you speak')),
            h('p', {}, r.summary), r.points?.length ? h('ul', {}, r.points.map((p) => h('li', {}, p))) : null);
        } catch (e) { wait = Date.now() + (e.status === 402 ? 300 : e.retryAfter || 20) * 1000; }
        finally { busyNow = false; }
      },
    };
  })();
  let aiText = 'waiting for the first full minute';
  let debounce;
  const soon = () => { clearTimeout(debounce); debounce = setTimeout(() => { summ.tick(); live.poll(); }, 1500); };

  root.append(
    h('div', { class: 'row spread', style: { marginBottom: '14px' } }, h('div', {}, h('h1', {}, session.title),
      h('div', { class: 'row tight', style: { marginTop: '8px' } }, chip(label(CATEGORIES, session.category), '', catIcon(session.category)), chip(session.summary_language === 'sw' ? 'Summary in Kiswahili' : 'Summary in English', 'accent', 'globe')))),
    h('div', { class: 'recorder' }, h('div', { class: 'rec-state', role: 'status' }, dot, stateText), timer, h('div', { class: 'timer-sub' }, 'up to 2 hours per session'), canvas,
      h('div', { class: 'rec-controls' }, pause$, go$, stop$)),
    h('div', { class: 'notice' }, icon('info'), h('div', {}, 'Keep this screen open and unlocked. Phones can stop the microphone when you switch apps, lock the screen or take a call.')),
    failedBox,
    h('div', { class: 'livegrid' },
      h('div', {}, nowBox, h('h2', { style: { marginTop: '8px' } }, 'Live minute log'), feed),
      h('aside', { class: 'sidepanel' }, h('div', { class: 'card' }, h('h3', {}, 'Status'), status),
        h('div', { class: 'card' }, h('h3', {}, 'Summary pyramid'), h('p', { class: 'tiny muted' }, 'Bigger summaries are written from the smaller ones as time passes.'), pyramid))));
  pyramid.append(levelRows({}));
  drawFeed();
  api(`sessions/${id}/summaries?levels=1`).then((r) => { r.units.forEach((u) => minutes.set(u.idx, u)); drawFeed(); pyramid.replaceChildren(levelRows(r.levels)); }).catch(() => {});

  async function refresh() {
    const list = await Q.items(id);
    const failed = list.filter((i) => i.failed);
    const row = (k, v) => h('div', {}, h('span', { class: 'muted' }, k), h('b', {}, v));
    status.replaceChildren(
      row('Connection', navigator.onLine ? 'Online' : 'Offline: saving here'),
      row('Upload', list.length - failed.length ? `${list.length - failed.length} waiting${Q.state.error ? `: ${Q.state.error}` : ''}` : 'Up to date'),
      row('Summary', aiText),
      account ? row('Minutes left', `${Math.max(0, minutesLeft(account) - Math.round(recorder.elapsed() / 60000))} min`) : '',
      Q.persistent ? '' : h('div', { class: 'notice' }, 'This browser cannot save audio to disk (private mode or full storage). Do not close this page until uploads finish.'));
    failedBox.replaceChildren(...(failed.length ? [h('div', { class: 'notice bad' }, icon('alert'), h('div', {}, `${failed.length} piece(s) were not accepted but are kept on this device: ${failed[0].failed} `,
      h('button', { class: 'btn sm', onclick: () => Q.retryFailed(id) }, 'Retry'), ' ', failed[0].failed.includes('allowance') || failed[0].failed.includes('plan') ? h('a', { class: 'btn sm primary', href: '#/pricing' }, 'See plans') : null))] : []));
  }
  const onQueue = (e) => { refresh(); if (e.detail?.sessionId === id && e.detail.uploaded !== undefined) soon(); };
  Q.events.addEventListener('change', onQueue);
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);

  const draw = canvas.getContext('2d');
  let frame, ticks = 0;
  const barColor = () => (document.documentElement.getAttribute('data-theme') === 'dark' ? '#a5b4fc' : '#c7d2fe');
  function animate() {
    const elapsed = recorder.elapsed();
    timer.textContent = clock(elapsed);
    if (recorder.status() === 'recording') {
      if (elapsed >= MAX_MS) { toast('You reached the 2-hour limit. Finishing your session.'); stop$.click(); }
      else if (elapsed >= MAX_MS - 600_000 && !warned) { warned = true; toast('10 minutes left in this session (2-hour limit).'); }
    }
    draw.clearRect(0, 0, 600, 70);
    draw.fillStyle = barColor();
    const analyser = recorder.status() === 'recording' ? recorder.analyser() : null;
    const data = new Uint8Array(analyser?.fftSize || 512).fill(128);
    analyser?.getByteTimeDomainData(data);
    for (let i = 0; i < 60; i++) {
      let peak = 0;
      for (let j = 0; j < 8; j++) peak = Math.max(peak, Math.abs(data[i * 8 + j] - 128));
      const height = Math.max(4, Math.min(68, (peak / 128) * 170));
      draw.beginPath();
      draw.roundRect(i * 10 + 2, (70 - height) / 2, 5, height, 3);
      draw.fill();
    }
    frame = requestAnimationFrame(animate);
  }
  animate();
  const heartbeat = setInterval(() => {
    if (recorder.status() !== 'recording') return;
    // Save progress so an interrupted session can be resumed.
    if (++ticks % 2 === 0) api(`sessions/${id}`, { method: 'PATCH', json: { duration_seconds: Math.round(recorder.elapsed() / 1000) } }).catch(() => {});
    summ.tick();
  }, 15_000);
  const liveTimer = setInterval(() => recorder.status() === 'recording' && live.poll(), 12_000);

  ctx.onLeave(() => {
    Q.events.removeEventListener('change', onQueue);
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
    cancelAnimationFrame(frame);
    clearInterval(heartbeat);
    clearInterval(liveTimer);
    clearTimeout(debounce);
    if (recorder.status() !== 'stopped') recorder.stop();
    active = null;
  });
  refresh();
  Q.pump();
  if (store.get('ln-autostart') === id) {
    store.set('ln-autostart', null);
    await begin().catch((e) => toast(e.message));
  }
}
