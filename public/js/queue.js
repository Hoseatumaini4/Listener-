// Durable audio queue. A piece is deleted ONLY after the server confirms it.
import { api, user } from './api.js';

const memory = new Map();
let dbPromise;
export let persistent = true;
export const events = new EventTarget();
export const state = { uploading: false, error: '' };

function open() {
  dbPromise ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open('listennote', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('chunks', { keyPath: 'key' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}
async function run(mode, action) {
  const db = await open();
  if (!db) throw new Error('no storage');
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chunks', mode);
    const req = action(tx.objectStore('chunks'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
async function put(item) {
  try {
    // ArrayBuffer is stored instead of Blob for older iOS reliability.
    await run('readwrite', (s) => s.put(item));
    memory.delete(item.key);
  } catch {
    persistent = false;
    memory.set(item.key, item);
  }
}
async function drop(key) {
  memory.delete(key);
  await run('readwrite', (s) => s.delete(key)).catch(() => {});
}
export async function items(sessionId) {
  const saved = await run('readonly', (s) => s.getAll()).catch(() => []);
  const all = new Map([...saved, ...memory.values()].map((i) => [i.key, i]));
  return [...all.values()]
    .filter((i) => i.userId === user()?.id && (!sessionId || i.sessionId === sessionId))
    .sort((a, b) => a.key.localeCompare(b.key));
}
const changed = (detail) => events.dispatchEvent(new CustomEvent('change', { detail }));

export async function enqueue({ sessionId, seq, startedMs, durationMs, blob }) {
  const userId = user().id;
  await put({ key: `${userId}|${sessionId}|${String(seq).padStart(5, '0')}`, userId, sessionId, seq, startedMs, durationMs, type: blob.type, data: await blob.arrayBuffer(), failed: '' });
  changed({ sessionId });
  pump();
}
export async function retryFailed(sessionId) {
  for (const item of await items(sessionId)) if (item.failed) await put({ ...item, failed: '' });
  failures = 0;
  pump();
}
export async function discard(sessionId) {
  for (const item of await items(sessionId)) await drop(item.key);
  changed({ sessionId });
}

let timer = null;
let failures = 0;
let notBefore = 0;
function later(ms) {
  clearTimeout(timer);
  notBefore = Date.now() + ms;
  timer = setTimeout(pump, ms);
}
export async function pump() {
  if (state.uploading || !user() || !navigator.onLine) return;
  if (Date.now() < notBefore) return later(notBefore - Date.now());
  state.uploading = true;
  changed({});
  try {
    for (;;) {
      const next = (await items()).find((i) => !i.failed);
      if (!next) break;
      try {
        const q = new URLSearchParams({ seq: next.seq, startedMs: Math.round(next.startedMs), durationMs: Math.round(next.durationMs) });
        await api(`sessions/${next.sessionId}/segments?${q}`, { method: 'POST', body: new Blob([next.data], { type: next.type }), headers: { 'Content-Type': next.type } });
        await drop(next.key);
        failures = 0;
        state.error = '';
        changed({ sessionId: next.sessionId, uploaded: next.seq });
      } catch (e) {
        state.error = e.message;
        if ([400, 402, 404, 409, 413, 415].includes(e.status)) {
          await put({ ...next, failed: e.message }); // kept on the device for the user to act on
          changed({ sessionId: next.sessionId });
          continue;
        }
        failures++;
        later(e.retryAfter ? e.retryAfter * 1000 : Math.min(60_000, 2000 * 2 ** Math.min(failures, 5)));
        break;
      }
    }
  } finally {
    state.uploading = false;
    changed({});
  }
}
window.addEventListener('online', () => { notBefore = 0; failures = 0; pump(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) pump(); });
setInterval(pump, 30_000);
