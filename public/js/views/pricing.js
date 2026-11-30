import { h, icon, toast, busy, modal, chip } from '../ui.js';
import { api, publicPlans, user } from '../api.js';
import { getAccount } from '../account.js';

const tzs = (n) => (n === 0 ? 'Free' : `TSh ${n.toLocaleString('en-US')}`);

const FEATURES = (p) => [
  [true, `${p.hours} hours of audio every 30 days`],
  [true, 'Up to 2 hours per recording'],
  [true, 'Summaries built minute by minute: 1, 3, 10, 30 min, 1 h and 2 h'],
  [true, 'A very simple final summary in English or Kiswahili'],
  [true, 'Export PDF, Word, Markdown, text, and recorded logs (CSV, JSON)'],
  [p.id !== 'free', p.id === 'free' ? 'Larger monthly allowance' : `${p.llmCalls.toLocaleString('en-US')} AI steps every 30 days`],
];
const TAGLINE = { free: 'Try it properly. No card, no time limit.', pro: 'For regular lectures, sermons and meetings.', team: 'For heavy use: events, classes, organisations. One account per login.' };

/** The plan cards. `onChoose(plan)` is called by the button; `current` marks the user's plan. */
export function planCards(catalog, { current, onChoose, pending }) {
  return h('div', { class: 'plans' }, catalog.plans.map((p) => {
    const mine = current === p.id;
    const popular = p.id === 'pro';
    const label = mine ? 'Your current plan' : p.priceTzs === 0 ? 'Start for free' : pending === p.id ? 'Request sent: change it' : `Request ${p.name}`;
    return h('div', { class: `plan${popular ? ' pop' : ''}` },
      popular ? h('span', { class: 'chip brand ribbon' }, icon('sparkles'), 'Most chosen') : null,
      h('h3', {}, p.name), h('p', { class: 'muted small', style: {} }, TAGLINE[p.id]),
      h('div', { class: 'price' }, tzs(p.priceTzs), p.priceTzs ? h('small', {}, ' / month') : null),
      h('div', { class: 'usd' }, p.priceTzs ? `about US$${p.priceUsd.toFixed(2)} at TSh ${catalog.billing.usdToTzs.toLocaleString('en-US')} per US$` : ''),
      h('ul', {}, FEATURES(p).map(([on, t]) => h('li', { class: on ? '' : 'no' }, icon(on ? 'check' : 'info'), t))),
      h('button', { class: `btn block ${popular && !mine ? 'primary' : ''}`, disabled: mine, onclick: () => onChoose(p) }, label));
  }));
}

/** Asks for the contact details and records an upgrade request. Payment is done by hand (see the notes on the page). */
export async function requestUpgrade(plan, catalog) {
  if (!user()) { location.hash = '#/'; return toast('Create an account or sign in first, then ask for the upgrade.'); }
  const b = catalog.billing;
  const sent = await modal((close) => {
    const contact = h('input', { maxlength: '120', placeholder: 'Phone number or WhatsApp', autocomplete: 'tel' });
    const message = h('textarea', { maxlength: '500', placeholder: 'Optional: how you will pay, or any question', rows: '3' });
    return h('form', { onsubmit: busy(async () => {
      await api('upgrade', { method: 'POST', json: { plan: plan.id, contact: contact.value, message: message.value } });
      close(true);
    }) },
      h('h2', {}, `Request the ${plan.name} plan`),
      h('p', { class: 'muted' }, `${tzs(plan.priceTzs)} per month for ${plan.hours} hours of audio. Nothing is charged by this form.`),
      h('div', { class: 'notice info' }, icon('info'), h('div', {}, h('b', {}, 'How payment works now. '),
        b.instructions || 'Payments are handled by hand. After you send this request, the owner contacts you with payment details, then activates your plan for 31 days.')),
      h('label', {}, 'How can we reach you?', contact), h('label', {}, 'Message', message),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, 'Cancel'), h('button', { class: 'btn primary' }, 'Send request')));
  });
  if (sent) toast('Request sent. You will be contacted to arrange payment.');
  return sent;
}

