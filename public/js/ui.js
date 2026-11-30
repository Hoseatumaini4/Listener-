// Tiny DOM helpers. All text is inserted as text nodes, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v); // CSSOM is allowed by the CSP
    else if (k in el && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// ---- Icons (24x24 line icons, drawn with SVG DOM calls, never innerHTML) ----
const ICONS = {
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3 M8 22h8',
  pause: 'M6 4h4v16H6z M14 4h4v16h-4z', stop: 'M6 6h12v12H6z', play: 'M7 4l13 8-13 8z',
  download: 'M12 3v12 M7 10l5 5 5-5 M5 21h14', upload: 'M12 16V4 M7 9l5-5 5 5 M5 20h14',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M9 13h6 M9 17h6',
  clock: 'M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
  check: 'M5 12l5 5 9-10', lock: 'M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3',
  sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  layers: 'M12 3l9 5-9 5-9-5z M3 12.5l9 5 9-5 M3 17l9 5 9-5',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  edit: 'M4 20l1-4L16 5l3 3L8 19z M14 7l3 3', more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M21 13a8 8 0 1 1-10-10 6.5 6.5 0 0 0 10 10z', arrow: 'M5 12h14 M13 6l6 6-6 6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4', zap: 'M13 2L4 14h7l-1 8 9-12h-7z',
  users: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1 M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M21 20v-1a4 4 0 0 0-3-3.9 M16 4.1a3.5 3.5 0 0 1 0 6.8',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-5-5', plus: 'M12 5v14 M5 12h14', down: 'M6 9l6 6 6-6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9',
  settings: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M16 4v4 M10 10v4 M18 16v4',
  home: 'M3 11l9-8 9 8 M5 10v10h14V10 M10 20v-6h4v6', calendar: 'M5 5h14v16H5z M5 10h14 M9 3v4 M15 3v4',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18h.01', info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 11v5 M12 8h.01',
  tag: 'M3 12V4h8l10 10-8 8z M7.5 8h.01', book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 5v14 M9 8h6',
  cross: 'M12 3v18 M6 9h12', briefcase: 'M4 8h16v12H4z M9 8V5h6v3 M4 13h16',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.5A8 8 0 1 1 21 12z', checklist: 'M4 6l2 2 3-3 M4 14l2 2 3-3 M13 7h8 M13 15h8',
  stage: 'M3 5h18v11H3z M8 21h8 M12 16v5', megaphone: 'M3 11v3l12 5V6z M15 9a3 3 0 0 1 0 6 M6 14l1 6h3l-1-5',
  card: 'M3 6h18v12H3z M3 10h18 M7 15h4', home2: 'M4 10v10h16V10', list: 'M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01',
  copy: 'M9 9h11v11H9z M5 15V4h11', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  refresh: 'M20 11a8 8 0 0 0-14-4L4 9 M4 4v5h5 M4 13a8 8 0 0 0 14 4l2-2 M20 20v-5h-5',
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, extra = '') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon ${extra}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  for (const d of (ICONS[name] || ICONS.info).split(' M').map((p, i) => (i ? `M${p}` : p))) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

// ---- Toast, clock, storage ----
let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 6000);
}
export const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
export const fmtMin = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const fmtRange = (a, b) => `${fmtMin(a)}–${fmtMin(b)}`;
export const fmtDuration = (seconds) => {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
};
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
// Runs an async action while the button is disabled, and shows any error.
export const busy = (fn) => async (event) => {
  const el = event.currentTarget.tagName === 'FORM' ? event.currentTarget.querySelector('button[type=submit],button:not([type])') : event.currentTarget;
  event.preventDefault();
  if (el) el.disabled = true;
  try { await fn(event); } catch (e) { toast(e.message); } finally { if (el) el.disabled = false; }
};

// ---- Components ----
export const chip = (text, tone = '', iconName) => h('span', { class: `chip ${tone}`.trim() }, iconName ? icon(iconName) : null, text);
export function bar(value, tone = '') {
  const el = h('div', { class: `bar ${tone}`.trim(), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i'));
  setBar(el, value);
  return el;
}
export function setBar(el, value) {
  const v = Math.max(0, Math.min(100, value));
  el.firstChild.style.setProperty('--v', v);
  el.setAttribute('aria-valuenow', String(Math.round(v)));
  el.classList.toggle('warn', v >= 90);
}

export const LEVEL_NAMES = { 1: '1 min', 3: '3 min', 10: '10 min', 30: '30 min', 60: '1 hour', 120: '2 hours' };
/** Progress of the summary pyramid: one row per level, from 1 minute up to 2 hours. */
export function levelRows(levels = {}) {
  return h('div', { class: 'levels' }, [1, 3, 10, 30, 60, 120].map((l) => {
    const x = levels[l];
    return h('div', { class: `lvl${x ? '' : ' na'}` }, h('b', {}, LEVEL_NAMES[l]), bar(x ? (x.done / x.total) * 100 : 0, x && x.done === x.total ? 'ok' : ''), h('span', { class: 'n' }, x ? `${x.done}/${x.total}` : '–'));
  }));
}

/** Drop-down menu built on <details>: works without extra script and closes on outside click. */
export function menu({ label, iconName, items, left = false, cls = 'btn', title }) {
  const list = h('div', { class: 'menu-list', role: 'menu' }, items.map((it) => {
    if (it.hr) return h('hr');
    if (it.heading) return h('div', { class: 'hd' }, it.heading);
    return h(it.href ? 'a' : 'button', { ...(it.href ? { href: it.href } : { type: 'button' }), role: 'menuitem', class: it.danger ? 'danger' : '', onclick: async (e) => {
      e.currentTarget.closest('details').open = false;
      if (it.onclick) { try { await it.onclick(e); } catch (err) { toast(err.message); } }
    } }, it.icon ? icon(it.icon) : null, it.label);
  }));
  return h('details', { class: `menu${left ? ' left' : ''}` }, h('summary', { class: cls, title, 'aria-label': title || label }, iconName ? icon(iconName) : null, label || null, label && iconName !== 'more' ? icon('down') : null), list);
}
document.addEventListener('click', (e) => document.querySelectorAll('details.menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('details.menu[open]').forEach((d) => (d.open = false)); });

/** Modal dialog. Resolves with whatever `close(value)` is called with (undefined on cancel). */
export function modal(build) {
  return new Promise((resolve) => {
    const dlg = h('dialog');
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.append(h('div', { class: 'dlg' }, build(close)));
    dlg.addEventListener('cancel', () => { dlg.remove(); resolve(undefined); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
export const confirmDialog = ({ title, message, confirm = 'Confirm', danger = false }) => modal((close) => [
  h('h2', {}, title), h('p', { class: 'muted' }, message),
  h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'), h('button', { class: `btn ${danger ? 'danger fill' : 'primary'}`, onclick: () => close(true) }, confirm))]).then(Boolean);
export const promptDialog = ({ title, label, value = '', confirm = 'Save' }) => modal((close) => {
  const input = h('input', { value, maxlength: '200', 'aria-label': label });
  setTimeout(() => input.select(), 30);
  return h('form', { onsubmit: (e) => { e.preventDefault(); close(input.value.trim() || undefined); } },
    h('h2', {}, title), h('label', {}, label, input),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => close(undefined) }, 'Cancel'), h('button', { class: 'btn primary' }, confirm)));
});

export function relativeDay(iso) {
  const d = new Date(iso), today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 864e5);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
