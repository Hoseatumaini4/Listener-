import { h, icon, toast, busy, chip, menu, bar, modal, confirmDialog, promptDialog, relativeDay, fmtDuration } from '../ui.js';
import { api } from '../api.js';
import * as Q from '../queue.js';
import { CATEGORIES, catIcon, label, SUMMARY_LANGUAGES } from '../options.js';
import { downloadDoc } from '../download.js';
import { percent } from '../account.js';

const greeting = () => { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; };

export async function dashboard(ctx) {
  const { root, go } = ctx;
  const stats = h('div', { class: 'grid stats' }, [1, 2, 3, 4].map(() => h('div', { class: 'skel' })));
  const results = h('div', {}, [1, 2, 3].map(() => h('div', { class: 'skel' })));
  const q = h('input', { type: 'search', placeholder: 'Search your sessions', 'aria-label': 'Search sessions' });
  let category = '';
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Category' });
  const sort = h('select', { 'aria-label': 'Sort by date', style: { width: 'auto' } }, h('option', { value: 'newest' }, 'Newest first'), h('option', { value: 'oldest' }, 'Oldest first'));
  const more = h('button', { class: 'btn', hidden: true, onclick: busy(() => load(true)) }, 'Show more');
  const waiting = h('div');
  let offset = 0, request = 0;

  const drawChips = () => chips.replaceChildren(...[['', 'All', 'layers'], ...CATEGORIES].map(([v, t, i]) => h('button', { type: 'button', 'aria-pressed': String(category === v), onclick: () => { category = v; drawChips(); load().catch((e) => toast(e.message)); } }, icon(i), t)));
  drawChips();

  root.append(
    h('section', { class: 'welcome' }, h('h1', {}, `${greeting()}.`), h('p', {}, 'Record a talk and get one simple page you can read in a minute, in English or Kiswahili.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary big', href: '#/new' }, icon('mic'), 'Start listening'), h('a', { class: 'btn ghost', href: '#/pricing' }, 'See plans'))),
    waiting, stats,
    h('div', { class: 'row spread', style: { marginTop: '26px' } }, h('h2', { style: { margin: 0 } }, 'Your sessions')),
    h('div', { class: 'filters' }, h('div', { class: 'pw' }, q), sort), chips, results, h('div', { class: 'center' }, more));

  function item(s) {
    const done = s.status === 'completed';
    const rename = async () => {
      const title = await promptDialog({ title: 'Rename session', label: 'Title', value: s.title });
      if (title) { await api(`sessions/${s.id}`, { method: 'PATCH', json: { title } }); await load(); }
    };
    const recategorise = async () => {
      const picked = await modal((close) => {
        const sel = h('select', {}, CATEGORIES.map(([v, t]) => h('option', { value: v }, t)));
        sel.value = s.category;
        return [h('h2', {}, 'Change category'), h('label', {}, 'Category', sel), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close(undefined) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => close(sel.value) }, 'Save'))];
      });
      if (picked) { await api(`sessions/${s.id}`, { method: 'PATCH', json: { category: picked } }); await load(); }
    };
    const remove = async () => {
      if (!(await confirmDialog({ title: 'Delete this session?', message: `"${s.title}" will be deleted with its summaries and any stored audio. This cannot be undone.`, confirm: 'Delete', danger: true }))) return;
      await api(`sessions/${s.id}`, { method: 'DELETE' });
      await Q.discard(s.id);
      await load();
      await loadStats();
    };
    return h('article', { class: 'card session' },
      h('div', { class: 'bubble' }, icon(catIcon(s.category))),
      h('div', {}, h('h3', {}, h('a', { href: `#/notes/${s.id}` }, s.title)),
        h('div', { class: 'meta' }, h('span', {}, relativeDay(s.created_at)), h('span', {}, fmtDuration(s.duration_seconds)), chip(label(CATEGORIES, s.category)),
          chip(s.summary_language === 'sw' ? 'Kiswahili' : 'English', 'accent', 'globe'), done ? chip('Summary ready', 'ok', 'check') : chip('Unfinished', 'warn'))),
      h('div', { class: 'row tight acts' },
        h('a', { class: `btn sm ${done ? 'primary' : ''}`, href: `#/notes/${s.id}` }, done ? 'Open' : 'Finish'),
        !done ? h('a', { class: 'btn sm', href: `#/listen/${s.id}` }, 'Resume') : null,
        done ? menu({ label: 'Export', cls: 'btn sm', items: [{ label: 'PDF', icon: 'file', onclick: () => downloadDoc(s.id, 'pdf') }, { label: 'Word', icon: 'file', onclick: () => downloadDoc(s.id, 'docx') }] }) : null,
        menu({ iconName: 'more', cls: 'btn sm', title: 'More actions', items: [{ label: 'Rename', icon: 'edit', onclick: rename }, { label: 'Change category', icon: 'tag', onclick: recategorise }, { hr: true }, { label: 'Delete', icon: 'trash', danger: true, onclick: remove }] })));
  }
  async function load(append = false) {
    const mine = ++request;
    offset = append ? offset + 100 : 0;
    const rows = await api(`sessions?${new URLSearchParams({ q: q.value, category, sort: sort.value, offset })}`);
    if (mine !== request) return;
    if (!append) results.replaceChildren();
    results.append(...rows.map(item));
    if (!results.children.length) {
      results.append(h('div', { class: 'card empty' }, icon('mic', ''), h('h3', {}, q.value || category ? 'No sessions match' : 'No sessions yet'),
        h('p', {}, q.value || category ? 'Try a different word or category.' : 'Record your first talk. Even a two-minute test shows how the summaries work.'),
        q.value || category ? null : h('a', { class: 'btn primary', href: '#/new' }, 'Start your first session')));
    }
    more.hidden = rows.length < 100;
  }
  async function loadStats() {
    const s = await api('stats');
    const a = s.account;
    const used = Math.ceil(a.usage.audioSeconds / 60);
    const box = (i, value, name) => h('div', { class: 'card stat' }, h('div', { class: 'bubble' }, icon(i)), h('div', {}, h('b', {}, String(value)), h('span', {}, name)));
    stats.replaceChildren(
      box('mic', s.sessions, 'Sessions'), box('check', s.documents, 'Summaries ready'), box('clock', (s.listeningSeconds / 3600).toFixed(1), 'Hours listened'),
      h('div', { class: 'card' }, h('div', { class: 'row spread small' }, h('b', {}, `${a.planName} plan`), h('span', { class: 'muted' }, `${used} / ${a.limits.audioMinutes} min`)),
        h('div', { style: { marginTop: '8px' } }, bar(percent(used, a.limits.audioMinutes))),
        h('p', { class: 'tiny muted', style: { margin: '8px 0 0' } }, 'Audio used in the last 30 days. ', a.plan === 'free' ? h('a', { href: '#/pricing' }, 'Upgrade') : h('a', { href: '#/settings' }, 'Details'))));
  }
  async function showWaiting() {
    const list = await Q.items();
    waiting.replaceChildren(...(list.length ? [h('div', { class: 'notice info' }, icon('upload'), h('div', {}, `${list.length} audio piece(s) saved on this device are waiting to be processed. `,
      [...new Set(list.map((i) => i.sessionId))].map((id, n) => h('a', { href: `#/notes/${id}` }, `Open session ${n + 1}  `))))] : []));
  }
  let debounce;
  q.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => load().catch((e) => toast(e.message)), 350); });
  sort.addEventListener('change', () => load().catch((e) => toast(e.message)));
  Q.events.addEventListener('change', showWaiting);
  ctx.onLeave(() => { Q.events.removeEventListener('change', showWaiting); clearTimeout(debounce); });
  showWaiting();
  await Promise.all([load(), loadStats().catch((e) => stats.replaceChildren(h('div', { class: 'card' }, e.message)))]);
}