export async function pricingView({ root, go }) {
  const catalog = await publicPlans();
  let current = null, pending = null;
  if (user()) {
    current = (await getAccount().catch(() => null))?.plan;
    pending = (await api('upgrade').catch(() => ({}))).pending?.plan;
  }
  const choose = async (p) => {
    if (p.priceTzs === 0) return go('#/');
    if (await requestUpgrade(p, catalog)) go('#/pricing');
  };
  const contact = [catalog.billing.email && h('a', { href: `mailto:${catalog.billing.email}` }, catalog.billing.email), catalog.billing.whatsapp && `WhatsApp ${catalog.billing.whatsapp}`].filter(Boolean);
  const row = (label, f) => h('tr', {}, h('td', {}, label), catalog.plans.map((p) => h('td', {}, f(p))));

  root.append(
    h('div', { class: 'center', style: { maxWidth: '640px', margin: '10px auto 30px' } }, h('h1', {}, 'Simple, honest pricing'),
      h('p', { class: 'muted' }, 'You pay for the audio you record. Every limit is shown below and measured on your Settings page. No hidden fees, no automatic renewal.')),
    ...(pending ? [h("div", { class: "notice ok" }, icon('check'), h('div', {}, `Your request for the ${catalog.plans.find((p) => p.id === pending)?.name} plan is waiting. You will be contacted to arrange payment.`))] : []),
    planCards(catalog, { current, onChoose: choose, pending }),
    h('div', { class: 'card', style: { marginTop: '28px' } }, h('h2', {}, 'Compare plans'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'compare' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), catalog.plans.map((p) => h('th', {}, p.name)))),
        h('tbody', {},
          row('Price per month', (p) => tzs(p.priceTzs)),
          row('Audio every 30 days', (p) => `${p.hours} h (${p.minutes} min)`),
          row('Longest recording', (p) => `${p.maxSessionMinutes / 60} hours`),
          row('AI steps every 30 days', (p) => p.llmCalls.toLocaleString('en-US')),
          row('English and Kiswahili summaries', () => 'Yes'),
          row('Export PDF, Word, Markdown, text', () => 'Yes'),
          row('Export logs (CSV, JSON, text)', () => 'Yes'))))),
    h('div', { class: 'card' }, h('h2', {}, 'What you should know before you upgrade'),
      h('ul', {}, [
        'Payments are manual for now. No payment company is connected to this app. You send a request, the owner agrees payment with you (for example by mobile money or bank transfer), then switches your plan on for 31 days. Until then nothing is charged.',
        'There is no automatic renewal. When the 31 days end you return to the Free plan. Your sessions and documents stay; you just get the Free allowance again.',
        'Allowances count the last 30 days, not the calendar month. Your Settings page shows exactly how much is used and when minutes free up.',
        'A 2-hour recording uses about 180 AI steps and 120 minutes of audio. Switching a summary to another language writes the summaries again, so it counts as AI steps too. Switching back is free.',
        'Prices are in Tanzanian shillings. The US dollar figure is only an estimate at the rate shown.',
        'Speech recognition and summaries are done by third-party AI services. See the privacy notes in the app before recording private conversations.',
      ].map((t) => h('li', {}, t))),
      contact.length ? h('p', { class: 'muted' }, 'Questions? ', contact.flatMap((c, i) => (i ? [' · ', c] : [c]))) : null),
    h('h2', {}, 'Questions'),
    ...[['Can I use it free for ever?', 'Yes. The Free plan has no time limit. It simply has a smaller monthly allowance.'],
      ['What happens if I run out of minutes?', 'Your recording is kept safely on your device and processed when you upgrade or when minutes free up. Nothing is lost.'],
      ['Can I cancel?', 'Paid plans end by themselves after 31 days unless you ask for another month.']]
      .map(([q, a]) => h('details', { class: 'faq' }, h('summary', {}, q), h('p', {}, a))));
}
