// Plans, allowances and prices. Everything here can be overridden with environment
// variables (see .env.example), so prices can change without editing code.
//
// Allowances are per rolling 30 days:
//   - minutes of audio recorded (speech recognition)
//   - "AI steps": one call to the language model. A 2-hour session needs about 180.
export const MAX_SESSION_MINUTES = 120;
export const AI_STEPS_PER_MINUTE = 2.5; // 1.5 are needed; the rest covers retries and a language switch

const BASE = [
  { id: 'free', name: 'Free', minutes: 120, priceTzs: 0 },
  { id: 'pro', name: 'Pro', minutes: 1200, priceTzs: 20000 },
  { id: 'team', name: 'Business', minutes: 4800, priceTzs: 79000 },
];

const amount = (v, d) => (v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);

export function getPlans(env = process.env) {
  return Object.fromEntries(BASE.map((p) => {
    const key = p.id.toUpperCase();
    const minutes = Math.floor(amount(env[`PLAN_${key}_MINUTES`], p.minutes));
    return [p.id, {
      id: p.id,
      name: p.name,
      minutes,
      llmCalls: Math.ceil(minutes * AI_STEPS_PER_MINUTE),
      priceTzs: amount(env[`PLAN_${key}_PRICE_TZS`], p.priceTzs),
      maxSessionMinutes: MAX_SESSION_MINUTES,
    }];
  }));
}

/** The plan that applies now. A paid plan whose end date has passed counts as Free. */
export function effectivePlan(plans, row, now = Date.now()) {
  const paid = row && row.plan !== 'free' && plans[row.plan];
  const active = Boolean(paid) && (!row.valid_until || Date.parse(row.valid_until) > now);
  return {
    plan: active ? plans[row.plan] : plans.free,
    validUntil: active ? row.valid_until || null : null,
    expired: Boolean(paid) && !active,
  };
}

export function publicCatalog(config) {
  const rate = config.billing.usdToTzs;
  return {
    plans: Object.values(config.plans).map((p) => ({
      ...p,
      hours: Math.round((p.minutes / 60) * 10) / 10,
      priceUsd: Math.round((p.priceTzs / rate) * 100) / 100,
    })),
    billing: {
      mode: 'manual', // no payment provider is connected: the owner activates paid plans by hand
      usdToTzs: rate,
      instructions: config.billing.instructions,
      email: config.billing.email,
      whatsapp: config.billing.whatsapp,
    },
    openSignup: config.openSignup,
  };
}
