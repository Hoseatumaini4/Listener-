import { h, toast, busy, clock, store } from '../ui.js';
import { api } from '../api.js';
import * as Q from '../queue.js';
import { createRecorder, supported } from '../recorder.js';
import { liveNotes, createAnalyzer } from './notes.js';

let active = null;
export const activeRecording = () => active;

export async function listenView(ctx) {
  const { root, id, go } = ctx;
  const session = await api(`sessions/${id}`);
  if (!ctx.alive()) return;
  if (!supported()) throw new Error('This browser cannot record audio. Use a current Safari, Chrome, Edge or Firefox over https.');

  const queued = await Q.items(id);
  const serverNext = session.segments.reduce((m, s) => Math.max(m, s.seq + 1), 0);
  let seq = Math.max(serverNext, Number(store.get(`ln-seq-${id}`)) || 0, ...queued.map((i) => i.seq + 1));
  const baseMs = Math.max(session.duration_seconds * 1000, ...session.segments.map((s) => s.started_ms + s.duration_ms), ...queued.map((i) => i.startedMs + i.durationMs));

  const dot = h('span', { class: 'dot' });
  const stateText = h('span', {}, 'Ready');
  const timer = h('div', { class: 'timer' }, clock(baseMs));
  const canvas = h('canvas', { width: '600', height: '70', 'aria-label': 'Sound level' });
  const status = h('div', { class: 'card small', role: 'status' });
  const failedBox = h('div');
  const notes = h('div');
  let analysis = '';

  const recorder = createRecorder({
    baseMs,
    onChunk: async (c) => {
      const n = seq++;
      store.set(`ln-seq-${id}`, String(seq));
      await Q.enqueue({ sessionId: id, seq: n, ...c });
    },
    onState: (s) => {
      dot.className = `dot${s === 'recording' ? ' on' : ''}`;
      stateText.textContent = { recording: 'Recording', paused: 'Paused', stopped: 'Stopped', interrupted: 'Recording interrupted' }[s] || s;
      startButton.hidden = s === 'recording';
      startButton.textContent = s === 'paused' || s === 'interrupted' ? 'Resume' : 'Start';
      pauseButton.hidden = s !== 'recording';
    },
    onError: toast,
  });
  async function begin() {
    try { await recorder.start(); active = id; }
    catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Microphone permission was refused. Allow it in browser settings.' : `Could not start the microphone: ${e.message}`); }
  }
  const startButton = h('button', { class: 'btn primary', onclick: busy(async () => {
    if (session.status === 'completed') { await api(`sessions/${id}`, { method: 'PATCH', json: { status: 'recording' } }); session.status = 'recording'; }
    await begin();
  }) }, 'Start');
  const pauseButton = h('button', { class: 'btn', hidden: true, onclick: () => recorder.pause() }, 'Pause');
  const stopButton = h('button', { class: 'btn danger', onclick: busy(async () => {
    await recorder.stop();
    active = null;
    store.set(`ln-duration-${id}`, String(Math.round(recorder.elapsed() / 1000)));
    store.set('ln-finish', id);
    go(`#/notes/${id}`);
  }) }, 'Stop session');

  root.append(h('h1', {}, session.title),
    h('div', { class: 'recorder' }, h('div', { role: 'status' }, dot, stateText), timer, canvas, h('div', { class: 'row' }, startButton, pauseButton, stopButton)),
    h('div', { class: 'notice' }, 'Maximum session length: 2 hours. Keep this screen open and unlocked. Phones can stop the microphone when you switch apps, lock the screen or take a call.'),
    status, failedBox, h('h2', {}, 'Live notes'), notes);

  const renderNotes = (n) => notes.replaceChildren(liveNotes(n));
  renderNotes(session.notes);
  const analyzer = createAnalyzer(id, { onNotes: renderNotes, onStatus: (s) => { analysis = s; refresh(); } });

  async function refresh() {
    const list = await Q.items(id);
    const failed = list.filter((i) => i.failed);
    status.replaceChildren(
      h('div', {}, `Connection: ${navigator.onLine ? 'online' : 'offline (audio is being saved on this device)'}`),
      h('div', {}, `Upload: ${list.length - failed.length ? `${list.length - failed.length} piece(s) waiting${Q.state.error ? `. ${Q.state.error}` : ''}` : 'up to date'}`),
      h('div', {}, `AI notes: ${analysis || 'the first notes usually appear after about 2 minutes'}`),
      Q.persistent ? '' : h('div', { class: 'notice' }, 'This browser cannot save audio to disk (private mode or full storage). Do not close this page until uploads finish.'));
    failedBox.replaceChildren(...(failed.length ? [h('div', { class: 'notice' }, `${failed.length} piece(s) were rejected but are kept: ${failed[0].failed} `,
      h('button', { class: 'btn', onclick: () => Q.retryFailed(id) }, 'Retry'))] : []));
  }
  const onQueue = (e) => { refresh(); if (e.detail?.sessionId === id && e.detail.uploaded !== undefined) analyzer.run(); };
  Q.events.addEventListener('change', onQueue);
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);

  const draw = canvas.getContext('2d');
  let frame, ticks = 0;
  let maxDurationHandled = false;
  function animate() {
    if (!maxDurationHandled && recorder.status() === 'recording' && recorder.elapsed() >= 7_200_000) {
      maxDurationHandled = true;
      recorder.stop().then(() => {
        active = null;
        store.set(`ln-duration-${id}`, '7200');
        toast('The 2-hour session limit has been reached. Your recording is saved; preparing your notes.');
        store.set('ln-finish', id);
        go(`#/notes/${id}`);
      }).catch((e) => toast(e.message));
    }
    timer.textContent = clock(recorder.elapsed());
    draw.clearRect(0, 0, 600, 70);
    draw.fillStyle = '#7aa5ff';
    const analyser = recorder.status() === 'recording' ? recorder.analyser() : null;
    const data = new Uint8Array(analyser?.fftSize || 512).fill(128);
    analyser?.getByteTimeDomainData(data);
    for (let i = 0; i < 60; i++) {
      let peak = 0;
      for (let j = 0; j < 8; j++) peak = Math.max(peak, Math.abs(data[i * 8 + j] - 128));
      const height = Math.max(3, Math.min(68, (peak / 128) * 160));
      draw.fillRect(i * 10 + 2, (70 - height) / 2, 5, height);
    }
    frame = requestAnimationFrame(animate);
  }
  animate();
  const heartbeat = setInterval(() => {
    if (recorder.status() !== 'recording') return;
    // Save progress so an interrupted session can be resumed.
    if (++ticks % 2 === 0) api(`sessions/${id}`, { method: 'PATCH', json: { duration_seconds: Math.round(recorder.elapsed() / 1000) } }).catch(() => {});
    analyzer.run();
  }, 30_000);

  ctx.onLeave(() => {
    Q.events.removeEventListener('change', onQueue);
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
    cancelAnimationFrame(frame);
    clearInterval(heartbeat);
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
