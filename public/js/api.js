import { store } from './ui.js';

const KEY = 'ln-auth';
let config;
let auth = null;
try { auth = JSON.parse(store.get(KEY)); } catch { auth = null; }
let refreshing = null;

export class ApiError extends Error {
  constructor(message, status = 0, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
export async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error();
    config = await res.json();
    store.set('ln-config', JSON.stringify(config));
  } catch {
    config = JSON.parse(store.get('ln-config') || 'null');
    if (!config) throw new ApiError('Cannot reach the server. Check your connection and reload.');
  }
  return config;
}
export const user = () => auth?.user || null;
export const appConfig = () => config || {};
export async function publicPlans() {
  const res = await fetch('/api/plans');
  if (!res.ok) throw new ApiError('Could not load the plans.', res.status);
  return res.json();
}
function save(data) {
  auth = data?.access_token ? {
    access_token: data.access_token, refresh_token: data.refresh_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000,
    user: data.user ? { id: data.user.id, email: data.user.email } : auth?.user,
  } : null;
  store.set(KEY, auth ? JSON.stringify(auth) : null);
}
async function supabaseAuth(path, body, token) {
  let res;
  try {
    res = await fetch(`${config.supabaseUrl}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: config.supabaseKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body || {}),
    });
  } catch { throw new ApiError('You appear to be offline.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.msg || data.error_description || data.message || 'Sign-in failed.', res.status);
  return data;
}
export async function signIn(email, password) { save(await supabaseAuth('token?grant_type=password', { email, password })); }
export async function signUp(email, password) {
  const data = await supabaseAuth(`signup?redirect_to=${encodeURIComponent(location.origin)}`, { email, password });
  save(data);
  return Boolean(data.access_token);
}
export async function signOut() {
  const token = auth?.access_token;
  save(null);
  if (token) await supabaseAuth('logout?scope=local', {}, token).catch(() => {});
}
function refresh() {
  refreshing ||= (async () => {
    // Another tab may already have refreshed.
    try { const other = JSON.parse(store.get(KEY)); if (other && other.expires_at > (auth?.expires_at || 0)) { auth = other; if (auth.expires_at > Date.now() + 60_000) return; } } catch { /* ignore */ }
    try { save(await supabaseAuth('token?grant_type=refresh_token', { refresh_token: auth.refresh_token })); }
    catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) { save(null); window.dispatchEvent(new Event('ln-signed-out')); }
      throw e;
    }
  })().finally(() => (refreshing = null));
  return refreshing;
}
// Handles the link in Supabase's "confirm your email" message.
export async function adoptEmailLink() {
  if (!location.hash.includes('access_token=')) return;
  const p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, { headers: { apikey: config.supabaseKey, Authorization: `Bearer ${p.get('access_token')}` } });
  if (res.ok) save({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_in: Number(p.get('expires_in')), user: await res.json() });
}

export async function api(path, { method = 'GET', json, body, headers = {}, blob = false } = {}, retried = false) {
  if (!auth) throw new ApiError('Please sign in.', 401);
  if (auth.expires_at < Date.now() + 60_000) await refresh();
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${auth.access_token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
      signal: AbortSignal.timeout(150_000),
    });
  } catch { throw new ApiError('Connection problem. Your work is kept; try again when online.'); }
  if (res.status === 401 && !retried && auth) { await refresh(); return api(path, { method, json, body, headers, blob }, true); }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || `Request failed (${res.status}).`, res.status, data.retryAfter || Number(res.headers.get('retry-after')) || 0);
  }
  return blob ? res : res.json();
}
