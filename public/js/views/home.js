import { h, toast, busy, store } from '../ui.js';
import { api, signIn, signUp } from '../api.js';
import * as Q from '../queue.js';
import { CATEGORIES, LANGUAGES, label } from '../options.js';
import { download } from './notes.js';

const select = (options, value, props = {}) => {
  const el = h('select', props, options.map(([v, t]) => h('option', { value: v }, t)));
  el.value = value;
  return el;
};
const field = (name, control) => h('label', {}, name, control);

export async function authView({ root, go }) {
  const email = h('input', { type: 'email', autocomplete: 'email', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, minlength: '8' });
  const create = h('button', { type: 'button', class: 'btn', onclick: busy(async () => {
    if (!email.reportValidity() || !password.reportValidity()) return;
    if (await signUp(email.value, password.value)) go('#/');
    else toast('Check your email to confirm the account, then sign in.');
  }) }, 'Create account');
  root.append(h('h1', {}, 'Listen deeply. Keep what matters.'),
    h('p', { class: 'muted' }, 'Give the speaker your full attention. ListenNote AI writes organised notes.'),
    h('form', { class: 'card', onsubmit: busy(async () => { await signIn(email.value, password.value); go('#/'); }) },
      field('Email', email), field('Password (8 characters or more)', password),
      h('p', { class: 'row' }, h('button', { class: 'btn primary' }, 'Sign in'), create)));
}

export async function dashboard(ctx) {
  const { root, go } = ctx;
  const stats = h('div', { class: 'grid' });
  const results = h('div', {}, h('p', { class: 'muted' }, 'Loading sessions…'));
  const q = h('input', { type: 'search', placeholder: 'Search titles and notes', 'aria-label': 'Search sessions' });
  const cat = select([['', 'All categories'], ...CATEGORIES], '', { 'aria-label': 'Category' });
  const sort = select([['newest', 'Newest first'], ['oldest', 'Oldest first']], 'newest', { 'aria-label': 'Sort by date' });
  const more = h('button', { class: 'btn', hidden: true, onclick: busy(() => load(true)) }, 'Show more');
  const waiting = h('div');
  let offset = 0, request = 0;

  root.append(h('h1', {}, 'Welcome back'), h('p', { class: 'muted' }, 'Listen with full attention. Your notes will be organised for you.'),
    h('button', { class: 'btn primary big', onclick: () => go('#/new') }, 'START LISTENING'), waiting,
    h('h2', {}, 'Your activity'), stats, h('h2', {}, 'Recent sessions'), h('div', { class: 'filters' }, q, cat, sort), results, more);

  function item(s) {
    const act = (name, fn, cls = '') => h('button', { class: `btn ${cls}`, onclick: busy(fn) }, name);
    return h('article', { class: 'card item' },
      h('h3', {}, h('a', { href: `#/notes/${s.id}` }, s.title)),
      h('p', { class: 'muted small' }, `${new Date(s.created_at).toLocaleString()} · ${label(CATEGORIES, s.category)} · ${Math.round(s.duration_seconds / 60)} min `,
        h('span', { class: `pill${s.status === 'completed' ? '' : ' warn'}` }, s.status === 'completed' ? 'Document ready' : 'Unfinished')),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: `#/notes/${s.id}` }, 'Open'),
        s.status === 'completed' ? ['pdf', 'docx'].map((f) => act(f === 'pdf' ? 'PDF' : 'Word', () => download(s.id, f))) : h('a', { class: 'btn', href: `#/listen/${s.id}` }, 'Resume listening'),
        act('Rename', async () => {
          const title = prompt('New title', s.title)?.trim();
          if (title) { await api(`sessions/${s.id}`, { method: 'PATCH', json: { title } }); await load(); }
        }),
        act('Change category', async () => {
          const names = CATEGORIES.map(([, t]) => t);
          const answer = prompt(`Category (${names.join(', ')})`, label(CATEGORIES, s.category));
          if (answer === null) return;
          const found = CATEGORIES.find(([v, t]) => [v, t.toLowerCase()].includes(answer.trim().toLowerCase()));
          if (!found) return toast('That category was not recognised.');
          await api(`sessions/${s.id}`, { method: 'PATCH', json: { category: found[0] } });
          await load();
        }),
        act('Delete', async () => {
          if (!confirm(`Delete "${s.title}" with its notes and stored audio? This cannot be undone.`)) return;
          await api(`sessions/${s.id}`, { method: 'DELETE' });
          await Q.discard(s.id);
          await load();
          await loadStats();
        }, 'danger')));
  }
  async function load(append = false) {
    const mine = ++request;
    offset = append ? offset + 100 : 0;
    const rows = await api(`sessions?${new URLSearchParams({ q: q.value, category: cat.value, sort: sort.value, offset })}`);
    if (mine !== request) return;
    if (!append) results.replaceChildren();
    results.append(...rows.map(item));
    if (!results.children.length) results.append(h('p', { class: 'muted' }, q.value || cat.value ? 'No sessions match.' : 'No sessions yet.'));
    more.hidden = rows.length < 100;
  }
  async function loadStats() {
    const s = await api('stats');
    const box = (value, name) => h('div', { class: 'card stat' }, h('b', {}, String(value)), name);
    stats.replaceChildren(box((s.listeningSeconds / 3600).toFixed(1), 'Total listening hours'), box(s.documents, 'Documents generated'), box(s.sessions, 'Sessions'),
      box(`${Math.round(s.today.audioSeconds / 60)} min`, `Processed in 24 h (limit ${s.today.limits.dailyAudioMinutes})`));
  }
  async function showWaiting() {
    const list = await Q.items();
    waiting.replaceChildren(...(list.length ? [h('div', { class: 'notice' }, `${list.length} audio piece(s) saved on this device are waiting to be processed. `,
      [...new Set(list.map((i) => i.sessionId))].map((id, n) => h('a', { href: `#/notes/${id}` }, `Open session ${n + 1}  `)))] : []));
  }
  let debounce;
  q.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => load().catch((e) => toast(e.message)), 350); });
  for (const el of [cat, sort]) el.addEventListener('change', () => load().catch((e) => toast(e.message)));
  Q.events.addEventListener('change', showWaiting);
  ctx.onLeave(() => { Q.events.removeEventListener('change', showWaiting); clearTimeout(debounce); });
  showWaiting();
  await Promise.all([load(), loadStats()]);
}

