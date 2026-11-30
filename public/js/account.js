import { api } from './api.js';
let cache = null, at = 0;
/** The signed-in user's plan and usage (cached for 30 seconds). */
export async function getAccount(force = false) {
  if (!force && cache && Date.now() - at < 30_000) return cache;
  cache = await api('account');
  at = Date.now();
  return cache;
}
export const clearAccount = () => { cache = null; };
export const minutesLeft = (a) => Math.max(0, a.limits.audioMinutes - Math.ceil(a.usage.audioSeconds / 60));
export const percent = (used, limit) => (limit ? Math.min(100, (used / limit) * 100) : 0);
