import { HttpError } from './http.js';
import { getPlans } from './plans.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export function getConfig(env = process.env) {
  const trim = (v) => (v || '').trim();
  const url = (v) => trim(v).replace(/\/+$/, '');
  const allowedEmails = trim(env.ALLOWED_EMAILS).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return {
    supabaseUrl: url(env.SUPABASE_URL),
    supabaseKey: trim(env.SUPABASE_PUBLISHABLE_KEY),
    // Empty (or "*") = anyone who registers and signs in may use the app, within their plan.
    // A list of emails turns the app into a private one.
    allowedEmails,
    // Everyone who registers and signs in may use the app. The email list is only used when
    // PRIVATE_APP=true (so an old ALLOWED_EMAILS value no longer locks other people out).
    privateApp: /^(1|true|yes)$/i.test(trim(env.PRIVATE_APP)),
    openSignup: !/^(1|true|yes)$/i.test(trim(env.PRIVATE_APP)) || allowedEmails.includes('*'),
    stt: { provider: trim(env.STT_PROVIDER) || 'openai', baseUrl: url(env.STT_BASE_URL), key: trim(env.STT_API_KEY), model: trim(env.STT_MODEL) },
    llm: {
      provider: trim(env.LLM_PROVIDER) || 'openai',
      baseUrl: url(env.LLM_BASE_URL),
      key: trim(env.LLM_API_KEY),
      model: trim(env.LLM_MODEL),
      // Every AI call is small (one minute of speech, or a few summaries), so a session of any
      // length fits. This only has to leave room for the model's own "thinking".
      maxOutputTokens: num(env.LLM_MAX_OUTPUT_TOKENS, 8192),
      timeoutMs: num(env.LLM_TIMEOUT_SECONDS, 45) * 1000,
    },
    summary: {
      concurrency: Math.min(8, Math.floor(num(env.SUMMARY_CONCURRENCY, 6))),
      budgetMs: num(env.SUMMARY_TIME_BUDGET_SECONDS, 40) * 1000,
    },
    plans: getPlans(env),
    billing: {
      usdToTzs: num(env.USD_TO_TZS, 2600),
      instructions: trim(env.PAYMENT_INSTRUCTIONS).slice(0, 600),
      email: trim(env.CONTACT_EMAIL).slice(0, 120),
      whatsapp: trim(env.CONTACT_WHATSAPP).slice(0, 40),
    },
  };
}

export function missingSettings(c) {
  const need = {
    SUPABASE_URL: c.supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: c.supabaseKey,
    STT_API_KEY: c.stt.key,
    STT_MODEL: c.stt.model,
    LLM_API_KEY: c.llm.key,
    LLM_MODEL: c.llm.model,
  };
  // Gemini and Anthropic have built-in addresses.
  if (c.stt.provider !== 'gemini') need.STT_BASE_URL = c.stt.baseUrl;
  if (!['anthropic', 'gemini'].includes(c.llm.provider)) need.LLM_BASE_URL = c.llm.baseUrl;
  return Object.keys(need).filter((k) => !need[k]);
}

// Refuse to start with a key that would bypass Row Level Security.
export function assertSafeSupabaseKey(key) {
  let role = '';
  try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; } catch { /* not a JWT */ }
  if (key.startsWith('sb_secret_') || role === 'service_role') {
    throw new HttpError(500, 'SUPABASE_PUBLISHABLE_KEY holds a SECRET key. Replace it with the publishable key and rotate the secret.');
  }
}
