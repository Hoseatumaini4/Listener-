import { h, icon, busy, store, bar, toast } from '../ui.js';
import { api } from '../api.js';
import { getAccount, minutesLeft, percent } from '../account.js';
import { CATEGORIES, LANGUAGES, SUMMARY_LANGUAGES } from '../options.js';

export async function newSession({ root, go }) {
  const [prefs, account] = await Promise.all([api('preferences'), getAccount(true)]);
  const left = minutesLeft(account);
  let summaryLang = prefs.default_summary_language || 'en';
  const title = h('input', { required: true, maxlength: '200', value: `Session ${new Date().toLocaleDateString()}` });
  const lang = h('select', {}, LANGUAGES.map(([v, t]) => h('option', { value: v }, t)));
  lang.value = prefs.default_language;
  const speaker = h('input', { maxlength: '200', placeholder: 'Optional' });
  const consent = h('input', { type: 'checkbox', required: true });
  let category = 'lecture';
  const cats = h('div', { class: 'cats', role: 'radiogroup', 'aria-label': 'Category' }, CATEGORIES.map(([v, t, i]) =>
    h('label', { class: 'cat' }, h('input', { type: 'radio', name: 'cat', value: v, checked: v === category, onchange: () => (category = v) }), h('span', {}, icon(i), t))));
  const seg = h('div', { class: 'seg full', role: 'group', 'aria-label': 'Summary language' });
  const drawSeg = () => seg.replaceChildren(...SUMMARY_LANGUAGES.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(summaryLang === v), onclick: () => { summaryLang = v; drawSeg(); } }, t)));
  drawSeg();

  root.append(h('div', { style: { maxWidth: '760px', margin: '0 auto' } },
    h('h1', {}, 'New listening session'), h('p', { class: 'muted' }, 'Tell us what you will listen to. This helps the summary focus on what matters.'),
    left <= 0 ? h('div', { class: 'notice bad' }, icon('alert'), h('div', {}, h('b', {}, 'You have used all your audio minutes. '), 'You can still start, but audio stays on your device until you ', h('a', { href: '#/pricing' }, 'upgrade'), ' or minutes free up.')) : null,
    h('form', { class: 'card', onsubmit: busy(async () => {
      // Ask for the microphone first, so a refusal does not leave an empty session.
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
      catch { throw new Error('Microphone access is needed. Allow it in your browser settings, and use an https:// address.'); }
      const s = await api('sessions', { method: 'POST', json: { title: title.value, category, language: lang.value, summary_language: summaryLang, speaker: speaker.value } });
      store.set('ln-autostart', s.id);
      go(`#/listen/${s.id}`);
    }) },
      h('label', { style: { marginTop: 0 } }, 'Title', title),
      h('label', {}, 'What is it?'), cats,
      h('div', { class: 'cols' }, h('div', {}, h('label', {}, 'Language spoken', lang), h('p', { class: 'tiny muted' }, 'The language the speaker uses.')),
        h('div', {}, h('label', {}, 'Write my summary in'), seg, h('p', { class: 'tiny muted' }, 'You can change this later.'))),
      h('label', {}, 'Speaker', speaker),
      h('div', { class: 'card flat', style: { background: 'var(--surface-2)' } }, h('div', { class: 'row spread small' }, h('b', {}, 'Your audio allowance'), h('span', { class: 'muted' }, `${left} of ${account.limits.audioMinutes} min left`)),
        h('div', { style: { marginTop: '8px' } }, bar(percent(account.limits.audioMinutes - left, account.limits.audioMinutes))),
        h('p', { class: 'tiny muted', style: { margin: '8px 0 0' } }, `A session can be up to ${account.limits.maxSessionMinutes / 60} hours.`)),
      h('div', { class: 'notice' }, icon('info'), h('div', {}, 'Recording laws and rules differ. Tell people you are recording and get any permission required. Audio and text are sent to the speech and AI services set up for this app.')),
      h('label', { class: 'check' }, consent, h('span', {}, 'I am allowed to record this.')),
      h('p', {}, h('button', { class: 'btn primary big block' }, icon('mic'), 'Start listening')))));
}
