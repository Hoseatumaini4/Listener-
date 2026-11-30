import { h, icon, toast, busy, bar, chip, confirmDialog } from '../ui.js';
import { api, user } from '../api.js';
import { getAccount, clearAccount, percent } from '../account.js';
import { LANGUAGES, SUMMARY_LANGUAGES } from '../options.js';
import { downloadUsage } from '../download.js';

const select = (options, value) => {
  const el = h('select', {}, options.map(([v, t]) => h('option', { value: v }, t)));
  el.value = value;
  return el;
};

export async function settingsView({ root, go }) {
  const [prefs, account, upgrade] = await Promise.all([api('preferences'), getAccount(true), api('upgrade')]);
  const lang = select(LANGUAGES, prefs.default_language);
  const sumLang = select(SUMMARY_LANGUAGES, prefs.default_summary_language || 'en');
  const keep = h('input', { type: 'checkbox', checked: prefs.keep_audio });
  const usedMin = Math.ceil(account.usage.audioSeconds / 60);
  const meter = (name, used, limit, unit) => h('div', { class: 'meter' }, h('div', { class: 'row spread' }, h('b', {}, name), h('span', { class: 'muted' }, `${used.toLocaleString('en-US')} / ${limit.toLocaleString('en-US')} ${unit}`)), bar(percent(used, limit)));
  const until = account.validUntil ? new Date(account.validUntil).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : null;

  root.append(h('h1', {}, 'Settings'), h('p', { class: 'muted' }, user()?.email),
    h('div', { class: 'grid cols2' },
      h('section', { class: 'card' }, h('div', { class: 'row spread' }, h('h2', { style: { margin: 0 } }, 'Plan and usage'), chip(`${account.planName}`, account.plan === 'free' ? '' : 'brand')),
        account.expired ? h('div', { class: 'notice' }, icon('alert'), h('div', {}, 'Your paid plan has ended, so you are on the Free plan. Your sessions are safe.')) : null,
        until ? h('p', { class: 'muted small' }, `Active until ${until}. It does not renew by itself.`) : null,
        meter('Audio, last 30 days', usedMin, account.limits.audioMinutes, 'min'), meter('AI steps, last 30 days', account.usage.llmCalls, account.limits.llmCalls, 'steps'),
        h('p', { class: 'tiny muted' }, 'A 2-hour recording uses about 120 minutes and 180 AI steps. Minutes free up again 30 days after they were used.'),
        upgrade.pending ? h('div', { class: 'notice ok' }, icon('check'), h('div', {}, `Request for the ${upgrade.pending.plan === 'team' ? 'Business' : 'Pro'} plan is waiting.`, ' ',
          h('a', { href: '#', onclick: busy(async () => { await api('upgrade', { method: 'DELETE' }); go('#/settings'); }) }, 'Cancel request'))) : null,
        h('a', { class: 'btn primary', href: '#/pricing' }, account.plan === 'free' ? 'Upgrade' : 'Plans and pricing')),
      h('section', { class: 'card' }, h('h2', {}, 'What your plan includes'),
        h('ul', { class: 'plan', style: { padding: 0, margin: 0 } }, [
          `Recordings up to ${account.limits.maxSessionMinutes / 60} hours`, 'Summaries for every 1, 3, 10, 30 minute, 1 hour and 2 hour block',
          'Final summary in English or Kiswahili', 'Export PDF, Word, Markdown and text', 'Export recorded logs as text, Markdown, CSV or JSON', 'Cloud copy of audio: off unless you turn it on below',
        ].map((t) => h('li', { style: { listStyle: 'none', display: 'flex', gap: '9px', margin: '8px 0' } }, icon('check', ''), t))))),
    h('form', { class: 'card', onsubmit: busy(async () => {
      await api('preferences', { method: 'PUT', json: { default_language: lang.value, default_summary_language: sumLang.value, keep_audio: keep.checked } });
      toast('Settings saved.');
    }) }, h('h2', {}, 'Preferences'),
    h('div', { class: 'cols' }, h('div', {}, h('label', { style: { marginTop: 0 } }, 'Default language spoken', lang)), h('div', {}, h('label', { style: { marginTop: 0 } }, 'Default summary language', sumLang))),
    h('label', { class: 'check', style: { marginTop: '16px' } }, keep, h('span', {}, 'Keep a copy of audio in my private cloud storage. When off (recommended), the app saves no cloud audio; each piece is removed from this device once the server confirms it. Your AI provider has its own retention rules.')),
    h('p', {}, h('button', { class: 'btn primary' }, 'Save preferences'))),
    h('div', { class: 'grid cols2' },
      h('section', { class: 'card' }, h('h2', {}, 'Your data'), h('p', { class: 'muted' }, 'Summaries and transcripts stay until you delete the session. Open a session to export its logs or to delete its stored audio or the whole session.'),
        h('button', { class: 'btn', onclick: busy(downloadUsage) }, icon('download'), 'Download my usage history (CSV)')),
      h('section', { class: 'card' }, h('h2', {}, 'Install on your phone'),
        h('p', { class: 'muted' }, 'iPhone or iPad: open in Safari, tap Share, then "Add to Home Screen". Android: open in Chrome, open the menu, then "Install app".'),
        window.lnInstall ? h('button', { class: 'btn', onclick: () => window.lnInstall.prompt() }, 'Install now') : null)));
}
