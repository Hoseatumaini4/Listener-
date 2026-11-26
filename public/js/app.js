import { h, toast, store, busy } from './ui.js';
import * as A from './api.js';
import * as Q from './queue.js';
import { dashboard, newSession, settings, authView } from './views/home.js';
import { listenView, activeRecording } from './views/listen.js';
import { notesView } from './views/notes.js';

const view = document.getElementById('view');
let cleanup = null;
let generation = 0;
let shown = null;

async function route() {
  const recording = activeRecording();
  if (recording && location.hash !== `#/listen/${recording}`) {
    toast('Stop the recording before leaving this screen.');
    location.hash = `#/listen/${recording}`;
    return;
  }
  // Returning to the live recording screen must not rebuild it: that would stop the microphone.
  if (recording && shown === location.hash) return;
  shown = location.hash;
  const mine = ++generation;
  cleanup?.();
  cleanup = null;
  const [, page = '', id] = location.hash.split('/');
  renderNav();
  const root = h('div');
  view.replaceChildren(root);
  const ctx = {
    root, id,
    go: (hash) => (location.hash === hash ? route() : (location.hash = hash)),
    alive: () => mine === generation,
    onLeave: (fn) => { if (mine === generation) cleanup = fn; else fn(); },
  };
  try {
    if (!A.user()) await authView(ctx);
    else if (page === 'new') await newSession(ctx);
    else if (page === 'listen') await listenView(ctx);
    else if (page === 'notes') await notesView(ctx);
    else if (page === 'settings') await settings(ctx);
    else await dashboard(ctx);
  } catch (e) {
    if (ctx.alive()) root.append(h('div', { class: 'card' }, h('p', {}, e.message), h('button', { class: 'btn', onclick: route }, 'Try again')));
  }
}
function renderNav() {
  const nav = document.getElementById('nav');
  nav.replaceChildren(...(A.user() ? [
    h('a', { href: '#/' }, 'Sessions'), h('a', { href: '#/settings' }, 'Settings'),
    h('button', { onclick: busy(async () => {
      if (activeRecording()) return toast('Stop the recording first.');
      const waiting = await Q.items();
      if (waiting.length && !confirm(`${waiting.length} audio piece(s) are still waiting on this device. They stay here and upload when you sign in again with the same account. Sign out?`)) return;
      await A.signOut();
      route();
    }) }, 'Sign out'),
  ] : []));
}
function network() {
  const el = document.getElementById('net');
  el.textContent = navigator.onLine ? 'Online' : 'Offline';
  el.className = `pill${navigator.onLine ? '' : ' bad'}`;
}

window.addEventListener('online', network);
window.addEventListener('offline', network);
window.addEventListener('hashchange', route);
window.addEventListener('ln-signed-out', () => { toast('Please sign in again. Saved audio is kept on this device.'); if (!activeRecording()) route(); });
window.addEventListener('beforeunload', (e) => { if (activeRecording() || !Q.persistent) { e.preventDefault(); e.returnValue = ''; } });
network();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.lnInstall = e; });
try {
  const config = await A.loadConfig();
  if (config.missing?.length) {
    view.replaceChildren(h('div', { class: 'card' }, h('h1', {}, 'Setup is not finished'),
      h('p', {}, 'Add these environment variables, then redeploy (or restart):'), h('ul', {}, config.missing.map((m) => h('li', {}, m))), h('p', { class: 'muted' }, 'See SETUP.md.')));
  } else {
    await A.adoptEmailLink();
    await route();
    Q.pump();
  }
} catch (e) {
  view.replaceChildren(h('div', { class: 'card' }, e.message));
}
store.set('ln-opened', '1');
