// Minimal Supabase client. Every call carries the signed-in user's own token,
// so PostgreSQL Row Level Security decides what can be read or changed.
import { HttpError } from './http.js';

export function createDb(config, token, fetchImpl = fetch) {
  async function call(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
    const res = await fetchImpl(config.supabaseUrl + path, {
      method,
      headers: {
        apikey: config.supabaseKey,
        Authorization: `Bearer ${token}`,
        ...(body && !raw ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error('Supabase error', res.status, path.split('?')[0], text.slice(0, 300));
      if (res.status === 401) throw new HttpError(401, 'Your sign-in expired. Please sign in again.');
      throw new HttpError(502, 'The database request failed. Check that both SQL migrations were run.');
    }
    return text ? JSON.parse(text) : null;
  }
  const qs = (q) => new URLSearchParams(q).toString();
  return {
    async getUser() {
      return call('/auth/v1/user');
    },
    select: (table, query) => call(`/rest/v1/${table}?${qs(query)}`),
    insert: (table, row, { ignoreDuplicates = false, onConflict } = {}) =>
      call(`/rest/v1/${table}${onConflict ? `?${qs({ on_conflict: onConflict })}` : ''}`, {
        method: 'POST', body: row,
        headers: { Prefer: `return=representation${ignoreDuplicates ? ',resolution=ignore-duplicates' : ''}` },
      }),
    upsert: (table, row, onConflict) =>
      call(`/rest/v1/${table}?${qs({ on_conflict: onConflict })}`, {
        method: 'POST', body: row, headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
      }),
    update: (table, query, patch) =>
      call(`/rest/v1/${table}?${qs(query)}`, { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } }),
    remove: (table, query) =>
      call(`/rest/v1/${table}?${qs(query)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } }),
    rpc: (name, args = {}) => call(`/rest/v1/rpc/${name}`, { method: 'POST', body: args }),
    putAudio: (path, buf, type) =>
      call(`/storage/v1/object/audio/${path}`, { method: 'POST', body: buf, raw: true, headers: { 'Content-Type': type, 'x-upsert': 'true' } }),
    deleteAudio: (paths) => call('/storage/v1/object/audio', { method: 'DELETE', body: { prefixes: paths } }),
  };
}
