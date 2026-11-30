// Client side of the summary pyramid. The server does a bounded amount of work per
// request and saves it, so this just keeps asking until everything is written.
import { api } from './api.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createSummarizer(id, { onProgress = () => {}, onError = () => {} } = {}) {
  let running = false, waitUntil = 0;
  return {
    /** One quick step while recording: writes the summaries of every finished window. */
    async tick() {
      if (running || Date.now() < waitUntil || !navigator.onLine) return null;
      running = true;
      try {
        const r = await api(`sessions/${id}/summarize`, { method: 'POST', json: { final: false } });
        onProgress(r);
        return r;
      } catch (e) {
        waitUntil = Date.now() + (e.status === 402 ? 600 : e.retryAfter || 30) * 1000;
        onError(e);
        return null;
      } finally { running = false; }
    },
    /** After recording: repeat until the whole pyramid (up to the top summary) exists. */
    async finish({ say = () => {}, alive = () => true } = {}) {
      while (running) await sleep(500);
      running = true;
      try {
        let fails = 0, still = 0, last = -1;
        for (;;) {
          if (!alive()) return null;
          try {
            const r = await api(`sessions/${id}/summarize`, { method: 'POST', json: { final: true } });
            onProgress(r);
            fails = 0;
            if (r.complete) return r;
            still = r.done === last && !r.busy ? still + 1 : 0;
            last = r.done;
            if (still >= 5) throw new Error('The summaries stopped making progress. Press the button to try again.');
            if (r.busy) await sleep(4000);
          } catch (e) {
            if (e.status === 402 || !e.status && e.message.includes('stopped making')) throw e;
            if (e.status === 429) {
              const wait = Math.min(e.retryAfter || 30, 90);
              say(`The AI service asked us to wait ${wait} seconds. Finished summaries are saved.`);
              await sleep(wait * 1000);
            } else if (++fails >= 4) throw e;
            else await sleep(2500 * fails);
          }
        }
      } finally { running = false; }
    },
  };
}
