// Language-model provider interface: completeJson() -> { data, usage }.
import { HttpError } from '../http.js';
import { geminiComplete } from './gemini.js';

export async function providerError(res, label) {
  const detail = (await res.text().catch(() => '')).slice(0, 400);
  console.error(`${label} provider error`, res.status, detail);
  if (res.status === 429) {
    const wait = Math.ceil(Number(res.headers.get('retry-after')) || 30);
    return new HttpError(429, `${label} is rate limited. It will retry automatically.`, { retryAfter: wait });
  }
  if (res.status === 401 || res.status === 403) return new HttpError(502, `${label} rejected the API key. Check your environment variables.`);
  if (res.status === 413) return new HttpError(502, `${label} says the request is too large. Please try again.`);
  return new HttpError(502, `${label} failed (provider status ${res.status}). Check the model name and base URL.`);
}

export function parseJsonReply(text) {
  const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new HttpError(502, 'The AI reply was not valid JSON. It will be retried.');
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch {
    throw new HttpError(502, 'The AI reply was incomplete. If this repeats, raise LLM_MAX_OUTPUT_TOKENS (default 8192).');
  }
}

export async function completeJson(config, { system, user }, fetchImpl = fetch) {
  // Each call is small (one minute of speech or a few summaries), so the time limit is short:
  // a slow call must not use up the whole serverless function.
  const c = config.llm;
  if (c.provider === 'gemini') {
    const reply = await geminiComplete(c, { system, user }, providerError, fetchImpl, c.timeoutMs);
    return { data: parseJsonReply(reply.text), usage: reply.usage };
  }
  const anthropic = c.provider === 'anthropic';
  const url = anthropic
    ? `${c.baseUrl || 'https://api.anthropic.com/v1'}/messages`
    : `${c.baseUrl}/chat/completions`;
  const headers = anthropic
    ? { 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }
    : { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' };
  const body = anthropic
    ? { model: c.model, max_tokens: c.maxOutputTokens, system, messages: [{ role: 'user', content: user }] }
    : {
        model: c.model,
        max_completion_tokens: c.maxOutputTokens,
        response_format: { type: 'json_object' },
        // gpt-oss spends output tokens on reasoning; keep it low to fit small token limits.
        ...(c.model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      };
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(c.timeoutMs || 45_000) });
  if (!res.ok) throw await providerError(res, 'AI summary writing');
  const data = await res.json();
  const text = anthropic
    ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('')
    : data.choices?.[0]?.message?.content;
  const u = data.usage || {};
  return {
    data: parseJsonReply(text),
    usage: { input: u.input_tokens ?? u.prompt_tokens ?? 0, output: u.output_tokens ?? u.completion_tokens ?? 0 },
  };
}
