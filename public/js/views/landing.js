import { h, icon, toast, busy } from '../ui.js';
import { signIn, signUp, appConfig, publicPlans } from '../api.js';
import { planCards } from './pricing.js';

const FEATURES = [
  ['sparkles', 'A summary a child could follow', 'Short sentences, everyday words, the main point first. Then the key points to remember and what to do next.'],
  ['layers', 'Built minute by minute', 'Every minute is summarised first, then 3, 10, 30 minutes, 1 hour and 2 hours, each one made from the smaller ones below it.'],
  ['globe', 'English or Kiswahili', 'Choose the language of your summary. Speak in one language, read in another.'],
  ['download', 'Take everything with you', 'Download PDF, Word, Markdown or text. Export the recorded logs as CSV or JSON for your own records.'],
  ['clock', 'Recordings up to 2 hours', 'No token limits to worry about. Long lectures, services and meetings are handled in small, reliable steps.'],
  ['shield', 'Your audio stays yours', 'Audio is not stored in the cloud unless you choose it. Notes are private to your account.'],
];

export async function authView({ root, go }) {
  const cfg = appConfig();
  let mode = 'in';
  const email = h('input', { type: 'email', autocomplete: 'email', required: true, placeholder: 'you@example.com' });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, minlength: '8', placeholder: 'At least 8 characters' });
  const toggle = h('button', { type: 'button', onclick: () => { password.type = password.type === 'password' ? 'text' : 'password'; toggle.textContent = password.type === 'password' ? 'Show' : 'Hide'; } }, 'Show');
  const title = h('h2');
  const sub = h('p', { class: 'muted small' });
  const submit = h('button', { class: 'btn primary block big' });
  const seg = h('div', { class: 'seg full', role: 'tablist' });
  const note = h('p', { class: 'tiny muted center' });
  function draw() {
    const signup = mode === 'up';
    title.textContent = signup ? 'Create your free account' : 'Welcome back';
    sub.textContent = signup ? 'Takes a minute. No card needed.' : 'Sign in to continue.';
    submit.textContent = signup ? 'Create account' : 'Sign in';
    password.autocomplete = signup ? 'new-password' : 'current-password';
    note.textContent = signup ? 'By creating an account you agree to record only with the permission of the people who speak.' : '';
    seg.replaceChildren(...[['in', 'Sign in'], ...(cfg.openSignup ? [['up', 'Create account']] : [])].map(([m, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === m), onclick: () => { mode = m; draw(); } }, t)));
  }
  draw();
  const form = h('form', { class: 'authcard', onsubmit: busy(async () => {
    if (mode === 'up') {
      if (await signUp(email.value, password.value)) go('#/');
      else toast('Check your email to confirm the account, then sign in.');
    } else { await signIn(email.value, password.value); go('#/'); }
  }) }, title, sub, seg,
  h('label', {}, 'Email', email), h('label', {}, 'Password', h('div', { class: 'pw' }, password, toggle)),
  h('div', { style: { marginTop: '18px' } }, submit), note,
  cfg.openSignup ? null : h('p', { class: 'tiny muted center' }, 'This is a private app. Ask its owner to add your email.'));

  const pyramid = h('div', { class: 'pyramid' }, [[120, '2 hours', 'one clear overview'], [60, '1 hour', ''], [30, '30 minutes', ''], [10, '10 minutes', ''], [3, '3 minutes', ''], [1, '1 minute', 'written from the speech']]
    .map(([l, t, s]) => h('div', { class: 'pyr', 'data-l': String(l) }, h('span', {}, t), s ? h('small', {}, s) : null)));

  const plans = h('div');
  root.append(
    h('section', { class: 'hero' }, h('div', { class: 'hero-in' },
      h('div', {}, h('span', { class: 'eyebrow' }, icon('sparkles'), 'AI listening notes · English & Kiswahili'),
        h('h1', {}, 'Listen once. ', h('em', {}, 'Understand everything.')),
        h('p', { class: 'lead' }, 'Record a lecture, sermon, meeting or talk. ListenNote AI writes a summary so simple you can read it in one minute, built up carefully from every minute you recorded.'),
        h('ul', { class: 'ticks' }, ['Simple final summary, key points and next steps', 'Summaries in English or Kiswahili, your choice', 'Works for recordings up to 2 hours', 'Free to start. Upgrade only when you need more'].map((t) => h('li', {}, icon('check'), t)))),
      form)),
    h('section', { class: 'section' },
      h('div', { class: 'section-h' }, h('h2', {}, 'How a long recording becomes one simple page'), h('p', {}, 'Nothing is skipped and nothing is guessed. Each level is written from the one below it.')),
      h('div', { class: 'grid cols2', style: { alignItems: 'center' } }, pyramid,
        h('div', { class: 'steps', style: { gridTemplateColumns: '1fr' } },
          [['Record', 'Open the app, press the red button and let it listen. Pieces are saved on your device even if the network drops.'], ['Summarise as you go', 'Every finished minute is turned into a short summary while you are still recording.'], ['Read one simple page', 'Press finish. The smaller summaries are joined into bigger ones, then one very simple summary for you.']]
            .map(([t, p]) => h('div', { class: 'step' }, h('h3', {}, t), h('p', {}, p)))))),
    h('section', { class: 'section tight' }, h('div', { class: 'section-h' }, h('h2', {}, 'Made to be useful, not just impressive')),
      h('div', { class: 'features' }, FEATURES.map(([i, t, p]) => h('div', { class: 'feature' }, h('div', { class: 'bubble' }, icon(i)), h('h3', {}, t), h('p', {}, p))))),
    h('section', { class: 'section', id: 'plans' }, h('div', { class: 'section-h' }, h('h2', {}, 'Honest pricing'), h('p', {}, 'Start free. Upgrade when you record more. See exactly what each plan includes.')), plans,
      h('p', { class: 'center small', style: { marginTop: '18px' } }, h('a', { href: '#/pricing' }, 'Read the full pricing details'))));

  publicPlans().then((catalog) => plans.replaceChildren(planCards(catalog, { current: null, onChoose: (p) => { mode = p.priceTzs ? 'in' : 'up'; if (p.priceTzs === 0 && !cfg.openSignup) mode = 'in'; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); email.focus(); toast(p.priceTzs ? 'Create an account or sign in, then request this plan on the Plans page.' : 'Create your free account to start.'); } }))).catch(() => plans.remove());
}
