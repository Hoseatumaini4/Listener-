import { HttpError } from './http.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export function getConfig(env = process.env) {
  const trim = (v) => (v || '').trim();
  const url = (v) => trim(v).replace(/\/+$/, '');
  return {
    supabaseUrl: url(env.SUPABASE_URL),
    supabaseKey: trim(env.SUPABASE_PUBLISHABLE_KEY),
    allowedEmails: trim(env.ALLOWED_EMAILS).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean),
    stt: { provider: trim(env.STT_PROVIDER) || 'openai', baseUrl: url(env.STT_BASE_URL), key: trim(env.STT_API_KEY), model: trim(env.STT_MODEL) },
    llm: {
      provider: trim(env.LLM_PROVIDER) || 'openai',
      baseUrl: url(env.LLM_BASE_URL),
      key: trim(env.LLM_API_KEY),
      model: trim(env.LLM_MODEL),
      maxOutputTokens: Math.min(num(env.LLM_MAX_OUTPUT_TOKENS, 2048), 4096),
      maxContextChars: num(env.LLM_MAX_CONTEXT_CHARS, 12000),
    },
    limits: {
      dailyAudioMinutes: num(env.DAILY_AUDIO_MINUTES, 240),
      dailyLlmCalls: num(env.DAILY_LLM_CALLS, 300),
    },
  };
}

export function missingSettings(c) {
  const need = {
    SUPABASE_URL: c.supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: c.supabaseKey,
    ALLOWED_EMAILS: c.allowedEmails.length,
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
