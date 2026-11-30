import { h, icon, toast, store, busy, chip, menu, confirmDialog } from './ui.js';
import * as A from './api.js';
import * as Q from './queue.js';
import { getAccount, clearAccount } from './account.js';
import { authView } from './views/landing.js';
import { dashboard } from './views/dashboard.js';
import { newSession } from './views/new.js';
import { settingsView } from './views/settings.js';
import { pricingView } from './views/pricing.js';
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
  renderChrome(page);
  const root = h('div');
  view.replaceChildren(root);
  view.classList.toggle('wide', !A.user() && page !== 'pricing');
  window.scrollTo(0, 0);
  const ctx = {
    root, id,
    go: (hash) => (location.hash === hash ? route() : (location.hash = hash)),
    alive: () => mine === generation,
    onLeave: (fn) => { if (mine === generation) cleanup = fn; else fn(); },
    refreshChrome: () => renderChrome(page),
  };
  try {
    if (page === 'pricing') await pricingView(ctx);
    else if (!A.user()) await authView(ctx);
    else if (page === 'new') await newSession(ctx);
    else if (page === 'listen') await listenView(ctx);
    else if (page === 'notes') await notesView(ctx);
    else if (page === 'settings') await settingsView(ctx);
    else await dashboard(ctx);
  } catch (e) {
    if (ctx.alive()) root.append(h('div', { class: 'card' }, h('p', {}, e.message), h('button', { class: 'btn', onclick: route }, 'Try again')));
  }
}

const NAV = [['', 'Home', 'home'], ['new', 'New session', 'mic'], ['pricing', 'Plans', 'card'], ['settings', 'Settings', 'settings']];
function setTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  store.set('ln-theme', dark ? 'dark' : 'light');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0a0e1d' : '#4f46e5');
}
const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

async function signOutFlow() {
  if (activeRecording()) return toast('Stop the recording first.');
  const waiting = await Q.items();
  const ok = await confirmDialog({
    title: 'Sign out?',
    message: waiting.length ? `${waiting.length} audio piece(s) are still waiting on this device. They stay here and upload when you sign in again with the same account.` : 'You can sign in again at any time.',
    confirm: 'Sign out',
  });
  if (!ok) return;
  await A.signOut();
  clearAccount();
  location.hash = '#/';
  route();
}

function renderChrome(page) {
  const nav = document.getElementById('nav');
  const tabbar = document.getElementById('tabbar');
  const actions = document.getElementById('actions');
  const signedIn = Boolean(A.user());
  const items = signedIn ? NAV : [['pricing', 'Plans', 'card']];
  const link = (cls) => ([p, text, ic]) => h('a', { class: `${cls}${p === page || (p === '' && ['notes', 'listen'].includes(page)) ? ' on' : ''}`, href: `#/${p}` }, icon(ic), h('span', {}, text));
  nav.replaceChildren(...items.map(link('navlink')));
  tabbar.replaceChildren(...(signedIn ? items.map(link('')) : []));
  tabbar.hidden = !signedIn;

  const theme = h('button', { class: 'iconbtn', title: 'Light or dark mode', 'aria-label': 'Switch light or dark mode', onclick: () => { setTheme(!isDark()); themeIcon(); } });
  const themeIcon = () => theme.replaceChildren(icon(isDark() ? 'sun' : 'moon'));
  themeIcon();
  const parts = [theme];
  if (signedIn) {
    const email = A.user().email || '';
    const planChip = h('a', { class: 'chip brand', href: '#/pricing', title: 'Your plan' }, '…');
    getAccount().then((a) => { planChip.textContent = `${a.planName} plan`; planChip.className = `chip ${a.plan === 'free' ? '' : 'brand'}`; }).catch(() => planChip.remove());
    parts.unshift(planChip, menu({
      cls: 'avatar', iconName: null, label: (email[0] || '?').toUpperCase(), title: 'Account', items: [
        { heading: email }, { label: 'Settings and usage', icon: 'settings', href: '#/settings' }, { label: 'Plans and pricing', icon: 'card', href: '#/pricing' },
        { hr: true }, { label: 'Sign out', icon: 'logout', onclick: signOutFlow },
      ],
    }));
  } else parts.push(h('a', { class: 'btn primary sm', href: '#/' }, 'Sign in'));
  actions.replaceChildren(...parts);
}
function network() {
  const el = document.getElementById('net');
  el.textContent = navigator.onLine ? 'Online' : 'Offline';
  el.className = `net${navigator.onLine ? '' : ' bad'}`;
}

window.addEventListener('online', network);
window.addEventListener('offline', network);
window.addEventListener('hashchange', route);
window.addEventListener('ln-signed-out', () => { toast('Please sign in again. Saved audio is kept on this device.'); clearAccount(); if (!activeRecording()) route(); });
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
