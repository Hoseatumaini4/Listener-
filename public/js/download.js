import { api } from './api.js';
import { h } from './ui.js';

async function save(path) {
  const res = await api(path, { blob: true });
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'download';
  const url = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const downloadDoc = (id, format) => save(`sessions/${id}/export?format=${format}`);
export const downloadLog = (id, format, { scope = 'all', level = 'all' } = {}) => save(`sessions/${id}/logs?${new URLSearchParams({ format, scope, level })}`);
export const downloadUsage = () => save('usage/export');