export async function newSession({ root, go }) {
  const prefs = await api('preferences');
  const title = h('input', { required: true, maxlength: '200', value: `Session ${new Date().toLocaleDateString()}` });
  const cat = select(CATEGORIES, 'lecture');
  const lang = select(LANGUAGES, prefs.default_language);
  const outputLang = select([['en', 'English'], ['sw', 'Kiswahili']], 'en');
  const speaker = h('input', { maxlength: '200', placeholder: 'Optional' });
  const consent = h('input', { type: 'checkbox', required: true });
  root.append(h('h1', {}, 'New listening session'), h('p', { class: 'muted' }, 'Record up to 2 hours. Choose the language you speak and the language you want your final notes in.'),
    h('form', { class: 'card', onsubmit: busy(async () => {
      // Ask for the microphone first, so a refusal does not leave an empty session.
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
      catch { throw new Error('Microphone access is needed. Allow it in your browser settings, and use an https:// address.'); }
      const s = await api('sessions', { method: 'POST', json: { title: title.value, category: cat.value, language: lang.value, output_language: outputLang.value, speaker: speaker.value } });
      store.set(`ln-autostart`, s.id);
      go(`#/listen/${s.id}`);
    }) },
      field('Session title', title), field('Category', cat), field('Language spoken (for transcription)', lang), field('Summary language', outputLang), field('Speaker', speaker),
      h('div', { class: 'notice' }, 'Recording laws and rules differ. Tell people you are recording and get any permission required. Audio and text are sent to the speech and AI services set up for this app.'),
      h('label', { class: 'check' }, consent, h('span', {}, 'I am allowed to record this.')),
      h('p', {}, h('button', { class: 'btn primary big' }, 'START LISTENING'))));
}

export async function settings({ root }) {
  const prefs = await api('preferences');
  const lang = select(LANGUAGES, prefs.default_language);
  const outputLang = select([['en', 'English'], ['sw', 'Kiswahili']], 'en');
  const keep = h('input', { type: 'checkbox', checked: prefs.keep_audio });
  root.append(h('h1', {}, 'Settings'),
    h('form', { class: 'card', onsubmit: busy(async () => { await api('preferences', { method: 'PUT', json: { default_language: lang.value, keep_audio: keep.checked } }); toast('Settings saved.'); }) },
      field('Default language', lang),
      h('label', { class: 'check' }, keep, h('span', {}, 'Keep a copy of audio in my private cloud storage. When off (recommended), the app saves no cloud audio; each piece is removed from this device once the server confirms it. Your AI provider has its own retention rules.')),
      h('p', {}, h('button', { class: 'btn primary' }, 'Save'))),
    h('div', { class: 'card' }, h('h3', {}, 'Your data'), h('p', {}, 'Notes and transcripts stay until you delete the session. Open a session to delete its stored audio or the whole session.')),
    h('div', { class: 'card' }, h('h3', {}, 'Install on your phone'),
      h('p', {}, 'iPhone or iPad: open in Safari, tap Share, then "Add to Home Screen". Android: open in Chrome, open the menu, then "Install app" or "Add to Home screen".'),
      window.lnInstall ? h('button', { class: 'btn', onclick: () => window.lnInstall.prompt() }, 'Install now') : null));
}
